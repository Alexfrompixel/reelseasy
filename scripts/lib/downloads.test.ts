import { describe, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pretendDownloads, received, total, waiting, type DownloadView } from "./downloads";

const view = (state: DownloadView["state"]): DownloadView => ({
  state,
  items: [
    { id: "speech", name: "Speech model", why: "a", bytes: 600, received: 600 },
    { id: "renderer", name: "Video renderer", why: "b", bytes: 400, received: 100 },
  ],
});

describe("the first-run download", () => {
  test("adds up its parts", () => {
    expect(total(view("downloading"))).toBe(1000);
    expect(received(view("downloading"))).toBe(700);
  });

  test("is waited for until it is done, and never when there is nothing to download", () => {
    expect(waiting(undefined)).toBe(false);
    expect(waiting(view("idle"))).toBe(true);
    expect(waiting(view("failed"))).toBe(true);
    expect(waiting(view("done"))).toBe(false);
  });
});

describe("the pretend download", () => {
  const clock = () => {
    const c = { t: 0, now: () => c.t };
    return c;
  };

  test("waits to be started, then fills one part after the other until it is done", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now });
    expect(d.view().state).toBe("idle");
    d.start();
    c.t = 5000;
    const half = d.view();
    expect(half.state).toBe("downloading");
    expect(received(half) / total(half)).toBeCloseTo(0.5, 2);
    expect(half.items[1]!.received).toBe(0);
    c.t = 10_000;
    expect(d.view().state).toBe("done");
    expect(received(d.view())).toBe(total(d.view()));
  });

  test("starting twice does not start over", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now });
    d.start();
    c.t = 4000;
    d.start();
    expect(received(d.view())).toBeGreaterThan(0);
  });

  test("A1: offline when it starts, with nothing downloaded; trying again starts it", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now, fail: "offline-start" });
    d.start();
    expect(d.view()).toMatchObject({ state: "failed", problem: "offline" });
    expect(received(d.view())).toBe(0);
    d.start();
    expect(d.view().state).toBe("downloading");
  });

  test("A2: the connection drops half way: quiet for 10 s, then stopped, then it carries on by itself from where it was", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now, fail: "offline" });
    d.start();
    c.t = 6000;
    const stalled = d.view();
    expect(stalled).toMatchObject({ state: "downloading", stalled: true });
    const kept = received(stalled);
    expect(kept / total(stalled)).toBeCloseTo(0.5, 2);
    c.t = 6000 + 10_500;
    expect(d.view()).toMatchObject({ state: "failed", problem: "offline" });
    expect(received(d.view())).toBe(kept);
    c.t = 6000 + 30_000;
    expect(d.view().state).toBe("downloading");
    expect(received(d.view())).toBeGreaterThanOrEqual(kept);
    c.t = 60_000;
    expect(d.view().state).toBe("done");
  });

  test("A3: not enough space, before it starts and half way, says how much is needed and free", () => {
    const c = clock();
    const before = pretendDownloads({ seconds: 10, now: c.now, fail: "space-start" });
    before.start();
    expect(before.view()).toMatchObject({ state: "failed", problem: "space" });
    expect(before.view().needed! > before.view().free!).toBe(true);
    expect(received(before.view())).toBe(0);
    before.start();
    expect(before.view().state).toBe("downloading");

    const during = pretendDownloads({ seconds: 10, now: c.now, fail: "space" });
    c.t = 0;
    during.start();
    c.t = 6000;
    expect(during.view()).toMatchObject({ state: "failed", problem: "space" });
    expect(received(during.view())).toBeGreaterThan(0);
  });

  test("A4: the server does not answer; trying again carries on", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now, fail: "server" });
    d.start();
    c.t = 4000;
    expect(d.view()).toMatchObject({ state: "failed", problem: "server" });
    const kept = received(d.view());
    d.start();
    c.t = 4100;
    expect(received(d.view())).toBeGreaterThanOrEqual(kept);
  });

  test("A5: a damaged download is thrown away, and only that starts again from 0", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now, fail: "damaged" });
    d.start();
    c.t = 11_000;
    expect(d.view()).toMatchObject({ state: "failed", problem: "damaged" });
    expect(received(d.view())).toBe(0);
    d.start();
    c.t = 22_000;
    expect(d.view().state).toBe("done");
  });

  test("A6: slow takes ten minutes", () => {
    const c = clock();
    const d = pretendDownloads({ now: c.now, fail: "slow" });
    d.start();
    c.t = 60_000;
    expect(received(d.view()) / total(d.view())).toBeCloseTo(0.1, 2);
  });

  test("A7: cancel keeps what came so far, and starting again carries on from there", () => {
    const c = clock();
    const d = pretendDownloads({ seconds: 10, now: c.now });
    d.start();
    c.t = 4000;
    d.cancel!();
    const kept = received(d.view());
    expect(d.view().state).toBe("idle");
    expect(kept / total(d.view())).toBeCloseTo(0.4, 2);
    c.t = 9000;
    expect(received(d.view())).toBe(kept);
    d.start();
    c.t = 15_000;
    expect(d.view().state).toBe("done");
  });

  test("A8: remembered in a file, and carries on by itself after the app was closed half way", () => {
    const dir = mkdtempSync(join(tmpdir(), "reel-dl-"));
    const file = join(dir, "download.json");
    const c = clock();
    const first = pretendDownloads({ seconds: 10, now: c.now, file });
    first.start();
    c.t = 3000;
    first.view();
    const kept = received(first.view());
    const again = pretendDownloads({ seconds: 10, now: c.now, file });
    expect(again.view().state).toBe("downloading");
    expect(received(again.view())).toBe(kept);
    // Cancelled before closing: it waits on the welcome with what it has.
    again.cancel!();
    const paused = pretendDownloads({ seconds: 10, now: c.now, file });
    expect(paused.view().state).toBe("idle");
    expect(received(paused.view())).toBe(kept);
    rmSync(dir, { recursive: true, force: true });
  });
});
