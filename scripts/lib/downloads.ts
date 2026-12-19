/**
 * The first-run download, as the screens see it: the speech model and the
 * video renderer, about 1 GB together (docs/architecture.md, phase 1).
 *
 * Nothing here downloads anything. The packaged app passes its own
 * `Downloads` to `createApp`; until it does, there is no download step.
 * `pretendDownloads` stands in for it so the screens can be built and looked
 * at: bun scripts/reel.ts serve --pretend-download
 */

export type DownloadItem = {
  id: string;
  name: string;
  /** What it is for, in one line. */
  why: string;
  bytes: number;
  received: number;
};

/** Why a download stopped: no internet, no room on the disk, or anything else. */
export type DownloadProblem = "offline" | "space" | "other";

export type DownloadView = {
  state: "idle" | "downloading" | "done" | "failed";
  items: DownloadItem[];
  problem?: DownloadProblem;
};

export type Downloads = {
  /** Asked about twice a second while a screen shows the progress, so it must be cheap. */
  view: () => DownloadView;
  /** Starts, or tries again after a failure. Does nothing while it runs or when it is done. */
  start: () => void;
  /** Stops and throws away what came so far. Optional: without it the screens offer no Cancel. */
  cancel?: () => void;
};

const sum = (view: DownloadView, part: "bytes" | "received") => view.items.reduce((all, item) => all + item[part], 0);
export const total = (view: DownloadView) => sum(view, "bytes");
export const received = (view: DownloadView) => sum(view, "received");

/** True while reels cannot be made yet because something is still to be downloaded. */
export const waiting = (view?: DownloadView): view is DownloadView => view !== undefined && view.state !== "done";

const PARTS = [
  { id: "speech", name: "Speech model", why: "Hears your words, for the cut and the captions", bytes: 640e6 },
  { id: "renderer", name: "Video renderer", why: "Exports the finished reel", bytes: 360e6 },
];

/** A download that only counts. With `fail` it stops half way, once. */
export function pretendDownloads(opts: { seconds?: number; fail?: DownloadProblem; now?: () => number } = {}): Downloads {
  const { seconds = 40, now = Date.now } = opts;
  const all = PARTS.reduce((sum, part) => sum + part.bytes, 0);
  const speed = all / (seconds * 1000);
  let fail = opts.fail;
  let before = 0;
  let since: number | undefined;
  let problem: DownloadProblem | undefined;

  function view(): DownloadView {
    let done = Math.min(all, before + (since === undefined ? 0 : (now() - since) * speed));
    if (fail && done >= all / 2) {
      done = before = all / 2;
      since = undefined;
      problem = fail;
      fail = undefined;
    }
    let left = done;
    const items = PARTS.map((part) => {
      const got = Math.min(part.bytes, left);
      left -= got;
      return { ...part, received: Math.round(got) };
    });
    if (problem) return { state: "failed", items, problem };
    return { state: done >= all ? "done" : since === undefined ? "idle" : "downloading", items };
  }

  return {
    view,
    start() {
      if (since !== undefined) return;
      problem = undefined;
      since = now();
    },
    cancel() {
      before = 0;
      since = undefined;
      problem = undefined;
    },
  };
}
