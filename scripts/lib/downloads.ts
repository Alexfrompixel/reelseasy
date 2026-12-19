import { dirname } from "node:path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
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

/**
 * Why a download stopped: no internet, no room on the disk, the server not
 * answering, or a file that arrived damaged (which is thrown away).
 */
export type DownloadProblem = "offline" | "space" | "server" | "damaged";

export type DownloadView = {
  /** "idle" with something received is a download that was cancelled: it carries on from there. */
  state: "idle" | "downloading" | "done" | "failed";
  items: DownloadItem[];
  problem?: DownloadProblem;
  /** Downloading, but nothing has come for a while: it is retrying quietly. */
  stalled?: boolean;
  /** With problem "space": bytes the download still needs, and bytes free on the disk. */
  needed?: number;
  free?: number;
};

/**
 * What the packaged app's downloader must do for the first-run screens
 * (onboarding.ts reads only `view()`):
 *
 * - `start()`: check the connection and the free space first, and fail at
 *   once with "offline" or "space" (with `needed` and `free`) without
 *   downloading anything. Carry on from what is already there.
 * - Lost connection: keep `state` "downloading" with `stalled` for 10 s of
 *   quiet retries, then "failed" with "offline". Keep retrying; when the
 *   connection is back, carry on by itself.
 * - Check each file before saying "done". A damaged one is deleted and
 *   reported as "damaged"; that is the only case that starts from 0.
 * - `cancel()`: stop and keep what came, as "idle".
 * - Remember progress on disk: after the app was closed half way (not
 *   cancelled), carry on by itself the next time it starts.
 */
export type Downloads = {
  /** Asked about twice a second while a screen shows the progress, so it must be cheap. */
  view: () => DownloadView;
  /** Starts, carries on, or tries again after a failure. Does nothing while it runs or when it is done. */
  start: () => void;
  /** Stops and keeps what came so far. Optional: without it the screens offer no Cancel. */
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

/**
 * How the pretend download goes wrong, for looking at each screen:
 * offline-start (A1), offline half way (A2, back by itself after 30 s),
 * space-start and space (A3), server (A4), damaged (A5), slow (A6, ten minutes).
 */
export type PretendCase = "offline-start" | "offline" | "space-start" | "space" | "server" | "damaged" | "slow";
export const PRETEND_CASES: PretendCase[] = ["offline-start", "offline", "space-start", "space", "server", "damaged", "slow"];

/**
 * A download that only counts. `fail` makes it go wrong once, the way the
 * real one can. With `file` it remembers how far it got, like the real one.
 */
export function pretendDownloads(opts: { seconds?: number; fail?: PretendCase; now?: () => number; file?: string } = {}): Downloads {
  const { now = Date.now, file } = opts;
  const all = PARTS.reduce((sum, part) => sum + part.bytes, 0);
  const speed = all / ((opts.fail === "slow" ? 600 : (opts.seconds ?? 40)) * 1000);
  let fail = opts.fail === "slow" ? undefined : opts.fail;
  let before = 0;
  let since: number | undefined;
  let problem: DownloadProblem | undefined;
  let space: { needed: number; free: number } | undefined;
  let outage: { quietUntil: number; until: number } | undefined;
  let cancelled = false;
  let saved = -Infinity;

  const save = (got: number) => {
    if (!file) return;
    saved = now();
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, JSON.stringify({ received: Math.round(got), cancelled }));
  };
  if (file && existsSync(file)) {
    try {
      const was = JSON.parse(readFileSync(file, "utf8")) as { received?: number; cancelled?: boolean };
      before = Math.min(all, Math.max(0, Number(was.received) || 0));
      cancelled = Boolean(was.cancelled);
      // Closed half way, not cancelled: carry on by itself.
      if (before > 0 && before < all && !cancelled) since = now();
    } catch {}
  }

  const got = () => Math.min(all, before + (since === undefined ? 0 : (now() - since) * speed));

  function view(): DownloadView {
    const t = now();
    let done = got();
    const at = fail === "server" ? 0.3 : 0.5;
    if ((fail === "offline" || fail === "space" || fail === "server") && done >= all * at) {
      done = before = all * at;
      since = undefined;
      if (fail === "offline") outage = { quietUntil: t + 10_000, until: t + 30_000 };
      else problem = fail;
      if (fail === "space") space = { needed: all - done, free: 120e6 };
      fail = undefined;
      save(done);
    }
    if (fail === "damaged" && done >= all) {
      done = before = 0;
      since = undefined;
      problem = "damaged";
      fail = undefined;
      save(0);
    }
    let stalled = false;
    if (outage) {
      if (t >= outage.until) {
        // The connection is back: carry on by itself.
        outage = undefined;
        problem = undefined;
        since = t;
      } else if (t < outage.quietUntil) {
        stalled = true;
        problem = undefined;
      } else problem = "offline";
    }
    if (file && since !== undefined && t - saved >= 1000) save(done);
    let left = done;
    const items = PARTS.map((part) => {
      const part_ = Math.min(part.bytes, left);
      left -= part_;
      return { ...part, received: Math.round(part_) };
    });
    if (problem) return { state: "failed", items, problem, ...(problem === "space" ? space : {}) };
    if (stalled) return { state: "downloading", items, stalled: true };
    return { state: done >= all ? "done" : since === undefined ? "idle" : "downloading", items };
  }

  return {
    view,
    start() {
      const t = now();
      if (outage) {
        // Trying again while still offline: a few more quiet seconds, then the same message.
        if (problem === "offline") problem = undefined;
        outage.quietUntil = t + 10_000;
        return;
      }
      if (since !== undefined || got() >= all) return;
      if (fail === "offline-start") {
        fail = undefined;
        problem = "offline";
        return;
      }
      if (fail === "space-start") {
        fail = undefined;
        problem = "space";
        space = { needed: all - before, free: 120e6 };
        return;
      }
      problem = undefined;
      cancelled = false;
      since = t;
      save(before);
    },
    cancel() {
      before = got();
      since = undefined;
      outage = undefined;
      problem = undefined;
      cancelled = true;
      save(before);
    },
  };
}
