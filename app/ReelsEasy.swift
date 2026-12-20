// ReelsEasy: a native window around the local editor.
//
// The app starts the local server (scripts/reel.ts serve) on 127.0.0.1, shows
// its pages in a web view, and stops it on quit. There is no sign-in and no
// network use beyond this Mac, apart from what the editor page itself loads.
//
// projectRoot and bunPath come from Config.swift, written by app/build.sh.

import Cocoa
import UniformTypeIdentifiers
import WebKit

let port = 4310
let home = URL(string: "http://127.0.0.1:\(port)/")!
let navy = NSColor(srgbRed: 10 / 255, green: 14 / 255, blue: 23 / 255, alpha: 1)
let projectType = UTType(filenameExtension: "reelseasy", conformingTo: .package) ?? .package

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, NSToolbarDelegate, WKDownloadDelegate,
    WKScriptMessageHandler, NSWindowDelegate, NSMenuItemValidation {
    var window: NSWindow!
    var web: WKWebView!
    var server: Process?
    var ready = false
    var waitingClips: [String] = []

    // MARK: Launch

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()

        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        // Our colours over the timeline editor. The stylesheet and the script come from our own
        // local server, so the look can change without rebuilding the app. The video preview inside
        // the editor is a frame of its own: it gets no colours, only the script that keeps it smooth.
        let skin = """
        (function () {
          if (location.port === "\(port)") return;
          var root = document.documentElement;
          if (window !== top) {
            if (!/\\/preview$/.test(location.pathname)) return;
            var smooth = document.createElement("script");
            smooth.src = "http://127.0.0.1:\(port)/preview.js";
            root.appendChild(smooth);
            return;
          }
          // The address as it was asked for: Studio rewrites it as it starts. The cover reads it.
          window.__reelseasyOpen = location.search;
          var css = document.createElement("link");
          css.rel = "stylesheet";
          css.href = "http://127.0.0.1:\(port)/skin.css";
          root.appendChild(css);
          // Our "Making your reel" or "Opening …" over Studio while it loads.
          var wait = document.createElement("script");
          wait.src = "http://127.0.0.1:\(port)/wait.js";
          root.appendChild(wait);
          document.addEventListener("DOMContentLoaded", function () {
            var js = document.createElement("script");
            js.src = "http://127.0.0.1:\(port)/skin.js";
            document.head.appendChild(js);
          });
        })();
        """
        config.userContentController.addUserScript(WKUserScript(source: skin, injectionTime: .atDocumentStart, forMainFrameOnly: false))
        // The start screen's New reel and Open buttons ask for the Mac's own file dialogs.
        config.userContentController.add(self, name: "reelseasy")
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        if #available(macOS 13.3, *) { web.isInspectable = true }
        web.setValue(false, forKey: "drawsBackground")

        window = NSWindow(
            contentRect: NSRect(x: 0, y: 0, width: 1480, height: 940),
            styleMask: [.titled, .closable, .miniaturizable, .resizable],
            backing: .buffered, defer: false)
        window.title = "ReelsEasy"
        window.minSize = NSSize(width: 980, height: 640)
        window.appearance = NSAppearance(named: .darkAqua)
        window.backgroundColor = navy
        window.titlebarAppearsTransparent = true
        window.center()
        window.setFrameAutosaveName("ReelEditorMain")
        window.contentView = web
        window.delegate = self

        let toolbar = NSToolbar(identifier: "main")
        toolbar.delegate = self
        toolbar.displayMode = .iconAndLabel
        window.toolbar = toolbar
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)

        show(message: "Starting…", busy: true)
        startServer()
        Timer.scheduledTimer(withTimeInterval: 1.5, repeats: true) { _ in self.refreshStatus() }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    /// True while a reel is being made ("Making your reel", or the welcome card's first reel): quitting then loses it.
    var makingReel = false

    /// The page that makes a new reel.
    var onMakingPage: Bool { web.url?.port == port && web.url?.path == "/making" }

    /// Quitting with unsaved changes asks first, and so does quitting while a reel is being made.
    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if makingReel {
            let alert = NSAlert()
            alert.alertStyle = .warning
            alert.messageText = "Quit while your reel is being made?"
            alert.informativeText = "You’ll have to start this reel again."
            alert.addButton(withTitle: "Keep going")
            alert.addButton(withTitle: "Quit")
            if alert.runModal() == .alertFirstButtonReturn { return .terminateCancel }
            // Quit: cancel first, so no unfinished reel is left behind.
            web.callAsyncJavaScript("if (window.reelseasyCancel) await window.reelseasyCancel(true);", arguments: [:], in: nil, in: .page) { _ in
                NSApp.reply(toApplicationShouldTerminate: true)
            }
            return .terminateLater
        }
        guard openSlug != nil else { return .terminateNow }
        leaveProject { ok in NSApp.reply(toApplicationShouldTerminate: ok) }
        return .terminateLater
    }

    /// Closing the window quits, through the same question.
    func windowShouldClose(_ sender: NSWindow) -> Bool {
        NSApp.terminate(nil)
        return false
    }

    func applicationWillTerminate(_ notification: Notification) {
        server?.terminate()
    }

    /// A clip dropped on the Dock icon, or a clip or project file opened with the app.
    func application(_ application: NSApplication, open urls: [URL]) {
        let files = urls.filter { $0.isFileURL }.map { $0.path }
        if ready { files.forEach(openFile) } else { waitingClips.append(contentsOf: files) }
    }

    func openFile(_ path: String) {
        leaveProject { ok in
            guard ok else { return }
            if path.hasSuffix(".reelseasy") { self.openProject(path) } else { self.ingest(path) }
        }
    }

    // MARK: Local server

    func startServer() {
        ping { alreadyRunning in
            if alreadyRunning { self.serverIsUp(); return }
            let process = Process()
            process.executableURL = URL(fileURLWithPath: bunPath)
            process.arguments = ["\(projectRoot)/scripts/reel.ts", "serve", "--port", String(port)] + self.serverArguments
            process.currentDirectoryURL = URL(fileURLWithPath: projectRoot)
            var env = ProcessInfo.processInfo.environment
            // ffmpeg, node and bun live in Homebrew's folder, which apps do not get by default.
            env["PATH"] = "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin:" + (env["PATH"] ?? "")
            env["HYPERFRAMES_NO_TELEMETRY"] = "1"
            env["DO_NOT_TRACK"] = "1"
            process.environment = env
            process.standardOutput = FileHandle.nullDevice
            process.standardError = FileHandle.nullDevice
            do { try process.run() } catch {
                self.show(message: "Could not start the editor: \(error.localizedDescription)")
                return
            }
            self.server = process
            self.waitForServer(attempt: 0)
        }
    }

    func ping(_ done: @escaping (Bool) -> Void) {
        var request = URLRequest(url: home.appendingPathComponent("api/state"))
        request.timeoutInterval = 1
        URLSession.shared.dataTask(with: request) { _, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            DispatchQueue.main.async { done(ok) }
        }.resume()
    }

    func waitForServer(attempt: Int) {
        ping { up in
            if up { self.serverIsUp(); return }
            if attempt > 60 { self.show(message: "The editor did not start. Run “bun scripts/reel.ts serve” in the project folder to see why."); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.waitForServer(attempt: attempt + 1) }
        }
    }

    func serverIsUp() {
        ready = true
        if let page = pageAfterStart {
            pageAfterStart = nil
            web.load(URLRequest(url: URL(string: page, relativeTo: home)!))
        } else if waitingClips.isEmpty { goHome() } else {
            let clips = waitingClips
            waitingClips = []
            clips.forEach(openFile)
        }
        if let path = ProcessInfo.processInfo.environment["REEL_SNAPSHOT"] { snapshotLater(path) }
    }

    // MARK: Actions

    /// All Reels. While a reel is being made it is Cancel: the reel is thrown away, the video stays as it was.
    @objc func goHome() {
        if onMakingPage {
            web.evaluateJavaScript("window.reelseasyCancel ? window.reelseasyCancel() : location.href = '/'")
            return
        }
        // The cover over the editor of a reel that was just made: still its last moment.
        if let url = web.url, url.port != port,
           let job = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems?.first(where: { $0.name == "making" })?.value,
           web.url?.fragment?.hasPrefix("project/") == true, isOpeningCover {
            var back = URLComponents(url: home, resolvingAgainstBaseURL: false)!
            back.queryItems = [URLQueryItem(name: "cancel", value: job)]
            web.load(URLRequest(url: back.url!))
            return
        }
        leaveProject { ok in if ok { self.web.load(URLRequest(url: home)) } }
    }

    /// True while the cover still shows over a reel's editor (set from didFinish's check).
    var isOpeningCover = false
    @objc func reloadPage() { web.reload() }

    /// Help > Welcome to ReelsEasy: the first-launch steps again.
    @objc func showWelcome() {
        leaveProject { ok in if ok { self.web.load(URLRequest(url: URL(string: "?welcome", relativeTo: home)!)) } }
    }

    func post(_ path: String, _ body: [String: Any], done: @escaping ([String: Any]?, String?) -> Void) {
        var request = URLRequest(url: home.appendingPathComponent(path))
        request.httpMethod = "POST"
        request.timeoutInterval = 900
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("1", forHTTPHeaderField: "X-Reel-Editor")
        request.httpBody = try? JSONSerialization.data(withJSONObject: body)
        URLSession.shared.dataTask(with: request) { data, _, error in
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] }
            let problem = error?.localizedDescription ?? (json?["error"] as? String)
            DispatchQueue.main.async { done(problem == nil ? json : nil, problem) }
        }.resume()
    }

    func get(_ path: String, done: @escaping ([String: Any]?) -> Void) {
        URLSession.shared.dataTask(with: home.appendingPathComponent(path)) { data, response, _ in
            let ok = (response as? HTTPURLResponse)?.statusCode == 200
            let json = ok ? data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } : nil
            DispatchQueue.main.async { done(json) }
        }.resume()
    }

    /// A clip from the Dock, File > New Reel or Open With. Without the speech model it can't be cut: E1 says so.
    func ingest(_ path: String) {
        get("api/download") { view in
            if let state = view?["state"] as? String, state != "done" {
                self.web.load(URLRequest(url: URL(string: "?missing-model", relativeTo: home)!))
            } else {
                self.cut(path)
            }
        }
    }

    /// "Making your reel": the page makes it, shows how far it got, and opens the editor when it is ready.
    func cut(_ path: String) {
        var making = URLComponents(url: home.appendingPathComponent("making"), resolvingAgainstBaseURL: false)!
        making.queryItems = [URLQueryItem(name: "file", value: path)]
        web.load(URLRequest(url: making.url!))
    }

    /// Opens a reel in the editor.
    func openReel(_ slug: String) {
        post("api/open", ["slug": slug]) { opened, problem in
            if let text = opened?["url"] as? String, let url = URL(string: text) {
                self.web.load(URLRequest(url: url))
            } else {
                self.show(message: problem ?? "Could not open the editor.")
            }
        }
    }

    // MARK: Project files

    /// The reel open in the editor, from the editor's address (…/#project/<slug>), or nil on the start screen.
    var openSlug: String? {
        guard let url = web.url, url.port != port, let fragment = url.fragment, fragment.hasPrefix("project/") else { return nil }
        return fragment.dropFirst("project/".count).components(separatedBy: CharacterSet(charactersIn: "/?")).first
    }

    var checking = false

    /// The window's name, file icon and unsaved dot follow the open project.
    func refreshStatus() {
        guard let slug = openSlug else {
            window.isDocumentEdited = false
            window.representedURL = nil
            return
        }
        if checking { return }
        checking = true
        post("api/project/status", ["slug": slug]) { status, _ in
            self.checking = false
            guard let status = status, slug == self.openSlug else { return }
            self.window.isDocumentEdited = status["dirty"] as? Bool ?? false
            if let name = status["name"] as? String { self.window.title = name }
            if let path = status["path"] as? String { self.window.representedURL = URL(fileURLWithPath: path) }
        }
    }

    /// Before the editor is left: Save, Don't Save or Cancel when there are unsaved changes, then stop the editor.
    func leaveProject(_ done: @escaping (Bool) -> Void) {
        guard let slug = openSlug else { done(true); return }
        post("api/project/status", ["slug": slug]) { status, _ in
            guard status?["dirty"] as? Bool == true else { self.closeProject(slug, discard: false, done); return }
            let alert = NSAlert()
            alert.messageText = "Do you want to save the changes you made to “\(status?["name"] as? String ?? slug)”?"
            alert.informativeText = "Your changes will be lost if you don’t save them."
            alert.addButton(withTitle: "Save")
            alert.addButton(withTitle: "Cancel")
            let dont = alert.addButton(withTitle: "Don’t Save")
            dont.keyEquivalent = "d"
            dont.keyEquivalentModifierMask = .command
            switch alert.runModal() {
            case .alertFirstButtonReturn:
                self.post("api/project/save", ["slug": slug]) { saved, problem in
                    if saved == nil { self.tell(problem ?? "Could not save."); done(false); return }
                    self.closeProject(slug, discard: false, done)
                }
            case .alertSecondButtonReturn: done(false)
            default: self.closeProject(slug, discard: true, done)
            }
        }
    }

    func closeProject(_ slug: String, discard: Bool, _ done: @escaping (Bool) -> Void) {
        post("api/project/close", ["slug": slug, "discard": discard]) { _, _ in done(true) }
    }

    func openProject(_ path: String) {
        // Nothing is being made: only if it takes longer than half a second, the reel's name.
        var answered = false
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
            if !answered { self.show(message: "Opening \(((path as NSString).lastPathComponent as NSString).deletingPathExtension)", busy: true, bar: false) }
        }
        post("api/project/open", ["path": path]) { result, problem in
            answered = true
            if let text = result?["url"] as? String, let url = URL(string: text) {
                self.web.load(URLRequest(url: url))
            } else {
                self.show(message: problem ?? "Could not open that project.")
            }
        }
    }

    @objc func newReel() {
        let panel = NSOpenPanel()
        panel.message = "Pick a clip to start a new reel"
        panel.prompt = "Start Reel"
        panel.allowedContentTypes = [UTType.quickTimeMovie, UTType.mpeg4Movie, UTType("com.apple.m4v-video")].compactMap { $0 }
        panel.beginSheetModal(for: window) { answer in
            if answer == .OK, let url = panel.url { self.openFile(url.path) }
        }
    }

    /// The welcome's "Choose a video": the Mac's own picker, showing only the formats the app reads.
    /// The page checks the video it gets back; closing the picker does nothing.
    func pickVideo() {
        let panel = NSOpenPanel()
        panel.message = "Choose a video"
        panel.prompt = "Choose"
        panel.allowedContentTypes = [UTType.quickTimeMovie, UTType.mpeg4Movie, UTType("com.apple.m4v-video")].compactMap { $0 }
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let path = panel.url?.path,
                  let data = try? JSONSerialization.data(withJSONObject: [path]),
                  let list = String(data: data, encoding: .utf8) else { return }
            self.web.evaluateJavaScript("window.reelseasyPicked && window.reelseasyPicked(\(list)[0])")
        }
    }

    @objc func openDocument() {
        let panel = NSOpenPanel()
        panel.message = "Open a ReelsEasy project"
        panel.allowedContentTypes = [projectType]
        panel.beginSheetModal(for: window) { answer in
            if answer == .OK, let url = panel.url { self.openFile(url.path) }
        }
    }

    @objc func saveProject() {
        guard let slug = openSlug else { NSSound.beep(); return }
        post("api/project/save", ["slug": slug]) { saved, problem in
            if saved == nil { self.tell(problem ?? "Could not save.") }
            self.refreshStatus()
        }
    }

    @objc func saveProjectAs() {
        guard let slug = openSlug else { NSSound.beep(); return }
        let panel = NSSavePanel()
        panel.allowedContentTypes = [projectType]
        panel.nameFieldStringValue = window.title
        if let file = window.representedURL { panel.directoryURL = file.deletingLastPathComponent() }
        panel.beginSheetModal(for: window) { answer in
            guard answer == .OK, let url = panel.url else { return }
            self.post("api/project/saveas", ["slug": slug, "path": url.path]) { saved, problem in
                if saved == nil { self.tell(problem ?? "Could not save.") }
                self.refreshStatus()
            }
        }
    }

    func validateMenuItem(_ item: NSMenuItem) -> Bool {
        if item.action == #selector(saveProject) || item.action == #selector(saveProjectAs) { return openSlug != nil }
        return true
    }

    func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
        // The editor may only ask for room beside it, for the AI's window (Ask Claude).
        if message.body as? String == "make-room", message.frameInfo.isMainFrame, AppDelegate.isLocal(web.url) { return makeRoom() }
        // Only the app's own page may pick or start a reel.
        guard message.frameInfo.isMainFrame, web.url?.port == port else { return }
        switch message.body as? String {
        case "new": newReel()
        case "open": openDocument()
        case "pick": pickVideo()
        case "making:1": makingReel = true
        case "making:0": makingReel = false
        case let text? where text.hasPrefix("edit:"): openReel(String(text.dropFirst("edit:".count)))
        default: break
        }
    }

    /// Moves the window to the left two thirds of its screen, so the AI's window fits beside it.
    /// Another app's window can't be moved without the Accessibility permission, so Claude opens where it last was:
    /// dragged into the space once, it stays there. Full screen is left alone.
    func makeRoom() {
        guard !window.styleMask.contains(.fullScreen), let screen = window.screen ?? NSScreen.main else { return }
        let free = screen.visibleFrame
        let width = min(free.width, max(window.minSize.width, (free.width * 2 / 3).rounded()))
        window.setFrame(NSRect(x: free.minX, y: free.minY, width: width, height: free.height), display: true, animate: true)
    }

    func tell(_ text: String) {
        let alert = NSAlert()
        alert.messageText = text
        alert.runModal()
    }

    /// A page of our own while something is on its way (`busy`), or to say what went wrong, with a way back.
    func show(message: String, detail: String = "", busy: Bool = false, bar: Bool = true) {
        func safe(_ text: String) -> String { text.replacingOccurrences(of: "&", with: "&amp;").replacingOccurrences(of: "<", with: "&lt;") }
        let below = busy
            ? (bar ? "<div class=\"track\"><i></i></div>" : "")
            : "<a href=\"\(home.absoluteString)\">All reels</a>"
        // Colours: TOKENS in scripts/lib/theme.ts.
        web.loadHTMLString("""
        <html lang="en"><head><meta charset="utf-8"><style>
        body { box-sizing: border-box; margin: 0; height: 100vh; display: grid; place-content: center; justify-items: center; padding: 40px; background: #0a0e17; color: #94a0b8; font: 16px/1.5 -apple-system, sans-serif; text-align: center; }
        h1 { margin: 0 0 8px; max-width: 24em; color: #e8ecf4; font-size: 22px; font-weight: 650; letter-spacing: -0.02em; overflow-wrap: anywhere; text-wrap: balance; }
        p { margin: 0; max-width: 46ch; }
        a { margin-top: 18px; color: #8fb6ff; }
        .track { width: 260px; height: 6px; margin-top: 28px; border-radius: 3px; background: #172033; overflow: hidden; }
        .track i { display: block; width: 30%; height: 100%; border-radius: 3px; background: #4f8cff; animation: go 1.6s ease-in-out infinite alternate; }
        @keyframes go { from { transform: translateX(0); } to { transform: translateX(233%); } }
        @media (prefers-reduced-motion: reduce) { .track i { animation: none; } }
        </style></head><body role="status"><h1>\(safe(message))</h1><p>\(safe(detail))</p>\(below)</body></html>
        """, baseURL: nil)
    }

    /// For testing the window without a person: save what it shows, then quit.
    func snapshotLater(_ path: String) {
        let env = ProcessInfo.processInfo.environment
        if let text = env["REEL_SNAPSHOT_URL"], let url = URL(string: text) { web.load(URLRequest(url: url)) }
        let delay = Double(env["REEL_SNAPSHOT_DELAY"] ?? "6") ?? 6
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            self.web.takeSnapshot(with: nil) { image, _ in
                if let tiff = image?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                   let png = rep.representation(using: .png, properties: [:]) {
                    try? png.write(to: URL(fileURLWithPath: path))
                }
                NSApp.terminate(nil)
            }
        }
    }

    // MARK: Web view behaviour

    static func isLocal(_ url: URL?) -> Bool {
        guard let host = url?.host else { return url?.scheme == "about" || url?.scheme == "blob" || url?.scheme == "data" }
        return host == "127.0.0.1" || host == "localhost"
    }

    /// Links that leave this Mac open in the normal browser, never inside the app.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if action.targetFrame?.isMainFrame != false, let url = action.request.url, !AppDelegate.isLocal(url), url.scheme?.hasPrefix("http") == true {
            NSWorkspace.shared.open(url)
            decisionHandler(.cancel)
            return
        }
        decisionHandler(action.shouldPerformDownload ? .download : .allow)
    }

    func webView(_ webView: WKWebView, decidePolicyFor response: WKNavigationResponse, decisionHandler: @escaping (WKNavigationResponsePolicy) -> Void) {
        decisionHandler(response.canShowMIMEType ? .allow : .download)
    }

    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url {
            if AppDelegate.isLocal(url) { webView.load(action.request) } else { NSWorkspace.shared.open(url) }
        }
        return nil
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if openSlug == nil { window.title = "ReelsEasy" }
        refreshStatus()
        watchCover()
    }

    func webView(_ webView: WKWebView, didCommit navigation: WKNavigation!) {
        // Off "Making your reel" (to the editor, or anywhere): nothing is being made here any more.
        if webView.url?.port != port || webView.url?.path != "/making" { makingReel = false }
    }

    /// While our cover shows over a new reel's editor, All Reels still cancels it.
    func watchCover() {
        guard web.url?.port != port else { isOpeningCover = false; return }
        web.evaluateJavaScript("!!document.querySelector('.re-making')") { value, _ in
            self.isOpeningCover = value as? Bool ?? false
            if self.isOpeningCover { DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.watchCover() } }
        }
    }

    func webView(_ webView: WKWebView, runJavaScriptAlertPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping () -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.runModal()
        completionHandler()
    }

    func webView(_ webView: WKWebView, runJavaScriptConfirmPanelWithMessage message: String, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping (Bool) -> Void) {
        let alert = NSAlert()
        alert.messageText = message
        alert.addButton(withTitle: "OK")
        alert.addButton(withTitle: "Cancel")
        completionHandler(alert.runModal() == .alertFirstButtonReturn)
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.canChooseDirectories = parameters.allowsDirectories
        completionHandler(panel.runModal() == .OK ? panel.urls : nil)
    }

    // Files the editor offers for download go to the Downloads folder.
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func webView(_ webView: WKWebView, navigationResponse: WKNavigationResponse, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        var target = folder.appendingPathComponent(suggestedFilename)
        var count = 2
        while FileManager.default.fileExists(atPath: target.path) {
            let base = (suggestedFilename as NSString).deletingPathExtension
            let ext = (suggestedFilename as NSString).pathExtension
            target = folder.appendingPathComponent("\(base) \(count)\(ext.isEmpty ? "" : ".\(ext)")")
            count += 1
        }
        completionHandler(target)
    }
    func downloadDidFinish(_ download: WKDownload) {
        NSWorkspace.shared.open(FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!)
    }

    // MARK: Toolbar and menu

    func toolbarDefaultItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] {
        [NSToolbarItem.Identifier("reels"), .flexibleSpace, NSToolbarItem.Identifier("reload")]
    }
    func toolbarAllowedItemIdentifiers(_ toolbar: NSToolbar) -> [NSToolbarItem.Identifier] { toolbarDefaultItemIdentifiers(toolbar) }
    func toolbar(_ toolbar: NSToolbar, itemForItemIdentifier id: NSToolbarItem.Identifier, willBeInsertedIntoToolbar flag: Bool) -> NSToolbarItem? {
        let item = NSToolbarItem(itemIdentifier: id)
        item.target = self
        if id.rawValue == "reels" {
            item.label = "All Reels"
            item.toolTip = "Back to the list of reels, where you export"
            item.image = NSImage(systemSymbolName: "square.grid.2x2", accessibilityDescription: "All Reels")
            item.action = #selector(goHome)
        } else {
            item.label = "Reload"
            item.image = NSImage(systemSymbolName: "arrow.clockwise", accessibilityDescription: "Reload")
            item.action = #selector(reloadPage)
        }
        return item
    }

    // MARK: Debug menu

    /// Only when the app runs from a git checkout of the project, never in a packaged app.
    var isDevelopment: Bool { FileManager.default.fileExists(atPath: projectRoot + "/.git") }
    /// Extra arguments for the server, set from the Debug menu to pretend a problem.
    var serverArguments: [String] = []
    /// A page to show once the server has started again.
    var pageAfterStart: String?

    /// Every welcome screen, and every problem it can show, without having the problem.
    func debugMenu() -> NSMenuItem {
        func entry(_ title: String, page: String = "?welcome", args: [String]? = nil) -> NSMenuItem {
            let item = NSMenuItem(title: title, action: #selector(debugAction(_:)), keyEquivalent: "")
            item.target = self
            item.representedObject = ["page": page, "args": args as Any]
            return item
        }
        func group(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
            let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            return holder
        }
        let downloads = ["offline-start", "offline", "space-start", "space", "server", "damaged", "slow"]
        let videos = ["format", "sound", "wide", "icloud", "icloud-offline", "nospeech", "fail"]
        return group("Debug", [
            entry("Welcome From the Start"),
            entry("Welcome: Edit by Asking", page: "?welcome#ai"),
            entry("Welcome: Choose a Video", page: "?welcome#done"),
            entry("Speech Model Missing", page: "?missing-model"),
            .separator(),
            entry("Restart Server Normally", args: []),
            group("Restart Pretending a Download", [entry("First Run", args: ["--pretend-download"])] + downloads.map { entry($0, args: ["--pretend-download", $0]) }),
            group("Restart Pretending a Video", videos.map { entry($0, page: "?welcome#done", args: ["--pretend-clip", $0]) }),
            group("Restart Pretending an AI", [
                entry("Signed Out", page: "?welcome#ai", args: ["--pretend-signed-out"]),
                entry("Sign-In Can't Open", page: "?welcome#ai", args: ["--pretend-signed-out", "no-login"]),
                entry("No Answer", page: "?welcome#ai", args: ["--pretend-signed-out", "slow"]),
                entry("No AI Installed", page: "?welcome#ai", args: ["--pretend-no-ai"]),
            ]),
        ])
    }

    @objc func debugAction(_ sender: NSMenuItem) {
        guard let info = sender.representedObject as? [String: Any], let page = info["page"] as? String else { return }
        guard let args = info["args"] as? [String] else {
            leaveProject { ok in if ok { self.web.load(URLRequest(url: URL(string: page, relativeTo: home)!)) } }
            return
        }
        guard let running = server else {
            tell("The server on port \(port) was not started by this app. Stop it, then try again.")
            return
        }
        leaveProject { ok in
            guard ok else { return }
            self.serverArguments = args
            self.pageAfterStart = page
            self.ready = false
            running.terminationHandler = { _ in
                DispatchQueue.main.async {
                    self.server = nil
                    self.waitForPortFree(attempt: 0)
                }
            }
            running.terminate()
        }
    }

    func waitForPortFree(attempt: Int) {
        ping { up in
            if !up || attempt > 30 { self.startServer(); return }
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { self.waitForPortFree(attempt: attempt + 1) }
        }
    }

    func buildMenu() {
        let main = NSMenu()
        func add(_ title: String, _ items: [NSMenuItem]) {
            let holder = NSMenuItem()
            let menu = NSMenu(title: title)
            items.forEach(menu.addItem)
            holder.submenu = menu
            main.addItem(holder)
        }
        func item(_ title: String, _ action: Selector?, _ key: String, _ mask: NSEvent.ModifierFlags = .command, target: AnyObject? = nil) -> NSMenuItem {
            let entry = NSMenuItem(title: title, action: action, keyEquivalent: key)
            entry.keyEquivalentModifierMask = mask
            entry.target = target
            return entry
        }
        add("ReelsEasy", [
            item("Hide ReelsEasy", #selector(NSApplication.hide(_:)), "h"),
            .separator(),
            item("Quit ReelsEasy", #selector(NSApplication.terminate(_:)), "q"),
        ])
        add("File", [
            item("New Reel…", #selector(newReel), "n", target: self),
            item("Open…", #selector(openDocument), "o", target: self),
            .separator(),
            item("Save", #selector(saveProject), "s", target: self),
            item("Save As…", #selector(saveProjectAs), "s", [.command, .shift], target: self),
        ])
        add("Edit", [
            item("Undo", Selector(("undo:")), "z"),
            item("Redo", Selector(("redo:")), "z", [.command, .shift]),
            .separator(),
            item("Cut", #selector(NSText.cut(_:)), "x"),
            item("Copy", #selector(NSText.copy(_:)), "c"),
            item("Paste", #selector(NSText.paste(_:)), "v"),
            item("Select All", #selector(NSText.selectAll(_:)), "a"),
        ])
        add("View", [
            item("All Reels", #selector(goHome), "1", target: self),
            item("Reload", #selector(reloadPage), "r", target: self),
        ])
        add("Window", [
            item("Minimize", #selector(NSWindow.performMiniaturize(_:)), "m"),
            item("Close", #selector(NSWindow.performClose(_:)), "w"),
        ])
        add("Help", [
            item("Welcome to ReelsEasy", #selector(showWelcome), "", target: self),
        ])
        if isDevelopment { main.addItem(debugMenu()) }
        NSApp.helpMenu = main.items.last?.submenu
        NSApp.mainMenu = main
    }
}

@main
enum ReelsEasyApp {
    static func main() {
        let app = NSApplication.shared
        let delegate = AppDelegate()
        app.delegate = delegate
        app.setActivationPolicy(.regular)
        app.run()
    }
}
