/**
 * Checks on a video before its first cut starts (cases V2 to V9 of the
 * onboarding brief): can it be read, does it have sound, is it upright, and is
 * it on this Mac yet or still in iCloud.
 */
import { spawnSync } from "node:child_process";
import { basename, extname } from "node:path";
import { displaySize, type ProbeStream } from "./media";
import type { IngestOptions } from "./pipeline";

const TYPES = [".mov", ".mp4", ".m4v"];

/** The formats, as the message names them. */
export const FORMATS = TYPES.map((t) => t.slice(1).toUpperCase()).join(", ");

export const isVideoName = (name: string) => TYPES.includes(extname(name).toLowerCase());

export type ClipProblem = "sound" | "wide";

/** What stops a readable video from making a good reel. No sound first: without it nothing can be cut. */
export function problemOf(info: { video: ProbeStream; audio?: unknown }): ClipProblem | null {
  if (!info.audio) return "sound";
  const size = displaySize(info.video);
  return size.width >= size.height ? "wide" : null;
}

/** A dropped file's name, kept, but with no way out of the uploads folder. */
export const uploadName = (name: string) => basename(name.replace(/\\/g, "/")).replace(/^\.+/, "") || "video.mov";

/** macOS marks a file whose content is still in iCloud as "dataless" (SF_DATALESS). */
const DATALESS = 0x40000000;

/** Reading a dataless file would wait for iCloud with no word to the user, so look first. */
export function inCloud(path: string): boolean {
  const out = spawnSync("stat", ["-f", "%f", path], { encoding: "utf8" });
  return out.status === 0 && (Number(out.stdout.trim()) & DATALESS) !== 0;
}

/** How much of a file in iCloud is on this Mac, or null once it is all here. */
export function cloudPercent(path: string): number | null {
  if (!inCloud(path)) return null;
  const out = spawnSync("stat", ["-f", "%b %z", path], { encoding: "utf8" });
  const [blocks, bytes] = out.stdout.trim().split(" ").map(Number);
  return bytes ? Math.min(99, Math.floor(((blocks ?? 0) * 512 * 100) / bytes)) : 0;
}

export type CloudView = { state: "fetching" | "offline" | "here"; percent: number };

/**
 * Follows videos on their way down from iCloud. Asks for each once; when nothing
 * more has come for `quiet` ms, the Mac is taken to be offline. Untested with a
 * real iCloud file: written from Apple's documentation.
 */
export function cloudWatch(opts: {
  now?: () => number;
  quiet?: number;
  status?: (path: string) => number | null;
  start?: (path: string) => void;
} = {}) {
  const now = opts.now ?? Date.now;
  const quiet = opts.quiet ?? 30_000;
  const status = opts.status ?? cloudPercent;
  const start = opts.start ?? ((path: string) => void spawnSync("brctl", ["download", path]));
  const seen = new Map<string, { percent: number; at: number }>();
  return {
    check(path: string): CloudView {
      const percent = status(path);
      if (percent === null) {
        seen.delete(path);
        return { state: "here", percent: 100 };
      }
      const last = seen.get(path);
      if (!last) start(path);
      if (!last || percent > last.percent) seen.set(path, { percent, at: now() });
      const since = seen.get(path)!.at;
      return { state: now() - since > quiet ? "offline" : "fetching", percent };
    },
    retry(path: string) {
      seen.delete(path);
    },
  };
}

type ClipInfo = { video: ProbeStream; audio?: unknown };

export const PRETEND_CLIPS = ["format", "sound", "wide", "icloud", "icloud-offline", "nospeech", "fail"] as const;
export type PretendClip = (typeof PRETEND_CLIPS)[number];

/**
 * For `serve --pretend-clip <case>`: every video picked or dropped acts as one
 * with that problem, so each message can be seen without such a file.
 */
export function pretendClip(
  kind: PretendClip,
  now: () => number = Date.now,
  /** Milliseconds per stage of a pretend first cut. */
  pace = 2000,
): { probeClip?: (path: string) => Promise<ClipInfo>; cloud?: ReturnType<typeof cloudWatch>; ingest?: (clip: string, opts?: IngestOptions) => Promise<{ slug: string; words: number }> } {
  if (kind === "nospeech" || kind === "fail")
    return {
      probeClip: async () => ({ video: { width: 1080, height: 1920 }, audio: {} }),
      // Four stages, a few seconds each, each in ten steps, then no words (V5) or a failure (D2). Nothing is written.
      ingest: async (_clip, opts = {}) => {
        const wait = (ms: number) =>
          new Promise<void>((resolve, reject) => {
            opts.signal?.throwIfAborted();
            const timer = setTimeout(resolve, ms);
            opts.signal?.addEventListener("abort", () => (clearTimeout(timer), reject(new Error("Cancelled"))), { once: true });
          });
        for (const stage of ["pauses", "words", "copy", "layout"] as const) {
          opts.stage?.(stage);
          for (let step = 0; step <= 10; step++) {
            opts.progress?.(stage, step / 10, 30);
            if (step < 10) await wait(pace / 10);
          }
          if (stage === "words" && kind === "nospeech" && opts.needSpeech) break;
        }
        if (kind === "fail") throw new Error("Pretend: the first cut failed");
        return { slug: opts.name ?? "pretend", words: 0 };
      },
    };
  if (kind === "format") return { probeClip: async () => { throw new Error("Pretend: not a video ffprobe can read"); } };
  if (kind === "sound") return { probeClip: async () => ({ video: { width: 1080, height: 1920 } }) };
  if (kind === "wide") return { probeClip: async () => ({ video: { width: 1920, height: 1080 }, audio: {} }) };
  // iCloud: 8 s to come down. Offline stops at 30% until Try again, then comes down.
  const asked = new Map<string, { at: number; retried: boolean }>();
  return {
    cloud: cloudWatch({
      now,
      quiet: kind === "icloud-offline" ? 5000 : 30_000,
      start: (path) => asked.set(path, { at: now(), retried: asked.has(path) }),
      status: (path) => {
        const a = asked.get(path);
        if (!a) return 0;
        const percent = Math.floor(((now() - a.at) / 8000) * 100);
        if (kind === "icloud-offline" && !a.retried) return Math.min(30, percent);
        return percent >= 100 ? null : percent;
      },
    }),
  };
}
