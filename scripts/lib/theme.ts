/**
 * The look of ReelsEasy: one set of colours for our own screens, and a skin
 * that lays the same colours over the timeline editor (HyperFrames Studio).
 *
 * Studio keeps its colours in CSS variables, each a pair of light and dark
 * values. The skin forces the dark half and replaces the base variables; the
 * rest of Studio's variables are derived from those, so they follow.
 */

export const BRAND = "ReelsEasy";

export const TOKENS = {
  bg: "#0a0e17",
  panel: "#101624",
  raised: "#172033",
  input: "#0d1320",
  line: "rgba(148, 163, 184, 0.14)",
  lineStrong: "rgba(148, 163, 184, 0.26)",
  ink: "#e8ecf4",
  muted: "#94a0b8",
  off: "#6f7b93",
  accent: "#4f8cff",
  accentHover: "#6ea1ff",
  onAccent: "#051022",
  danger: "#ff8a80",
  // The logo's own colours: used on the mark, never for controls.
  brandFrom: "#ff7a59",
  brandTo: "#f0339b",
} as const;

const kebab = (name: string) => name.replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`);

/** `:root` with every token as a CSS variable. */
export function tokensCss(): string {
  const vars = Object.entries(TOKENS)
    .map(([name, value]) => `--${kebab(name)}: ${value};`)
    .join(" ");
  return `:root { color-scheme: dark; ${vars} }`;
}

/** Buttons and menus, the same on every screen of ours. */
export function controlsCss(): string {
  return `button, select { font: inherit; font-weight: 600; height: 34px; padding: 0 14px; border-radius: 10px; border: 1px solid var(--line-strong); background: rgba(255, 255, 255, 0.05);
    color: var(--ink); cursor: pointer; transition: background 0.15s ease, border-color 0.15s ease, transform 0.08s ease; }
  button:hover, select:hover { background: rgba(255, 255, 255, 0.1); }
  button:active { transform: scale(0.97); }
  button.primary { background: var(--accent); border-color: var(--accent); color: var(--on-accent); }
  button.primary:hover { background: var(--accent-hover); border-color: var(--accent-hover); }
  button.quiet { border-color: transparent; background: transparent; color: var(--muted); padding: 0 8px; }
  button.quiet:hover { color: var(--ink); background: rgba(255, 255, 255, 0.06); }
  button:focus-visible, select:focus-visible, a:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }
  button:disabled, select:disabled { opacity: 0.5; cursor: default; }`;
}

/** Our colours on Studio's base variables. */
const STUDIO_VARS: Record<string, string> = {
  "--color-bg-0": TOKENS.bg,
  "--color-surface": TOKENS.panel,
  "--color-raised": TOKENS.raised,
  "--color-input": TOKENS.input,
  "--color-text-0": TOKENS.ink,
  "--color-text-2": "#c9d1e0",
  "--color-text-muted": TOKENS.muted,
  "--color-text-off": TOKENS.off,
  "--color-accent": TOKENS.accent,
  "--color-accent-hover": TOKENS.accentHover,
  "--color-accent-ink": "#8fb6ff",
  "--color-on-accent": TOKENS.onAccent,
  "--timeline-row-bg": "#0e1421",
  "--timeline-gutter-bg": "#0c111c",
};

/**
 * Timeline rows that are not clips: the camera (zooms), the stage and the veil
 * (transitions). They are hidden in place. The editor works out the row under
 * the mouse from fixed row heights, so closing the gap would misplace drags.
 */
const HELPER_ROWS = ["stage", "cam", "veil"]
  .flatMap((id) => [`[data-el-id="index.html#${id}"]`, `[role="rowheader"] [title="${id[0]!.toUpperCase()}${id.slice(1)}"]`])
  .map((inside) => `[data-timeline-row]:has(${inside})`)
  .join(", ");

/** The tabs on the left of Studio: files and code, for people who build videos in code. */
const CLOSED_PANELS = ["Compositions", "Assets", "Code", "Catalog"];

export function studioSkinCss(): string {
  const vars = Object.entries(STUDIO_VARS)
    .map(([name, value]) => `${name}: ${value} !important;`)
    .join(" ");
  return `html[data-theme], html { color-scheme: dark !important; ${vars} }
html, body { background: ${TOKENS.bg} !important; }
[data-reelseasy-hidden] { display: none !important; }
/* Our AI button in the top bar: a visible focus ring for the keyboard, like the rest of the app. */
[data-reelseasy-ai]:focus-visible { outline: 2px solid ${TOKENS.accent} !important; outline-offset: 2px; }
/* Studio's own loading screens ("Connecting to project…" with a blue dot, "Waiting for preview server…"): our cover (/wait.js) says it instead. */
[role="status"]:has(> .animate-pulse.rounded-full), [role="status"]:has(> .animate-spin.rounded-full) { visibility: hidden !important; }
${HELPER_ROWS} { visibility: hidden !important; }
[data-reelseasy-tidying] [role="menu"] { opacity: 0 !important; }
::selection { background: color-mix(in oklab, ${TOKENS.accent} 45%, transparent); }
*::-webkit-scrollbar { width: 10px; height: 10px; }
*::-webkit-scrollbar-thumb { background: ${TOKENS.lineStrong}; border-radius: 10px; border: 2px solid transparent; background-clip: content-box; }
*::-webkit-scrollbar-track, *::-webkit-scrollbar-corner { background: transparent; }
`;
}

/**
 * Buttons in Studio that belong to HeyGen's own product or would mislead:
 * its desktop app, its sharing service, and its Export, which renders the
 * empty working room after the last piece (our Export stops at the reel's end).
 */
const HIDDEN_BUTTONS = ["Install the desktop app", "Share", "Export"];

/** HeyGen's "describe a change to the agent" card: its agent, not ours. */
const HIDDEN_TEXT = "Describe a change to the agent";
/** Studio's own "Ask agent about this element" in the Design panel: asking goes through our AI button only. */
const HIDDEN_ROWS = [HIDDEN_TEXT, "Ask agent about this element"];

/** The AI button in the editor's top bar (see the brief): grey, never blue. */
const AI_BUTTON_CSS =
  "display:inline-flex;align-items:center;flex:none;margin-right:10px;height:28px;padding:0 12px;border-radius:7px;background:#1a2130;border:1px solid #414859;color:#e8ecf4;font:600 12.5px -apple-system,BlinkMacSystemFont,sans-serif;cursor:pointer;white-space:nowrap";

/**
 * Runs inside the Studio page: hides those controls, puts our mark where
 * Studio's maker had its logo, and keeps both that way as the page redraws.
 * `home` is our own local server, which serves the mark.
 */
export function studioSkinJs(home = "", notes: Record<string, string> = {}): string {
  return `(() => {
  // After an upload: say once, in the editor itself, what the first cut took out.
  const notes = ${JSON.stringify(notes)};
  function cutNote() {
    const reel = /project\\/([^/?]+)/.exec(location.hash);
    const text = reel && notes[reel[1]];
    const key = reel && "reelseasy-cut-shown:" + reel[1];
    if (window.top !== window || !text || localStorage.getItem(key) || !document.body) return;
    localStorage.setItem(key, "1");
    toast(text);
  }
  /** A note at the top of the editor, gone after ten seconds or on OK. */
  function toast(text) {
    const box = document.createElement("div");
    box.setAttribute("role", "status");
    box.style.cssText = "position:fixed;left:50%;top:64px;z-index:2147483000;display:flex;align-items:center;gap:12px;max-width:min(560px,calc(100vw - 32px));padding:10px 10px 10px 16px;border-radius:12px;font:500 14px/1.4 -apple-system,BlinkMacSystemFont,sans-serif;color:${TOKENS.ink};background:${TOKENS.raised};border:1px solid ${TOKENS.lineStrong};box-shadow:0 12px 32px rgba(0,0,0,.45);transform:translate(-50%,-8px);opacity:0;transition:opacity .2s ease,transform .2s ease";
    const words = document.createElement("span");
    words.textContent = text;
    const close = document.createElement("button");
    close.type = "button";
    close.textContent = "OK";
    close.style.cssText = "flex:none;height:28px;padding:0 12px;border:0;border-radius:8px;font:600 13px -apple-system,BlinkMacSystemFont,sans-serif;color:${TOKENS.onAccent};background:${TOKENS.accent};cursor:pointer";
    const hide = () => { box.style.opacity = "0"; setTimeout(() => box.remove(), 250); };
    close.onclick = hide;
    box.append(words, close);
    document.body.append(box);
    requestAnimationFrame(() => { box.style.opacity = "1"; box.style.transform = "translate(-50%,0)"; });
    setTimeout(hide, 10000);
  }
  if (Object.keys(notes).length) setTimeout(cutNote, 1500);

  // The AI, left of Capture and Inspector: Ask Claude, Connect AI or Reconnect Claude, whatever is selected.
  // It asks the app every two seconds, so connecting or disconnecting elsewhere shows here at once.
  const HOME = ${JSON.stringify(home)};
  let ai = null, aiButton = null;
  const reelSlug = () => { const m = /project\\/([^/?]+)/.exec(location.hash); return m ? decodeURIComponent(m[1]) : ""; };
  const aiLabel = () => !ai.assistant ? "Connect AI" : ai.broken ? "Reconnect " + ai.name : "Ask " + ai.name;
  const send = (path, body) => fetch(HOME + path, { method: "POST", headers: { "Content-Type": "application/json", "X-Reel-Editor": "1" }, body: JSON.stringify(body || {}) }).then((r) => r.json());
  function connectHere() {
    const slug = reelSlug();
    window.top.location.href = HOME + "/?welcome&connect&reel=" + encodeURIComponent(slug) + "#ai";
  }
  /** Asks the app window to move to the left of the screen, so the AI's window has room beside the reel. */
  function makeRoom() {
    const app = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.reelseasy;
    if (app) app.postMessage("make-room");
  }
  async function aiClick() {
    if (!ai) return;
    if (!ai.assistant) return connectHere();
    aiButton.disabled = true;
    try {
      if (ai.broken) {
        const again = await send("/api/ai/reconnect");
        if (!again.ok) return connectHere();
        return await askAi();
      }
      const r = await send("/api/ai/ask", { slug: reelSlug() });
      if (r.where === "app" || r.where === "terminal") makeRoom();
      if (r.where === "terminal") toast(r.name + " is open in Terminal. Tell it: " + r.text + " …");
      if (r.where === "web") toast(r.name + " is not on this Mac yet. The page to get it is opening in your browser.");
    } catch {} finally {
      aiButton.disabled = false;
    }
  }
  function placeAi() {
    if (window.top !== window || !HOME || !ai) return;
    // Capture is a link and Inspector a button, in one outlined group: the button goes before that group.
    const capture = [...document.querySelectorAll("button, a")].find((b) => b.textContent.trim() === "Capture");
    if (!capture) return;
    let group = capture;
    while (group.parentElement && group.parentElement !== document.body && ![...group.querySelectorAll("button")].some((b) => b.textContent.trim() === "Inspector")) group = group.parentElement;
    if (group.parentElement === document.body) group = capture;
    if (!aiButton) {
      aiButton = document.createElement("button");
      aiButton.type = "button";
      aiButton.setAttribute("data-reelseasy-ai", "");
      aiButton.style.cssText = ${JSON.stringify(AI_BUTTON_CSS)};
      aiButton.addEventListener("click", aiClick);
    }
    if (aiButton.nextElementSibling !== group) {
      group.before(aiButton);
      // The bar already spaces its items: together they make the 10 px gap.
      const gap = parseFloat(getComputedStyle(group.parentElement).columnGap) || 0;
      aiButton.style.marginRight = 10 - gap + "px";
    }
    if (aiButton.textContent !== aiLabel()) aiButton.textContent = aiLabel();
  }
  async function askAi() {
    if (window.top !== window || !HOME || document.hidden) return;
    const now = await fetch(HOME + "/api/ai").then((r) => r.json(), () => null);
    if (now) { ai = now; placeAi(); }
  }
  if (HOME) { askAi(); setInterval(askAi, 2000); }
  const labels = new Set(${JSON.stringify(HIDDEN_BUTTONS)});
  const rows = ${JSON.stringify(HIDDEN_ROWS)};
  const gone = "data-reelseasy-hidden";
  const tidy = () => {
    for (const el of document.querySelectorAll("button, a")) {
      const text = (el.textContent || "").trim() || el.getAttribute("aria-label") || "";
      if (labels.has(text) && !el.hasAttribute(gone)) el.setAttribute(gone, "");
    }
    for (const el of document.querySelectorAll("button, [role=button]")) {
      const label = el.getAttribute("aria-label") || el.title || "";
      const theirs = /^Switch to (dark|light) theme$/.test(label) || rows.some((row) => (el.textContent || "").trim().startsWith(row));
      if (theirs && !el.hasAttribute(gone)) el.setAttribute(gone, "");
    }
    // The agent card is not a button: find it by its words and hide the row that holds them.
    for (const row of rows) {
      const found = document.evaluate('//*[text()[normalize-space()=' + JSON.stringify(row) + ']]', document.body, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null).singleNodeValue;
      const card = found && (found.closest("button, [role=button], a, li") || found.parentElement);
      if (card && !card.hasAttribute(gone)) card.setAttribute(gone, "");
    }
    const logo = document.querySelector('svg[aria-label="Hyperframes"]');
    if (logo && !logo.hasAttribute(gone)) {
      logo.setAttribute(gone, "");
      const ours = document.createElement("span");
      ours.style.cssText = "display:inline-flex;align-items:center;gap:8px;font-weight:700;font-size:15px;letter-spacing:-0.01em;color:${TOKENS.ink}";
      const mark = document.createElement("img");
      mark.src = ${JSON.stringify(home + "/brand/icon.png")};
      mark.alt = "";
      mark.width = 24;
      mark.height = 24;
      mark.onerror = () => mark.remove();
      ours.append(mark, ${JSON.stringify(BRAND)});
      logo.before(ours);
    }
    closePanels();
    placeAi();
  };
  // Studio keeps its layout for each reel. Its own Window menu closes the tabs, once for each reel:
  // a tab the user opens again from that menu stays open.
  let tried = false;
  const wait = (ms) => new Promise((done) => setTimeout(done, ms));
  async function closePanels() {
    const reel = /project\\/([^/?]+)/.exec(location.hash);
    const menu = [...document.querySelectorAll("button")].find((b) => b.textContent.trim() === "Window");
    if (tried || !reel || !menu || !document.querySelector('[role="tab"][aria-label="Compositions"], [role="tab"][aria-label="Code"]')) return;
    tried = true;
    const key = "reelseasy-tabs-closed:" + reel[1];
    if (localStorage.getItem(key)) return;
    const items = () => [...document.querySelectorAll('[role="menuitemcheckbox"]')];
    document.documentElement.setAttribute("data-reelseasy-tidying", "");
    try {
      let closed = 0;
      for (const name of ${JSON.stringify(CLOSED_PANELS)}) {
        if (!items().length) { menu.click(); await wait(150); }
        const item = items().find((i) => i.textContent.replace("\u2713", "").trim() === name);
        if (!item) continue;
        if (item.getAttribute("aria-checked") === "true") { item.click(); await wait(100); }
        closed++;
      }
      if (closed === ${CLOSED_PANELS.length}) localStorage.setItem(key, "1");
      if (items().length) { menu.click(); await wait(200); }
    } finally {
      document.documentElement.removeAttribute("data-reelseasy-tidying");
    }
  }
  tidy();
  new MutationObserver(tidy).observe(document.documentElement, { childList: true, subtree: true });
})();
`;
}

/**
 * Runs inside the editor's video preview (not in exports) and keeps playback smooth in the app's
 * web view. Both were measured on an M4 Pro on 17 December 2026 with HyperFrames 0.9.38:
 *
 * - The player corrects a drift of a few hundredths of a second by setting the speed to 1.03 or 1.1.
 *   In WebKit every such change freezes the picture for 60 to 180 ms, which adds drift, which brings
 *   the next correction. Nudges up to a tenth are ignored while a piece plays; real speeds pass.
 * - Grades and effects are drawn at the screen's pixel ratio: 2160x3840 for a 1080x1920 reel on a
 *   Retina screen, about 18 ms a frame. At a ratio of 1 they are drawn at the reel's own size.
 */
export function previewTuningJs(): string {
  return `(() => {
  Object.defineProperty(window, "devicePixelRatio", { get: () => 1, configurable: true });
  const own = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, "playbackRate");
  Object.defineProperty(HTMLMediaElement.prototype, "playbackRate", {
    ...own,
    set(rate) {
      if (!this.paused && Math.abs(rate / own.get.call(this) - 1) < 0.11) return;
      own.set.call(this, rate);
    },
  });
})();
`;
}
