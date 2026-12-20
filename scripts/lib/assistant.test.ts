import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ASSISTANTS, claudeAccount, claudeAppLink, pretendAccount, findClaudeApp, findTool, launcherScript, prepareLauncher, readSettings, writeSettings, PRETEND_SIGN_IN } from "./assistant";

describe("the assistants ReelsEasy knows how to start", () => {
  test("are Claude Code and Codex, each with its command and where to get it", () => {
    expect(ASSISTANTS.claude).toMatchObject({ name: "Claude Code", command: "claude" });
    expect(ASSISTANTS.codex).toMatchObject({ name: "Codex", command: "codex" });
    for (const a of Object.values(ASSISTANTS)) expect(a.install).toMatch(/^https:\/\//);
  });
});

describe("findTool", () => {
  test("looks on the PATH and in the folders these tools install themselves to", () => {
    const there = (path: string) => path === "/Users/me/.local/bin/claude";
    expect(findTool("claude", { PATH: "/usr/bin:/bin", HOME: "/Users/me" }, there)).toBe("/Users/me/.local/bin/claude");
    expect(findTool("codex", { PATH: "/usr/bin:/bin", HOME: "/Users/me" }, there)).toBeUndefined();
    expect(findTool("codex", { PATH: "/opt/tools:/bin", HOME: "/Users/me" }, (p) => p === "/opt/tools/codex")).toBe("/opt/tools/codex");
  });
});

describe("launcherScript", () => {
  const script = launcherScript("/Users/me/Movies/Reels Easy", "claude");

  test("goes to the reel folder and starts the assistant there", () => {
    expect(script.startsWith("#!/bin/zsh\n")).toBe(true);
    expect(script).toContain("cd '/Users/me/Movies/Reels Easy' || exit 1");
    expect(script.trimEnd().endsWith("exec claude")).toBe(true);
  });

  test("says what to ask for, and where to get the assistant when it is missing", () => {
    expect(script).toContain("Edit the new clip in my inbox into a reel.");
    expect(script).toContain("command -v claude");
    expect(script).toContain(ASSISTANTS.claude.install);
  });

  test("a folder name with a quote in it cannot break out of the command", () => {
    expect(launcherScript("/Users/me/it's here", "codex")).toContain("cd '/Users/me/it'\\''s here' || exit 1");
  });
});

describe("on disk", () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), "reel-assistant-"));
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  test("nothing is remembered until the user has answered", () => {
    expect(readSettings(root)).toEqual({});
    writeSettings(root, { asked: true, assistant: "claude" });
    expect(readSettings(root)).toEqual({ asked: true, assistant: "claude" });
  });

  test("the launcher is a file Terminal can run", () => {
    const path = prepareLauncher(root, "claude");
    expect(path.endsWith(".command")).toBe(true);
    expect(existsSync(path)).toBe(true);
    expect(statSync(path).mode & 0o111).not.toBe(0);
  });
});

describe("the Claude app", () => {
  test("is looked for where Mac apps are installed", () => {
    expect(findClaudeApp({ HOME: "/Users/a" }, (path) => path === "/Applications/Claude.app")).toBe("/Applications/Claude.app");
    expect(findClaudeApp({ HOME: "/Users/a" }, (path) => path === "/Users/a/Applications/Claude.app")).toBe("/Users/a/Applications/Claude.app");
    expect(findClaudeApp({ HOME: "/Users/a" }, () => false)).toBeUndefined();
  });

  test("opens on the reel folder with the start of a request typed in, whatever the names contain", () => {
    const link = new URL(claudeAppLink("/Users/a/My reels & co", 'Talk "one" + two'));
    expect(link.protocol + "//" + link.host + link.pathname).toBe("claude://code/new");
    expect(link.searchParams.getAll("folder")).toEqual(["/Users/a/My reels & co"]);
    expect(link.searchParams.get("q")).toBe('In my reel Talk "one" + two, ');
    expect([...link.searchParams.keys()].sort()).toEqual(["folder", "q"]);
  });

  test("asks for a first reel when there is none yet", () => {
    expect(new URL(claudeAppLink("/r")).searchParams.get("q")).toContain("inbox");
  });
});

describe("the Claude account", () => {
  test("only whether Claude Code is signed in is read: no address, no organisation", async () => {
    const calls: string[][] = [];
    const account = claudeAccount("/bin/claude", {
      run: async (command) => (calls.push(command), JSON.stringify({ loggedIn: true, email: "someone@example.com", orgName: "Org" })),
      start: (command) => void calls.push(command),
    });
    expect(await account.status()).toEqual({ signedIn: true });
    expect(calls[0]).toEqual(["/bin/claude", "auth", "status", "--json"]);
    account.login();
    expect(calls[1]).toEqual(["/bin/claude", "auth", "login", "--claudeai"]);
  });

  test("an answer that cannot be read means not known, never signed in", async () => {
    const account = claudeAccount("/bin/claude", { run: async () => "not json", start: () => {} });
    expect(await account.status()).toEqual({ signedIn: null });
    const failing = claudeAccount("/bin/claude", { run: async () => { throw new Error("no"); }, start: () => {} });
    expect(await failing.status()).toEqual({ signedIn: null });
  });

  test("the pretend account is signed out until sign-in, then signed in a moment later", async () => {
    let now = 0;
    const account = pretendAccount({ after: 3000, clock: () => now });
    expect(await account.status()).toEqual({ signedIn: false });
    account.login();
    now = 2000;
    expect(await account.status()).toEqual({ signedIn: false });
    now = 3000;
    expect(await account.status()).toEqual({ signedIn: true });
  });
});

describe("pretend sign-in problems, to try B3 and B4", () => {
  test("no-login: the sign-in cannot be opened", async () => {
    const account = pretendAccount({ fail: "no-login" });
    expect(() => account.login()).toThrow("Pretend");
    expect(await account.status()).toEqual({ signedIn: false });
  });
  test("slow: Claude Code never answers", async () => {
    const answer = await Promise.race([pretendAccount({ fail: "slow" }).status(), Bun.sleep(50).then(() => "no answer")]);
    expect(answer).toBe("no answer");
  });
  test("the cases are named for the serve flag", () => {
    expect(PRETEND_SIGN_IN).toEqual(["no-login", "slow"]);
  });
});

test("the reel's name goes into Claude's message as it is: spaces, an apostrophe, an umlaut, an emoji", () => {
  const name = "Anna's Grüße 🎬 take 2";
  expect(new URL(claudeAppLink("/r", name)).searchParams.get("q")).toBe(`In my reel ${name}, `);
});
