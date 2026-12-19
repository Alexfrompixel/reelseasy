import { describe, expect, test } from "bun:test";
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
  test("waits to be started, then fills one part after the other until it is done", () => {
    let now = 0;
    const d = pretendDownloads({ seconds: 10, now: () => now });
    expect(d.view().state).toBe("idle");
    d.start();
    now = 5000;
    const half = d.view();
    expect(half.state).toBe("downloading");
    expect(received(half) / total(half)).toBeCloseTo(0.5, 2);
    expect(half.items[1]!.received).toBe(0);
    now = 10_000;
    expect(d.view().state).toBe("done");
    expect(received(d.view())).toBe(total(d.view()));
  });

  test("can stop half way once, and carries on when tried again", () => {
    let now = 0;
    const d = pretendDownloads({ seconds: 10, now: () => now, fail: "offline" });
    d.start();
    now = 6000;
    expect(d.view()).toMatchObject({ state: "failed", problem: "offline" });
    d.start();
    now = 60_000;
    expect(d.view().state).toBe("done");
  });

  test("can be cancelled, which throws away what came so far", () => {
    let now = 0;
    const d = pretendDownloads({ seconds: 10, now: () => now });
    d.start();
    now = 4000;
    d.cancel!();
    expect(d.view().state).toBe("idle");
    expect(received(d.view())).toBe(0);
    d.start();
    now = 14_000;
    expect(d.view().state).toBe("done");
  });

  test("starting twice does not start over", () => {
    let now = 0;
    const d = pretendDownloads({ seconds: 10, now: () => now });
    d.start();
    now = 4000;
    d.start();
    expect(received(d.view())).toBeGreaterThan(0);
  });
});
