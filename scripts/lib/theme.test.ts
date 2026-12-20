import { describe, expect, test } from "bun:test";
import { BRAND, controlsCss, previewTuningJs, studioSkinCss, studioSkinJs, TOKENS, tokensCss } from "./theme";

/** WCAG contrast ratio of two #rrggbb colours. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    }) as [number, number, number];
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

describe("the theme", () => {
  test("the app has one name", () => {
    expect(BRAND).toBe("ReelsEasy");
  });

  test("text can be read on every surface", () => {
    for (const surface of [TOKENS.bg, TOKENS.panel, TOKENS.raised]) {
      expect(contrast(TOKENS.ink, surface)).toBeGreaterThan(7);
      expect(contrast(TOKENS.muted, surface)).toBeGreaterThan(4.5);
    }
    expect(contrast(TOKENS.onAccent, TOKENS.accent)).toBeGreaterThan(4.5);
    expect(contrast(TOKENS.accent, TOKENS.bg)).toBeGreaterThan(4.5);
  });

  test("the tokens are written as CSS variables for a dark page", () => {
    const css = tokensCss();
    expect(css).toContain("color-scheme: dark");
    expect(css).toContain(`--bg: ${TOKENS.bg}`);
    expect(css).toContain(`--accent: ${TOKENS.accent}`);
  });
});

describe("the skin over the timeline editor", () => {
  const css = studioSkinCss();

  test("forces the editor dark, whatever theme it was left in", () => {
    expect(css).toMatch(/html\[data-theme\][^{]*\{[^}]*color-scheme: dark !important/);
  });

  test("replaces the editor's base colours with ours", () => {
    for (const name of ["--color-bg-0", "--color-surface", "--color-raised", "--color-input", "--color-text-0", "--color-text-muted",
      "--color-accent", "--color-accent-hover", "--color-accent-ink", "--color-on-accent", "--timeline-row-bg", "--timeline-gutter-bg"]) {
      expect(css).toContain(`${name}:`);
    }
    expect(css).toContain(TOKENS.bg);
    expect(css).toContain(TOKENS.accent);
  });

  test("hides the buttons that belong to another product, and nothing else", () => {
    const js = studioSkinJs();
    for (const label of ["Install the desktop app", "Share", "Export"]) expect(js).toContain(JSON.stringify(label));
    expect(js).toContain("Describe a change to the agent");
    expect(js).not.toContain('"Play"');
    expect(js).toContain("MutationObserver");
  });

  test("hides the timeline rows that only carry zooms and transitions, not pieces, captions or sounds", () => {
    for (const id of ["stage", "cam", "veil"]) expect(css).toContain(`[data-el-id="index.html#${id}"]`);
    expect(css).not.toMatch(/index\.html#(p1|captions|sfx)/);
    // Hidden in place: the editor finds the row under the mouse by its height, so none may collapse.
    expect(css).toMatch(/index\.html#stage[^{]*\{ visibility: hidden !important; \}/);
  });

  test("closes the developer tabs once for each reel, so one opened again from Window stays open", () => {
    const js = studioSkinJs();
    expect(js).toContain(JSON.stringify(["Compositions", "Assets", "Code", "Catalog"]));
    expect(js).toContain("localStorage");
    expect(js).not.toContain('"Timeline"');
  });

  test("after an upload, says once in the editor what the first cut took out", () => {
    const js = studioSkinJs("http://127.0.0.1:4310", { "my-clip": "First cut done: 3 pauses taken out, 5.1 s shorter." });
    expect(js).toContain("First cut done: 3 pauses taken out, 5.1 s shorter.");
    expect(js).toContain("reelseasy-cut-shown:");
    expect(js).toContain("window.top");
    expect(js).toContain('role", "status"');
    expect(studioSkinJs("http://127.0.0.1:4310")).not.toContain("First cut done");
  });

  test("puts our name where the editor's maker had its logo, served from this Mac", () => {
    const js = studioSkinJs("http://127.0.0.1:4310");
    expect(js).toContain('svg[aria-label="Hyperframes"]');
    expect(js).toContain("http://127.0.0.1:4310/brand/icon.png");
    expect(js).toContain(BRAND);
  });

  test("the script is one self-running function that talks only to the app's own server", () => {
    const js = studioSkinJs("http://127.0.0.1:4310");
    expect(js.trim().startsWith("(() => {")).toBe(true);
    expect(js).not.toMatch(/XMLHttpRequest|https:\/\//);
    expect(js.match(/fetch\(/g)).toHaveLength(2);
    expect(js.match(/fetch\(HOME \+ /g)).toHaveLength(2);
    // Without the app's address (a plain browser) it asks nothing.
    expect(studioSkinJs()).toContain('const HOME = ""');
    expect(studioSkinJs()).toContain("if (HOME) { askAi();");
  });
});

describe("smooth playback in the preview", () => {
  class Media {
    paused = true;
    sets: number[] = [];
    rate = 1;
    get playbackRate() {
      return this.rate;
    }
    set playbackRate(value: number) {
      this.rate = value;
      this.sets.push(value);
    }
  }
  const page: { devicePixelRatio: number } = { devicePixelRatio: 2 };
  new Function("window", "HTMLMediaElement", previewTuningJs())(page, Media);

  test("leaves a playing piece alone when the player only wants a tiny speed nudge", () => {
    const v = new Media();
    v.paused = false;
    for (const rate of [1.03, 1.1, 0.97, 0.9, 1]) v.playbackRate = rate;
    expect(v.sets).toEqual([]);
  });

  test("still follows a real change of speed, and any speed set before play", () => {
    const v = new Media();
    v.playbackRate = 1.05;
    v.paused = false;
    v.playbackRate = 1.5;
    v.playbackRate = 1.545;
    v.playbackRate = 0.5;
    expect(v.sets).toEqual([1.05, 1.5, 0.5]);
  });

  test("draws effects at the reel's own size, not at four times that on a Retina screen", () => {
    expect(page.devicePixelRatio).toBe(1);
  });
});

describe("controlsCss", () => {
  test("colours every button from the tokens and keeps a visible focus ring", () => {
    expect(controlsCss()).toContain("button.primary { background: var(--accent)");
    expect(controlsCss()).toMatch(/:focus-visible[^{]*\{ outline: 2px/);
    expect(controlsCss()).not.toMatch(/#[0-9a-f]{3,6}/i);
  });
});

describe("the editor's own loading screen", () => {
  test("is hidden: our screen shows there instead, so \"Connecting to project…\" and its blue dot never appear", () => {
    const css = studioSkinCss();
    expect(css).toContain('[role="status"]:has(> .animate-pulse.rounded-full)');
    expect(css).toContain('[role="status"]:has(> .animate-spin.rounded-full)');
  });
});

describe("the AI button in the editor's top bar", () => {
  const js = studioSkinJs("http://127.0.0.1:4310");

  test("sits left of Capture and Inspector, 10 px apart, and asks the app which AI is connected", () => {
    expect(js).toContain('=== "Capture"');
    expect(js).toContain("margin-right:10px");
    expect(js).toContain('const HOME = "http://127.0.0.1:4310"');
    expect(js).toContain('fetch(HOME + "/api/ai")');
  });

  test("says Ask Claude, Connect AI or Reconnect Claude", () => {
    expect(js).toContain('"Ask " + ai.name');
    expect(js).toContain('"Connect AI"');
    expect(js).toContain('"Reconnect " + ai.name');
  });

  test("is grey, never blue: 28 px high, 7 px corners, its own colours, 12.5 px semibold", () => {
    for (const part of ["height:28px", "border-radius:7px", "background:#1a2130", "border:1px solid #414859", "color:#e8ecf4", "font:600 12.5px"]) expect(js).toContain(part);
    expect(js).not.toContain(`background:${TOKENS.accent};height:28px`);
  });

  test("Connect AI and a failed Reconnect open the AI step and come back to this reel", () => {
    expect(js).toContain('HOME + "/?welcome&connect&reel=" + encodeURIComponent(slug) + "#ai"');
  });

  test("with Terminal instead of the Claude app, it says what to type", () => {
    expect(js).toContain('" is open in Terminal. Tell it: " + r.text + " …"');
  });

  test("hides Studio's own \"Ask agent about this element\"", () => {
    expect(js).toContain("Ask agent about this element");
  });
});

test("the editor's AI button shows a focus ring for the keyboard", () => {
  expect(studioSkinCss()).toContain(`[data-reelseasy-ai]:focus-visible { outline: 2px solid ${TOKENS.accent} !important;`);
});

test("Ask makes room beside the reel when Claude or Codex opens in a window of its own", () => {
  const js = studioSkinJs("http://127.0.0.1:4310");
  expect(js).toContain(`if (r.where === "app" || r.where === "terminal") makeRoom();`);
  expect(js).toContain(`postMessage("make-room")`);
});
