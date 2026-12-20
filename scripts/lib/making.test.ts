import { describe, expect, test } from "bun:test";
import { editorWaitJs, estimates, makingHtml, percentAt, stageOf } from "./making";

/** What a person can read on the page: no styles, no script. */
const visible = (html: string) =>
  html
    .replace(/<style[\s\S]*?<\/style>/g, "")
    .replace(/<script[\s\S]*?<\/script>/g, "")
    .replace(/<[^>]+>/g, " ");

describe("the percentage", () => {
  test("each part's share follows how long it really takes", () => {
    const short = estimates(5);
    const long = estimates(170);
    const share = (e: Record<string, number>, part: string) => e[part]! / Object.values(e).reduce((a, b) => a + b, 0);
    // Measured: captions are most of a short clip, the working copy most of a long one.
    expect(share(short, "words")).toBeGreaterThan(share(short, "copy"));
    expect(share(long, "copy")).toBeGreaterThan(share(long, "words"));
    expect(share(long, "copy")).toBeGreaterThan(0.5);
  });

  test("starts at 0, only goes up through every part, and stops at 99 until the editor is ready", () => {
    for (const duration of [5, 60, 170, 600]) {
      const steps: [Parameters<typeof percentAt>[1], number][] = [
        ["pauses", 0], ["words", 0], ["words", 0.33], ["words", 1], ["copy", 0], ["copy", 0.5], ["copy", 1], ["layout", 0], ["layout", 1], ["open", 0], ["open", 1],
      ];
      const seen = steps.map(([part, f]) => percentAt(duration, part, f));
      expect(seen[0]).toBe(0);
      for (let i = 1; i < seen.length; i++) expect(seen[i]!).toBeGreaterThanOrEqual(seen[i - 1]!);
      expect(Math.max(...seen)).toBe(99);
      for (const p of seen) expect(Number.isInteger(p)).toBe(true);
    }
  });

  test("a fraction outside 0 to 1 can't push it backwards or past 99", () => {
    expect(percentAt(30, "copy", -1)).toBe(percentAt(30, "copy", 0));
    expect(percentAt(30, "open", 5)).toBe(99);
  });
});

describe("the step on the left", () => {
  test("follows what the app really does: captions first, then the pauses, then the editor", () => {
    expect(stageOf("pauses")).toBe("captions");
    expect(stageOf("words")).toBe("captions");
    expect(stageOf("copy")).toBe("pauses");
    expect(stageOf("layout")).toBe("pauses");
    expect(stageOf("open")).toBe("opening");
  });
});

describe("Making your reel", () => {
  const html = makingHtml("/Users/someone/Movies/My clip.mov");
  const text = visible(html);

  test("uses the texts word for word", () => {
    for (const words of [
      "Making your reel",
      "Writing the captions",
      "Cutting the pauses",
      "Opening your reel",
      "This video takes a bit longer",
      "Your reel couldn’t be made",
      "Your original video hasn’t changed. Try again or choose another one.",
      "Try again",
      "Choose another video",
      "No speech found",
      "Choose a video where someone is talking.",
      "Cancel",
    ]) expect(html).toContain(words);
  });

  test("never says upload, processing, project or connecting, and never shows the file's path", () => {
    expect(text).not.toMatch(/upload|processing|project|connecting/i);
    expect(text).not.toContain("/Users/someone");
  });

  test("the bar is a real progress indicator, labelled, with its value", () => {
    expect(html).toContain('role="progressbar"');
    expect(html).toContain('aria-label="Making your reel"');
    expect(html).toContain('aria-valuenow="0"');
  });

  test("tells VoiceOver each new step once, not every percent", () => {
    expect(html).toMatch(/<[^>]+aria-live="polite"[^>]*data-said/);
    expect(html).not.toMatch(/data-percent[^>]*aria-live|aria-live[^>]*data-percent/);
  });

  test("looks as the brief says", () => {
    for (const style of ["#0b0e16", "width: 320px", "height: 3px", "#232b3c", "#5b8ef7", "tabular-nums", "font-size: 15px", "font-size: 13px", "height: 32px"]) {
      expect(html).toContain(style);
    }
    expect(html).toContain("transition: transform 0.2s");
    expect(html).toMatch(/prefers-reduced-motion: reduce\)[^}]*\{[^}]*transition: none/);
  });

  test("the panel that isn't showing is really hidden, so it can't cover the other", () => {
    expect(html).toContain(".re-making[hidden] { display: none; }");
  });

  test("Escape cancels, Return runs the main button, and cancelling asks nothing", () => {
    expect(html).toContain('"Escape"');
    expect(html).toContain('"Enter"');
    expect(html).not.toContain("confirm(");
  });

  test("the file goes to the page as data, never as markup", () => {
    const odd = makingHtml('/tmp/</script><script>alert(1)</script>.mov');
    expect(odd).not.toContain("<script>alert(1)");
  });
});

describe("while the editor loads", () => {
  const js = editorWaitJs();
  test("hides the editor's own loading screen", () => {
    expect(js).toContain("Connecting to project");
  });
  test("a reel being made stays on its last moment at 99% until the editor is ready, then 100%", () => {
    expect(js).toContain("Opening your reel");
    expect(js).toContain("99");
    expect(js).toContain("100");
  });
  test("an existing reel shows only its name, and only after half a second", () => {
    expect(js).toContain("500");
    expect(js).toContain('"Opening " +');
  });
});
