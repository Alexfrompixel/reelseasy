import { describe, expect, test } from "bun:test";
import { pretendDownloads } from "./downloads";
import { fill, MESSAGES, onboardingHtml, onboardingSteps } from "./onboarding";

const downloads = pretendDownloads().view();
const both = { claude: true, codex: true };
const claudeOnly = { claude: true, codex: false };
const none = { claude: false, codex: false };
const script = (html: string) => /<script>([\s\S]*)<\/script>/.exec(html)![1]!;

describe("the steps", () => {
  test("the download is a step only when there is something to download", () => {
    expect(onboardingSteps().map((s) => s.id)).toEqual(["welcome", "ai", "done"]);
    expect(onboardingSteps(downloads).map((s) => s.id)).toEqual(["welcome", "download", "ai", "done"]);
    expect(onboardingHtml({ tools: both })).not.toContain('<section data-step="download"');
  });
});

describe("the card", () => {
  const html = onboardingHtml({ tools: claudeOnly, downloads, cancel: true });

  test("sits on the start screen, dimmed and out of reach", () => {
    expect(html).toMatch(/<iframe[^>]*src="\/\?start"[^>]*inert[^>]*tabindex="-1"/);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
  });

  test("shows the welcome first and keeps the other steps hidden until their turn", () => {
    expect(html).toMatch(/<section[^>]*data-step="welcome"(?![^>]*hidden)/);
    for (const id of ["download", "ai", "done"]) expect(html).toMatch(new RegExp(`<section[^>]*data-step="${id}"[^>]* hidden`));
    expect(html).toContain("Welcome to ReelsEasy");
  });

  test("starts the download from the welcome, and says how big it is first", () => {
    expect(html).toMatch(/data-step="welcome"[\s\S]*?1 GB[\s\S]*?Download speech model/);
    expect(html).toContain('"/api/download"');
  });

  test("shows the download's progress, its time left, and a way to cancel it", () => {
    expect(html).toContain("Downloading the speech model");
    expect(html).toContain('role="progressbar"');
    expect(html).toContain("data-cancel");
    expect(html).toContain('"/api/download/cancel"');
    expect(html).toContain("Ready to cut and caption");
    expect(html).toContain("Download complete");
  });

  test("offers no cancel when the download cannot be cancelled", () => {
    expect(onboardingHtml({ tools: claudeOnly, downloads })).not.toContain("data-cancel>");
  });

  test("without a download, the welcome goes straight on to the AI step", () => {
    const plain = onboardingHtml({ tools: claudeOnly });
    expect(plain).toMatch(/data-step="welcome"[\s\S]*?Get started/);
    expect(plain).not.toContain(">Download speech model<");
  });

  test("ends on choosing a video, or skipping to the start screen", () => {
    expect(html).toContain("All set. Try it out");
    expect(html).toContain("data-pick");
    expect(html).toContain("Skip for now");
  });

  test("loads nothing from outside this Mac", () => {
    expect(html).not.toMatch(/src="https?:|<link[^>]*href="https?:|url\(["']?https?:/);
  });

  test("its script is valid JavaScript", () => {
    for (const tools of [both, claudeOnly, none]) expect(() => new Function(script(onboardingHtml({ tools, downloads, cancel: true })))).not.toThrow();
  });
});

describe("edit by asking", () => {
  test("lists Claude Code and Codex, says which are on this Mac, and picks one that is", () => {
    const html = onboardingHtml({ tools: { claude: false, codex: true } });
    expect(html).toContain("Edit by asking");
    expect(html).toMatch(/data-tool="claude"[^>]*aria-pressed="false"[\s\S]*?Claude Code[\s\S]*?Not installed/);
    expect(html).toMatch(/data-tool="codex"[^>]*aria-pressed="true"[\s\S]*?Codex[\s\S]*?On this Mac/);
    expect(html).toContain("data-connect");
    expect(html).toContain("Not now");
  });

  test("Connect checks Claude's sign-in, opens it in the browser when needed, and moves on by itself once signed in", () => {
    const html = onboardingHtml({ tools: claudeOnly });
    expect(html).toContain('fetch("/api/claude")');
    expect(html).toContain('"/api/claude/login"');
    expect(html).toContain("waitForSignIn");
    expect(html).toContain("connected");
  });

  test("with neither on this Mac, offers both and lets the user go on without", () => {
    const html = onboardingHtml({ tools: none });
    expect(html).toContain("Get Claude Code");
    expect(html).toContain("Get Codex");
    expect(html).toContain("Continue without AI");
    expect(html).toContain("Check again");
    expect(html).not.toContain("data-connect>");
  });

  test("going on without an AI says so on the last step only by leaving the connected line out", () => {
    const html = onboardingHtml({ tools: none });
    expect(html).toMatch(/data-connected[^>]*hidden/);
  });
});

describe("A: download problems", () => {
  const html = onboardingHtml({ tools: claudeOnly, downloads, cancel: true });

  test("every message is there word for word, with its buttons", () => {
    for (const m of Object.values(MESSAGES)) {
      expect(html).toContain(JSON.stringify(m.title).slice(1, -1));
      expect(html).toContain(JSON.stringify(m.text).slice(1, -1));
    }
    expect(MESSAGES.A1).toMatchObject({ title: "You’re offline", text: "Connect to the internet to download the speech model.", main: "Try again" });
    expect(MESSAGES.A2).toMatchObject({ title: "The download stopped", main: "Try again", second: "Cancel download" });
    expect(MESSAGES.A2.text).toBe("Check your internet connection. The download continues from [PERCENT]%.");
    expect(MESSAGES.A3).toMatchObject({ title: "Not enough space on this Mac", text: "The speech model needs [SIZE]. Free up [MISSING SIZE] and try again.", second: "Open Storage Settings" });
    expect(MESSAGES.A4).toMatchObject({ title: "The download isn’t available right now", text: "Try again in a few minutes.", second: "Cancel download" });
    expect(MESSAGES.A5).toMatchObject({ title: "The download didn’t finish correctly", text: "Please download the speech model again.", main: "Download again" });
  });

  test("fills in every [VALUE] before showing it", () => {
    expect(fill("needs [SIZE], free [MISSING SIZE], at [PERCENT]%", { SIZE: "1 GB", "MISSING SIZE": "880 MB", PERCENT: "46" })).toBe("needs 1 GB, free 880 MB, at 46%");
    expect(() => fill("at [PERCENT]%", {})).toThrow();
    expect(script(html)).toContain("fill(");
  });

  test("shows a warning icon, moves focus to the headline, and Return runs the main button", () => {
    expect(html).toContain("data-warn");
    expect(html).toContain('event.key === "Enter"');
    expect(html).toMatch(/\.focus\(\)/);
  });

  test("A3 opens Storage Settings; A6 says when to get on with other things", () => {
    expect(html).toContain('"/api/storage"');
    expect(html).toContain("You can use other apps while it downloads.");
  });

  test("A7: a cancelled download offers to continue on the welcome", () => {
    const d = pretendDownloads({ seconds: 10, now: () => 0 });
    d.start();
    d.cancel!();
    expect(onboardingHtml({ tools: claudeOnly, downloads: { ...d.view(), items: d.view().items.map((i) => ({ ...i, received: 1 })) }, cancel: true })).toContain(">Continue download<");
    expect(html).toContain(">Download speech model<");
  });

  test("without Cancel, the messages offer none either", () => {
    expect(script(onboardingHtml({ tools: claudeOnly, downloads }))).toContain("const canCancel = false");
  });
});

describe("V: choosing a video", () => {
  const html = onboardingHtml({ tools: claudeOnly });

  test("every video message is word for word, with its buttons", () => {
    expect(MESSAGES.V2).toMatchObject({ title: "ReelsEasy can’t open this file", text: "Choose a video in one of these formats: [FORMATS].", main: "Choose another video" });
    expect(MESSAGES.V3).toMatchObject({ title: "One video at a time", text: "Drop the video you want to start with.", main: "Choose a video" });
    expect(MESSAGES.V4).toMatchObject({ title: "This video has no sound", text: "ReelsEasy needs to hear speech to cut and caption a video.", main: "Choose another video" });
    expect(MESSAGES.V7).toMatchObject({ title: "This video is wide", text: "Reels are upright, so the sides will be cut off.", main: "Use it anyway", second: "Choose another video" });
    expect(MESSAGES.V9).toEqual({ title: "Getting your video from iCloud", text: "[PERCENT]%", second: "Cancel" });
    expect(MESSAGES.V9offline).toMatchObject({ title: "Your video is still in iCloud", text: "Connect to the internet to download it.", main: "Try again" });
    expect(fill(MESSAGES.V2.text, { FORMATS: "MOV, MP4, M4V" })).toBe("Choose a video in one of these formats: MOV, MP4, M4V.");
  });

  test("V1: the drop area is a real one, part of the step and not a picture of it", () => {
    expect(html).toContain('data-zone role="group" aria-labelledby="h-zone"');
    expect(html).toMatch(/<section data-step="done"[\s\S]*?<div class="picture">/);
    expect(html).toContain('"Drop to start"');
    expect(html).toContain('"/api/clip/upload"');
    expect(html).toContain('"/api/clip/check"');
  });

  test("V3 before anything is sent; the Mac's own picker in the app; nothing on a closed picker", () => {
    const js = script(html);
    expect(js.indexOf('"V3"')).toBeLessThan(js.indexOf('"/api/clip/upload"'));
    expect(js).toContain('postMessage("pick")');
    expect(js).toContain("window.reelseasyPicked");
    expect(js).toContain('"/api/reel/start"');
  });
});

describe("D: making the first reel", () => {
  const html = onboardingHtml({ tools: claudeOnly });
  test("D1 is laid out like the download, with its two steps and Cancel", () => {
    expect(html).toContain('<h1 id="h-making" tabindex="-1">Making your first reel</h1>');
    expect(html).toContain("Finding the pauses");
    expect(html).toContain('"Writing the captions"');
    expect(html).toMatch(/data-step="making"[\s\S]*role="progressbar"[\s\S]*>Cancel<\/button>/);
  });
  test("D2 and V5 word for word; the app is told while a reel is being made, and opens it when done", () => {
    expect(MESSAGES.D2).toEqual({ title: "Your reel couldn’t be made", text: "Your original video hasn’t changed. Try again or choose another one.", main: "Try again", second: "Choose another video" });
    expect(MESSAGES.V5).toEqual({ title: "No speech found", text: "Choose a video where someone is talking.", main: "Choose another video" });
    const js = script(html);
    expect(js).toContain('tell("making:1")');
    expect(js).toContain('tell("edit:" + slug)');
  });
});

describe("B: connecting an AI", () => {
  const html = onboardingHtml({ tools: { claude: true, codex: true } });
  test("B3 and B4 word for word, named after the tool", () => {
    expect(MESSAGES.B3).toEqual({ title: "Sign in to [TOOL] first", text: "Open [TOOL], sign in, then come back here.", main: "Try again", second: "Not now" });
    expect(MESSAGES.B4).toEqual({ title: "Couldn’t connect to [TOOL]", text: "Check that [TOOL] opens on this Mac, then try again.", main: "Try again", second: "Not now" });
    expect(fill(MESSAGES.B4.title, { TOOL: "Claude Code" })).toBe("Couldn’t connect to Claude Code");
  });
  test("B1: the one used last is picked, else the first on this Mac", () => {
    const pressed = (h: string) => /data-tool="(\w+)" aria-pressed="true"/.exec(h)?.[1];
    expect(pressed(html)).toBe("claude");
    expect(pressed(onboardingHtml({ tools: { claude: true, codex: true }, last: "codex" }))).toBe("codex");
    expect(pressed(onboardingHtml({ tools: { claude: false, codex: true }, last: "claude" }))).toBe("codex");
  });
  test("B2: Connecting… for at most 20 s; B5 asks without reloading, with its line", () => {
    const js = script(html);
    expect(js).toContain('"Connecting…"');
    expect(js).toContain("20000");
    expect(js).toContain('"/api/tools"');
    expect(script(onboardingHtml({ tools: { claude: false, codex: false } }))).toContain("Still not found. If you just installed one, open it once, then check again.");
  });
});

describe("Connect AI from the start screen (?welcome&connect#ai)", () => {
  const page = onboardingHtml({ tools: { claude: true, codex: false }, last: "claude" });

  test("comes back to the start screen after connecting, instead of going on to All set", () => {
    expect(page).toContain('new URLSearchParams(location.search).has("connect")');
    expect(page).toContain("if (connectOnly) return void (location.href = back)");
    expect(page).toContain('const back = "/"');
  });

  test("Not now goes back without forgetting an AI that was connected; with none chosen it is remembered as no AI", () => {
    expect(page).toContain('const chosenBefore = "claude"');
    expect(page).toContain("connectOnly && chosenBefore");
  });

});

test("Connect AI from the editor comes back to that reel's editor", () => {
  const page = onboardingHtml({ tools: { claude: true, codex: false }, back: "http://localhost:4311/?name=demo#project/demo" });
  expect(page).toContain('const back = "http://localhost:4311/?name=demo#project/demo"');
  expect(page).toContain("if (connectOnly) return void (location.href = back)");
});
