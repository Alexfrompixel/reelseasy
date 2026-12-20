import { describe, expect, test } from "bun:test";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { cloudWatch, FORMATS, inCloud, isVideoName, PRETEND_CLIPS, pretendClip, problemOf, uploadName } from "./clip";

describe("checking a video before the first cut", () => {
  test("V2: only the formats the app reads, said the way people know them", () => {
    expect(isVideoName("Clip.MOV")).toBe(true);
    expect(isVideoName("a.mp4")).toBe(true);
    expect(isVideoName("a.m4v")).toBe(true);
    expect(isVideoName("notes.txt")).toBe(false);
    expect(isVideoName("film.avi")).toBe(false);
    expect(FORMATS).toBe("MOV, MP4, M4V");
  });

  const upright = { width: 1080, height: 1920 };
  test("V4: no sound comes first, because then nothing can be cut", () => {
    expect(problemOf({ video: { width: 1920, height: 1080 } })).toBe("sound");
    expect(problemOf({ video: upright })).toBe("sound");
  });

  test("V7: a wide video, also one stored sideways, and a square one", () => {
    expect(problemOf({ video: { width: 1920, height: 1080 }, audio: {} })).toBe("wide");
    expect(problemOf({ video: { width: 1080, height: 1080 }, audio: {} })).toBe("wide");
    expect(problemOf({ video: { width: 1920, height: 1080, side_data_list: [{ rotation: -90 }] }, audio: {} })).toBeNull();
    expect(problemOf({ video: upright, audio: {} })).toBeNull();
  });

  test("an upload keeps its name, and nothing in it can reach outside the folder", () => {
    expect(uploadName("My clip (1).mov")).toBe("My clip (1).mov");
    expect(uploadName("../../etc/passwd.mov")).toBe("passwd.mov");
    expect(uploadName("")).toBe("video.mov");
  });

  test("a file on this Mac is not in iCloud", () => {
    const dir = mkdtempSync(join(tmpdir(), "clip-"));
    writeFileSync(join(dir, "a.mov"), "x");
    expect(inCloud(join(dir, "a.mov"))).toBe(false);
  });
});

describe("V9: a video still in iCloud", () => {
  function setup(percents: number[]) {
    let t = 0, i = 0;
    const started: string[] = [];
    const watch = cloudWatch({
      now: () => t,
      quiet: 30_000,
      status: () => {
        const p = percents[Math.min(i, percents.length - 1)]!;
        return p >= 100 ? null : p;
      },
      start: (path) => started.push(path),
    });
    return { watch, started, tick: (ms: number) => ((t += ms), i++) };
  }

  test("asks iCloud for it once, shows how far it got, and says when it is here", () => {
    const { watch, started, tick } = setup([0, 40, 100]);
    expect(watch.check("/v.mov")).toEqual({ state: "fetching", percent: 0 });
    tick(1000);
    expect(watch.check("/v.mov")).toEqual({ state: "fetching", percent: 40 });
    tick(1000);
    expect(watch.check("/v.mov")).toEqual({ state: "here", percent: 100 });
    expect(started).toEqual(["/v.mov"]);
  });

  test("nothing coming for 30 s means offline; Try again asks iCloud again", () => {
    const { watch, started, tick } = setup([20, 20, 20, 20]);
    watch.check("/v.mov");
    tick(29_000);
    expect(watch.check("/v.mov").state).toBe("fetching");
    tick(2000);
    expect(watch.check("/v.mov")).toEqual({ state: "offline", percent: 20 });
    watch.retry("/v.mov");
    expect(watch.check("/v.mov").state).toBe("fetching");
    expect(started).toEqual(["/v.mov", "/v.mov"]);
  });
});

describe("pretend videos, to try each message", () => {
  test("every case is named, and each one turns into the problem it stands for", async () => {
    expect(PRETEND_CLIPS).toEqual(["format", "sound", "wide", "icloud", "icloud-offline", "nospeech", "fail"]);
    await expect(pretendClip("format").probeClip!("/a.mov")).rejects.toThrow();
    expect(problemOf(await pretendClip("sound").probeClip!("/a.mov"))).toBe("sound");
    expect(problemOf(await pretendClip("wide").probeClip!("/a.mov"))).toBe("wide");
  });

  test("icloud comes down in a few seconds; icloud-offline stops until Try again", () => {
    let t = 0;
    const cloud = pretendClip("icloud", () => t).cloud!;
    expect(cloud.check("/a.mov").state).toBe("fetching");
    t = 3000;
    expect(cloud.check("/a.mov").percent).toBeGreaterThan(0);
    t = 9000;
    expect(cloud.check("/a.mov").state).toBe("here");

    t = 0;
    const stuck = pretendClip("icloud-offline", () => t).cloud!;
    stuck.check("/b.mov");
    t = 3000;
    expect(stuck.check("/b.mov").percent).toBe(30);
    t = 9000;
    expect(stuck.check("/b.mov")).toEqual({ state: "offline", percent: 30 });
    stuck.retry("/b.mov");
    t = 10_000;
    expect(stuck.check("/b.mov").state).toBe("fetching");
    t = 19_000;
    expect(stuck.check("/b.mov").state).toBe("here");
  });
});

describe("pretend first cuts, to try D1, D2 and V5", () => {
  test("goes through every stage, then finds no words, or fails; the video itself passes its checks", async () => {
    const seen: string[] = [];
    const quiet = pretendClip("nospeech", Date.now, 1);
    expect(problemOf(await quiet.probeClip!("/a.mov"))).toBeNull();
    expect(await quiet.ingest!("/a.mov", { name: "a", stage: (s) => seen.push(s) })).toEqual({ slug: "a", words: 0 });
    expect(seen).toEqual(["pauses", "words", "copy", "layout"]);
    await expect(pretendClip("fail", Date.now, 1).ingest!("/a.mov", { name: "a" })).rejects.toThrow("Pretend");
  });

  test("Making your reel: says how far each stage got, from 0 to 1, only going up", async () => {
    const seen: [string, number][] = [];
    await expect(pretendClip("fail", Date.now, 1).ingest!("/a.mov", { name: "a", progress: (s, f) => seen.push([s, f]) })).rejects.toThrow();
    expect(seen[0]).toEqual(["pauses", 0]);
    expect(seen.some(([s, f]) => s === "words" && f > 0 && f < 1)).toBe(true);
    expect(seen.at(-1)).toEqual(["layout", 1]);
  });

  test("with needSpeech it stops right after the words, as the real one does", async () => {
    const seen: string[] = [];
    await pretendClip("nospeech", Date.now, 1).ingest!("/a.mov", { name: "a", needSpeech: true, stage: (s) => seen.push(s) });
    expect(seen).toEqual(["pauses", "words"]);
  });

  test("Cancel stops it at once", async () => {
    const stop = new AbortController();
    const began = Date.now();
    const going = pretendClip("fail", Date.now, 2000).ingest!("/a.mov", { name: "a", signal: stop.signal });
    setTimeout(() => stop.abort(), 20);
    await expect(going).rejects.toThrow();
    expect(Date.now() - began).toBeLessThan(1000);
  });
});
