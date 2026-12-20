/**
 * The first launch: one card over the start screen (dimmed behind it), in up
 * to four steps. Welcome, which starts the first-run download (only when there
 * is one, see downloads.ts); the download itself; "Edit by asking", which
 * connects Claude Code or Codex; and "All set", which picks the first video.
 *
 * Shown by server.ts until it is finished or skipped. Help > Welcome to
 * ReelsEasy brings it back.
 */
import { ASSISTANTS, type AssistantId } from "./assistant";
import { FORMATS } from "./clip";
import { total, type DownloadView } from "./downloads";
import { BRAND, controlsCss, TOKENS, tokensCss } from "./theme";

export type Step = { id: "welcome" | "download" | "ai" | "done" };

export function onboardingSteps(downloads?: DownloadView): Step[] {
  return [{ id: "welcome" }, ...(downloads ? [{ id: "download" } as const] : []), { id: "ai" }, { id: "done" }];
}

/** 640 MB, 1 GB, 1.2 GB. Also runs in the page, so it must stand on its own. */
export function size(bytes: number): string {
  return bytes >= 999.5e6 ? (bytes / 1e9).toFixed(1).replace(/\.0$/, "") + " GB" : Math.round(bytes / 1e6) + " MB";
}

/** What went wrong with a download, and what to do about it. */
const PROBLEMS = {
  offline: "It stopped because this Mac is offline. Check the connection, then try again.",
  space: "It stopped because the disk is full. Free some space, then try again.",
  server: "The download isn’t available right now. Try again in a few minutes.",
  damaged: "The download didn’t finish correctly. Download it again.",
  other: "It stopped before it was finished. Try again.",
};

/**
 * Every message on the card, word for word from the edge-case brief
 * (onboarding-edge-cases.md). [VALUES] are filled in by `fill` before they show.
 */
export const MESSAGES = {
  A1: { title: "You’re offline", text: "Connect to the internet to download the speech model.", main: "Try again" },
  A2: { title: "The download stopped", text: "Check your internet connection. The download continues from [PERCENT]%.", main: "Try again", second: "Cancel download" },
  A3: { title: "Not enough space on this Mac", text: "The speech model needs [SIZE]. Free up [MISSING SIZE] and try again.", main: "Try again", second: "Open Storage Settings" },
  A4: { title: "The download isn’t available right now", text: "Try again in a few minutes.", main: "Try again", second: "Cancel download" },
  A5: { title: "The download didn’t finish correctly", text: "Please download the speech model again.", main: "Download again" },
  V2: { title: "ReelsEasy can’t open this file", text: "Choose a video in one of these formats: [FORMATS].", main: "Choose another video" },
  V3: { title: "One video at a time", text: "Drop the video you want to start with.", main: "Choose a video" },
  V4: { title: "This video has no sound", text: "ReelsEasy needs to hear speech to cut and caption a video.", main: "Choose another video" },
  V7: { title: "This video is wide", text: "Reels are upright, so the sides will be cut off.", main: "Use it anyway", second: "Choose another video" },
  V9: { title: "Getting your video from iCloud", text: "[PERCENT]%", second: "Cancel" },
  V9offline: { title: "Your video is still in iCloud", text: "Connect to the internet to download it.", main: "Try again" },
  V5: { title: "No speech found", text: "Choose a video where someone is talking.", main: "Choose another video" },
  B3: { title: "Sign in to [TOOL] first", text: "Open [TOOL], sign in, then come back here.", main: "Try again", second: "Not now" },
  B4: { title: "Couldn’t connect to [TOOL]", text: "Check that [TOOL] opens on this Mac, then try again.", main: "Try again", second: "Not now" },
  D2: { title: "Your reel couldn’t be made", text: "Your original video hasn’t changed. Try again or choose another one.", main: "Try again", second: "Choose another video" },
} satisfies Record<string, { title: string; text: string; main?: string; second?: string }>;

/** Puts the values into a message. A value left out is a bug, never brackets on screen. Also runs in the page. */
export function fill(text: string, values: Record<string, string>): string {
  return text.replace(/\[([A-Z ]+)\]/g, (_, key: string) => {
    if (values[key] === undefined) throw new Error("No value for " + key);
    return values[key];
  });
}

/**
 * For any page that shows the download: `post`, `size`, and `watchDownload`,
 * which calls back with every new state until the download is done or stops.
 */
export function downloadJs(): string {
  return `
  const size = ${size.toString()};
  const PROBLEMS = ${JSON.stringify(PROBLEMS)};
  const sum = (view, part) => view.items.reduce((all, item) => all + item[part], 0);
  async function post(path, body) {
    const res = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json", "X-Reel-Editor": "1" }, body: JSON.stringify(body || {}) });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || "Something went wrong");
    return data;
  }
  let watching = false;
  async function watchDownload(show) {
    if (watching) return;
    watching = true;
    let first;
    for (;;) {
      const view = await fetch("/api/download").then((r) => r.json(), () => null);
      if (view && view.items) {
        const got = sum(view, "received"), all = sum(view, "bytes"), now = Date.now();
        first = first || { got, now };
        // The time left is a guess from the speed so far: say nothing until there are a few seconds to go by.
        const speed = now - first.now > 3000 ? (got - first.got) / (now - first.now) : 0;
        const minutes = speed > 0 ? Math.ceil((all - got) / speed / 60000) : 0;
        const left = !minutes ? "" : minutes === 1 ? "about a minute left" : "about " + minutes + " minutes left";
        show(view, { got, all, percent: Math.floor((got / all) * 100), left, text: size(got) + " of " + size(all) + (left ? ", " + left : "") });
        if (view.state !== "downloading") break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    watching = false;
  }
`;
}

/** Bars of a made-up waveform: loud in speech, nearly flat in a pause. */
function wave(count: number, seed: number): string {
  const bars = Array.from({ length: count }, (_, i) => {
    const swing = Math.abs(Math.sin((i + seed) * 1.7) * 0.6 + Math.sin((i + seed) * 0.63) * 0.4);
    const height = 4 + swing * 14;
    return `<rect x="${i * 4}" y="${(20 - height).toFixed(1)}" width="2" height="${height.toFixed(1)}" rx="1"/>`;
  }).join("");
  return `<svg viewBox="0 0 ${count * 4} 20" preserveAspectRatio="none" aria-hidden="true">${bars}</svg>`;
}

/** Pieces of a cut, as the editor's top row shows them. */
const pieces = (widths: number[]) =>
  widths.map((w, i) => `<div class="pc" style="width:${w}px"><span>P${i + 1}</span>${wave(Math.round(w / 4), i * 9)}</div>`).join("");

/** The timeline, drawn (the canvas used a screenshot with a real face in it, which stays out of this public repo). */
function timeline(close = false): string {
  const tools = Array.from({ length: 7 }, (_, i) => `<i${i === 4 ? ' class="on"' : ""}></i>`).join("");
  const ruler = ["00:00", "00:02", "00:04", "00:06"].map((t, i) => `<span style="left:${150 + i * 150}px">${t}</span>`).join("");
  const caps = Array.from({ length: 12 }, (_, i) => `<i style="left:${i * 40}px"></i>`).join("");
  return `<div class="shot tl${close ? " close" : ""}"><div class="tl-in">
      <div class="tl-tab"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="M2 4h12M2 8h8M2 12h10" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>Timeline</div>
      <div class="tl-tools">${tools}</div>
      <div class="tl-ruler">${ruler}</div>
      <div class="tl-row"><b>P1 <em>3</em></b><div class="tl-lane">${pieces([150, 218, 240])}</div></div>
      <div class="tl-row"><b>Captions</b><div class="tl-lane caps"><span>Captions</span>${caps}</div></div>
      <div class="tl-row"><b>Effects</b><div class="tl-lane"><div class="fx" style="left:230px">VHS</div><div class="fx sound" style="left:380px">whoosh</div></div></div>
      <div class="tl-head" aria-hidden="true"></div>
    </div></div>`;
}

const SEND = `<svg viewBox="0 0 256 256" aria-hidden="true"><path fill="currentColor" d="M208.49,120.49a12,12,0,0,1-17,0L140,69V216a12,12,0,0,1-24,0V69L64.49,120.49a12,12,0,0,1-17-17l72-72a12,12,0,0,1,17,0l72,72A12,12,0,0,1,208.49,120.49Z"/></svg>`;

const chat = `<div class="shot chat">
      <div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>
      <div class="talk">
        <p class="me">In my reel, zoom in on “built” and add a VHS filter</p>
        <div class="them"><img src="/brand/icon.png" alt=""><div><p>Done. The zoom and the VHS filter are on your timeline.</p><div class="mini">${pieces([90, 130, 150])}<div class="fx" style="left:180px">VHS</div></div></div></div>
        <div class="ask">Ask for another change<span>${SEND}</span></div>
      </div>
    </div>`;

// A real drop area (V1 to V9): the messages about a video show inside it.
const drop = `<div class="shot drop">
      <div class="drop-top" aria-hidden="true">${pieces([150, 200, 220])}</div>
      <div class="zone" data-zone role="group" aria-labelledby="h-zone">
        <div class="frame" aria-hidden="true" data-normal><svg viewBox="0 0 80 128"><rect x="1.5" y="1.5" width="77" height="125" rx="14"/><path class="arrow" d="M40 30v36M27 54l13 13 13-13"/><path class="line" d="M20 94h40"/><path class="line faint" d="M28 106h24"/></svg></div>
        <h2 id="h-zone" tabindex="-1">Drop your video here</h2>
        <p class="lead">Upright videos with your face in view work best</p>
        <div class="actions" data-msg-actions hidden></div>
      </div>
      <input type="file" accept=".mov,.mp4,.m4v" data-file hidden>
    </div>`;

/** A step: words on the left, a picture on the right. A label makes the picture an image; without one it is part of the step. */
const section = (id: Step["id"] | "making", first: boolean, words: string, picture: string, label?: string) =>
  `<section data-step="${id}"${first ? "" : " hidden"}>
    <div class="words"><img class="mark" src="/brand/icon.png" alt="${BRAND}">${words}</div>
    <div class="picture"${label ? ` role="img" aria-label="${label}"` : ""}>${picture}</div>
  </section>`;

/** The warning sign next to a message's headline: never colour alone. Same line style as the other icons. */
const WARN_SVG = `<svg class="warn" data-warn viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3.5 2.5 20h19L12 3.5Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linejoin="round"/><path d="M12 10v4.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/><circle cx="12" cy="17.3" r="1.2" fill="currentColor"/></svg>`;

const CHECK = `<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.5l3 3 6-7" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>`;

function welcomeStep(downloads?: DownloadView): string {
  const download = downloads && downloads.state !== "done";
  const paused = download && downloads.items.some((item) => item.received > 0);
  return section(
    "welcome",
    true,
    `<h1 id="h-welcome" tabindex="-1">Welcome to ${BRAND}</h1>
      <p class="lead">${BRAND} cuts the pauses and writes the captions in your videos.${download ? " To do that, it needs a speech model. You only download it once." : ""}</p>
      <div class="end">
        ${download ? `<p class="small">${size(total(downloads))}, with the video renderer. After that it works offline.</p>` : ""}
        <div class="actions" data-normal>${download ? `<button class="primary" data-download>${paused ? "Continue download" : "Download speech model"}</button>` : `<button class="primary" data-next="ai">Get started</button>`}</div>
        <div class="actions" data-msg-actions hidden></div>
      </div>`,
    timeline(),
    "The ReelsEasy timeline, with a video cut into pieces and its captions on the row below.",
  );
}

function downloadStep(cancel: boolean): string {
  return section(
    "download",
    false,
    `<h1 id="h-download" tabindex="-1" data-dl-title>Downloading the speech model</h1>
      <p class="lead" data-dl-text>When it’s done, you’re ready to use ${BRAND}.</p>
      <div class="end">
        <div data-progress><div class="bar" role="progressbar" aria-label="Speech model download" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
          <p class="small" data-dl-line></p><p class="small" data-dl-slow hidden>You can use other apps while it downloads.</p></div>
        <p class="ok" role="status" data-complete hidden>${CHECK}Download complete</p>
        <div class="actions" data-normal>
          <button class="primary" data-next="ai" hidden>Next</button>
          ${cancel ? `<button class="quiet edge" data-cancel>Cancel download</button>` : ""}
        </div>
        <div class="actions" data-msg-actions hidden></div>
      </div>`,
    timeline(true),
    "A close look at the timeline. The video is cut into pieces, with the captions on the row below.",
  );
}

const CHAT_LABEL = "A chat. Someone asks: in my reel, zoom in on built and add a VHS filter. ReelsEasy answers that both are on the timeline.";

function aiStep(tools: Record<AssistantId, boolean>, last?: string): string {
  const ids = Object.keys(ASSISTANTS) as AssistantId[];
  const text = `<h1 id="h-ai" tabindex="-1">Edit by asking</h1>`;
  if (!ids.some((id) => tools[id]))
    return section(
      "ai",
      false,
      `${text}
      <p class="lead">Type what you want to change in Claude Code or Codex, and it edits your reel. You can add one now or later.</p>
      <div class="tools">${ids.map((id) => `<button class="tool" data-get="${id}"><strong>${ASSISTANTS[id].name}</strong><span class="link">Get ${ASSISTANTS[id].name}</span></button>`).join("")}</div>
      <p class="small" role="status" data-ai-line></p>
      <div class="end"><div class="actions">
        <button class="primary" data-none>Continue without AI</button>
        <button class="quiet" data-recheck>Check again</button>
      </div></div>`,
      chat,
      CHAT_LABEL,
    );
  // B1: the one used last, if it is still here; else the first one in the list that is.
  const chosen = ids.find((id) => id === last && tools[id]) ?? ids.find((id) => tools[id])!;
  return section(
    "ai",
    false,
    `${text}
      <p class="lead">Type what you want to change in Claude Code or Codex, and it edits your reel. This step is optional.</p>
      <div class="tools" data-normal>${ids.map((id) => `<button class="tool" data-tool="${id}" aria-pressed="${id === chosen}"><strong>${ASSISTANTS[id].name}</strong><span>${tools[id] ? "On this Mac" : "Not installed"}</span></button>`).join("")}</div>
      <p class="small" role="status" data-ai-line></p>
      <div class="end"><div class="actions" data-normal>
        <button class="primary" data-connect>Connect</button>
        <button class="quiet" data-recheck hidden>Check again</button>
        <button class="quiet" data-none>Not now</button>
      </div>
      <div class="actions" data-msg-actions hidden></div></div>`,
    chat,
    CHAT_LABEL,
  );
}

/** D1: the first reel being made, laid out like the download. Opened in the editor when it is done. */
const makingStep = section(
  "making",
  false,
  `<h1 id="h-making" tabindex="-1">Making your first reel</h1>
      <p class="lead" data-make-text aria-live="polite">Finding the pauses</p>
      <div class="end">
        <div data-make-progress><div class="bar" role="progressbar" aria-label="First reel" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0"><i></i></div>
          <p class="small" data-make-line>0%</p></div>
        <div class="actions" data-normal><button class="quiet edge" data-make-cancel>Cancel</button></div>
        <div class="actions" data-msg-actions hidden></div>
      </div>`,
  timeline(true),
  "A close look at the timeline. The video is cut into pieces, with the captions on the row below.",
);

const doneStep = section(
  "done",
  false,
  `<h1 id="h-done" tabindex="-1">All set. Try it out</h1>
      <p class="lead">Pick a video where you talk to the camera. It’s cut and captioned in up to a minute.</p>
      <div class="end">
        <p class="ok" data-connected hidden>${CHECK}<span></span></p>
        <div class="actions">
          <button class="primary" data-pick>Choose a video</button>
          <button class="quiet" data-skip>Skip for now</button>
        </div>
      </div>`,
  drop,
);

/** The page head both cards share: the card over the dimmed start screen, and its pictures. */
const cardHead = () => `<!doctype html>
<html lang="en">
<head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${BRAND}</title>
<link rel="icon" href="/brand/icon.png">
<style>
  ${tokensCss()}
  ${controlsCss()}
  * { box-sizing: border-box; }
  [hidden] { display: none !important; }
  ::selection { background: color-mix(in oklab, var(--accent) 45%, transparent); }
  html, body { height: 100%; }
  body { margin: 0; background: var(--bg); color: var(--ink); font: 16px/1.5 -apple-system, "SF Pro Text", system-ui, sans-serif; -webkit-font-smoothing: antialiased; overflow: hidden; }

  /* The start screen, dimmed behind the card. */
  .behind { position: fixed; inset: 0; width: 100%; height: 100%; border: 0; pointer-events: none; }
  .scrim { position: fixed; inset: 0; background: rgba(5, 7, 12, 0.66); }
  .stage { position: fixed; inset: 0; display: grid; grid-template-columns: minmax(0, 1fr); place-items: center; padding: 24px; overflow: auto; }

  .card { width: 100%; max-width: 920px; border-radius: 20px; background: #111827; box-shadow: 0 30px 80px rgba(0, 0, 0, 0.6); overflow: hidden; }
  section { display: grid; grid-template-columns: 440px 480px; height: 540px; }
  .words { display: flex; flex-direction: column; padding: 40px 44px; min-width: 0; }
  .mark { display: block; width: 44px; height: 44px; margin-bottom: 28px; }
  h1 { margin: 0; font-size: 44px; line-height: 1.04; font-weight: 700; letter-spacing: -0.035em; text-wrap: balance; outline: none; }
  .words > p { margin: 18px 0 0; font-size: 16px; line-height: 1.5; color: #b4bed1; text-wrap: pretty; }
  .end { margin-top: auto; padding-top: 20px; }
  .small { margin: 10px 0 0; font-size: 13px; line-height: 1.5; color: #a7b2c7; text-wrap: pretty; font-variant-numeric: tabular-nums; }
  .small:empty { display: none; }
  .end > .small:first-child { margin: 0 0 14px; }
  .error { color: var(--danger); }
  .actions { display: flex; align-items: center; gap: 4px; min-height: 44px; flex-wrap: wrap; }
  .actions button { height: 44px; font-size: 15px; white-space: nowrap; }
  .actions .primary { padding: 0 18px; }
  .actions .quiet { padding: 0 12px; color: #94a0b8; }
  .actions .quiet.edge:first-child, .actions [hidden] + .quiet.edge { margin-left: -12px; }
  .ok { display: flex; align-items: center; gap: 8px; margin: 0 0 20px; font-size: 15px; line-height: 20px; font-weight: 600; color: #8fe6b8; }
  .ok svg { width: 18px; height: 18px; flex: none; }
  h1 .warn, h2 .warn { display: block; width: 30px; height: 30px; margin-bottom: 12px; color: ${TOKENS.danger}; }

  .bar { height: 8px; border-radius: 4px; background: #26324c; overflow: hidden; }
  .bar i { display: block; height: 100%; width: 100%; background: var(--accent); transform: scaleX(var(--done, 0)); transform-origin: left; transition: transform 0.5s linear; }
  [data-progress] { margin-bottom: 16px; }

  .tools { display: flex; flex-direction: column; gap: 8px; margin-top: 20px; }
  button.tool { width: 100%; height: 52px; padding: 0 16px; display: flex; align-items: center; justify-content: space-between; gap: 12px; border-radius: 10px; border: 1.5px solid #2f384c; background: #161e2f; text-align: left; }
  button.tool:hover { background: #1b2438; }
  button.tool[aria-pressed="true"] { border-color: #5b8ef7; background: #1d2d50; }
  .tool strong { font-size: 15px; font-weight: 600; }
  .tool span { font-size: 13px; font-weight: 400; color: #a7b2c7; }
  .tool span.link { font-weight: 600; color: #8fb6ff; }

  /* The pictures: the logo's colours, and a look at the app. */
  .picture { position: relative; overflow: hidden; background: linear-gradient(150deg, ${TOKENS.brandFrom}, ${TOKENS.brandTo}); }
  .shot { position: absolute; left: 32px; top: 78px; width: 595px; height: 384px; border-radius: 14px; overflow: hidden; background: #0d131f; color: var(--ink); box-shadow: 0 24px 60px rgba(60, 0, 30, 0.5), 0 0 0 1px rgba(255, 255, 255, 0.14); font-size: 13px; }
  .tl-in { position: relative; height: 100%; transform-origin: 0 200px; }
  .tl.close .tl-in { transform: scale(1.45); }
  .tl-tab { display: flex; align-items: center; gap: 8px; height: 44px; padding: 0 16px; font-size: 15px; font-weight: 600; border-bottom: 1px solid var(--line); }
  .tl-tab svg { width: 16px; height: 16px; color: var(--muted); }
  .tl-tools { display: flex; gap: 10px; height: 44px; align-items: center; padding: 0 16px; border-bottom: 1px solid var(--line); }
  .tl-tools i { width: 22px; height: 22px; border-radius: 6px; background: #1f2940; }
  .tl-tools i.on { background: #2b3f6b; }
  .tl-ruler { position: relative; height: 30px; border-bottom: 1px solid var(--line); color: #a7b2c7; font: 600 12px ui-monospace, "SF Mono", monospace; }
  .tl-ruler span { position: absolute; top: 8px; }
  .tl-row { display: flex; height: 76px; border-bottom: 1px solid var(--line); }
  .tl-row > b { flex: none; width: 130px; padding: 0 16px; display: flex; align-items: center; gap: 6px; font-size: 15px; font-weight: 600; background: #0c111c; }
  .tl-row em { font-style: normal; font-size: 11px; padding: 1px 6px; border-radius: 9px; background: #1f2940; color: var(--muted); }
  .tl-lane { position: relative; flex: 1; display: flex; gap: 3px; align-items: center; padding: 0 0 0 18px; }
  .pc { flex: none; height: 54px; display: flex; flex-direction: column; justify-content: space-between; padding: 5px 8px 6px; border-radius: 7px; background: color-mix(in oklab, var(--accent) 26%, #101624); overflow: hidden; }
  .pc span { font-size: 12px; font-weight: 700; }
  .pc svg { width: 100%; height: 20px; fill: ${TOKENS.accentHover}; }
  .caps > span { position: absolute; left: 18px; top: 8px; font-weight: 700; font-size: 13px; }
  .caps i { position: absolute; top: 32px; margin-left: 18px; width: 34px; height: 32px; border-radius: 5px; background: #3a4a75; }
  .fx { position: absolute; top: 22px; height: 32px; padding: 0 12px; display: flex; align-items: center; border-radius: 7px; background: #5a3a8c; font-weight: 700; font-size: 12px; }
  .fx.sound { background: #2e5b55; }
  .tl-head { position: absolute; left: 330px; top: 88px; bottom: 0; width: 2px; background: ${TOKENS.accentHover}; }
  .tl-head::before { content: ""; position: absolute; left: -6px; top: -2px; width: 10px; height: 10px; border: 2px solid ${TOKENS.accentHover}; background: #0d131f; transform: rotate(45deg); }

  .chat { background: #fbfbfc; color: #1a1d24; box-shadow: 0 24px 60px rgba(60, 0, 30, 0.42); }
  .dots { position: absolute; left: 16px; top: 14px; display: flex; gap: 7px; }
  .dots i { width: 10px; height: 10px; border-radius: 50%; background: #d5d8de; }
  .talk { position: absolute; left: 24px; top: 42px; width: 400px; bottom: 20px; display: flex; flex-direction: column; }
  .talk p { margin: 0; font-size: 17px; line-height: 25px; }
  .me { align-self: flex-end; max-width: 320px; padding: 12px 18px; border-radius: 20px; background: #eeeff2; text-wrap: balance; }
  .them { display: flex; gap: 12px; margin-top: 18px; }
  .them img { width: 36px; height: 36px; flex: none; }
  .them > div { flex: 1; min-width: 0; padding-top: 5px; }
  .mini { position: relative; display: flex; gap: 3px; height: 92px; margin-top: 14px; padding: 10px; border-radius: 10px; overflow: hidden; background: #0d131f; color: var(--ink); align-items: flex-end; }
  .mini .fx { top: 10px; height: 24px; }
  .ask { margin-top: auto; height: 52px; padding: 0 8px 0 18px; display: flex; align-items: center; justify-content: space-between; border-radius: 26px; border: 1.5px solid #d9dce3; background: #fff; color: #656b78; font-size: 16px; }
  .ask span { width: 36px; height: 36px; border-radius: 50%; background: #1a1d24; color: #fff; display: grid; place-items: center; }
  .ask svg { width: 18px; height: 18px; }

  .drop-top { display: flex; gap: 3px; height: 77px; padding: 10px 14px; background: #0c111c; border-bottom: 1px solid var(--line); }
  .drop-top .pc { height: 56px; }
  .zone { position: absolute; left: 14px; top: 90px; width: 420px; height: 280px; border: 2.5px dashed ${TOKENS.accentHover}; border-radius: 10px; background: #111c33; display: flex; flex-direction: column; align-items: center; justify-content: flex-end; padding-bottom: 22px; text-align: center; }
  .zone h2 { margin: 0; font-size: 30px; line-height: 36px; font-weight: 700; letter-spacing: -0.03em; outline: none; }
  .zone .lead { margin: 4px 0 0; font-size: 16px; line-height: 24px; color: #b9c2d4; }
  .zone { transition: background 0.15s, border-color 0.15s; }
  .zone.over { border-style: solid; border-color: #fff; background: #1d2f57; }
  .zone[data-msg] { justify-content: center; padding: 20px 32px; }
  .zone[data-msg] h2 { font-size: 24px; line-height: 30px; text-wrap: balance; }
  .zone[data-msg] .lead { text-wrap: pretty; }
  .zone h2 .warn { margin: 0 auto 10px; width: 28px; height: 28px; }
  .zone .actions { justify-content: center; margin-top: 16px; }
  .zone[aria-busy="true"] { opacity: 0.6; }
  .frame { position: absolute; left: 50%; top: 28px; width: 80px; height: 128px; transform: translateX(-50%); }
  .frame svg { display: block; width: 100%; height: 100%; fill: none; stroke: ${TOKENS.ink}; stroke-width: 2.5; stroke-linecap: round; stroke-linejoin: round; }
  .frame .arrow { stroke: ${TOKENS.accentHover}; stroke-width: 3.5; transition: transform 0.15s; }
  .frame .line { stroke-width: 6; opacity: 0.85; }
  .frame .faint { opacity: 0.4; }
  .zone.over .frame .arrow { stroke: #fff; transform: translateY(4px); }

  @media (max-width: 960px) {
    .card { max-width: 560px; }
    section { grid-template-columns: minmax(0, 1fr); height: auto; min-height: 480px; }
    .picture { display: none; }
    /* The last step keeps its drop area: that is where a video's problems are told. */
    [data-step="done"] .picture { display: block; height: 320px; }
    [data-step="done"] .shot { left: 16px; right: 16px; top: 16px; bottom: 16px; width: auto; height: auto; }
    .drop-top { display: none; }
    .zone { left: 12px; right: 12px; top: 12px; bottom: 12px; width: auto; height: auto; }
    .zone .frame { display: none; }
    .zone { justify-content: center; }
  }
  @media (max-width: 560px) {
    .stage { padding: 12px; }
    .words { padding: 28px 24px; }
    h1 { font-size: 34px; }
  }
  @media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }
</style>
</head>
`;

/** `back`: where Connect AI returns to when done; the start screen, or the editor it was opened from (checked by the server). */
export function onboardingHtml(view: { tools: Record<AssistantId, boolean>; last?: string; downloads?: DownloadView; cancel?: boolean; resume?: "ai"; back?: string }): string {
  const { tools, last, downloads, cancel = false, resume, back = "/" } = view;
  const steps = onboardingSteps(downloads);
  return `${cardHead()}<body>
<iframe class="behind" src="/?start" title="" aria-hidden="true" inert tabindex="-1"></iframe>
<div class="scrim" aria-hidden="true"></div>
<div class="stage">
  <div class="card" role="dialog" aria-modal="true" aria-labelledby="h-welcome">
    ${welcomeStep(downloads)}
    ${downloads ? downloadStep(cancel) : ""}
    ${aiStep(tools, last)}
    ${doneStep}
    ${makingStep}
  </div>
</div>
<script>
  ${downloadJs()}
  const $ = (q, from) => (from || document).querySelector(q);
  const all = (q, from) => [...(from || document).querySelectorAll(q)];
  const steps = ${JSON.stringify(steps.map((s) => s.id))};
  const tools = ${JSON.stringify(tools)};
  const names = ${JSON.stringify(Object.fromEntries(Object.entries(ASSISTANTS).map(([id, a]) => [id, a.name])))};
  let at = "welcome";

  // Connect AI and Change AI on the start screen open this step alone, and it goes back there when done.
  const connectOnly = new URLSearchParams(location.search).has("connect");
  const chosenBefore = ${JSON.stringify(last ?? "")};
  const back = ${JSON.stringify(back)};
  function go(id, focus) {
    if (id === "ai" && at !== "ai" && !connectOnly) post("/api/welcome/step", { step: "ai" }).catch(() => {});
    at = id;
    all("section").forEach((s) => (s.hidden = s.dataset.step !== id));
    $(".card").setAttribute("aria-labelledby", "h-" + id);
    history.replaceState(null, "", "#" + id);
    if (focus) $("#h-" + id).focus();
  }

  // Messages: the headline and text on the left are replaced, the picture stays. Nothing opens on top.
  const MESSAGES = ${JSON.stringify(MESSAGES)};
  const fill = ${fill.toString()};
  const canCancel = ${cancel};
  const WARN = ${JSON.stringify(WARN_SVG)};
  const sectionOf = (id) => $('[data-step="' + id + '"]');
  /** Shows message \`id\` on a step. \`acts\` names what its buttons do: [main, second]. Only refocuses when the message changes. */
  // \`where\` is a step, or an element with its own headline, text and buttons (the drop area).
  function say(where, id, values, acts) {
    const s = typeof where === "string" ? sectionOf(where) : where, m = MESSAGES[id], h = $("h1, h2", s), p = $(".lead", s);
    const fresh = s.dataset.msg !== id;
    if (!s.dataset.msg) { h.dataset.was = h.innerHTML; p.dataset.was = p.textContent; }
    s.dataset.msg = id;
    const title = fill(m.title, values || {}), text = fill(m.text, values || {});
    if (h.textContent !== title) { h.innerHTML = WARN; h.append(title); }
    p.textContent = text;
    // A number going up (iCloud, A2) changes the text only: focus and buttons stay where they are.
    if (!fresh) return;
    const box = $("[data-msg-actions]", s);
    box.innerHTML = "";
    [[m.main, acts[0], "primary"], [m.second, acts[1], "quiet"]].forEach(([label, act, kind]) => {
      if (!label || !act) return;
      const b = document.createElement("button");
      b.className = kind;
      b.dataset.act = act;
      b.textContent = label;
      box.append(b);
    });
    all("[data-normal]", s).forEach((n) => (n.hidden = true));
    box.hidden = false;
    if (s.closest("section") === sectionOf(at)) h.focus();
  }
  function unsay(where) {
    const s = typeof where === "string" ? sectionOf(where) : where;
    if (!s || !s.dataset.msg) return;
    const h = $("h1, h2", s), p = $(".lead", s);
    h.innerHTML = h.dataset.was;
    p.textContent = p.dataset.was;
    delete s.dataset.msg;
    all("[data-normal]", s).forEach((n) => (n.hidden = false));
    $("[data-msg-actions]", s).hidden = true;
  }
  // Return on a message's headline runs its main button.
  document.addEventListener("keydown", (event) => {
    const s = event.target.closest && event.target.closest("[data-msg]");
    const main = s && $("[data-msg-actions] .primary", s);
    if (event.key === "Enter" && main && /^H[12]$/.test(event.target.tagName)) { event.preventDefault(); main.click(); }
  });

  // The download: its step follows it. Problems before anything came show on the welcome, the rest on the download.
  const got = (view) => view.items.reduce((all, item) => all + item.received, 0);
  const whole = (view) => view.items.reduce((all, item) => all + item.bytes, 0);
  function problemOf(view) {
    if (view.state !== "failed") return null;
    const early = got(view) === 0 && (view.problem === "offline" || view.problem === "space");
    const percent = String(Math.floor((got(view) / whole(view)) * 100));
    const cancel = canCancel ? "cancel" : null;
    if (view.problem === "offline") return early ? ["welcome", "A1", {}, ["retry"]] : ["download", "A2", { PERCENT: percent }, ["retry", cancel]];
    if (view.problem === "space") return [early ? "welcome" : "download", "A3", { SIZE: size(view.needed || whole(view) - got(view)), "MISSING SIZE": size(Math.max(0, (view.needed || 0) - (view.free || 0))) }, ["retry", "storage"]];
    if (view.problem === "damaged") return ["download", "A5", {}, ["retry"]];
    return ["download", "A4", {}, ["retry", cancel]];
  }
  function showDownload(view, sum) {
    const busy = view.state === "downloading", done = view.state === "done";
    const problem = problemOf(view);
    $("[data-download]") && ($("[data-download]").textContent = got(view) > 0 && view.state === "idle" ? "Continue download" : "Download speech model");
    if (view.state === "idle") { unsay("download"); if (at === "download") go("welcome", true); return; }
    if (!problem || problem[0] !== "welcome") unsay("welcome");
    if (!problem || problem[0] !== "download") unsay("download");
    if (problem) {
      if (at !== problem[0]) go(problem[0]);
      say(...problem);
    } else {
      if (at === "welcome" && (busy || done)) go("download", true);
      $("[data-dl-title]").textContent = done ? "Ready to cut and caption" : "Downloading the speech model";
      $("[data-dl-text]").textContent = done ? "Your videos stay on this Mac. ${BRAND} never uploads them." : "When it’s done, you’re ready to use ${BRAND}.";
    }
    $("[data-progress]").hidden = done;
    $('[data-step="download"] .bar').setAttribute("aria-valuenow", String(sum.percent));
    $('[data-step="download"] .bar i').style.setProperty("--done", sum.got / sum.all);
    $("[data-dl-line]").textContent = busy ? sum.percent + "%" + (sum.left ? ", " + sum.left : "") : "";
    $("[data-dl-slow]").hidden = !(busy && sum.minutes > 5);
    $("[data-complete]").hidden = !done;
    $('[data-step="download"] [data-next]').hidden = !done;
    if ($("[data-cancel]")) $("[data-cancel]").hidden = !busy;
    if (done && at === "download" && (!document.activeElement || document.activeElement === document.body || document.activeElement.hasAttribute("data-cancel"))) $('[data-step="download"] [data-next]').focus();
  }
  // Follows the download until it is done, cancelled, or stopped for good. A lost connection is followed on: it comes back by itself.
  let following = false;
  async function follow() {
    if (following) return;
    following = true;
    let first;
    for (;;) {
      const view = await fetch("/api/download").then((r) => r.json(), () => null);
      if (view && view.items) {
        const g = got(view), all = whole(view), now = Date.now();
        if (view.state !== "downloading" || view.stalled) first = undefined;
        else first = first || { g, now };
        // The time left is a guess from the speed so far: say nothing until there are a few seconds to go by.
        const speed = first && now - first.now > 3000 ? (g - first.g) / (now - first.now) : 0;
        const minutes = speed > 0 ? Math.ceil((all - g) / speed / 60000) : 0;
        const left = !minutes ? "" : minutes === 1 ? "about a minute left" : "about " + minutes + " minutes left";
        showDownload(view, { got: g, all, percent: Math.floor((g / all) * 100), left, minutes });
        if (view.state === "done" || view.state === "idle" || (view.state === "failed" && view.problem !== "offline")) break;
      }
      await new Promise((r) => setTimeout(r, 500));
    }
    following = false;
  }
  async function download() {
    const view = await post("/api/download").catch(() => null);
    if (view && view.state === "failed" && got(view) === 0) { showDownload(view, { got: 0, all: whole(view), percent: 0, left: "", minutes: 0 }); return; }
    unsay("welcome");
    go("download", true);
    follow();
  }

  // Edit by asking: Connect remembers the choice and, for Claude Code, makes sure it is signed in.
  let pick = (all("[data-tool]").find((b) => b.getAttribute("aria-pressed") === "true") || {}).dataset;
  pick = pick && pick.tool;
  const line = (text, error) => { const l = $("[data-ai-line]"); l.textContent = text; l.classList.toggle("error", Boolean(error)); };
  function choose(id) {
    pick = id;
    all("[data-tool]").forEach((b) => b.setAttribute("aria-pressed", String(b.dataset.tool === id)));
    $("[data-connect]").textContent = tools[id] ? "Connect" : "Get " + names[id];
    $("[data-recheck]").hidden = true;
    line("");
  }
  function finish(said) {
    if (connectOnly) return void (location.href = back);
    const ok = $("[data-connected]");
    ok.hidden = !said;
    $("span", ok).textContent = said || "";
    go("done", true);
  }
  let waiting;
  function waitForSignIn() {
    clearInterval(waiting);
    const until = Date.now() + 10 * 60 * 1000;
    waiting = setInterval(async () => {
      if (Date.now() > until || at !== "ai" || pick !== "claude") return clearInterval(waiting);
      const c = await fetch("/api/claude").then((r) => r.json(), () => ({}));
      if (c.signedIn) { clearInterval(waiting); finish("Claude Code connected"); }
    }, 2000);
  }
  async function getTool(id) {
    await post("/api/assistant", { choice: id, open: true }).catch(() => {});
    line(names[id] + "’s page is open in your browser. Once it’s installed, press Check again.");
    $("[data-recheck]").hidden = false;
  }
  // B2: "Connecting…" can't be pressed twice, "Not now" still works, and after 20 s it has failed (B4).
  let tries = 0;
  const within = (work, ms) => Promise.race([work, new Promise((_, no) => setTimeout(() => no(new Error("No answer")), ms))]);
  async function connect() {
    if (!tools[pick]) return getTool(pick);
    const button = $("[data-connect]");
    if (button.disabled) return;
    const attempt = ++tries;
    const stillHere = () => attempt === tries && at === "ai";
    unsay("ai");
    line("");
    const was = button.textContent;
    button.disabled = true;
    button.textContent = "Connecting…";
    const result = await within((async () => {
      await post("/api/assistant", { choice: pick, open: false });
      if (pick !== "claude") return { done: names[pick] + " connected" };
      const c = await fetch("/api/claude").then((r) => r.json());
      // The Claude app signs in by itself; only Claude Code's command can say whether it is.
      if (c.via === "app") return { done: "Claude is ready" };
      if (c.signedIn) return { done: "Claude Code connected" };
      if (c.signedIn === null) return { done: "Claude Code is ready" };
      return { signIn: true };
    })(), 20000).catch(() => ({ failed: true }));
    button.disabled = false;
    button.textContent = was;
    if (!stillHere()) return;
    if (result.done) return finish(result.done);
    if (result.failed) return say("ai", "B4", { TOOL: names[pick] }, ["connect", "none"]);
    // Signed out: Claude's sign-in opens in the browser, and this step moves on by itself once it is done.
    // B3 only when that sign-in cannot be opened.
    const opened = await post("/api/claude/login").then(() => true, () => false);
    if (!stillHere()) return;
    if (!opened) return say("ai", "B3", { TOOL: names[pick] }, ["connect", "none"]);
    line("Sign in to Claude in your browser. This screen moves on by itself once you’re signed in.");
    button.textContent = "Open the sign-in again";
    waitForSignIn();
  }
  // B5: Check again asks quietly. Nothing new: one line, the buttons stay. Found: the AI step again, with it picked.
  async function recheck() {
    const found = await fetch("/api/tools").then((r) => r.json(), () => ({}));
    const now = $("[data-get]") ? Object.keys(names).some((id) => found[id]) : found[pick];
    if (now) { location.hash = "ai"; return location.reload(); }
    line("");
    setTimeout(() => line("Still not found. If you just installed one, open it once, then check again."), 50);
  }

  // A video for the first reel: picked, or dropped on the last step. Checked before the cut starts.
  const zone = $("[data-zone]"), zoneTitle = $("#h-zone");
  const isVideo = (name) => /\.(mov|mp4|m4v)$/i.test(name);
  const FORMATS = ${JSON.stringify(FORMATS)};
  let current = null, depth = 0;
  const hasFiles = (event) => event.dataTransfer && [...event.dataTransfer.types].includes("Files");
  // Never let the window open a dropped file in place of the page.
  document.addEventListener("dragover", (event) => { if (hasFiles(event)) event.preventDefault(); });
  document.addEventListener("dragenter", (event) => {
    if (!hasFiles(event) || at !== "done" || depth++) return;
    unsay(zone);
    current = null;
    zone.classList.add("over");
    zoneTitle.dataset.idle = zoneTitle.textContent;
    zoneTitle.textContent = "Drop to start";
  });
  const unhover = () => {
    depth = 0;
    zone.classList.remove("over");
    if (zoneTitle.dataset.idle) zoneTitle.textContent = zoneTitle.dataset.idle;
  };
  document.addEventListener("dragleave", (event) => { if (depth && --depth === 0) unhover(); });
  document.addEventListener("drop", (event) => {
    if (!hasFiles(event)) return;
    event.preventDefault();
    unhover();
    if (at === "done") dropped([...event.dataTransfer.files]);
  });
  async function dropped(files) {
    if (!files.length) return;
    if (files.length > 1) return say(zone, "V3", {}, ["pick"]);
    const file = files[0];
    if (!isVideo(file.name)) return say(zone, "V2", { FORMATS }, ["pick"]);
    zone.setAttribute("aria-busy", "true");
    const sent = await fetch("/api/clip/upload", { method: "POST", headers: { "X-Reel-Editor": "1", "X-Name": encodeURIComponent(file.name) }, body: file })
      .then((r) => (r.ok ? r.json() : null), () => null);
    zone.removeAttribute("aria-busy");
    if (!sent) return say(zone, "V2", { FORMATS }, ["pick"]);
    checkClip(sent.file);
  }
  async function checkClip(path) {
    current = path;
    const r = await post("/api/clip/check", { file: path }).catch(() => null);
    if (current !== path) return;
    if (!r || r.problem === "format") return say(zone, "V2", { FORMATS }, ["pick"]);
    if (r.ok) return startReel(path);
    if (r.problem === "sound") return say(zone, "V4", {}, ["pick"]);
    if (r.problem === "wide") return say(zone, "V7", {}, ["use", "pick"]);
    if (r.problem === "icloud-offline") return say(zone, "V9offline", {}, ["cloud-retry"]);
    if (r.problem === "icloud") {
      say(zone, "V9", { PERCENT: String(r.percent) }, [null, "stop"]);
      setTimeout(() => current === path && checkClip(path), 1000);
    }
  }
  const app = () => window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.reelseasy;
  // The app opens the Mac's own file picker and hands back the path; a browser uses its own. Closing it does nothing (V10).
  function pickVideo() {
    if (app()) app().postMessage("pick");
    else $("[data-file]").click();
  }
  window.reelseasyPicked = (path) => { unsay(zone); checkClip(path); };
  $("[data-file]").addEventListener("change", (event) => {
    const files = [...event.target.files];
    event.target.value = "";
    unsay(zone);
    dropped(files);
  });
  // D: the first reel is made on the card, then opens in the editor. The app asks before quitting meanwhile (D4).
  let job = null, lastPath = null;
  const tell = (text) => app() && app().postMessage(text);
  tell("making:0");
  async function startReel(path) {
    current = null;
    lastPath = path;
    await post("/api/welcome").catch(() => {});
    const started = await post("/api/reel/start", { file: path }).catch(() => null);
    unsay("making");
    $("[data-make-progress]").hidden = false;
    showMaking({ step: "pauses", percent: 0 });
    go("making", true);
    if (!started) return failMaking();
    job = started.job;
    tell("making:1");
    followJob(job);
  }
  function showMaking(j) {
    const text = j.step === "captions" ? "Writing the captions" : "Finding the pauses";
    if ($("[data-make-text]").textContent !== text) $("[data-make-text]").textContent = text;
    const bar = $('[data-step="making"] .bar');
    bar.setAttribute("aria-valuenow", String(j.percent));
    $("i", bar).style.setProperty("--done", j.percent / 100);
    $("[data-make-line]").textContent = j.percent + "%";
  }
  function stopMaking() {
    job = null;
    tell("making:0");
  }
  function failMaking() {
    stopMaking();
    $("[data-make-progress]").hidden = true;
    say("making", "D2", {}, ["again", "pick"]);
  }
  async function followJob(id) {
    while (job === id) {
      const j = await fetch("/api/reel/job?id=" + id).then((r) => (r.ok ? r.json() : null), () => null);
      if (job !== id) return;
      if (!j) return failMaking();
      showMaking(j);
      if (j.state === "done") return stopMaking(), openReel(j.slug);
      // V5 is only known once the words are in: it goes back to the drop area.
      if (j.state === "failed" && j.problem === "nospeech") return stopMaking(), go("done"), say(zone, "V5", {}, ["pick"]);
      if (j.state === "failed") return failMaking();
      await new Promise((r) => setTimeout(r, 700));
    }
  }
  async function openReel(slug) {
    if (app()) return tell("edit:" + slug);
    const opened = await post("/api/open", { slug }).catch(() => null);
    location.href = opened && opened.url ? opened.url : "/";
  }

  async function leave() { await post("/api/welcome").catch(() => {}); location.href = "/"; }

  document.addEventListener("click", async (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    const d = b.dataset;
    if (d.next) go(d.next, true);
    if ("download" in d || d.act === "retry") download();
    if ("cancel" in d || d.act === "cancel") { await post("/api/download/cancel").catch(() => {}); unsay("download"); go("welcome", true); follow(); }
    if (d.act === "storage") post("/api/storage").catch(() => {});
    if (d.tool) choose(d.tool);
    if (d.get) getTool(d.get);
    if ("connect" in d || d.act === "connect") connect();
    if ("recheck" in d) recheck();
    // Not now from Change AI keeps the AI that is connected; ReelsEasy forgets one only on Disconnect.
    if (("none" in d || d.act === "none") && connectOnly && chosenBefore && chosenBefore !== "none") return void (location.href = back);
    if ("none" in d || d.act === "none") { await post("/api/assistant", { choice: "none" }).catch(() => {}); finish(""); }
    if ("skip" in d) leave();
    if ("pick" in d || d.act === "pick") { if (at !== "done") go("done", true); unsay(zone); pickVideo(); }
    if (d.act === "again") startReel(lastPath);
    if ("makeCancel" in d) { const id = job; stopMaking(); go("done", true); await post("/api/reel/cancel", { job: id }).catch(() => {}); }
    if (d.act === "use") startReel(current);
    if (d.act === "stop") { current = null; unsay(zone); zoneTitle.focus(); }
    if (d.act === "cloud-retry") { const path = current; await post("/api/clip/retry", { file: path }).catch(() => {}); checkClip(path); }
  });

  // A reload (or the app's Reload button) stays on the same step; a running download shows its own.
  const hash = location.hash.slice(1);
  // Opened again after a quit: the AI step if it was reached, else the start (E).
  const resume = "${resume ?? ""}";
  go(steps.includes(hash) && hash !== "download" ? hash : resume || "welcome");
  // A download that is running, or stopped with a message, picks up where it is (A8: after the app was closed, it carries on).
  if (steps.includes("download")) fetch("/api/download").then((r) => r.json()).then((view) => {
    if (view.state === "downloading" || view.state === "failed") follow();
  }, () => {});
</script>
</body>
</html>
`;
}

/**
 * E1: a video came in while the speech model is missing (deleted after the first
 * run). A card over the start screen; the download then shows on the start screen.
 */
export function missingModelHtml(): string {
  return `${cardHead()}<body>
<iframe class="behind" src="/?start" title="" aria-hidden="true" inert tabindex="-1"></iframe>
<div class="scrim" aria-hidden="true"></div>
<div class="stage">
  <div class="card" role="dialog" aria-modal="true" aria-labelledby="h-missing">
    ${section(
      "welcome",
      true,
      `<h1 id="h-missing" tabindex="-1">${WARN_SVG}The speech model is missing</h1>
      <p class="lead">${BRAND} needs it to cut and caption your videos.</p>
      <div class="end"><div class="actions">
        <button class="primary" data-download>Download speech model</button>
        <button class="quiet" data-later>Not now</button>
      </div></div>`,
      timeline(),
      "The ReelsEasy timeline, with a video cut into pieces and its captions on the row below.",
    )}
  </div>
</div>
<script>
  const h = document.getElementById("h-missing");
  h.focus();
  h.addEventListener("keydown", (event) => { if (event.key === "Enter") { event.preventDefault(); document.querySelector("[data-download]").click(); } });
  document.addEventListener("click", async (event) => {
    const b = event.target.closest("button");
    if (!b) return;
    if ("download" in b.dataset) await fetch("/api/download", { method: "POST", headers: { "X-Reel-Editor": "1" } }).catch(() => {});
    location.href = "/";
  });
</script>
</body>
</html>
`;
}
