/**
 * The local app behind the ReelsEasy window: a page that lists reels, and
 * the requests that ingest a clip, open the timeline editor on a reel and
 * export it. It listens on 127.0.0.1 only. There are no accounts and nothing
 * is sent anywhere.
 */
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { createServer } from "node:net";
import { basename, dirname, extname, isAbsolute, join } from "node:path";
import { slugify, type ProbeStream } from "./media";
import { cloudWatch, FORMATS, isVideoName, problemOf, uploadName } from "./clip";
import { applyReel, firstCutFacts, importClip, ingestClip, listReels, NoSpeechError, probe, renderReel, ROOT, watchReel, type IngestOptions, type ReelInfo } from "./pipeline";
import { editorWaitJs, makingHtml, percentAt, stageOf, type MakeStage } from "./making";
import { ASSISTANTS, claudeAccount, claudeAppLink, type ClaudeAccount, findClaudeApp, findTool, isAssistant, prepareLauncher, readSettings, writeSettings, type AssistantId, type Settings } from "./assistant";
import { BRAND, controlsCss, previewTuningJs, studioSkinCss, studioSkinJs, tokensCss } from "./theme";
import { waiting, type Downloads, type DownloadView } from "./downloads";
import { downloadJs, MESSAGES, missingModelHtml, onboardingHtml, size } from "./onboarding";
import { EXTENSION, forgetProject, isDirty, listProjects, nameOf, openProject, projectOf, projectsDir, revertProject, saveProject, saveProjectAs, uniqueSlug } from "./document";

const VIDEO = new Set([".mov", ".mp4", ".m4v"]);

export const isSlug = (value: unknown): value is string =>
  typeof value === "string" && /^[a-z0-9][a-z0-9-]*$/.test(value);

const esc = (s: string) =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

const length = (seconds: number) => {
  const whole = Math.round(seconds);
  return whole >= 60 ? `${Math.floor(whole / 60)} min ${whole % 60} s` : `${whole} s`;
};

/**
 * What the page needs to know about editing by chat: has the user answered, with what, and which tools are on this Mac.
 * `broken` means the chosen AI stopped working (see `aiHealth`).
 */
export type AssistantView = { asked: boolean; assistant?: Settings["assistant"]; tools: Record<AssistantId, boolean>; broken?: boolean };

const ASK: Record<AssistantId, string> = { claude: "Ask Claude", codex: "Ask Codex" };

const NAME: Record<AssistantId, string> = { claude: "Claude", codex: "Codex" };

/** The welcome's messages about a video, for one dropped on the start screen. */
const dropMessages = () => ({
  V2: { ...MESSAGES.V2, text: MESSAGES.V2.text.replace("[FORMATS]", FORMATS) },
  V3: MESSAGES.V3,
  V4: MESSAGES.V4,
  V7: MESSAGES.V7,
});
const CHECK_ICON = `<svg class="check" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;
const ARROW_ICON = `<svg class="arrow" viewBox="0 0 16 16" width="12" height="12" aria-hidden="true"><path d="M4 6l4 4 4-4" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

const FILM_ICON = `<svg class="film" viewBox="0 0 24 24" width="24" height="24" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M8 5v14M16 5v14M3 9h5M3 15h5M16 9h5M16 15h5" stroke="currentColor" stroke-width="1.6"/></svg>`;

/**
 * The AI at the right of the header, never blue: "Connect AI" when none is chosen, "Reconnect Claude"
 * when it stopped working, else one status button ("✓ Claude connected ⌄") with a menu: Change AI and
 * Disconnect. Asking happens in the editor, where it is clear which reel is meant.
 */
function aiHeader(ai: AssistantView | undefined): string {
  const chosen = ai?.asked && isAssistant(ai.assistant) ? ai.assistant : undefined;
  if (!chosen) return `<div class="ai"><button class="quiet" data-connect-ai>Connect AI</button></div>`;
  const name = NAME[chosen];
  if (ai!.broken) return `<div class="ai"><button class="quiet" data-reconnect>Reconnect ${name}</button></div>`;
  return `<div class="ai"><button class="status" data-more aria-haspopup="menu" aria-expanded="false">${CHECK_ICON}${name} connected${ARROW_ICON}</button>
    <div class="menu glass" role="menu" aria-label="${name}" data-ai-menu hidden>
      <button role="menuitem" data-change-ai>Change AI</button>
      <button role="menuitem" data-disconnect>Disconnect</button>
    </div></div>`;
}

/** A recent project file as the start screen shows it. */
export type ProjectCard = ReelInfo & { name: string; path: string; dirty?: boolean };

/** For someone who skipped the first-run download, or left while it ran. */
const downloadCard = (view: DownloadView) => `<section class="setup glass" data-fetch>
      <h2>${view.state === "downloading" ? "Getting ready" : "One download before your first reel"}</h2>
      <p data-fetch-line role="status">${BRAND} needs its speech model and video renderer on this Mac, ${size(view.items.reduce((all, item) => all + item.bytes, 0))} together. You download them once.</p>
      <div class="meter"><i></i></div>
      <div class="actions"><button class="primary" data-download${view.state === "downloading" ? " hidden" : ""}>Download</button></div>
    </section>`;

/** The start screen: recent project files, and New and Open. */
/** Which server drew the start screen, and a fingerprint of the list on it. */
export interface Changes {
  server: string;
  list: string;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
const cutWhat = (f: CutFacts) => [f.pauses ? plural(f.pauses, "pause") : "", f.retakes ? plural(f.retakes, "retake") : ""].filter(Boolean).join(" and ");
type CutFacts = { pauses?: number; retakes?: number; saved?: number };

/** The note shown once in the editor after an upload. */
export function firstCutNote(f: CutFacts): string | undefined {
  if (f.pauses === undefined) return undefined;
  if (!f.pauses && !f.retakes) return "No pauses found. Your captions are ready.";
  return `First cut done: ${cutWhat(f)} taken out, ${(f.saved ?? 0).toFixed(1)} s shorter.`;
}

export function launcherHtml(reels: ProjectCard[], ai?: AssistantView, downloads?: DownloadView, changes?: Changes): string {
  const fetching = waiting(downloads);
  const state = (r: ProjectCard) => (r.dirty ? "Unsaved changes" : r.rendered ? "Exported" : r.built ? "Not exported yet" : "New");
  const facts = (r: ProjectCard) =>
    [r.seconds ? length(r.seconds) : "", r.pieces ? `${r.pieces} ${r.pieces === 1 ? "piece" : "pieces"}` : ""].filter(Boolean).join(" · ");
  const cutLine = (r: ProjectCard) => {
    if (r.pauses === undefined) return "";
    if (!r.pauses && !r.retakes) return "No long pauses to cut";
    return `${cutWhat(r)} cut (${(r.saved ?? 0).toFixed(1)} s)`;
  };
  const reelCards = reels
    .map(
      (r) => `<li class="reel glass">
        <button class="thumb" data-project="${esc(r.path)}" aria-label="Edit ${esc(r.name)}">
          <img src="/thumb/${esc(r.slug)}.jpg?v=${Math.round(r.modified)}" alt="" loading="lazy" onerror="this.remove()">
          <span class="state${r.dirty ? " unsaved" : r.rendered ? " done" : ""}">${state(r)}</span>
        </button>
        <div class="meta"><strong title="${esc(r.path)}">${esc(r.name)}</strong><span>${facts(r) || "Not cut yet"}</span>${cutLine(r) ? `<span class="cut">${cutLine(r)}</span>` : ""}</div>
        <div class="actions">
          <button class="primary" data-project="${esc(r.path)}">Edit</button>
          <button data-render="${esc(r.slug)}">Export</button>
          ${r.rendered ? `<button class="quiet" data-reveal="${esc(r.slug)}">Show file</button>` : ""}
        </div>
      </li>`,
    )
    .join("\n");
  // Until the speech model is there, Download is the one blue button: nothing can be made yet.
  const noReels = `<div class="empty drop">
      ${FILM_ICON}
      <h2>Drop a video to start</h2>
      <p>${BRAND} cuts the pauses and writes the captions</p>
      ${fetching ? "" : '<button class="primary" data-file="new">Choose a video</button>'}
    </div>`;

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${BRAND}</title>
<link rel="icon" href="/brand/icon.png">
<style>
  ${tokensCss()}
  * { box-sizing: border-box; }
  body { margin: 0; min-height: 100vh; padding-bottom: 64px; background: var(--bg); color: var(--ink); font: 14px/1.45 -apple-system, "SF Pro Text", system-ui, sans-serif; -webkit-font-smoothing: antialiased; }
  /* Two soft lights behind the glass: the control blue and the logo's pink. */
  body::before { content: ""; position: fixed; inset: 0; z-index: -1; pointer-events: none;
    background: radial-gradient(900px 520px at 14% -12%, rgba(79, 140, 255, 0.2), transparent 62%), radial-gradient(720px 440px at 96% -6%, rgba(240, 51, 155, 0.13), transparent 60%); }
  .glass { background: linear-gradient(180deg, rgba(255, 255, 255, 0.06), rgba(255, 255, 255, 0.022)); border: 1px solid var(--line); border-radius: 18px;
    box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.07), 0 14px 34px rgba(0, 0, 0, 0.3); -webkit-backdrop-filter: blur(20px) saturate(1.4); backdrop-filter: blur(20px) saturate(1.4); }
  .bar { position: sticky; top: 0; z-index: 5; display: flex; align-items: center; gap: 12px; height: 60px; padding: 0 24px; background: rgba(10, 14, 23, 0.62);
    -webkit-backdrop-filter: blur(24px) saturate(1.5); backdrop-filter: blur(24px) saturate(1.5); border-bottom: 1px solid var(--line); }
  .bar img { width: 32px; height: 32px; display: block; }
  .bar .name { font-size: 17px; font-weight: 700; letter-spacing: -0.01em; }
  .bar .ai { margin-left: auto; position: relative; display: flex; }
  .status { display: inline-flex; align-items: center; gap: 8px; }
  .status .check { color: #8fe6b8; }
  .status .arrow { color: var(--muted); }
  .menu { position: absolute; right: 0; top: calc(100% + 6px); min-width: 220px; padding: 6px; border-radius: 12px; display: grid; background: var(--panel); }
  .menu[hidden] { display: none; }
  .menu button { justify-content: flex-start; text-align: left; border-color: transparent; background: transparent; font-weight: 500; }
  .menu button:hover, .menu button:focus-visible { background: rgba(255, 255, 255, 0.08); }
  .layout { display: grid; grid-template-columns: minmax(0, 1fr); gap: 24px; align-items: start; padding: 28px 24px; max-width: 1480px; margin: 0 auto; }
  h1 { font-size: 24px; font-weight: 700; letter-spacing: -0.02em; margin: 0 0 16px; }
  h1 span, h2 span { color: var(--muted); font-weight: 500; margin-left: 6px; }
  h2 { font-size: 15px; font-weight: 650; margin: 0 0 12px; }
  ul { list-style: none; margin: 0; padding: 0; }
  .reels { display: grid; grid-template-columns: repeat(auto-fill, minmax(176px, 196px)); gap: 16px; }
  .reel { padding: 10px; display: flex; flex-direction: column; gap: 10px; transition: transform 0.18s ease, border-color 0.18s ease; }
  .reel:hover { transform: translateY(-2px); border-color: var(--line-strong); }
  .thumb { position: relative; display: block; width: 100%; height: 0; padding: 0 0 177.78%; border: 0; border-radius: 12px; overflow: hidden; cursor: pointer;
    background: linear-gradient(160deg, var(--raised), var(--input)); }
  .thumb img { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; display: block; transition: transform 0.3s ease; }
  .thumb:hover img { transform: scale(1.03); }
  .state { position: absolute; left: 8px; top: 8px; padding: 3px 9px; border-radius: 999px; font-size: 12px; font-weight: 600; color: var(--ink);
    background: rgba(10, 14, 23, 0.62); border: 1px solid var(--line-strong); -webkit-backdrop-filter: blur(12px); backdrop-filter: blur(12px); }
  .state.done { color: #9be7c0; }
  .state.unsaved { color: #ffd58a; }
  .head { display: flex; align-items: center; gap: 10px; margin-bottom: 16px; }
  .head h1 { margin: 0 auto 0 0; }
  .meta { padding: 0 4px; min-width: 0; }
  .meta strong { display: block; font-size: 15px; font-weight: 650; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .meta span { display: block; color: var(--muted); font-size: 13px; font-variant-numeric: tabular-nums; }
  .meta .cut { margin-top: 2px; font-size: 12px; }
  .actions { display: flex; gap: 8px; flex-wrap: wrap; }
  .reel .actions .primary { flex: 1; }
  .reel .actions button { height: 30px; padding: 0 10px; font-size: 13px; }
  ${controlsCss()}
  select { max-width: 100%; padding: 0 10px; }
  [hidden] { display: none !important; }
  .empty { display: grid; justify-items: center; text-align: center; padding: clamp(16px, 13vh - 56px, 120px) 24px 24px; color: var(--muted); }
  .empty h2 { font-size: 22px; letter-spacing: -0.02em; color: var(--ink); margin: 0 0 8px; }
  .empty p { margin: 0 0 22px; max-width: 46ch; font-size: 15px; text-wrap: pretty; }
  .empty button { height: 40px; padding: 0 20px; font-size: 15px; }
  /* No reels: the whole area is where a video can be dropped. */
  .empty.drop { align-content: center; min-height: calc(100vh - 60px - 56px - 64px); padding: 24px; border: 1px solid var(--line); border-radius: 18px; }
  .empty.drop h2 { font-size: 17px; margin: 14px 0 6px; }
  .empty.drop p { font-size: 14px; margin-bottom: 20px; }
  .empty .film { color: var(--muted); }
  .meter { height: 8px; border-radius: 4px; background: var(--raised); overflow: hidden; margin-bottom: 16px; max-width: 520px; }
  .meter i { display: block; height: 100%; background: var(--accent); transform: scaleX(var(--done, 0)); transform-origin: left; transition: transform 0.5s linear; }
  [data-fetch-line] { font-variant-numeric: tabular-nums; }
  .setup { padding: 22px 24px; margin-bottom: 28px; max-width: 760px; }
  .setup h2 { font-size: 18px; margin-bottom: 8px; }
  .setup p { color: var(--muted); margin: 0 0 16px; max-width: 64ch; }
  .setup .found { margin: 14px 0 0; font-size: 13px; }
  code { background: rgba(255, 255, 255, 0.08); padding: 1px 6px; border-radius: 6px; color: var(--ink); }
  #status { position: fixed; left: 0; right: 0; bottom: 0; z-index: 5; display: flex; align-items: center; gap: 10px; min-height: 46px; padding: 10px 24px; color: var(--muted);
    background: rgba(10, 14, 23, 0.7); -webkit-backdrop-filter: blur(24px) saturate(1.5); backdrop-filter: blur(24px) saturate(1.5); border-top: 1px solid var(--line); }
  #status.error { color: var(--danger); }
  #status.busy::before { content: ""; width: 8px; height: 8px; border-radius: 50%; background: var(--accent); animation: pulse 1s ease-in-out infinite; }
  @keyframes pulse { 50% { opacity: 0.25; transform: scale(0.7); } }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
</style>
</head>
<body>
<header class="bar">
  <img src="/brand/icon.png" alt="" onerror="this.remove()">
  <span class="name">${BRAND}</span>
  ${aiHeader(ai)}
</header>
<div class="layout">
  <main>
    ${fetching ? downloadCard(downloads) : ""}
    ${reels.length ? `<div class="head">
      <h1>Recent reels<span>${reels.length}</span></h1>
      ${fetching ? "" : '<button class="primary" data-file="new">New reel</button>'}
    </div>` : ""}
    ${reels.length ? `<ul class="reels">${reelCards}</ul>` : noReels}
  </main>
</div>
<div id="status" role="status"></div>
<script>
  const status = document.getElementById("status");
  const say = (text, kind) => { status.textContent = text; status.className = kind || ""; };
  ${downloadJs()}
  let working = false;
  async function act(button, message, work) {
    working = true;
    document.querySelectorAll("button, select").forEach((b) => (b.disabled = true));
    say(message, "busy");
    try { await work(); if (status.className === "busy") say(""); } catch (error) { say(error.message, "error"); }
    document.querySelectorAll("button, select").forEach((b) => (b.disabled = false));
    working = false;
  }
  // Keep the list current by itself: a reel changed by a coding agent, a new one, an export.
  // Only the list is swapped, so a message at the bottom stays. A restarted server gets a fresh page.
  let seen = ${JSON.stringify(changes ?? null)};
  async function refresh() {
    if (!seen || working || document.hidden || document.querySelector("[data-fetch]")) return;
    const now = await (await fetch("/api/changes")).json();
    if (working) return;
    if (now.server !== seen.server) return location.reload();
    if (now.list === seen.list) return;
    const page = new DOMParser().parseFromString(await (await fetch("/")).text(), "text/html");
    const fresh = page.querySelector(".layout > main");
    if (working || !fresh) return;
    document.querySelector(".layout > main").replaceWith(fresh);
    // The header follows (another window may have connected an AI). Not while its menu is open.
    if (!menuOpen()) document.querySelector("header.bar").replaceWith(page.querySelector("header.bar"));
    seen = now;
  }
  const again = () => refresh().catch(() => {}).then(() => setTimeout(again, 2000));
  setTimeout(again, 2000);
  // Until the first-run download is done there is nothing to make a reel with.
  const fetching = document.querySelector("[data-fetch]");
  function showDownload(view, sum) {
    // Done: the page again, with New reel back as its one blue button.
    if (view.state === "done") return location.reload();
    const busy = view.state === "downloading", button = fetching.querySelector(".actions button");
    fetching.querySelector(".meter i").style.setProperty("--done", sum.got / sum.all);
    button.hidden = busy;
    if (busy) fetching.querySelector("[data-fetch-line]").textContent = "Downloading the speech model and video renderer: " + sum.text + ".";
    if (view.state === "failed") {
      button.textContent = "Try again";
      fetching.querySelector("[data-fetch-line]").textContent = PROBLEMS[view.problem] || PROBLEMS.other;
    }
  }
  if (fetching) watchDownload(showDownload);
  document.addEventListener("click", (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    if ("download" in b.dataset) post("/api/download").then(() => watchDownload(showDownload), (error) => say(error.message, "error"));
    if (b.dataset.project) act(b, "Opening the editor…", async () => {
      const { url } = await post("/api/project/open", { path: b.dataset.project });
      location.href = url;
    });
    // New and Open show the Mac's own file dialogs, which only the app window has.
    if (b.dataset.file) {
      const app = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.reelseasy;
      if (app) app.postMessage(b.dataset.file);
      else say("New reel and Open work in the ${BRAND} app window.", "error");
    }
    if (b.dataset.render) act(b, "Exporting. A 30 second reel takes about half a minute…", async () => {
      const r = await post("/api/render", { slug: b.dataset.render });
      const closed = (r.notes || []).filter((note) => note.startsWith("closed a hole"));
      say("Saved " + r.file + " to Downloads (" + r.duration.toFixed(1) + " s, " + r.megabytes.toFixed(1) + " MB)" +
        (closed.length ? ". Pulled the pieces together first: " + closed.join("; ") : ""));
      await post("/api/reveal", { slug: b.dataset.render });
    });
    if (b.dataset.reveal) act(b, "", () => post("/api/reveal", { slug: b.dataset.reveal }));
    if ("connectAi" in b.dataset || "changeAi" in b.dataset) location.href = CONNECT;
    if ("more" in b.dataset) return menuOpen() ? closeMenu(true) : openMenu();
    if ("disconnect" in b.dataset) act(b, "", async () => {
      closeMenu();
      await post("/api/assistant", { choice: "disconnect" });
      await swapHeader("[data-connect-ai]");
    });
    if ("reconnect" in b.dataset) act(b, "", async () => {
      const r = await post("/api/ai/reconnect", {});
      if (!r.ok) return void (location.href = CONNECT);
      await swapHeader("[data-assistant], [data-more]");
    });
    if (b.dataset.assistant) act(b, "", async () => {
      const choice = b.dataset.assistant;
      const r = await post("/api/assistant", { choice });
      say(r.where === "app" ? "The Claude app is opening. Allow the folder, finish the sentence and press Return. For example: make the captions yellow."
        : r.where === "terminal" ? r.name + " is opening in Terminal, in your reel folder. Tell it which reel, and what to change."
        : r.name + " is not on this Mac yet. The page to get it is opening in your browser.");
    });
  });

  // The AI: Connect AI and Change AI open the welcome's AI step, which comes back here when it is done.
  const CONNECT = "/?welcome&connect#ai";
  async function swapHeader(focus) {
    const page = new DOMParser().parseFromString(await (await fetch("/")).text(), "text/html");
    document.querySelector("header.bar").replaceWith(page.querySelector("header.bar"));
    // Focus once the page is no longer busy: a button that is still being enabled won't take it.
    setTimeout(() => {
      const next = document.querySelector("header.bar " + focus.split(", ").join(", header.bar "));
      if (next) next.focus();
    }, 0);
  }
  // The arrow's menu: Escape, a click outside or Tab closes it; the arrow keys move through it.
  const menu = () => document.querySelector("[data-ai-menu]");
  const menuOpen = () => Boolean(menu() && !menu().hidden);
  const items = () => [...menu().querySelectorAll('[role="menuitem"]')];
  function openMenu() {
    menu().hidden = false;
    document.querySelector("[data-more]").setAttribute("aria-expanded", "true");
    items()[0].focus();
  }
  function closeMenu(focusBack) {
    if (!menuOpen()) return;
    menu().hidden = true;
    const more = document.querySelector("[data-more]");
    more.setAttribute("aria-expanded", "false");
    if (focusBack) more.focus();
  }
  document.addEventListener("mousedown", (event) => {
    if (menuOpen() && !event.target.closest(".ai")) closeMenu();
  });
  document.addEventListener("keydown", (event) => {
    if (event.target.matches("[data-more]") && event.key === "ArrowDown" && !menuOpen()) { event.preventDefault(); return openMenu(); }
    if (!menuOpen()) return;
    const list = items(), at = list.indexOf(document.activeElement);
    if (event.key === "Escape") { event.preventDefault(); closeMenu(true); }
    if (event.key === "Tab") closeMenu();
    if (event.key === "ArrowDown") { event.preventDefault(); list[(at + 1) % list.length].focus(); }
    if (event.key === "ArrowUp") { event.preventDefault(); list[(at - 1 + list.length) % list.length].focus(); }
  });

  // A video dropped anywhere starts a new reel, after the same checks as on the welcome.
  const MESSAGES = ${JSON.stringify(dropMessages())};
  const isVideo = (name) => /\\.(mov|mp4|m4v)$/i.test(name);
  const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes("Files");
  const tell = (id, use) => {
    const m = MESSAGES[id];
    say(m.title + ". " + m.text, "error");
    if (use) {
      const b = document.createElement("button");
      b.className = "quiet";
      b.textContent = MESSAGES.V7.main;
      b.addEventListener("click", () => (location.href = "/making?file=" + encodeURIComponent(use)));
      status.append(b);
    }
  };
  document.addEventListener("dragover", (event) => { if (hasFiles(event)) event.preventDefault(); });
  document.addEventListener("drop", async (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    if (working || document.querySelector("[data-fetch]")) return;
    const files = [...event.dataTransfer.files];
    if (files.length > 1) return tell("V3");
    const file = files[0];
    if (!file) return;
    if (!isVideo(file.name)) return tell("V2");
    act(null, "", async () => {
      const sent = await fetch("/api/clip/upload", { method: "POST", headers: { "X-Reel-Editor": "1", "X-Name": encodeURIComponent(file.name) }, body: file })
        .then((r) => (r.ok ? r.json() : null), () => null);
      if (!sent) return tell("V2");
      const r = await post("/api/clip/check", { file: sent.file }).catch(() => null);
      if (!r || r.problem === "format") return tell("V2");
      if (r.problem === "sound") return tell("V4");
      if (r.problem === "wide") return tell("V7", sent.file);
      location.href = "/making?file=" + encodeURIComponent(sent.file);
    });
  });
</script>
</body>
</html>
`;
}

function freePort(from: number): Promise<number> {
  return new Promise((resolvePort) => {
    const probe = createServer();
    probe.once("error", () => resolvePort(freePort(from + 1)));
    probe.once("listening", () => probe.close(() => resolvePort(from)));
    probe.listen(from, "127.0.0.1");
  });
}

type Editor = { url: string; port: number; proc: ReturnType<typeof Bun.spawn>; watcher: { close: () => void } };

export type AppOptions = {
  root?: string;
  /** Where new project files go. Replaced in tests. */
  projects?: string;
  log?: (line: string) => void;
  /** Opens a file with the system, as a double-click would. Replaced in tests. */
  launch?: (path: string) => void;
  /** Finds a command line tool on this Mac. Replaced in tests. */
  findTool?: (command: string) => string | undefined;
  /** Finds the Claude app. Replaced in tests. */
  findClaudeApp?: () => string | undefined;
  /** Claude Code's sign-in, given where its command is. Replaced in tests and by --pretend-signed-out. */
  claudeAccount?: (cli: string) => ClaudeAccount;
  /** The first-run download of the speech model and renderer. Left out when both came with the setup: then there is no download step. */
  downloads?: Downloads;
  /** Reads a video's streams before its first cut. Replaced in tests and by --pretend-clip. */
  probeClip?: (path: string) => Promise<{ video: ProbeStream; audio?: unknown }>;
  /** Follows videos on their way down from iCloud. Replaced in tests and by --pretend-clip. */
  cloud?: ReturnType<typeof cloudWatch>;
  /** Makes a reel's first cut. Replaced in tests and by --pretend-clip. */
  ingest?: (clip: string, opts?: IngestOptions) => Promise<{ slug: string; words: number }>;
  /** Where finished exports are copied for the user: their Downloads folder. Replaced in tests. */
  saveTo?: string;
  /** Builds a reel's timeline after it was made. Tests leave it out of a pretend reel. */
  apply?: (slug: string) => Promise<unknown>;
};

/**
 * A reel being made, for "Making your reel" (`scripts/lib/making.ts`) and the
 * welcome card. `stage` and `percent` are real (see `percentAt`); `step` is
 * the welcome card's older pair of names. The percent stops at 99: the last
 * 1 is the editor coming on screen.
 */
type MakeJob = {
  state: "running" | "done" | "failed" | "cancelled";
  stage: MakeStage;
  step: "pauses" | "captions";
  percent: number;
  slug?: string;
  problem?: "nospeech" | "failed";
};
type Job = { view: MakeJob; stop: AbortController; name: string; doneAt?: number };
/**
 * The editor runs on its own port, so its AI button asks across origins. Only the editors this server
 * started may: `origins` are theirs. Anything else gets no answer it can read, and its requests are refused.
 */
export function allowedOrigin(origin: string | null, origins: string[]): string | undefined {
  return origin && origins.includes(origin) ? origin : undefined;
}

/**
 * Copies a finished export into Downloads as "<reel name>.mp4". A file of the user's is never written
 * over: the next free name is taken ("talk 2.mp4"), as Finder does. `previous` is this reel's last
 * export there, which a new export of the same reel replaces.
 */
export function copyToDownloads(file: string, name: string, dir: string, previous?: string): string {
  mkdirSync(dir, { recursive: true });
  const base = name.replace(/[/:]/g, "-").trim() || "reel";
  let target = join(dir, `${base}.mp4`);
  for (let n = 2; existsSync(target) && target !== previous; n++) target = join(dir, `${base} ${n}.mp4`);
  copyFileSync(file, target);
  return target;
}

/** The editor's address for a reel, with its name for the cover while it loads ("Opening <name>"). */
export const editorUrl = (base: string, slug: string, name: string) => `${base}/?name=${encodeURIComponent(name)}#project/${slug}`;

/** How long after it was made a reel can still be cancelled from the cover over the editor. */
const CANCEL_LATE = 10 * 60 * 1000;

export function createApp(opts: AppOptions = {}) {
  const root = opts.root ?? ROOT;
  const log = opts.log ?? (() => {});
  const launch = opts.launch ?? ((path: string) => void Bun.spawn(["open", path]));
  const tool = opts.findTool ?? ((command: string) => findTool(command));
  const claudeApp = opts.findClaudeApp ?? (() => findClaudeApp());
  let account: { cli: string; it: ClaudeAccount } | undefined;
  const accountOf = (cli: string) => (account?.cli === cli ? account.it : (account = { cli, it: (opts.claudeAccount ?? claudeAccount)(cli) }).it);
  const projects = opts.projects ?? projectsDir();
  const probeClip = opts.probeClip ?? probe;
  const cloud = opts.cloud ?? cloudWatch();
  const ingest = opts.ingest ?? ingestClip;
  const apply = opts.apply ?? ((slug: string) => applyReel(slug, { root }));
  const jobs = new Map<string, Job>();
  /** Cancel: stop the work at once, or throw away the reel it just made. The video itself is never touched. */
  function cancelJob(id: string) {
    const job = jobs.get(id);
    if (!job) return undefined;
    if (job.view.state === "running") {
      job.view.state = "cancelled";
      job.stop.abort();
      rmSync(join(root, "reels", job.name), { recursive: true, force: true });
    } else if (job.view.state === "done" && job.doneAt && Date.now() - job.doneAt < CANCEL_LATE) {
      closeEditor(job.name);
      forgetProject(root, job.name);
      job.view.state = "cancelled";
    }
    return job.view;
  }
  const uploads = join(root, ".reelseasy", "uploads");
  // Copies of dropped videos are only kept until their reel is made: any left from last time are not needed.
  rmSync(uploads, { recursive: true, force: true });
  const dropCopy = (file: string) => file.startsWith(uploads + "/") && rmSync(dirname(file), { recursive: true, force: true });

  // Every reel gets a project file: reels made before there were any, or from the command line.
  const told = new Set<string>();
  function adopt() {
    const reels = join(root, "reels");
    const slugs = existsSync(reels) ? readdirSync(reels).filter((slug) => existsSync(join(reels, slug, "edit.json"))) : [];
    for (const slug of slugs) {
      try {
        projectOf(root, slug, projects);
      } catch (error) {
        // The open start screen asks every two seconds: say it once.
        const text = `${slug}: could not save a project file: ${(error as Error).message}`;
        if (!told.has(text)) log(text);
        told.add(text);
      }
    }
  }
  adopt();

  /** Recent project files with what the list shows about each. */
  async function cards(): Promise<ProjectCard[]> {
    const facts = new Map((await listReels(root)).map((r) => [r.slug, r]));
    return listProjects(root).flatMap((p) => {
      const reel = facts.get(p.slug);
      return reel ? [{ ...reel, name: nameOf(p.path), path: p.path, dirty: isDirty(root, p.slug) }] : [];
    });
  }

  function assistantView(): AssistantView {
    const settings = readSettings(root);
    return { asked: settings.asked === true, assistant: settings.assistant, tools: { claude: Boolean(claudeApp() ?? tool("claude")), codex: Boolean(tool("codex")) } };
  }
  /**
   * Whether the chosen AI still works, the way Ask would start it. ReelsEasy holds no connection of its own:
   * - Claude with the Claude app: Ask opens the app, which signs in by itself, so it can't be seen to break.
   * - Claude Code: broken when signed out (`claude auth status`, only `loggedIn`) or no longer on this Mac.
   * - Codex: broken only when it is no longer on this Mac; its sign-in can't be asked.
   * A check that doesn't answer in 3 s counts as working: the start screen never waits on it.
   */
  // Claude Code's sign-in, asked at most every 30 s: the editor asks for the AI's state every 2 s.
  let signIn: { cli: string; at: number; signedIn: boolean | null } | undefined;
  async function aiHealth(fresh = false): Promise<AssistantView> {
    const view = assistantView();
    const id = view.asked && isAssistant(view.assistant) ? view.assistant : undefined;
    if (id === "codex") return { ...view, broken: !tool(ASSISTANTS.codex.command) };
    if (id !== "claude") return view;
    if (claudeApp()) return { ...view, broken: false };
    const cli = tool(ASSISTANTS.claude.command);
    if (!cli) return { ...view, broken: true };
    if (fresh || !signIn || signIn.cli !== cli || Date.now() - signIn.at > 30_000) {
      const timeout = new Promise<{ signedIn: null }>((resolve) => setTimeout(() => resolve({ signedIn: null }), 3000));
      const { signedIn } = await Promise.race([accountOf(cli).status().catch(() => ({ signedIn: null })), timeout]);
      signIn = { cli, at: Date.now(), signedIn };
    }
    return { ...view, broken: signIn.signedIn === false };
  }
  const editors = new Map<string, Editor>();
  /** Notes for reels just uploaded, shown once when their editor opens. Kept ten minutes. */
  const notes = new Map<string, { text: string; at: number }>();
  const freshNotes = () => {
    for (const [slug, note] of notes) if (Date.now() - note.at > 600_000) notes.delete(slug);
    return Object.fromEntries([...notes].map(([slug, note]) => [slug, note.text]));
  };

  /** What the start screen compares to know that its list, or the whole page, is out of date. */
  const started = crypto.randomUUID();
  const changes = (reels: ProjectCard[]): Changes => ({ server: started, list: Bun.hash(JSON.stringify([reels, assistantView()])).toString(36) });

  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status, headers: { "Content-Type": "application/json" } });
  const fail = (error: string, status = 400) => json({ error }, status);

  function inbox(): string[] {
    const dir = join(root, "inbox");
    if (!existsSync(dir)) return [];
    const taken = new Set(existsSync(join(root, "reels")) ? readdirSync(join(root, "reels")) : []);
    return readdirSync(dir)
      .filter((file) => VIDEO.has(extname(file).toLowerCase()) && !taken.has(slugify(file)))
      .sort();
  }

  /**
   * A small picture of a reel for the list: a frame of the export when there
   * is one (it has the captions), else of the first kept piece. Made once and
   * kept in the reel's work folder until the reel changes.
   */
  async function thumbnail(slug: string): Promise<string | null> {
    const reel = join(root, "reels", slug);
    const exported = join(root, "exports", `${slug}.mp4`);
    const source = join(reel, "assets", "source.mp4");
    const from = existsSync(exported) ? exported : existsSync(source) ? source : null;
    if (!from) return null;
    const out = join(reel, "work", "thumb.jpg");
    const changed = Math.max(statSync(from).mtimeMs, statSync(join(reel, "edit.json")).mtimeMs);
    if (existsSync(out) && statSync(out).mtimeMs >= changed) return out;

    let at = 0.4;
    if (from === source) {
      const edit = (await Bun.file(join(reel, "edit.json")).json().catch(() => ({}))) as { pieces?: { src?: unknown[] }[]; keeps?: unknown[][] };
      const first = edit.pieces?.[0]?.src?.[0] ?? edit.keeps?.[0]?.[0];
      if (typeof first === "number") at = first + 0.4;
    }
    mkdirSync(join(reel, "work"), { recursive: true });
    const made = Bun.spawn(["ffmpeg", "-v", "error", "-y", "-ss", String(at), "-i", from, "-frames:v", "1", "-vf", "scale=360:-2", "-q:v", "4", out], {
      stdout: "ignore",
      stderr: "ignore",
    });
    await made.exited;
    return existsSync(out) ? out : null;
  }

  /** Stop the editor on a reel, if it is open. */
  function closeEditor(slug: string) {
    const editor = editors.get(slug);
    if (!editor) return;
    editor.watcher.close();
    editor.proc.kill();
    editors.delete(slug);
  }

  /** Start the timeline editor on a reel (once) and keep the reel in step while it is open. */
  async function openEditor(slug: string): Promise<string> {
    await applyReel(slug, { root });
    let name = slug;
    try {
      name = nameOf(projectOf(root, slug, projects).path);
    } catch {}
    const running = editors.get(slug);
    if (running && running.proc.exitCode === null) return editorUrl(running.url.split("/#")[0]!, slug, name);

    const port = await freePort(4311);
    const proc = Bun.spawn(
      [join(root, "node_modules/.bin/hyperframes"), "preview", join(root, "reels", slug), "--port", String(port), "--no-open", "--foreground"],
      { stdout: "ignore", stderr: "ignore", env: { ...process.env, HYPERFRAMES_NO_TELEMETRY: "1", DO_NOT_TRACK: "1" } },
    );
    const base = `http://localhost:${port}`;
    for (let i = 0; ; i++) {
      if (proc.exitCode !== null) throw new Error("The editor could not start for this reel.");
      const up = await fetch(base).then((r) => r.ok, () => false);
      if (up) break;
      if (i > 120) {
        proc.kill();
        throw new Error("The editor took too long to start.");
      }
      await Bun.sleep(250);
    }
    const watcher = watchReel(slug, {
      root,
      onApply: (s) => log(`${slug}: timeline changed, captions and effects re-placed (${s.pieces} pieces, ${s.duration.toFixed(2)}s)`),
      onError: (e) => log(`${slug}: ${e.message}`),
    });
    const url = `${base}/#project/${slug}`;
    editors.set(slug, { url, port, proc, watcher });
    log(`${slug}: editor open at ${url}`);
    return editorUrl(base, slug, name);
  }

  const saveTo = opts.saveTo ?? join(homedir(), "Downloads");
  /** Each reel's last export in Downloads, so Show file finds it and a new export replaces it. */
  const savedFile = join(root, ".reelseasy", "exported.json");
  const saved = (): Record<string, string> => {
    try {
      return JSON.parse(readFileSync(savedFile, "utf8"));
    } catch {
      return {};
    }
  };

  const editorOrigins = () => [...editors.values()].filter((e) => e.proc.exitCode === null).map((e) => new URL(e.url).origin);
  const reelName = (slug: string) => {
    try {
      return nameOf(projectOf(root, slug, projects).path);
    } catch {
      return slug;
    }
  };

  /** The AI, as the editor's button sees it: its state, Ask on a reel, and Reconnect. */
  async function aiRoute(req: Request, pathname: string): Promise<Response> {
    const chosen = () => {
      const { asked, assistant } = readSettings(root);
      return asked && isAssistant(assistant) ? assistant : undefined;
    };
    if (req.method === "GET" && pathname === "/api/ai") {
      const view = await aiHealth();
      const id = chosen();
      return json({ assistant: id ?? null, name: id ? NAME[id] : null, broken: Boolean(id && view.broken) });
    }
    if (req.method !== "POST") return fail("Not found", 404);
    const origin = req.headers.get("Origin");
    const own = origin === null || origin === new URL(req.url).origin || allowedOrigin(origin, editorOrigins());
    if (!own || req.headers.get("X-Reel-Editor") !== "1") return fail("Not allowed", 403);
    // Reconnect: ask again whether the chosen AI works; the page opens the AI step when it doesn't.
    if (pathname === "/api/ai/reconnect") return json({ ok: !(await aiHealth(true)).broken });
    const body = (await req.json().catch(() => ({}))) as { slug?: unknown };
    if (!isSlug(body.slug) || !existsSync(join(root, "reels", body.slug, "edit.json"))) return fail("That is not a reel");
    const id = chosen();
    if (!id) return fail("No AI is connected");
    // The message names the reel as the user knows it: its project file's name. CLAUDE.md says how to find its folder.
    const text = `In my reel ${reelName(body.slug)},`;
    const where = id === "claude" && claudeApp() ? "app" : tool(ASSISTANTS[id].command) ? "terminal" : "web";
    launch(where === "app" ? claudeAppLink(root, reelName(body.slug)) : where === "terminal" ? prepareLauncher(root, id) : ASSISTANTS[id].install);
    return json({ where, name: ASSISTANTS[id].name, text });
  }

  async function handle(req: Request): Promise<Response> {
    const { pathname } = new URL(req.url);
    if (pathname === "/api/ai" || pathname === "/api/ai/ask" || pathname === "/api/ai/reconnect") {
      const editor = allowedOrigin(req.headers.get("Origin"), editorOrigins());
      const cors: Record<string, string> = editor ? { "Access-Control-Allow-Origin": editor, Vary: "Origin" } : { Vary: "Origin" };
      if (req.method === "OPTIONS")
        return new Response(null, { status: 204, headers: editor ? { ...cors, "Access-Control-Allow-Methods": "GET, POST", "Access-Control-Allow-Headers": "Content-Type, X-Reel-Editor" } : cors });
      const res = await aiRoute(req, pathname).catch((error: Error) => fail(error.message, 500));
      for (const [key, value] of Object.entries(cors)) res.headers.set(key, value);
      return res;
    }
    try {
      if (req.method === "GET" && pathname === "/") {
        // The cover over the editor cancels a reel on its last moment by coming back here.
        const cancelled = new URL(req.url).searchParams.get("cancel");
        if (cancelled) cancelJob(cancelled);
        adopt();
        const reels = await cards();
        const { welcomed, asked } = readSettings(root);
        // New here: not through the first steps, and nothing from an earlier version (an answer, or reels).
        const first = !welcomed && !asked && !reels.length;
        // ?start is the start screen itself, as the welcome card shows it dimmed behind.
        const params = new URL(req.url).searchParams;
        const welcome = !params.has("start") && (first || params.has("welcome"));
        // The start screen asks whether the AI still works; the welcome and the dimmed copy behind it don't need to.
        const ai = welcome || params.has("start") ? assistantView() : await aiHealth();
        const downloads = opts.downloads?.view();
        // Opened again after a quit: where it was (E). Reaching C3 means the download is done.
        const resume = !params.has("welcome") && (readSettings(root).step === "ai" || downloads?.state === "done") ? "ai" : undefined;
        if (params.has("missing-model")) return new Response(missingModelHtml(), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
        // Connect AI from a reel's editor goes back to that editor, if it is still running; else to the start screen.
        const from = params.get("reel");
        const running = from ? editors.get(from) : undefined;
        const back = from && running && running.proc.exitCode === null ? editorUrl(running.url.split("/#")[0]!, from, reelName(from)) : "/";
        return new Response(welcome ? onboardingHtml({ tools: ai.tools, last: ai.assistant, downloads, cancel: Boolean(opts.downloads?.cancel), resume, back }) : launcherHtml(reels, ai, downloads, changes(reels)), {
          headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" },
        });
      }
      if (req.method === "GET" && pathname === "/api/download") {
        return opts.downloads ? json(opts.downloads.view()) : fail("There is nothing to download", 404);
      }
      if (req.method === "GET" && pathname === "/api/tools") return json(assistantView().tools);
      if (req.method === "GET" && pathname === "/api/reel/job") {
        const job = jobs.get(new URL(req.url).searchParams.get("id") ?? "");
        return job ? json(job.view) : fail("No such job", 404);
      }
      if (req.method === "GET" && pathname === "/making") {
        return new Response(makingHtml(new URL(req.url).searchParams.get("file") ?? ""), { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (req.method === "GET" && pathname === "/wait.js") {
        return new Response(editorWaitJs(new URL(req.url).origin), { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (req.method === "GET" && pathname === "/api/changes") {
        adopt();
        return json(changes(await cards()));
      }
      if (req.method === "GET" && pathname === "/api/claude") {
        // Claude Code's command can tell whether it is signed in. The Claude app signs in by itself.
        const cli = tool("claude");
        if (cli) return json({ installed: true, signedIn: (await accountOf(cli).status()).signedIn, via: "cli" });
        return json({ installed: Boolean(claudeApp()), signedIn: null, via: claudeApp() ? "app" : null });
      }
      if (req.method === "GET" && pathname === "/api/state") {
        return json({ reels: await listReels(root), inbox: inbox() });
      }
      if (req.method === "GET" && pathname === "/skin.css") {
        return new Response(studioSkinCss(), { headers: { "Content-Type": "text/css; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (req.method === "GET" && pathname === "/skin.js") {
        return new Response(studioSkinJs(new URL(req.url).origin, freshNotes()), { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (req.method === "GET" && pathname === "/preview.js") {
        return new Response(previewTuningJs(), { headers: { "Content-Type": "text/javascript; charset=utf-8", "Cache-Control": "no-store" } });
      }
      if (req.method === "GET" && pathname === "/brand/icon.png") {
        const icon = join(root, "brand", "icon.png");
        return existsSync(icon) ? new Response(Bun.file(icon)) : fail("Not found", 404);
      }
      const picture = req.method === "GET" && /^\/thumb\/([^/]+)\.jpg$/.exec(pathname);
      if (picture) {
        const slug = picture[1]!;
        const file = isSlug(slug) && existsSync(join(root, "reels", slug, "edit.json")) ? await thumbnail(slug) : null;
        return file ? new Response(Bun.file(file), { headers: { "Content-Type": "image/jpeg", "Cache-Control": "no-store" } }) : fail("Not found", 404);
      }
      if (req.method !== "POST" || !pathname.startsWith("/api/")) return fail("Not found", 404);

      // Only this app's own page sends this header; another website cannot.
      if (req.headers.get("X-Reel-Editor") !== "1") return fail("Not allowed", 403);

      // A video dropped on the page: the page has its bytes but not its place on disk, so it is kept here until its reel is made.
      if (pathname === "/api/clip/upload") {
        const name = uploadName(decodeURIComponent(req.headers.get("X-Name") ?? ""));
        const file = join(uploads, String(Date.now()), name);
        mkdirSync(dirname(file), { recursive: true });
        await Bun.write(file, await req.arrayBuffer());
        return json({ file });
      }
      const body = (await req.json().catch(() => ({}))) as { slug?: unknown; file?: unknown; choice?: unknown; open?: unknown; path?: unknown; discard?: unknown; step?: unknown; job?: unknown };

      if (pathname === "/api/welcome/step") {
        if (body.step !== "ai") return fail("No such step");
        writeSettings(root, { ...readSettings(root), step: "ai" });
        return json({ ok: true });
      }
      if (pathname === "/api/welcome") {
        writeSettings(root, { ...readSettings(root), welcomed: true });
        return json({ ok: true });
      }
      if (pathname === "/api/download") {
        if (!opts.downloads) return fail("There is nothing to download", 404);
        opts.downloads.start();
        return json(opts.downloads.view());
      }
      if (pathname === "/api/storage") {
        launch("x-apple.systempreferences:com.apple.settings.Storage");
        return json({ ok: true });
      }
      // Checked before the first cut starts. A problem has a name; the page has the words.
      if (pathname === "/api/clip/check" || pathname === "/api/clip/retry") {
        if (typeof body.file !== "string" || !isAbsolute(body.file) || !existsSync(body.file)) return fail("No such video");
        const file = body.file;
        if (pathname === "/api/clip/retry") {
          cloud.retry(file);
          return json({ ok: true });
        }
        if (!isVideoName(file)) return dropCopy(file), json({ problem: "format", formats: FORMATS });
        const there = cloud.check(file);
        if (there.state !== "here") return json({ problem: there.state === "offline" ? "icloud-offline" : "icloud", percent: there.percent });
        const info = await probeClip(file).catch((error: Error) => (log(`Could not read ${basename(file)}: ${error.message}`), null));
        if (!info) return dropCopy(file), json({ problem: "format", formats: FORMATS });
        const problem = problemOf(info);
        // A wide video may still be used; one with no sound cannot.
        if (problem === "sound") dropCopy(file);
        return json(problem ? { problem } : { ok: true });
      }
      if (pathname === "/api/download/cancel") {
        if (!opts.downloads?.cancel) return fail("There is no download to cancel", 404);
        opts.downloads.cancel();
        return json(opts.downloads.view());
      }

      // Editing by chat: remember the answer and start the chosen assistant in the reel folder.
      if (pathname === "/api/claude/login") {
        const cli = tool("claude");
        if (!cli) return fail("Claude Code's command is not on this Mac: sign in from the Claude app instead", 409);
        try {
          accountOf(cli).login();
        } catch (error) {
          log(`Claude's sign-in could not be opened: ${(error as Error).message}`);
          return fail("The sign-in could not be opened", 409);
        }
        return json({ ok: true });
      }
      if (pathname === "/api/assistant") {
        // Disconnect: ReelsEasy forgets the choice. It never signs anyone out of Claude or Codex.
        if (body.choice === "disconnect") {
          writeSettings(root, { ...readSettings(root), asked: true, assistant: "none" });
          return json({ ok: true });
        }
        if (body.choice === "reset") {
          writeSettings(root, { welcomed: true });
          return json({ ok: true });
        }
        if (body.choice === "none") {
          writeSettings(root, { ...readSettings(root), asked: true, assistant: "none" });
          return json({ ok: true });
        }
        if (!isAssistant(body.choice)) return fail("Choose Claude, ChatGPT or not now");
        const assistant = ASSISTANTS[body.choice];
        writeSettings(root, { ...readSettings(root), asked: true, assistant: body.choice });
        // The Claude app when it is there, else the tool in Terminal, else the page to get it from.
        const where = body.choice === "claude" && claudeApp() ? "app" : tool(assistant.command) ? "terminal" : "web";
        if (body.open !== false) {
          const newest = listProjects(root).find((p) => existsSync(join(root, "reels", p.slug, "edit.json")));
          launch(where === "app" ? claudeAppLink(root, newest?.slug) : where === "terminal" ? prepareLauncher(root, body.choice) : assistant.install);
        }
        return json({ ok: true, name: assistant.name, installed: where !== "web", where, install: assistant.install });
      }

      const needsDownload = ["/api/ingest", "/api/import", "/api/render", "/api/reel/start"].includes(pathname);
      if (needsDownload && waiting(opts.downloads?.view())) {
        return fail(`${BRAND} is still missing its speech model and video renderer. Finish the download on the start screen first.`, 409);
      }

      // A new reel: started here, followed with /api/reel/job, and opened by the page when it is done.
      if (pathname === "/api/reel/cancel") {
        const view = cancelJob(String(body.job));
        return view ? json(view) : fail("No such job", 404);
      }
      if (pathname === "/api/reel/start") {
        if (typeof body.file !== "string" || !isAbsolute(body.file) || !existsSync(body.file) || !isVideoName(body.file)) return fail("No such video");
        const path = body.file;
        // Random, because the cover over the editor cancels by its address.
        const id = crypto.randomUUID();
        const name = uniqueSlug(root, slugify(path));
        const job: Job = { view: { state: "running", stage: "captions", step: "pauses", percent: 0 }, stop: new AbortController(), name };
        const view = job.view;
        jobs.set(id, job);
        const throwAway = () => rmSync(join(root, "reels", name), { recursive: true, force: true });
        const running = () => view.state === "running";
        ingest(path, {
          root,
          log,
          name,
          signal: job.stop.signal,
          needSpeech: true,
          stage: (stage) => void (running() && (view.step = stage === "pauses" ? "pauses" : "captions")),
          progress: (stage, fraction, duration) => {
            if (!running()) return;
            view.stage = stageOf(stage);
            view.percent = Math.max(view.percent, percentAt(duration, stage, fraction));
          },
        })
          .then(async (result) => {
            if (!running()) return throwAway();
            if (!result.words) return void (throwAway(), Object.assign(view, { state: "failed", problem: "nospeech" }));
            await apply(result.slug);
            projectOf(root, result.slug, projects);
            const note = firstCutNote(await firstCutFacts(join(root, "reels", result.slug)));
            if (note) notes.set(result.slug, { text: note, at: Date.now() });
            if (!running()) return void forgetProject(root, result.slug);
            job.doneAt = Date.now();
            Object.assign(view, { state: "done", stage: "opening", percent: 99, slug: result.slug });
          })
          .catch((error: Error) => {
            throwAway();
            if (!running()) return;
            if (error instanceof NoSpeechError) return void Object.assign(view, { state: "failed", problem: "nospeech" });
            log(`The reel could not be made from ${basename(path)}: ${error.message}`);
            Object.assign(view, { state: "failed", problem: "failed" });
          })
          // A dropped video's copy stays only for Try again.
          .finally(() => (view.problem === "failed" ? undefined : dropCopy(path)));
        return json({ job: id });
      }

      if (pathname === "/api/ingest") {
        if (typeof body.file !== "string" || !body.file) return fail("No clip given");
        const path = isAbsolute(body.file) ? body.file : join(root, "inbox", basename(body.file));
        if (!existsSync(path) || !statSync(path).isFile()) return fail(`No such clip: ${basename(body.file)}`);
        if (!VIDEO.has(extname(path).toLowerCase())) return fail("That is not a video file (.mov, .mp4 or .m4v)");
        // A clip picked twice becomes a second reel, never a rewrite of the first one.
        const result = await ingestClip(path, { root, log, name: uniqueSlug(root, slugify(path)) }).finally(() => {
          // A dropped video's copy has done its job once the reel has its own.
          dropCopy(path);
        });
        await applyReel(result.slug, { root });
        projectOf(root, result.slug, projects);
        const note = firstCutNote(await firstCutFacts(join(root, "reels", result.slug)));
        if (note) notes.set(result.slug, { text: note, at: Date.now() });
        return json({ slug: result.slug, note });
      }

      if (pathname === "/api/project/open") {
        if (typeof body.path !== "string" || !isAbsolute(body.path)) return fail("No project file given");
        if (!existsSync(body.path)) return fail(`No such project: ${basename(body.path)}`);
        const slug = openProject(root, body.path);
        return json({ slug, url: await openEditor(slug) });
      }

      if (!isSlug(body.slug)) return fail("That is not a valid reel name");
      const slug = body.slug;
      if (!existsSync(join(root, "reels", slug, "edit.json"))) return fail(`There is no reel called ${slug}`);

      if (pathname === "/api/import") {
        if (typeof body.file !== "string" || !body.file) return fail("No clip given");
        const path = isAbsolute(body.file) ? body.file : join(root, "inbox", basename(body.file));
        if (!existsSync(path) || !statSync(path).isFile()) return fail(`No such clip: ${basename(body.file)}`);
        if (!VIDEO.has(extname(path).toLowerCase())) return fail("That is not a video file (.mov, .mp4 or .m4v)");
        if (!existsSync(join(root, "reels", slug, "index.html"))) await applyReel(slug, { root });
        const r = await importClip(slug, path, { root, log });
        saveProject(root, slug);
        return json({ clip: r.name, piece: r.placed?.id, duration: r.duration, sound: r.sound, words: r.words });
      }
      if (pathname === "/api/open") return json({ url: await openEditor(slug) });
      if (pathname === "/api/project/status") {
        const { path } = projectOf(root, slug, projects);
        return json({ name: nameOf(path), path, dirty: isDirty(root, slug) });
      }
      if (pathname === "/api/project/save") return json({ path: saveProject(root, slug).path });
      if (pathname === "/api/project/saveas") {
        if (typeof body.path !== "string" || !isAbsolute(body.path)) return fail("No file name given");
        const path = body.path.endsWith(EXTENSION) ? body.path : body.path + EXTENSION;
        return json({ path: saveProjectAs(root, slug, path).path, name: nameOf(path) });
      }
      if (pathname === "/api/project/close") {
        closeEditor(slug);
        if (body.discard === true) revertProject(root, slug);
        return json({ ok: true });
      }
      if (pathname === "/api/render") {
        const r = await renderReel(slug, { root });
        if (!r.ok) return fail("The export finished but is not a 1080x1920 H.264 file with sound", 500);
        const all = saved();
        const file = copyToDownloads(r.output, reelName(slug), saveTo, all[slug]);
        mkdirSync(dirname(savedFile), { recursive: true });
        writeFileSync(savedFile, JSON.stringify({ ...all, [slug]: file }, null, 2));
        return json({
          file: basename(file),
          duration: r.duration,
          megabytes: r.megabytes,
          seconds: r.seconds,
          notes: r.summary.notes,
        });
      }
      if (pathname === "/api/reveal") {
        const inDownloads = saved()[slug];
        const file = inDownloads && existsSync(inDownloads) ? inDownloads : join(root, "exports", `${slug}.mp4`);
        if (!existsSync(file)) return fail("This reel has not been exported yet");
        Bun.spawn(["open", "-R", file]);
        return json({ ok: true });
      }
      return fail("Not found", 404);
    } catch (error) {
      log(`error: ${(error as Error).message}`);
      return fail((error as Error).message, 500);
    }
  }

  function close() {
    for (const slug of [...editors.keys()]) closeEditor(slug);
  }

  return { handle, close };
}

export async function startServer(opts: AppOptions & { port?: number } = {}) {
  const app = createApp(opts);
  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: opts.port ?? 4310,
    idleTimeout: 0,
    fetch: app.handle,
  });
  const stop = () => {
    app.close();
    server.stop(true);
  };
  process.on("SIGINT", () => {
    stop();
    process.exit(0);
  });
  process.on("SIGTERM", () => {
    stop();
    process.exit(0);
  });
  return { url: `http://127.0.0.1:${server.port}`, stop };
}
