/**
 * Where the speaker's face is, and the layout that follows from it: the
 * picture is zoomed so the eyes sit on one line, the captions go just under
 * the chin and the emojis in the space above the head, or under the caption. The face is found by
 * Apple's Vision framework on this Mac (scripts/faces.swift), nothing leaves it.
 */
import { existsSync, mkdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { HEIGHT, WIDTH } from "./compose";

/** A face as fractions of the 9:16 frame, from the top left. `top` is the top of the head, `width` the face's width. */
export type Face = { eyes: [number, number]; chin: number; top: number; width: number };

/** A fixed zoom of the whole picture: `scale` about `origin` (px of the 1080x1920 frame). */
export type Frame = { scale: number; origin: [number, number] };

export type Layout = { frame?: Frame; captionY: number; emoji: "zone" | "beside"; emojiY?: number; emojiSize?: number };

/** The eye line, in px from the top: a third of the way down, as in the layout Alex set. */
export const EYE_LINE = 610;
const SAFE_TOP = 168;
/** Platform buttons and text cover the frame below this line. */
const SAFE_BOTTOM = 1330;
const CAPTION_LOWEST = 1270;
/** A face narrower than this is zoomed in on. */
const FACE_WIDTH = 0.28;
const MAX_SCALE = 1.6;
/** Eyes this close to where they belong (as a fraction of the frame) are left where they are. */
const NEAR = 0.03;

const middle = (values: number[]) => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)]!;

/** One face for the whole clip from per-frame samples: the middle value of each measure. Needs a face in at least half the frames. */
export function faceFrom(samples: (Face | null)[]): Face | undefined {
  const found = samples.filter((s): s is Face => s !== null);
  if (!found.length || found.length < samples.length / 2) return undefined;
  return {
    eyes: [middle(found.map((f) => f.eyes[0])), middle(found.map((f) => f.eyes[1]))],
    chin: middle(found.map((f) => f.chin)),
    top: middle(found.map((f) => f.top)),
    width: middle(found.map((f) => f.width)),
  };
}

export function layoutFor(face: Face): Layout {
  const eyes = [face.eyes[0] * WIDTH, face.eyes[1] * HEIGHT] as const;
  const want = [WIDTH / 2, EYE_LINE].map((t, i) => (Math.abs(eyes[i]! - t) < NEAR * [WIDTH, HEIGHT][i]! ? eyes[i]! : t));
  // Scaling by s about origin o moves v to o + s(v - o). For the eyes to land
  // on `want` with the picture still covering the frame, o must lie inside it.
  const least = (t: number, e: number, size: number) => (t === e ? 1 : Math.max(t / e, (size - t) / (size - e)));
  const scale = Math.min(MAX_SCALE, Math.max(1, FACE_WIDTH / face.width, least(want[0]!, eyes[0], WIDTH), least(want[1]!, eyes[1], HEIGHT)));
  const frame: Frame | undefined =
    scale > 1.0005
      ? {
          scale: round(scale),
          origin: [0, 1].map((i) => round(Math.min([WIDTH, HEIGHT][i]!, Math.max(0, (scale * eyes[i]! - want[i]!) / (scale - 1))))) as [number, number],
        }
      : undefined;
  const y = (v: number) => (frame ? frame.origin[1] + frame.scale * (v * HEIGHT - frame.origin[1]) : v * HEIGHT);

  const captionY = Math.round(Math.min(CAPTION_LOWEST, y(face.chin) + 95));
  // Two spaces for emojis, as in the layout Alex set: above the head, else under
  // the caption (the hands). An emoji is 133 px tall; in a tighter space it
  // shrinks to fit, down to 100 px. With neither, it goes beside the caption.
  const zones: [number, number][] = [
    [SAFE_TOP, y(face.top) - 20],
    [captionY + 70, SAFE_BOTTOM],
  ];
  const zone = zones.find(([a, b]) => b - a >= 100);
  if (!zone) return { frame, captionY, emoji: "beside" };
  const room = Math.round(zone[1] - zone[0]);
  return { frame, captionY, emoji: "zone", emojiY: Math.round((zone[0] + zone[1]) / 2), ...(room < 133 ? { emojiSize: room } : {}) };
}

const round = (n: number) => Math.round(n * 1000) / 1000;

/** The Vision helper, compiled once on this Mac with the Xcode command line tools. */
async function helper(root: string): Promise<string> {
  const source = join(root, "scripts", "faces.swift");
  const bin = join(root, ".reelseasy", "bin", "faces");
  if (existsSync(bin) && statSync(bin).mtimeMs >= statSync(source).mtimeMs) return bin;
  mkdirSync(join(root, ".reelseasy", "bin"), { recursive: true });
  const made = Bun.spawn(["swiftc", "-O", "-o", bin, source, "-framework", "AVFoundation", "-framework", "Vision"], { stdout: "ignore", stderr: "pipe" });
  if ((await made.exited) !== 0) throw new Error(`Could not build the face finder: ${(await new Response(made.stderr).text()).trim().split("\n")[0]}`);
  return bin;
}

/** Find the face in a video at the given moments (seconds). */
export async function findFace(root: string, video: string, times: number[], signal?: AbortSignal): Promise<Face | undefined> {
  const run = Bun.spawn([await helper(root), video, ...times.map((t) => t.toFixed(2))], { stdout: "pipe", stderr: "pipe" });
  const stop = () => run.kill();
  signal?.addEventListener("abort", stop);
  const out = await new Response(run.stdout).text().finally(() => signal?.removeEventListener("abort", stop));
  if ((await run.exited) !== 0) throw new Error(`The face finder failed: ${(await new Response(run.stderr).text()).trim()}`);
  return faceFrom(JSON.parse(out) as (Face | null)[]);
}

/** Up to `count` moments spread over the kept ranges. */
export function sampleTimes(keeps: [number, number][], count = 24): number[] {
  const total = keeps.reduce((sum, [s, e]) => sum + e - s, 0);
  if (!total) return [];
  return Array.from({ length: count }, (_, i) => {
    let at = ((i + 0.5) / count) * total;
    for (const [s, e] of keeps) {
      if (at <= e - s) return round(s + at);
      at -= e - s;
    }
    return round(keeps[keeps.length - 1]![1]);
  });
}
