/**
 * "Making your reel": the screen between adding a video and its editor.
 *
 * The steps are the pipeline's, in its real order (`ingestClip`): the words
 * first (the captions), then the working copy and the face layout (where the
 * pauses are cut), then the editor starting. One percentage runs over all of
 * them, each part's share from how long it took on this Mac (see `estimates`).
 *
 * What reports real progress: the captions, once per minute of video (the
 * speech model's own progress lines); the working copy, by the seconds of video
 * ffmpeg has written. The face layout and the editor starting report nothing,
 * so the bar waits there; the editor's part ends at 99%, and 100% shows only
 * when the editor is on screen (`editorWaitJs`).
 */
import { BRAND, controlsCss, tokensCss } from "./theme";

/** A part of making a reel: the pipeline's stages, then the editor starting. */
export type Part = "pauses" | "words" | "copy" | "layout" | "open";
/** The step the screen names. */
export type MakeStage = "captions" | "pauses" | "opening";

const PARTS: Part[] = ["pauses", "words", "copy", "layout", "open"];

/**
 * About how many seconds each part takes for a video this long, measured on
 * 19 December 2026 with a 5 s and a 170 s clip: the words take 8.6 s and 30 s,
 * the working copy 3.4 s and 57 s, the face 3.5 s, the editor 1 to 2 s plus its page.
 */
export function estimates(duration: number): Record<Part, number> {
  const d = Number.isFinite(duration) && duration > 0 ? duration : 30;
  return { pauses: 0.2, words: 7.9 + 0.13 * d, copy: 1.8 + 0.33 * d, layout: 3.5, open: 2.5 };
}

/** The whole percentage, from 0, when `part` is `fraction` done. Whole numbers, at most 99. */
export function percentAt(duration: number, part: Part, fraction: number): number {
  const e = estimates(duration);
  const total = PARTS.reduce((sum, p) => sum + e[p], 0);
  const before = PARTS.slice(0, PARTS.indexOf(part)).reduce((sum, p) => sum + e[p], 0);
  const f = Math.min(1, Math.max(0, Number.isFinite(fraction) ? fraction : 0));
  return Math.min(99, Math.floor(((before + e[part] * f) / total) * 100));
}

/** The captions are written before any pause is cut: the words decide the cut. */
export const stageOf = (part: Part): MakeStage => (part === "pauses" || part === "words" ? "captions" : part === "open" ? "opening" : "pauses");

export const TEXT = {
  title: "Making your reel",
  captions: "Writing the captions",
  pauses: "Cutting the pauses",
  opening: "Opening your reel",
  longer: "This video takes a bit longer",
  cancel: "Cancel",
  failedTitle: "Your reel couldn’t be made",
  failedText: "Your original video hasn’t changed. Try again or choose another one.",
  again: "Try again",
  pick: "Choose another video",
  nospeechTitle: "No speech found",
  nospeechText: "Choose a video where someone is talking.",
} as const;

/** The screen's look, shared with the cover over the editor so the last moment looks the same. */
const LOOK = `
  .re-making { position: fixed; inset: 0; z-index: 2147483647; display: grid; place-content: center; justify-items: center; background: #0b0e16; color: #e8ecf4;
    font: 13px/1.4 -apple-system, BlinkMacSystemFont, "SF Pro Text", sans-serif; -webkit-font-smoothing: antialiased; text-align: center; }
  .re-making h1 { margin: 0 0 16px; font-size: 15px; line-height: 20px; font-weight: 600; color: #e8ecf4; outline: none; }
  .re-making .re-bar { width: 320px; height: 3px; border-radius: 999px; background: #232b3c; overflow: hidden; }
  .re-making .re-bar i { display: block; height: 100%; width: 100%; border-radius: 999px; background: #5b8ef7; transform: scaleX(var(--done, 0)); transform-origin: left; transition: transform 0.2s linear; }
  .re-making .re-row { width: 320px; display: flex; justify-content: space-between; gap: 16px; margin-top: 10px; font-size: 13px; font-weight: 400; color: #94a0b8; }
  .re-making .re-row b { font-weight: 400; font-variant-numeric: tabular-nums; }
  .re-making .re-cancel { margin-top: 20px; height: 32px; padding: 0 10px; border: 0; border-radius: 8px; background: none; color: #94a0b8; font: inherit; font-size: 13px; font-weight: 500; cursor: pointer; }
  .re-making .re-cancel:hover { color: #e8ecf4; }
  .re-making .re-cancel:focus-visible { outline: 2px solid #5b8ef7; outline-offset: 2px; }
  .re-making .re-name { margin: 0; font-size: 15px; font-weight: 600; color: #e8ecf4; max-width: 30em; overflow-wrap: anywhere; }
  .re-making[hidden] { display: none; }
  .re-sr { position: absolute; width: 1px; height: 1px; overflow: hidden; clip-path: inset(50%); white-space: nowrap; }
  @media (prefers-reduced-motion: reduce) { .re-making .re-bar i { transition: none; } }`;

/** Text into JSON that can sit inside a <script>. */
const data = (value: unknown) => JSON.stringify(value).replace(/</g, "\\u003c");

/** The screen for a new reel made from `file`, an absolute path on this Mac. */
export function makingHtml(file: string): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>${BRAND}</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
<style>
  ${tokensCss()}
  ${controlsCss()}
  html, body { margin: 0; height: 100%; background: #0b0e16; }
  ${LOOK}
  .re-problem p { margin: 0 0 20px; max-width: 34ch; font-size: 13px; line-height: 19px; color: #94a0b8; text-wrap: pretty; }
  .re-problem h1 { margin-bottom: 6px; }
  .re-actions { display: flex; gap: 8px; justify-content: center; }
</style></head>
<body>
<main class="re-making" data-making>
  <h1 tabindex="-1">${TEXT.title}</h1>
  <div class="re-bar" role="progressbar" aria-label="${TEXT.title}" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
  <div class="re-row"><span data-step>${TEXT.captions}</span><b data-percent>0%</b></div>
  <button class="re-cancel" data-act="cancel">${TEXT.cancel}</button>
</main>
<main class="re-making re-problem" data-problem hidden>
  <h1 tabindex="-1" data-problem-title></h1>
  <p data-problem-text></p>
  <div class="re-actions" data-actions></div>
</main>
<p class="re-sr" aria-live="polite" data-said></p>
<script>
const file = ${data(file)};
const TEXT = ${data(TEXT)};
const $ = (s) => document.querySelector(s);
const app = window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.reelseasy;
const tell = (m) => app && app.postMessage(m);
const post = async (path, body) => {
  const r = await fetch(path, { method: "POST", headers: { "X-Reel-Editor": "1", "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(j.error || "failed");
  return j;
};
const bar = $(".re-bar"), step = $("[data-step]"), percent = $("[data-percent]"), said = $("[data-said]");
let job = null, shown = 0, started = 0, stopped = false, wait = 0;

// The percentage only goes up, and the step is told to VoiceOver once, when it changes.
function show(stage, value) {
  shown = Math.max(shown, Math.min(100, Math.floor(value) || 0));
  bar.style.setProperty("--done", shown / 100);
  bar.setAttribute("aria-valuenow", shown);
  percent.textContent = shown + "%";
  const text = stage !== "opening" && Date.now() - started > 60000 ? TEXT.longer : TEXT[stage];
  if (step.textContent !== text) { step.textContent = text; said.textContent = text; }
}

async function start() {
  stopped = false; job = null; shown = 0; started = Date.now();
  $("[data-problem]").hidden = true;
  $("[data-making]").hidden = false;
  step.textContent = "";
  show("captions", 0);
  tell("making:1");
  try {
    job = (await post("/api/reel/start", { file })).job;
  } catch { return problem("failed"); }
  if (stopped) return post("/api/reel/cancel", { job }).catch(() => {});
  follow();
}

async function follow() {
  if (stopped) return;
  let view;
  try { view = await (await fetch("/api/reel/job?id=" + encodeURIComponent(job))).json(); } catch { view = null; }
  if (stopped) return;
  if (!view || view.state === "failed") return problem(view && view.problem === "nospeech" ? "nospeech" : "failed");
  if (view.state === "done") return open(view.slug);
  if (view.state === "running") show(view.stage || "captions", view.percent);
  wait = setTimeout(follow, 250);
}

// The last moment: the editor starts. It can't tell how far it got, so 99% until it is on screen.
async function open(slug) {
  show("opening", 99);
  try {
    const { url } = await post("/api/open", { slug });
    if (stopped) return;
    const next = new URL(url);
    next.searchParams.set("making", job);
    location.href = next.href;
  } catch { problem("failed"); }
}

// Cancel throws the reel away and goes back to the start screen. The video itself is never touched.
async function cancel(stay) {
  if (stopped) return;
  stopped = true;
  clearTimeout(wait);
  if (job) await post("/api/reel/cancel", { job }).catch(() => {});
  tell("making:0");
  if (!stay) location.href = "/";
}
window.reelseasyCancel = cancel;

function problem(kind) {
  stopped = true;
  clearTimeout(wait);
  tell("making:0");
  const none = kind === "nospeech";
  $("[data-making]").hidden = true;
  $("[data-problem]").hidden = false;
  $("[data-problem-title]").textContent = none ? TEXT.nospeechTitle : TEXT.failedTitle;
  $("[data-problem-text]").textContent = none ? TEXT.nospeechText : TEXT.failedText;
  const acts = none ? [["pick", TEXT.pick]] : [["again", TEXT.again], ["pick", TEXT.pick]];
  $("[data-actions]").replaceChildren(...acts.map(([act, label], i) => {
    const b = document.createElement("button");
    b.dataset.act = act;
    b.textContent = label;
    if (i === 0) b.className = "primary";
    return b;
  }));
  $("[data-problem-title]").focus();
}

function pick() {
  if (app) app.postMessage("pick");
  else location.href = "/";
}
window.reelseasyPicked = (path) => { location.href = "/making?file=" + encodeURIComponent(path); };

document.addEventListener("click", (event) => {
  const b = event.target.closest("button[data-act]");
  if (!b) return;
  if (b.dataset.act === "cancel") cancel();
  if (b.dataset.act === "again") start();
  if (b.dataset.act === "pick") pick();
});
document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    event.preventDefault();
    if (!$("[data-making]").hidden) cancel();
    else location.href = "/";
  }
  // Return on a problem's headline runs its main button.
  if (event.key === "Enter" && event.target.matches("[data-problem-title]")) {
    event.preventDefault();
    $("[data-actions] .primary").click();
  }
});
start();
</script>
</body></html>`;
}

/**
 * Loaded into the editor's page by the app, first thing. Studio shows its own
 * "Connecting to project…" while it starts; the skin hides it, and this puts
 * our screen there instead until the timeline is on screen:
 * - for a reel being made (`?making=<job>`), the last moment again, at 99%,
 *   with Cancel; 100% when the editor is ready, then it goes;
 * - for a reel that already exists, nothing for half a second, then only
 *   "Opening <name>" (`?name=`).
 * The app keeps the page's address from before Studio rewrites it in
 * `window.__reelseasyOpen`.
 */
export function editorWaitJs(home = ""): string {
  return `(function () {
  if (window.__reelseasyWait || window !== top) return;
  window.__reelseasyWait = true;
  var q = new URLSearchParams(window.__reelseasyOpen || location.search);
  var job = q.get("making"), name = q.get("name") || "";
  var HOME = ${data(home)}, TEXT = ${data(TEXT)};
  function ready() {
    var body = document.body;
    if (!body) return false;
    var text = body.textContent || "";
    return !/Connecting to project|Waiting for preview server/.test(text) && !!document.querySelector("[data-timeline-row]");
  }
  var style = document.createElement("style");
  style.textContent = ${data(LOOK)};
  var cover = null, began = Date.now();
  function build(html) {
    (document.head || document.documentElement).appendChild(style);
    cover = document.createElement("div");
    cover.className = "re-making";
    cover.innerHTML = html;
    document.documentElement.appendChild(cover);
  }
  function cancel() {
    location.href = HOME + "/?cancel=" + encodeURIComponent(job);
  }
  if (job) {
    build('<h1 tabindex="-1"></h1><div class="re-bar" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="99"><i style="--done: 0.99"></i></div>' +
      '<div class="re-row"><span></span><b>99%</b></div><button class="re-cancel"></button>');
    cover.querySelector("h1").textContent = TEXT.title;
    cover.querySelector(".re-bar").setAttribute("aria-label", TEXT.title);
    cover.querySelector(".re-row span").textContent = TEXT.opening;
    cover.querySelector(".re-cancel").textContent = TEXT.cancel;
    cover.querySelector(".re-cancel").addEventListener("click", cancel);
    document.addEventListener("keydown", function esc(event) {
      if (event.key !== "Escape" || !cover) return;
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }, true);
  } else {
    setTimeout(function () {
      if (cover || ready()) return;
      build('<p class="re-name" role="status"></p>');
      cover.querySelector(".re-name").textContent = name ? "Opening " + name : TEXT.opening;
    }, 500);
  }
  function done() {
    if (!cover) return;
    if (job) {
      cover.querySelector(".re-bar i").style.setProperty("--done", "1");
      cover.querySelector(".re-bar").setAttribute("aria-valuenow", "100");
      cover.querySelector(".re-row b").textContent = "100%";
    }
    var gone = cover;
    cover = null;
    setTimeout(function () { gone.remove(); }, job ? 250 : 0);
  }
  (function look() {
    if (ready() || Date.now() - began > 60000) return done();
    setTimeout(look, 100);
  })();
})();`;
}
