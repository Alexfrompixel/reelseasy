import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pretendAccount } from "./assistant";
import { pretendClip } from "./clip";
import { pretendDownloads } from "./downloads";
import { NoSpeechError } from "./pipeline";
import { listProjects, projectOf } from "./document";
import { allowedOrigin, copyToDownloads, createApp, editorUrl, firstCutNote, isSlug, launcherHtml } from "./server";

describe("isSlug", () => {
  test("accepts reel folder names and nothing that could leave the reels folder", () => {
    expect(isSlug("img-4821")).toBe(true);
    expect(isSlug("../etc")).toBe(false);
    expect(isSlug("a/b")).toBe(false);
    expect(isSlug("")).toBe(false);
  });
});

describe("launcherHtml", () => {
  const html = launcherHtml(
    [
      { slug: "img-4821", name: "Morning talk", path: "/Users/a/Movies/ReelsEasy/Morning talk.reelseasy", built: true, rendered: true, modified: 2, seconds: 41.83, pieces: 12 },
      { slug: "draft", name: "draft", path: "/p/draft.reelseasy", built: false, rendered: false, modified: 1, dirty: true },
    ],
  );

  test("lists every recent project file by its name, with edit and export", () => {
    expect(html).toContain('data-project="/Users/a/Movies/ReelsEasy/Morning talk.reelseasy"');
    expect(html).toContain("<strong title=\"/Users/a/Movies/ReelsEasy/Morning talk.reelseasy\">Morning talk</strong>");
    expect(html).toContain('data-render="img-4821"');
    expect(html).toContain('data-project="/p/draft.reelseasy"');
  });

  test("marks a project with unsaved changes, and offers New reel", () => {
    expect(html).toContain('<span class="state unsaved">Unsaved changes</span>');
    expect(html).toContain('data-file="new"');
  });

  test("has no inbox list: clips come in through New reel", () => {
    expect(html).not.toContain("data-inbox");
    expect(html).not.toContain("data-ingest");
  });

  test("carries the app's name and shows each reel as a picture with its length", () => {
    expect(html).toContain("<title>ReelsEasy</title>");
    expect(html).toContain('src="/thumb/img-4821.jpg?v=2"');
    expect(html).toContain("42 s · 12 pieces");
    expect(html).toContain("Exported");
  });

  test("never asks about the AI on the start screen: Connect AI opens the welcome's AI step", () => {
    const tools = { claude: true, codex: false };
    for (const page of [launcherHtml([], { asked: false, tools }), launcherHtml([], { asked: true, assistant: "none", tools }), launcherHtml([])]) {
      expect(page).not.toContain("data-setup");
    }
  });

  test("the note in the editor after an upload says the same in a sentence", () => {
    expect(firstCutNote({ pauses: 3, retakes: 1, saved: 5.06 })).toBe("First cut done: 3 pauses and 1 retake taken out, 5.1 s shorter.");
    expect(firstCutNote({ pauses: 1, retakes: 0, saved: 1.9 })).toBe("First cut done: 1 pause taken out, 1.9 s shorter.");
        expect(firstCutNote({})).toBeUndefined();
  });

  test("each reel says what its first cut took out", () => {
    const reel = { slug: "a", name: "a", path: "/p/a.reelseasy", built: true, rendered: false, modified: 1, seconds: 20, pieces: 4 };
    expect(launcherHtml([{ ...reel, pauses: 4, retakes: 0, saved: 3.24 }])).toContain("4 pauses cut (3.2 s)");
    expect(launcherHtml([{ ...reel, pauses: 1, retakes: 1, saved: 2 }])).toContain("1 pause and 1 retake cut (2.0 s)");
    expect(launcherHtml([{ ...reel, pauses: 0, retakes: 0, saved: 0 }])).toContain("No long pauses to cut");
    expect(launcherHtml([reel])).not.toContain(" cut (");
  });

  test("says what to do when there is nothing yet", () => {
    expect(launcherHtml([])).toContain("New reel");
    expect(launcherHtml([])).toContain('class="empty');
  });

  test("shows an unfinished download, and nothing about it once it is done", () => {
    let now = 0;
    const d = pretendDownloads({ seconds: 1, now: () => now });
    expect(launcherHtml([], undefined, d.view())).toContain("data-download");
    d.start();
    now = 2000;
    expect(launcherHtml([], undefined, d.view())).not.toContain("data-download");
    expect(launcherHtml([])).not.toContain("data-download");
  });
});

describe("the app's requests", () => {
  let root: string;
  let app: ReturnType<typeof createApp>;
  const launched: string[] = [];
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown, headers: Record<string, string> = { "X-Reel-Editor": "1" }) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "reel-app-"));
    mkdirSync(join(root, "inbox"), { recursive: true });
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    await Bun.write(join(root, "inbox", "IMG_1.MOV"), "x");
    await Bun.write(join(root, "inbox", "notes.txt"), "x");
    await Bun.write(join(root, "reels", "demo", "edit.json"), "{}");
    app = createApp({ root, projects: join(root, "Movies"), launch: (path) => launched.push(path), findTool: (command) => (command === "claude" ? "/fake/bin/claude" : undefined), findClaudeApp: () => undefined });
  });
  afterAll(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("the home page lists the reel by the project file it was given", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`data-project="${join(root, "Movies", "demo.reelseasy")}"`);
    expect(await Bun.file(join(root, "Movies", "demo.reelseasy", "edit.json")).text()).toBe("{}");
  });

  test("saving, the unsaved state, Save As and Don't Save", async () => {
    const status = async () => (await (await post("/api/project/status", { slug: "demo" })).json()) as { name: string; dirty: boolean };
    expect(await status()).toMatchObject({ name: "demo", dirty: false });
    await Bun.write(join(root, "reels", "demo", "edit.json"), '{"a":1}');
    expect((await status()).dirty).toBe(true);
    expect((await post("/api/project/close", { slug: "demo", discard: true })).status).toBe(200);
    expect(await Bun.file(join(root, "reels", "demo", "edit.json")).text()).toBe("{}");
    await Bun.write(join(root, "reels", "demo", "edit.json"), '{"a":2}');
    expect((await post("/api/project/save", { slug: "demo" })).status).toBe(200);
    expect((await status()).dirty).toBe(false);
    const res = await post("/api/project/saveas", { slug: "demo", path: join(root, "Final") });
    expect(await res.json()).toMatchObject({ name: "Final" });
    expect(await Bun.file(join(root, "Final.reelseasy", "edit.json")).text()).toBe('{"a":2}');
    expect((await status()).name).toBe("Final");
    expect((await post("/api/project/saveas", { slug: "demo", path: "relative.reelseasy" })).status).toBe(400);
    expect((await post("/api/project/save", { slug: "demo" }, {})).status).toBe(403);
  });

  test("opening something that is not a project file is refused", async () => {
    expect((await post("/api/project/open", { path: root })).status).toBe(500);
    expect((await post("/api/project/open", { path: "x.reelseasy" })).status).toBe(400);
    expect((await post("/api/project/open", { path: join(root, "gone.reelseasy") })).status).toBe(400);
  });

  test("state lists reels and only video files from the inbox", async () => {
    const state = (await (await call("/api/state")).json()) as { reels: { slug: string }[]; inbox: string[] };
    expect(state.reels.map((r) => r.slug)).toEqual(["demo"]);
    expect(state.inbox).toEqual(["IMG_1.MOV"]);
  });

  test("a request from another website is refused", async () => {
    const res = await post("/api/open", { slug: "demo" }, {});
    expect(res.status).toBe(403);
  });

  test("a bad reel name is refused before anything runs", async () => {
    const res = await post("/api/open", { slug: "../../etc" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("reel");
  });

  test("a clip that does not exist is reported, not crashed on", async () => {
    const res = await post("/api/ingest", { file: "missing.mov" });
    expect(res.status).toBe(400);
  });

  test("adding a clip to a reel checks the reel, the file and its type first", async () => {
    expect((await post("/api/import", { slug: "nope", file: "IMG_1.MOV" })).status).toBe(400);
    expect((await post("/api/import", { slug: "demo", file: "missing.mov" })).status).toBe(400);
    const res = await post("/api/import", { slug: "demo", file: "notes.txt" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("not a video");
    expect((await post("/api/import", { slug: "demo", file: "IMG_1.MOV" }, {})).status).toBe(403);
  });

  test("the timeline skin is served as a stylesheet and a script", async () => {
    const css = await call("/skin.css");
    expect(css.headers.get("Content-Type")).toContain("text/css");
    expect(await css.text()).toContain("--color-bg-0");
    expect(await (await call("/preview.js")).text()).toContain("playbackRate");
    const js = await call("/skin.js");
    expect(js.headers.get("Content-Type")).toContain("javascript");
    expect(await js.text()).toContain("MutationObserver");
  });

  test("a reel with no video yet has no picture, and a bad name is not looked up", async () => {
    expect((await call("/thumb/demo.jpg")).status).toBe(404);
    expect((await call("/thumb/..%2F..%2Fsecret.jpg")).status).toBe(404);
  });

  test("the first page offers Connect AI until the user picks one", async () => {
    expect(await (await call("/")).text()).toContain("Connect AI");
    expect((await post("/api/assistant", { choice: "claude" }, {})).status).toBe(403);
    expect((await post("/api/assistant", { choice: "siri" })).status).toBe(400);
    expect(await (await call("/")).text()).toContain("Connect AI");
  });

  test("choosing an assistant remembers it and starts it in the reel folder", async () => {
    const res = await post("/api/assistant", { choice: "claude" });
    expect(await res.json()).toMatchObject({ ok: true, name: "Claude Code", installed: true });
    expect(launched).toHaveLength(1);
    expect(launched[0]!.endsWith(".command")).toBe(true);
    expect(await Bun.file(launched[0]!).text()).toContain("exec claude");
    const page = await (await call("/")).text();
    expect(page).not.toContain("data-setup");
    expect(page).toContain("Claude connected");
    const codex = (await (await post("/api/assistant", { choice: "codex" })).json()) as { installed: boolean; install: string };
    expect(codex.installed).toBe(false);
    expect(codex.install).toMatch(/^https:/);
  });

  test("saying no is remembered too, and the question can be brought back", async () => {
    await post("/api/assistant", { choice: "none" });
    expect(await (await call("/")).text()).toContain("Connect AI");
    expect(launched).toHaveLength(2);
    await post("/api/assistant", { choice: "reset" });
    expect(await (await call("/")).text()).toContain("Connect AI");
  });

  test("unknown paths are 404", async () => {
    expect((await call("/nope")).status).toBe(404);
  });
});

describe("the first launch", () => {
  let root: string;
  let now = 0;
  const launched: string[] = [];
  let app: ReturnType<typeof createApp>;
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = { "X-Reel-Editor": "1" }) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers });
  const page = async (path = "/") => (await call(path)).text();
  const start = (extra = {}) => createApp({ root, projects: join(root, "Movies"), launch: (path) => launched.push(path), findTool: () => undefined, findClaudeApp: () => undefined, ...extra });

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "reel-first-"));
    mkdirSync(join(root, "inbox"), { recursive: true });
    launched.length = 0;
    now = 0;
    app = start();
  });
  afterEach(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("says whether Claude is on this Mac and signed in, and starts its sign-in", async () => {
    const claude = async () => (await (await call("/api/claude")).json()) as Record<string, unknown>;
    expect(await claude()).toEqual({ installed: false, signedIn: null, via: null });

    let logins = 0;
    let signedIn = false;
    app.close();
    app = start({ findTool: (c: string) => (c === "claude" ? "/fake/bin/claude" : undefined), claudeAccount: () => ({ status: async () => ({ signedIn }), login: () => void logins++ }) });
    expect(await claude()).toEqual({ installed: true, signedIn: false, via: "cli" });
    expect((await post("/api/claude/login", {}, {})).status).toBe(403);
    expect((await post("/api/claude/login")).status).toBe(200);
    expect(logins).toBe(1);
    signedIn = true;
    expect(await claude()).toEqual({ installed: true, signedIn: true, via: "cli" });

    app.close();
    app = start({ findClaudeApp: () => "/Applications/Claude.app" });
    expect(await claude()).toEqual({ installed: true, signedIn: null, via: "app" });
    expect((await post("/api/claude/login")).status).toBe(409);
  });

  test("shows the welcome until it is finished or skipped, and Help can bring it back", async () => {
    expect(await page()).toContain('data-step="welcome"');
    expect((await post("/api/welcome", {}, {})).status).toBe(403);
    expect((await post("/api/welcome")).status).toBe(200);
    expect(await page()).not.toContain('data-step="welcome"');
    expect(await page("/?welcome")).toContain('data-step="welcome"');
  });

  test("the start screen behind the welcome card is always the start screen", async () => {
    await Bun.write(join(root, ".reelseasy.json"), "{}");
    expect(await page()).toContain('data-step="welcome"');
    expect(await page()).toContain('src="/?start"');
    expect(await page("/?start")).not.toContain('data-step="welcome"');
    expect(await page("/?start&welcome")).not.toContain('data-step="welcome"');
  });

  test("someone who answered the AI question in an earlier version is not welcomed again", async () => {
    await Bun.write(join(root, ".reelseasy.json"), '{"asked":true,"assistant":"claude"}');
    expect(await page()).not.toContain('data-step="welcome"');
  });

  test("someone with reels goes to them, with Connect AI in the header", async () => {
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    await Bun.write(join(root, "reels", "demo", "edit.json"), "{}");
    expect(await page()).not.toContain('data-step="welcome"');
    expect(await page()).toContain("Connect AI");
  });

  test("choosing an assistant in the welcome only remembers it: Terminal stays closed", async () => {
    expect((await post("/api/assistant", { choice: "codex", open: false })).status).toBe(200);
    expect(launched).toHaveLength(0);
    await post("/api/welcome");
    // Codex isn't on this pretend Mac, so the header offers to reconnect it.
    expect(await page()).toContain("Reconnect Codex");
  });

  test("the start screen can tell when its list is out of date, and when the server was restarted", async () => {
    const stamp = async () => (await (await app.handle(new Request("http://127.0.0.1:4310/api/changes"))).json()) as { server: string; list: string };
    const before = await stamp();
    expect(await stamp()).toEqual(before);
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    await Bun.write(join(root, "reels", "demo", "edit.json"), "{}");
    const after = await stamp();
    expect(after.list).not.toBe(before.list);
    expect(after.server).toBe(before.server);
    app.close();
    app = start();
    expect((await stamp()).server).not.toBe(before.server);
    await post("/api/welcome", {});
    const html = await page();
    expect(html).toContain('"/api/changes"');
    expect(html).toContain(JSON.stringify(await stamp()));
  });

  test("the Claude app is used when it is there, on the newest reel, and Terminal is not opened", async () => {
    app.close();
    app = start({ findClaudeApp: () => "/Applications/Claude.app", findTool: () => "/fake/bin/claude" });
    expect(await page()).toMatch(/data-tool="claude"[\s\S]*?On this Mac/);
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    await Bun.write(join(root, "reels", "demo", "edit.json"), "{}");
    await page();
    expect(await (await post("/api/assistant", { choice: "claude" })).json()).toMatchObject({ installed: true, where: "app" });
    expect(launched).toHaveLength(1);
    const link = new URL(launched[0]!);
    expect(link.searchParams.get("folder")).toBe(root);
    expect(link.searchParams.get("q")).toContain("demo");
  });

  test("with neither the app nor the tool, the page to get it opens instead of a Terminal window", async () => {
    expect(await (await post("/api/assistant", { choice: "claude" })).json()).toMatchObject({ installed: false, where: "web" });
    expect(launched).toEqual(["https://claude.com/download"]);
  });

  test("asking for the AI question again does not bring the whole welcome back", async () => {
    await post("/api/welcome");
    await post("/api/assistant", { choice: "reset" });
    expect(await page()).not.toContain('data-step="welcome"');
    expect(await page()).toContain("Connect AI");
  });

  test("with nothing to download the step is left out and the request says so", async () => {
    expect(await page()).not.toContain('<section data-step="download"');
    expect((await call("/api/download")).status).toBe(404);
    expect((await post("/api/download")).status).toBe(404);
  });

  test("a download is started from the page, reported, and waited for before a reel is made", async () => {
    app.close();
    app = start({ downloads: pretendDownloads({ seconds: 10, now: () => now }) });
    expect(await page()).toContain('<section data-step="download"');
    expect((await post("/api/download", {}, {})).status).toBe(403);
    expect(await (await call("/api/download")).json()).toMatchObject({ state: "idle" });
    expect(await (await post("/api/download")).json()).toMatchObject({ state: "downloading" });
    await Bun.write(join(root, "inbox", "a.mov"), "x");
    const early = await post("/api/ingest", { file: "a.mov" });
    expect(early.status).toBe(409);
    expect(((await early.json()) as { error: string }).error).toContain("download");
    now = 10_000;
    expect(await (await call("/api/download")).json()).toMatchObject({ state: "done" });
  });

  test("A3: Open Storage Settings opens the Storage page of System Settings", async () => {
    expect((await post("/api/storage", {}, {})).status).toBe(403);
    expect((await post("/api/storage")).status).toBe(200);
    expect(launched).toEqual(["x-apple.systempreferences:com.apple.settings.Storage"]);
  });

  test("a download can be cancelled from the page", async () => {
    expect((await post("/api/download/cancel")).status).toBe(404);
    app.close();
    now = 0;
    app = start({ downloads: pretendDownloads({ seconds: 10, now: () => now }) });
    await post("/api/download");
    now = 3000;
    expect((await post("/api/download/cancel", {}, {})).status).toBe(403);
    expect(await (await post("/api/download/cancel")).json()).toMatchObject({ state: "idle" });
  });
});

describe("V: a video picked or dropped on the last welcome step", () => {
  let root: string;
  let app: ReturnType<typeof createApp>;
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = { "X-Reel-Editor": "1" }) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers });
  const check = async (file: string) => (await (await post("/api/clip/check", { file })).json()) as Record<string, unknown>;
  const start = (extra = {}) => createApp({ root, projects: join(root, "Movies"), launch: () => {}, findTool: () => undefined, findClaudeApp: () => undefined, ...extra });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "reel-clip-"));
    app = start();
  });
  afterEach(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("a dropped file is kept under .reelseasy, by its own name, only from the app's page", async () => {
    const send = (headers: Record<string, string>) => call("/api/clip/upload", { method: "POST", body: "video bytes", headers });
    expect((await send({ "X-Name": "a.mov" })).status).toBe(403);
    const { file } = (await (await send({ "X-Reel-Editor": "1", "X-Name": encodeURIComponent("../My clip.mov") })).json()) as { file: string };
    expect(file.startsWith(join(root, ".reelseasy", "uploads"))).toBe(true);
    expect(file.endsWith("/My clip.mov")).toBe(true);
    expect(await Bun.file(file).text()).toBe("video bytes");
    // One that cannot be used is not kept, and none are left from last time.
    expect(await (await post("/api/clip/check", { file })).json()).toMatchObject({ problem: "format" });
    expect(existsSync(file)).toBe(false);
    const { file: other } = (await (await send({ "X-Reel-Editor": "1", "X-Name": "b.mov" })).json()) as { file: string };
    app.close();
    app = start();
    expect(existsSync(other)).toBe(false);
  });

  test("V2, V4, V7: says what is wrong with a video, or that it is fine", async () => {
    const file = join(root, "a.mov");
    await Bun.write(file, "x");
    await Bun.write(join(root, "notes.txt"), "x");
    expect(await check(join(root, "notes.txt"))).toEqual({ problem: "format", formats: "MOV, MP4, M4V" });
    for (const [probe, answer] of [
      [async () => { throw new Error("unreadable"); }, { problem: "format", formats: "MOV, MP4, M4V" }],
      [async () => ({ video: { width: 1080, height: 1920 } }), { problem: "sound" }],
      [async () => ({ video: { width: 1920, height: 1080 }, audio: {} }), { problem: "wide" }],
      [async () => ({ video: { width: 1080, height: 1920 }, audio: {} }), { ok: true }],
    ] as const) {
      app.close();
      app = start({ probeClip: probe });
      expect(await check(file)).toEqual(answer);
    }
    expect((await post("/api/clip/check", { file: "a.mov" })).status).toBe(400);
    expect((await post("/api/clip/check", { file: join(root, "gone.mov") })).status).toBe(400);
  });

  test("V9: a video still in iCloud is fetched, with how far it got, and Try again asks again", async () => {
    let t = 0;
    const file = join(root, "a.mov");
    await Bun.write(file, "x");
    app.close();
    app = start({ ...pretendClip("icloud-offline", () => t), probeClip: async () => ({ video: { width: 1080, height: 1920 }, audio: {} }) });
    expect(await check(file)).toEqual({ problem: "icloud", percent: 0 });
    t = 3000;
    expect(await check(file)).toEqual({ problem: "icloud", percent: 30 });
    t = 9000;
    expect(await check(file)).toEqual({ problem: "icloud-offline", percent: 30 });
    expect((await post("/api/clip/retry", { file })).status).toBe(200);
    t = 20_000;
    await check(file);
    t = 29_000;
    expect(await check(file)).toEqual({ ok: true });
  });
});

describe("D: the first reel, made inside the welcome card", () => {
  let root: string;
  let app: ReturnType<typeof createApp>;
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown = {}, headers: Record<string, string> = { "X-Reel-Editor": "1" }) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers });
  const job = async (id: string) => (await (await call(`/api/reel/job?id=${id}`)).json()) as Record<string, unknown>;
  type Ingest = NonNullable<Parameters<typeof createApp>[0]>["ingest"];
  let finish: (words: number) => void;
  let failWith: (error: Error) => void;
  let stage: (s: "pauses" | "words" | "copy" | "layout") => void;
  let progress: (s: "pauses" | "words" | "copy" | "layout", fraction: number) => void;
  let given: Parameters<NonNullable<Ingest>>[1];
  const ingest: Ingest = (_clip, opts) =>
    new Promise((resolve, reject) => {
      given = opts;
      stage = (s) => (opts!.stage!(s), opts!.progress!(s, 0, 30));
      progress = (s, fraction) => opts!.progress!(s, fraction, 30);
      opts!.signal?.addEventListener("abort", () => reject(new Error("aborted")));
      finish = (words) => {
        if (opts!.signal?.aborted) return;
        mkdirSync(join(root, "reels", opts!.name!), { recursive: true });
        writeFileSync(join(root, "reels", opts!.name!, "edit.json"), "{}");
        resolve({ slug: opts!.name!, words });
      };
      failWith = reject;
    });
  const logged: string[] = [];
  let clip: string;
  beforeEach(async () => {
    root = mkdtempSync(join(tmpdir(), "reel-make-"));
    clip = join(root, "My clip.mov");
    await Bun.write(clip, "x");
    logged.length = 0;
    app = createApp({ root, projects: join(root, "Movies"), launch: () => {}, findTool: () => undefined, findClaudeApp: () => undefined, ingest, apply: async () => {}, log: (l) => logged.push(l) });
  });
  afterEach(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("D1: says which step it is on and about how far it got, only from the app's page", async () => {
    expect((await post("/api/reel/start", { file: clip }, {})).status).toBe(403);
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    expect(await job(id)).toMatchObject({ state: "running", step: "pauses", percent: 0 });
    stage("words");
    expect(await job(id)).toMatchObject({ state: "running", step: "captions" });
    stage("layout");
    const late = await job(id);
    expect(late.percent).toBeGreaterThan(50);
    expect(late.percent).toBeLessThan(100);
  });

  test("V5: a video where nobody talks gives no reel, and says why", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    finish(0);
    await Bun.sleep(5);
    expect(await job(id)).toMatchObject({ state: "failed", problem: "nospeech" });
    expect(existsSync(join(root, "reels", "my-clip"))).toBe(false);
  });

  test("D2: a cut that fails says so; the error goes to the log, never to the page", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    failWith(new Error("ffmpeg exited with 234"));
    await Bun.sleep(5);
    const view = await job(id);
    expect(view).toMatchObject({ state: "failed", problem: "failed" });
    expect(JSON.stringify(view)).not.toContain("ffmpeg");
    expect(logged.join("\n")).toContain("ffmpeg exited with 234");
    expect(await Bun.file(clip).text()).toBe("x");
  });

  test("Cancel: back at once; the reel made meanwhile is thrown away, the video is left as it was", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    expect(await (await post("/api/reel/cancel", { job: id })).json()).toMatchObject({ state: "cancelled" });
    finish(12);
    await Bun.sleep(5);
    expect(await job(id)).toMatchObject({ state: "cancelled" });
    expect(existsSync(join(root, "reels", "my-clip"))).toBe(false);
    expect(await Bun.file(clip).text()).toBe("x");
  });

  test("Making your reel: the step and a real percentage, in the pipeline's order", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    expect(id.length).toBeGreaterThan(20);
    expect(given?.needSpeech).toBe(true);
    stage("words");
    expect(await job(id)).toMatchObject({ stage: "captions", percent: 0 });
    progress("words", 0.5);
    const half = (await job(id)).percent as number;
    expect(half).toBeGreaterThan(0);
    stage("copy");
    expect((await job(id)).stage).toBe("pauses");
    progress("copy", 0.5);
    progress("words", 1);
    const later = (await job(id)).percent as number;
    expect(later).toBeGreaterThan(half);
    expect((await job(id)).percent).toBe(later);
    stage("layout");
    finish(12);
    await Bun.sleep(5);
    // 100% only when the editor is on screen.
    expect(await job(id)).toMatchObject({ state: "done", percent: 99, stage: "opening", slug: "my-clip" });
  });

  test("no speech is found as soon as the captions are done", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    failWith(new NoSpeechError());
    await Bun.sleep(5);
    expect(await job(id)).toMatchObject({ state: "failed", problem: "nospeech" });
  });

  test("Cancel stops the work at once, not at the end of the step", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    mkdirSync(join(root, "reels", "my-clip"), { recursive: true });
    await post("/api/reel/cancel", { job: id });
    expect(given?.signal?.aborted).toBe(true);
    expect(existsSync(join(root, "reels", "my-clip"))).toBe(false);
  });

  test("Cancel on the last moment throws away the reel that was just made: no working copy, no file, not in the list", async () => {
    const { job: id } = (await (await post("/api/reel/start", { file: clip })).json()) as { job: string };
    finish(12);
    await Bun.sleep(5);
    expect(listProjects(root).map((p) => p.slug)).toContain("my-clip");
    const file = projectOf(root, "my-clip", join(root, "Movies")).path;
    // The cover over the editor cancels by going back to the start screen.
    expect((await call(`/?cancel=${id}`)).status).toBe(200);
    expect(existsSync(join(root, "reels", "my-clip"))).toBe(false);
    expect(existsSync(file)).toBe(false);
    expect(listProjects(root).map((p) => p.slug)).not.toContain("my-clip");
    expect(await Bun.file(clip).text()).toBe("x");
  });

  test("the start screen ignores a cancel for a job it doesn't know", async () => {
    expect((await call("/?cancel=nope")).status).toBe(200);
  });

  test("the screen and the cover over the editor are served", async () => {
    const page = await call(`/making?file=${encodeURIComponent(clip)}`);
    expect(page.headers.get("Content-Type")).toContain("text/html");
    expect(await page.text()).toContain("Making your reel");
    const wait = await call("/wait.js");
    expect(wait.headers.get("Content-Type")).toContain("javascript");
    expect(await wait.text()).toContain("http://127.0.0.1:4310");
  });

  test("an unknown job, or a missing video, is refused", async () => {
    expect((await call("/api/reel/job?id=nope")).status).toBe(404);
    expect((await post("/api/reel/start", { file: join(root, "gone.mov") })).status).toBe(400);
    expect((await post("/api/reel/start", { file: "relative.mov" })).status).toBe(400);
  });
});

describe("D3: the note in the editor after the first cut", () => {
  test("with no pauses it says the captions are ready, word for word", () => {
    expect(firstCutNote({ pauses: 0, retakes: 0, saved: 0 })).toBe("No pauses found. Your captions are ready.");
  });
});

describe("B: connecting an AI on the welcome card", () => {
  let root: string;
  let app: ReturnType<typeof createApp>;
  let tools: Record<string, string | undefined> = {};
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const start = (extra = {}) => createApp({ root, projects: join(root, "Movies"), launch: () => {}, findTool: (c: string) => tools[c], findClaudeApp: () => undefined, ...extra });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "reel-ai-"));
    tools = {};
    app = start();
  });
  afterEach(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("B5: Check again asks which tools are on this Mac, without loading the page again", async () => {
    expect(await (await call("/api/tools")).json()).toEqual({ claude: false, codex: false });
    tools = { codex: "/fake/bin/codex" };
    expect(await (await call("/api/tools")).json()).toEqual({ claude: false, codex: true });
  });

  test("B1: with both, the one used last is picked; without that, the first in the list", async () => {
    tools = { claude: "/fake/bin/claude", codex: "/fake/bin/codex" };
    const pressed = async () => /data-tool="(\w+)" aria-pressed="true"/.exec(await (await call("/?welcome")).text())?.[1];
    expect(await pressed()).toBe("claude");
    await Bun.write(join(root, ".reelseasy.json"), JSON.stringify({ assistant: "codex", asked: true }));
    expect(await pressed()).toBe("codex");
  });

  test("B3: a sign-in that cannot be opened is refused, and the reason goes to the log", async () => {
    const logged: string[] = [];
    tools = { claude: "/fake/bin/claude" };
    app.close();
    app = start({ claudeAccount: () => pretendAccount({ fail: "no-login" }), log: (l: string) => logged.push(l) });
    const res = await call("/api/claude/login", { method: "POST", body: "{}", headers: { "X-Reel-Editor": "1" } });
    expect(res.status).toBe(409);
    expect(logged.join("\n")).toContain("could not be opened");
  });
});

describe("E: opening the app again", () => {
  let root: string;
  let now = 0;
  let app: ReturnType<typeof createApp>;
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown = {}) => call(path, { method: "POST", body: JSON.stringify(body), headers: { "X-Reel-Editor": "1" } });
  const page = async (path = "/") => (await call(path)).text();
  const opensAt = async (path = "/") => /const resume = "(\w*)"/.exec(await page(path))?.[1];
  const start = (extra = {}) => createApp({ root, projects: join(root, "Movies"), launch: () => {}, findTool: () => undefined, findClaudeApp: () => undefined, ...extra });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "reel-again-"));
    now = 0;
    app = start();
  });
  afterEach(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("closed on C1 opens C1; closed on C3 or C4 opens C4", async () => {
    expect(await opensAt()).toBe("");
    expect((await post("/api/welcome/step", { step: "ai" })).status).toBe(200);
    app.close();
    app = start();
    expect(await opensAt()).toBe("ai");
    // Help > Welcome always starts at the beginning.
    expect(await opensAt("/?welcome")).toBe("");
    expect((await post("/api/welcome/step", { step: "elsewhere" })).status).toBe(400);
  });

  test("a finished download means C3 was reached: it opens on C4", async () => {
    app.close();
    const downloads = pretendDownloads({ seconds: 10, now: () => now });
    app = start({ downloads });
    expect(await opensAt()).toBe("");
    downloads.start();
    now = 10_000;
    expect(await opensAt()).toBe("ai");
  });

  test("closed on C5 or after Skip: the start screen", async () => {
    await post("/api/assistant", { choice: "none" });
    expect(await page()).not.toContain('data-step="welcome"');
    await post("/api/welcome");
    expect(await page()).not.toContain('data-step="welcome"');
  });

  test("E1: the speech model missing, as a card over the start screen, word for word", async () => {
    app.close();
    app = start({ downloads: pretendDownloads({ seconds: 10, now: () => now }) });
    const html = await page("/?missing-model");
    expect(html).toContain('<iframe class="behind" src="/?start"');
    expect(html).toContain("The speech model is missing");
    expect(html).toContain("ReelsEasy needs it to cut and caption your videos.");
    expect(html).toMatch(/<button class="primary" data-download>Download speech model<\/button>/);
    expect(html).toMatch(/<button class="quiet" data-later>Not now<\/button>/);
    expect(html).toContain("data-warn");
  });
});

describe("the editor's address", () => {
  test("carries the reel's name for the cover while it loads, and keeps the reel in the part the editor reads", () => {
    const url = editorUrl("http://localhost:4311", "my-clip", "My clip & more");
    expect(url).toBe("http://localhost:4311/?name=My%20clip%20%26%20more#project/my-clip");
    expect(new URL(url).hash).toBe("#project/my-clip");
  });
});

describe("the start screen: one blue button, everything else quiet", () => {
  const tools = { claude: true, codex: true };
  const reel = { slug: "a", name: "Morning talk", path: "/p/a.reelseasy", built: true, rendered: false, modified: 1, seconds: 20, pieces: 4 };
  /** The page outside the reel cards. */
  const outside = (html: string) => html.replace(/<ul class="reels">[\s\S]*?<\/ul>/, "").replace(/<script>[\s\S]*<\/script>/, "").replace(/<style>[\s\S]*?<\/style>/, "");
  const blue = (html: string) => (outside(html).match(/<button[^>]*class="primary"/g) ?? []).length;
  const header = (html: string) => html.slice(html.indexOf('<header class="bar">'), html.indexOf("</header>"));

  test("gone from the start screen: Open…, Change, Set up AI editing, Ask and the small text", () => {
    for (const page of [
      launcherHtml([reel], { asked: true, assistant: "claude", tools }),
      launcherHtml([reel], { asked: true, assistant: "none", tools }),
      launcherHtml([], { asked: false, tools }),
    ]) {
      expect(page).not.toContain("Open…");
      expect(page).not.toContain(">Change<");
      expect(page).not.toContain("Set up AI editing");
      expect(page).not.toContain("No account, no upload");
      expect(page).not.toContain("data-assistant=");
    }
  });

  test("S1: reels, no AI: Connect AI in quiet text, New reel the only blue button", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "none", tools });
    expect(header(page)).toMatch(/<button class="quiet" data-connect-ai>Connect AI<\/button>/);
    expect(page).toMatch(/<h1>Recent reels[\s\S]*?<button class="primary" data-file="new">New reel<\/button>/);
    expect(blue(page)).toBe(1);
    expect(header(launcherHtml([reel], { asked: false, tools }))).toContain("Connect AI");
  });

  test("S2: reels, AI connected: one grey status button, a green check, Claude connected and an arrow; no Ask", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "claude", tools });
    const top = header(page);
    expect(top).toMatch(/<button class="status" data-more aria-haspopup="menu" aria-expanded="false"><svg class="check"[^>]*>[\s\S]*?<\/svg>Claude connected<svg class="arrow"/);
    expect(page).not.toContain("Ask Claude");
    expect(top).not.toContain("primary");
    expect(blue(page)).toBe(1);
    const codex = header(launcherHtml([reel], { asked: true, assistant: "codex", tools }));
    expect(codex).toContain("Codex connected");
    expect(codex).not.toContain("Ask Codex");
  });

  test("S2's menu: Change AI and Disconnect, nothing else", () => {
    const top = header(launcherHtml([reel], { asked: true, assistant: "claude", tools }));
    expect(top).toMatch(/role="menu"[^>]*hidden/);
    const menu = top.slice(top.indexOf('role="menu"'));
    expect(menu.match(/role="menuitem"/g)).toHaveLength(2);
    expect(menu).toMatch(/<button role="menuitem" data-change-ai>Change AI<\/button>\s*<button role="menuitem" data-disconnect>Disconnect<\/button>/);
    expect(menu).not.toContain("separator");
  });

  test("the status button's look: the existing grey outlined button, a green check, a light grey arrow", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "claude", tools });
    expect(page).toContain(".status .check { color: #8fe6b8; }");
    expect(page).toContain(".status .arrow { color: var(--muted); }");
  });

  test("S3: the AI stopped working: Reconnect Claude, in grey", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "claude", tools, broken: true });
    expect(header(page)).toMatch(/<button class="quiet" data-reconnect>Reconnect Claude<\/button>/);
    expect(header(page)).not.toContain("connected");
    expect(blue(page)).toBe(1);
    expect(header(launcherHtml([reel], { asked: true, assistant: "codex", tools, broken: true }))).toContain("Reconnect Codex");
  });

  test("S4: no reels, no AI: an outlined drop area with a film icon, Drop a video to start, Choose a video in blue", () => {
    const page = launcherHtml([], { asked: true, assistant: "none", tools });
    expect(page).toMatch(/<div class="empty drop">\s*<svg class="film"[\s\S]*?<h2>Drop a video to start<\/h2>/);
    expect(page).toContain("ReelsEasy cuts the pauses and writes the captions");
    expect(page).toMatch(/<button class="primary" data-file="new">Choose a video<\/button>/);
    expect(page).not.toContain("Recent reels");
    expect(page).not.toContain(">New reel<");
    expect(header(page)).toContain("Connect AI");
    expect(blue(page)).toBe(1);
  });

  test("S5: no reels, AI connected: the same status button and menu", () => {
    const page = launcherHtml([], { asked: true, assistant: "claude", tools });
    const top = header(page);
    expect(top).toMatch(/data-more aria-haspopup="menu"[^>]*>[\s\S]*?Claude connected/);
    expect(top).toContain("Change AI");
    expect(top).toContain("Disconnect");
    expect(blue(page)).toBe(1);
  });

  test("before the speech model is there, Download is the only blue button", () => {
    const downloading = { state: "idle" as const, items: [{ name: "speech", bytes: 100, received: 0 }] };
    for (const reels of [[reel], []]) {
      const page = launcherHtml(reels, { asked: true, assistant: "none", tools }, downloading as never);
      expect(page).toContain("data-download");
      expect(page).not.toContain('data-file="new"');
      expect(blue(page)).toBe(1);
    }
  });

  test("keyboard: the menu opens on the arrow, moves with the arrow keys, closes on Escape or a click outside", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "claude", tools });
    for (const key of ['"Escape"', '"ArrowDown"', '"ArrowUp"']) expect(page).toContain(key);
    expect(page).toContain("aria-expanded");
  });

  test("a video dropped anywhere starts a new reel, through the same checks as the welcome", () => {
    const page = launcherHtml([reel], { asked: true, assistant: "none", tools });
    expect(page).toContain('"drop"');
    expect(page).toContain("/api/clip/upload");
    expect(page).toContain("/api/clip/check");
    expect(page).toContain("/making?file=");
  });
});

describe("the AI on the start screen", () => {
  let root: string;
  const call = (app: ReturnType<typeof createApp>, path: string, body?: unknown) =>
    app.handle(new Request(`http://127.0.0.1:4310${path}`, body === undefined ? undefined : { method: "POST", body: JSON.stringify(body), headers: { "X-Reel-Editor": "1" } }));
  const start = (extra: NonNullable<Parameters<typeof createApp>[0]> = {}) =>
    createApp({ root, projects: join(root, "Movies"), launch: () => {}, findTool: (c) => (c === "claude" ? "/bin/claude" : undefined), findClaudeApp: () => undefined, ...extra });
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), "reel-start-"));
    writeFileSync(join(root, ".reelseasy.json"), JSON.stringify({ welcomed: true, asked: true, assistant: "claude" }));
    // One reel, so the header has something to ask about.
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    writeFileSync(join(root, "reels", "demo", "edit.json"), "{}");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("Disconnect forgets the choice at once, and never signs anyone out", async () => {
    let signedOut = false;
    const app = start({ claudeAccount: () => ({ status: async () => ({ signedIn: true }), login: () => {}, logout: () => void (signedOut = true) }) as never });
    expect(await (await call(app, "/")).text()).toContain("Claude connected");
    expect((await call(app, "/api/assistant", { choice: "disconnect" })).status).toBe(200);
    const page = await (await call(app, "/")).text();
    expect(page).toContain("Connect AI");
    expect(page).not.toContain("Claude connected");
    expect(signedOut).toBe(false);
    app.close();
  });

  test("Claude Code signed out shows Reconnect; Reconnect says whether it works again", async () => {
    let signedIn = false;
    const app = start({ claudeAccount: () => ({ status: async () => ({ signedIn }), login: () => {} }) });
    expect(await (await call(app, "/")).text()).toContain("Reconnect Claude");
    expect(await (await call(app, "/api/ai/reconnect", {})).json()).toEqual({ ok: false });
    signedIn = true;
    expect(await (await call(app, "/api/ai/reconnect", {})).json()).toEqual({ ok: true });
    expect(await (await call(app, "/")).text()).toContain("Claude connected");
    app.close();
  });

  test("with the Claude app it can't be seen to break; Codex breaks only when it's gone", async () => {
    const withApp = start({ findClaudeApp: () => "/Applications/Claude.app", claudeAccount: () => ({ status: async () => ({ signedIn: false }), login: () => {} }) });
    const page = await (await call(withApp, "/")).text();
    expect(page).toContain("Claude connected");
    expect(page).not.toContain("Reconnect");
    withApp.close();
    writeFileSync(join(root, ".reelseasy.json"), JSON.stringify({ welcomed: true, asked: true, assistant: "codex" }));
    const gone = start({ findTool: () => undefined });
    expect(await (await call(gone, "/")).text()).toContain("Reconnect Codex");
    gone.close();
  });

  test("a sign-in check that never answers doesn't hold up the start screen", async () => {
    const app = start({ claudeAccount: () => ({ status: () => new Promise(() => {}), login: () => {} }) });
    const began = Date.now();
    expect((await call(app, "/")).status).toBe(200);
    expect(Date.now() - began).toBeLessThan(4000);
    app.close();
  }, 8000);
});

test("the start screen's drop only takes names that end in .mov, .mp4 or .m4v", () => {
  const page = launcherHtml([], { asked: true, assistant: "none", tools: { claude: false, codex: false } });
  const pattern = page.match(/const isVideo = \(name\) => \/(.+)\/i\.test/)![1]!;
  const isVideo = (name: string) => new RegExp(pattern, "i").test(name);
  expect(isVideo("Talk.MOV")).toBe(true);
  expect(isVideo("clip.m4v")).toBe(true);
  expect(isVideo("notes-mov")).toBe(false);
});

describe("the AI from the editor", () => {
  let root: string;
  const launched: string[] = [];
  const call = (app: ReturnType<typeof createApp>, path: string, body?: unknown, headers: Record<string, string> = {}) =>
    app.handle(new Request(`http://127.0.0.1:4310${path}`, body === undefined ? { headers } : { method: "POST", body: JSON.stringify(body), headers: { "X-Reel-Editor": "1", ...headers } }));
  const start = (extra: NonNullable<Parameters<typeof createApp>[0]> = {}) =>
    createApp({ root, projects: join(root, "Movies"), launch: (p) => launched.push(p), findTool: (c) => (c === "claude" ? "/bin/claude" : undefined), findClaudeApp: () => "/Applications/Claude.app", ...extra });
  beforeEach(() => {
    launched.length = 0;
    root = mkdtempSync(join(tmpdir(), "reel-editor-ai-"));
    writeFileSync(join(root, ".reelseasy.json"), JSON.stringify({ welcomed: true, asked: true, assistant: "claude" }));
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    writeFileSync(join(root, "reels", "demo", "edit.json"), "{}");
  });
  afterEach(() => rmSync(root, { recursive: true, force: true }));

  test("/api/ai says which AI is connected, and nothing once it is disconnected", async () => {
    const app = start();
    expect(await (await call(app, "/api/ai")).json()).toEqual({ assistant: "claude", name: "Claude", broken: false });
    await call(app, "/api/assistant", { choice: "disconnect" });
    expect(await (await call(app, "/api/ai")).json()).toEqual({ assistant: null, name: null, broken: false });
    app.close();
  });

  test("Ask opens Claude on this reel, by its current name, with the message not sent", async () => {
    const app = start();
    await call(app, "/");
    const r = (await (await call(app, "/api/ai/ask", { slug: "demo" })).json()) as { where: string; text: string };
    expect(r).toMatchObject({ where: "app", text: "In my reel demo," });
    expect(new URL(launched[0]!).searchParams.get("q")).toBe("In my reel demo, ");
    app.close();
  });

  test("without the Claude app, or with Codex, Terminal opens and the editor is told what to type", async () => {
    const app = start({ findClaudeApp: () => undefined });
    const r = (await (await call(app, "/api/ai/ask", { slug: "demo" })).json()) as { where: string; name: string; text: string };
    expect(r).toMatchObject({ where: "terminal", name: "Claude Code", text: "In my reel demo," });
    expect(launched[0]!.endsWith(".command")).toBe(true);
    app.close();
  });

  test("with no AI connected, Ask is refused", async () => {
    writeFileSync(join(root, ".reelseasy.json"), JSON.stringify({ welcomed: true, asked: true, assistant: "none" }));
    const app = start();
    expect((await call(app, "/api/ai/ask", { slug: "demo" })).status).toBe(400);
    expect(launched).toHaveLength(0);
    app.close();
  });

  test("another website can't use it: only the app's own pages and its running editors", async () => {
    expect(allowedOrigin("http://localhost:4311", ["http://localhost:4311"])).toBe("http://localhost:4311");
    expect(allowedOrigin("https://example.com", ["http://localhost:4311"])).toBeUndefined();
    expect(allowedOrigin(null, ["http://localhost:4311"])).toBeUndefined();
    const app = start();
    const pre = await app.handle(new Request("http://127.0.0.1:4310/api/ai/ask", { method: "OPTIONS", headers: { Origin: "https://example.com" } }));
    expect(pre.headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect((await call(app, "/api/ai/ask", { slug: "demo" }, { Origin: "https://example.com" })).status).toBe(403);
    expect((await call(app, "/api/ai", undefined, { Origin: "https://example.com" })).headers.get("Access-Control-Allow-Origin")).toBeNull();
    expect(launched).toHaveLength(0);
    app.close();
  });

  test("Connect AI from a reel goes back to it; with no editor running, back to the start screen", async () => {
    const app = start();
    const page = await (await call(app, "/?welcome&connect&reel=demo")).text();
    expect(page).toContain('const back = "/"');
    app.close();
  });
});

describe("an export goes to Downloads", () => {
  let dir: string;
  let source: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), "reelseasy-downloads-"));
    source = join(dir, "render.mp4");
    writeFileSync(source, "the reel");
    mkdirSync(join(dir, "Downloads"));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  test("named after the reel, as the user sees it", () => {
    const saved = copyToDownloads(source, "Anna's talk 🎬", join(dir, "Downloads"));
    expect(saved).toBe(join(dir, "Downloads", "Anna's talk 🎬.mp4"));
    expect(readFileSync(saved, "utf8")).toBe("the reel");
  });

  test("never writes over a file of the user's: it takes the next free name, as Finder does", () => {
    writeFileSync(join(dir, "Downloads", "talk.mp4"), "someone else's");
    const saved = copyToDownloads(source, "talk", join(dir, "Downloads"));
    expect(saved).toBe(join(dir, "Downloads", "talk 2.mp4"));
    expect(readFileSync(join(dir, "Downloads", "talk.mp4"), "utf8")).toBe("someone else's");
  });

  test("exporting the same reel again replaces its own last export", () => {
    const first = copyToDownloads(source, "talk", join(dir, "Downloads"));
    writeFileSync(source, "the reel, changed");
    expect(copyToDownloads(source, "talk", join(dir, "Downloads"), first)).toBe(first);
    expect(readFileSync(first, "utf8")).toBe("the reel, changed");
  });

  test("a slash or a colon in the name cannot reach another folder", () => {
    expect(copyToDownloads(source, "a/b:c", join(dir, "Downloads"))).toBe(join(dir, "Downloads", "a-b-c.mp4"));
  });

  test("makes Downloads when it is missing", () => {
    rmSync(join(dir, "Downloads"), { recursive: true });
    expect(existsSync(copyToDownloads(source, "talk", join(dir, "Downloads")))).toBe(true);
  });
});
