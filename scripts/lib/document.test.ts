import { afterEach, beforeEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { changes, forgetProject, isDirty, listProjects, openProject, projectOf, revertProject, saveProject, saveProjectAs, uniqueSlug } from "./document";

let root: string;
let dir: string;
const reel = (slug: string) => join(root, "reels", slug);

function makeReel(slug: string) {
  mkdirSync(join(reel(slug), "assets"), { recursive: true });
  mkdirSync(join(reel(slug), "work", "snaps"), { recursive: true });
  mkdirSync(join(reel(slug), ".thumbnails"), { recursive: true });
  writeFileSync(join(reel(slug), "edit.json"), '{"keeps":[]}');
  writeFileSync(join(reel(slug), "index.html"), "<html></html>");
  writeFileSync(join(reel(slug), "assets", "source.mp4"), Buffer.alloc(2_000_000, 1));
  writeFileSync(join(reel(slug), "work", "snaps", "frame.png"), "x");
  writeFileSync(join(reel(slug), "work", "thumb.jpg"), "x");
  writeFileSync(join(reel(slug), ".thumbnails", "t.jpg"), "x");
}

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "reelseasy-doc-"));
  dir = join(root, "Movies");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe("project files", () => {
  test("a reel gets a project file in the default folder, without caches or snapshots", () => {
    makeReel("talk");
    const project = projectOf(root, "talk", dir);
    expect(project.path).toBe(join(dir, "talk.reelseasy"));
    expect(readFileSync(join(project.path, "edit.json"), "utf8")).toBe('{"keeps":[]}');
    expect(existsSync(join(project.path, "assets", "source.mp4"))).toBe(true);
    expect(existsSync(join(project.path, "work", "snaps"))).toBe(false);
    expect(existsSync(join(project.path, "work", "thumb.jpg"))).toBe(false);
    expect(existsSync(join(project.path, ".thumbnails"))).toBe(false);
    expect(isDirty(root, "talk")).toBe(false);
    expect(projectOf(root, "talk", dir).path).toBe(project.path);
  });

  test("never takes an existing file's name", () => {
    makeReel("talk");
    mkdirSync(join(dir, "talk.reelseasy"), { recursive: true });
    expect(projectOf(root, "talk", dir).path).toBe(join(dir, "talk 2.reelseasy"));
  });

  test("changes stay unsaved until Save, and Don't Save puts the saved version back", () => {
    makeReel("talk");
    const { path } = projectOf(root, "talk", dir);
    writeFileSync(join(reel("talk"), "edit.json"), '{"keeps":[[1,2]]}');
    writeFileSync(join(reel("talk"), "work", "thumb.jpg"), "new picture");
    expect(changes(reel("talk"), path)).toEqual(["edit.json"]);
    expect(isDirty(root, "talk")).toBe(true);
    revertProject(root, "talk");
    expect(readFileSync(join(reel("talk"), "edit.json"), "utf8")).toBe('{"keeps":[]}');
    expect(isDirty(root, "talk")).toBe(false);

    writeFileSync(join(reel("talk"), "edit.json"), '{"keeps":[[3,4]]}');
    writeFileSync(join(reel("talk"), "new.html"), "n");
    rmSync(join(reel("talk"), "index.html"));
    saveProject(root, "talk");
    expect(readFileSync(join(path, "edit.json"), "utf8")).toBe('{"keeps":[[3,4]]}');
    expect(existsSync(join(path, "new.html"))).toBe(true);
    expect(existsSync(join(path, "index.html"))).toBe(false);
    expect(isDirty(root, "talk")).toBe(false);
  });

  test("a rewrite with the same content is not a change", () => {
    makeReel("talk");
    projectOf(root, "talk", dir);
    writeFileSync(join(reel("talk"), "index.html"), "<html></html>");
    expect(isDirty(root, "talk")).toBe(false);
  });

  test("Save As writes a new file and the reel follows it; the old file keeps its last save", () => {
    makeReel("talk");
    const old = projectOf(root, "talk", dir).path;
    writeFileSync(join(reel("talk"), "edit.json"), "{}");
    const copy = join(root, "Elsewhere", "Final cut.reelseasy");
    saveProjectAs(root, "talk", copy);
    expect(readFileSync(join(copy, "edit.json"), "utf8")).toBe("{}");
    expect(readFileSync(join(old, "edit.json"), "utf8")).toBe('{"keeps":[]}');
    expect(projectOf(root, "talk", dir).path).toBe(copy);
    expect(listProjects(root).map((p) => p.path)).toEqual([copy]);
  });

  test("Save As refuses anything that is not a project file", () => {
    makeReel("talk");
    projectOf(root, "talk", dir);
    expect(() => saveProjectAs(root, "talk", join(root, "Documents"))).toThrow();
    mkdirSync(join(root, "stuff.reelseasy"));
    writeFileSync(join(root, "stuff.reelseasy", "keep.txt"), "mine");
    expect(() => saveProjectAs(root, "talk", join(root, "stuff.reelseasy"))).toThrow();
    expect(existsSync(join(root, "stuff.reelseasy", "keep.txt"))).toBe(true);
  });

  test("opening a project file makes a working copy once and keeps unsaved work", () => {
    makeReel("talk");
    const { path } = projectOf(root, "talk", dir);
    rmSync(join(root, "reels"), { recursive: true });
    rmSync(join(root, ".reelseasy"), { recursive: true });
    const slug = openProject(root, path);
    expect(slug).toBe("talk");
    expect(readFileSync(join(reel(slug), "edit.json"), "utf8")).toBe('{"keeps":[]}');
    writeFileSync(join(reel(slug), "edit.json"), "{}");
    expect(openProject(root, path)).toBe(slug);
    expect(readFileSync(join(reel(slug), "edit.json"), "utf8")).toBe("{}");
    expect(isDirty(root, slug)).toBe(true);
  });

  test("a second project with the same name gets its own working copy", () => {
    makeReel("talk");
    const other = join(root, "B", "talk.reelseasy");
    mkdirSync(other, { recursive: true });
    writeFileSync(join(other, "edit.json"), "{}");
    expect(openProject(root, other)).toBe("talk-2");
    expect(() => openProject(root, join(root, "B"))).toThrow();
  });

  test("recents list newest first and drop files that are gone", () => {
    makeReel("a");
    makeReel("b");
    const a = projectOf(root, "a", dir);
    projectOf(root, "b", dir);
    saveProject(root, "a");
    expect(listProjects(root).map((p) => p.slug)).toEqual(["a", "b"]);
    rmSync(a.path, { recursive: true });
    expect(listProjects(root).map((p) => p.slug)).toEqual(["b"]);
  });

  test("uniqueSlug avoids working copies that exist", () => {
    makeReel("talk");
    expect(uniqueSlug(root, "talk")).toBe("talk-2");
    expect(uniqueSlug(root, "new")).toBe("new");
  });
});

describe("a reel cancelled on Making your reel", () => {
  test("leaves no working copy, no project file and no line in the recents", () => {
    makeReel("fresh");
    const { path } = projectOf(root, "fresh", dir);
    makeReel("other");
    projectOf(root, "other", dir);
    forgetProject(root, "fresh");
    expect(existsSync(reel("fresh"))).toBe(false);
    expect(existsSync(path)).toBe(false);
    expect(listProjects(root).map((p) => p.slug)).toEqual(["other"]);
    expect(existsSync(reel("other"))).toBe(true);
  });

  test("a reel that was never registered is just its working copy, and a second call does nothing", () => {
    makeReel("half");
    forgetProject(root, "half");
    forgetProject(root, "half");
    expect(existsSync(reel("half"))).toBe(false);
  });
});
