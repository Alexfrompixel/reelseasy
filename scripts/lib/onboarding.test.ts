import { describe, expect, test } from "bun:test";
import { pretendDownloads } from "./downloads";
import { onboardingHtml, onboardingSteps } from "./onboarding";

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
    expect(plain).not.toContain("Download speech model");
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
