import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createApp, isSlug, launcherHtml } from "./server";

describe("isSlug", () => {
  test("accepts reel folder names and nothing that could leave the reels folder", () => {
    expect(isSlug("img-4821")).toBe(true);
    expect(isSlug("../etc")).toBe(false);
    expect(isSlug("a/b")).toBe(false);
    expect(isSlug("")).toBe(false);
  });
});

describe("launcherHtml", () => {
  const html = launcherHtml(
    [
      { slug: "img-4821", name: "Morning talk", path: "/Users/a/Movies/ReelsEasy/Morning talk.reelseasy", built: true, rendered: true, modified: 2, seconds: 41.83, pieces: 12 },
      { slug: "draft", name: "draft", path: "/p/draft.reelseasy", built: false, rendered: false, modified: 1, dirty: true },
    ],
  );

  test("lists every recent project file by its name, with edit and export", () => {
    expect(html).toContain('data-project="/Users/a/Movies/ReelsEasy/Morning talk.reelseasy"');
    expect(html).toContain("<strong title=\"/Users/a/Movies/ReelsEasy/Morning talk.reelseasy\">Morning talk</strong>");
    expect(html).toContain('data-render="img-4821"');
    expect(html).toContain('data-project="/p/draft.reelseasy"');
  });

  test("marks a project with unsaved changes, and offers New reel and Open", () => {
    expect(html).toContain('<span class="state unsaved">Unsaved changes</span>');
    expect(html).toContain('data-file="new"');
    expect(html).toContain('data-file="open"');
  });

  test("has no inbox list: clips come in through New reel", () => {
    expect(html).not.toContain("data-inbox");
    expect(html).not.toContain("data-ingest");
  });

  test("carries the app's name and shows each reel as a picture with its length", () => {
    expect(html).toContain("<title>ReelsEasy</title>");
    expect(html).toContain('src="/thumb/img-4821.jpg?v=2"');
    expect(html).toContain("42 s · 12 pieces");
    expect(html).toContain("Exported");
  });

  test("asks once which AI the user edits with, and afterwards offers a button to start it", () => {
    const tools = { claude: true, codex: false };
    const first = launcherHtml([], { asked: false, tools });
    expect(first).toContain("data-setup");
    expect(first).toContain('data-assistant="claude"');
    expect(first).toContain('data-assistant="codex"');
    expect(first).toContain('data-assistant="none"');
    expect(first).toContain("ChatGPT");
    const chosen = launcherHtml([], { asked: true, assistant: "claude", tools });
    expect(chosen).not.toContain("data-setup");
    expect(chosen).toMatch(/<button[^>]*data-assistant="claude"[^>]*>Ask Claude<\/button>/);
    const declined = launcherHtml([], { asked: true, assistant: "none", tools });
    expect(declined).not.toContain("data-setup");
    expect(declined).toContain('data-assistant="reset"');
    // Pages built without the setting (older callers) simply do not ask.
    expect(launcherHtml([])).not.toContain("data-setup");
  });

  test("says what to do when there is nothing yet", () => {
    expect(launcherHtml([])).toContain("New reel");
  });
});

describe("the app's requests", () => {
  let root: string;
  let app: ReturnType<typeof createApp>;
  const launched: string[] = [];
  const call = (path: string, init?: RequestInit) => app.handle(new Request(`http://127.0.0.1:4310${path}`, init));
  const post = (path: string, body: unknown, headers: Record<string, string> = { "X-Reel-Editor": "1" }) =>
    call(path, { method: "POST", body: JSON.stringify(body), headers: { "Content-Type": "application/json", ...headers } });

  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), "reel-app-"));
    mkdirSync(join(root, "inbox"), { recursive: true });
    mkdirSync(join(root, "reels", "demo"), { recursive: true });
    await Bun.write(join(root, "inbox", "IMG_1.MOV"), "x");
    await Bun.write(join(root, "inbox", "notes.txt"), "x");
    await Bun.write(join(root, "reels", "demo", "edit.json"), "{}");
    app = createApp({ root, projects: join(root, "Movies"), launch: (path) => launched.push(path), findTool: (command) => (command === "claude" ? "/fake/bin/claude" : undefined) });
  });
  afterAll(() => {
    app.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("the home page lists the reel by the project file it was given", async () => {
    const res = await call("/");
    expect(res.status).toBe(200);
    expect(await res.text()).toContain(`data-project="${join(root, "Movies", "demo.reelseasy")}"`);
    expect(await Bun.file(join(root, "Movies", "demo.reelseasy", "edit.json")).text()).toBe("{}");
  });

  test("saving, the unsaved state, Save As and Don't Save", async () => {
    const status = async () => (await (await post("/api/project/status", { slug: "demo" })).json()) as { name: string; dirty: boolean };
    expect(await status()).toMatchObject({ name: "demo", dirty: false });
    await Bun.write(join(root, "reels", "demo", "edit.json"), '{"a":1}');
    expect((await status()).dirty).toBe(true);
    expect((await post("/api/project/close", { slug: "demo", discard: true })).status).toBe(200);
    expect(await Bun.file(join(root, "reels", "demo", "edit.json")).text()).toBe("{}");
    await Bun.write(join(root, "reels", "demo", "edit.json"), '{"a":2}');
    expect((await post("/api/project/save", { slug: "demo" })).status).toBe(200);
    expect((await status()).dirty).toBe(false);
    const res = await post("/api/project/saveas", { slug: "demo", path: join(root, "Final") });
    expect(await res.json()).toMatchObject({ name: "Final" });
    expect(await Bun.file(join(root, "Final.reelseasy", "edit.json")).text()).toBe('{"a":2}');
    expect((await status()).name).toBe("Final");
    expect((await post("/api/project/saveas", { slug: "demo", path: "relative.reelseasy" })).status).toBe(400);
    expect((await post("/api/project/save", { slug: "demo" }, {})).status).toBe(403);
  });

  test("opening something that is not a project file is refused", async () => {
    expect((await post("/api/project/open", { path: root })).status).toBe(500);
    expect((await post("/api/project/open", { path: "x.reelseasy" })).status).toBe(400);
    expect((await post("/api/project/open", { path: join(root, "gone.reelseasy") })).status).toBe(400);
  });

  test("state lists reels and only video files from the inbox", async () => {
    const state = (await (await call("/api/state")).json()) as { reels: { slug: string }[]; inbox: string[] };
    expect(state.reels.map((r) => r.slug)).toEqual(["demo"]);
    expect(state.inbox).toEqual(["IMG_1.MOV"]);
  });

  test("a request from another website is refused", async () => {
    const res = await post("/api/open", { slug: "demo" }, {});
    expect(res.status).toBe(403);
  });

  test("a bad reel name is refused before anything runs", async () => {
    const res = await post("/api/open", { slug: "../../etc" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("reel");
  });

  test("a clip that does not exist is reported, not crashed on", async () => {
    const res = await post("/api/ingest", { file: "missing.mov" });
    expect(res.status).toBe(400);
  });

  test("adding a clip to a reel checks the reel, the file and its type first", async () => {
    expect((await post("/api/import", { slug: "nope", file: "IMG_1.MOV" })).status).toBe(400);
    expect((await post("/api/import", { slug: "demo", file: "missing.mov" })).status).toBe(400);
    const res = await post("/api/import", { slug: "demo", file: "notes.txt" });
    expect(res.status).toBe(400);
    expect(((await res.json()) as { error: string }).error).toContain("not a video");
    expect((await post("/api/import", { slug: "demo", file: "IMG_1.MOV" }, {})).status).toBe(403);
  });

  test("the timeline skin is served as a stylesheet and a script", async () => {
    const css = await call("/skin.css");
    expect(css.headers.get("Content-Type")).toContain("text/css");
    expect(await css.text()).toContain("--color-bg-0");
    expect(await (await call("/preview.js")).text()).toContain("playbackRate");
    const js = await call("/skin.js");
    expect(js.headers.get("Content-Type")).toContain("javascript");
    expect(await js.text()).toContain("MutationObserver");
  });

  test("a reel with no video yet has no picture, and a bad name is not looked up", async () => {
    expect((await call("/thumb/demo.jpg")).status).toBe(404);
    expect((await call("/thumb/..%2F..%2Fsecret.jpg")).status).toBe(404);
  });

  test("the first page asks about the AI until the user answers", async () => {
    expect(await (await call("/")).text()).toContain("data-setup");
    expect((await post("/api/assistant", { choice: "claude" }, {})).status).toBe(403);
    expect((await post("/api/assistant", { choice: "siri" })).status).toBe(400);
    expect(await (await call("/")).text()).toContain("data-setup");
  });

  test("choosing an assistant remembers it and starts it in the reel folder", async () => {
    const res = await post("/api/assistant", { choice: "claude" });
    expect(await res.json()).toMatchObject({ ok: true, name: "Claude Code", installed: true });
    expect(launched).toHaveLength(1);
    expect(launched[0]!.endsWith(".command")).toBe(true);
    expect(await Bun.file(launched[0]!).text()).toContain("exec claude");
    const page = await (await call("/")).text();
    expect(page).not.toContain("data-setup");
    expect(page).toContain("Ask Claude");
    const codex = (await (await post("/api/assistant", { choice: "codex" })).json()) as { installed: boolean; install: string };
    expect(codex.installed).toBe(false);
    expect(codex.install).toMatch(/^https:/);
  });

  test("saying no is remembered too, and the question can be brought back", async () => {
    await post("/api/assistant", { choice: "none" });
    expect(await (await call("/")).text()).not.toContain("data-setup");
    expect(launched).toHaveLength(2);
    await post("/api/assistant", { choice: "reset" });
    expect(await (await call("/")).text()).toContain("data-setup");
  });

  test("unknown paths are 404", async () => {
    expect((await call("/nope")).status).toBe(404);
  });
});
