/**
 * Project files. A reel is saved as one `<name>.reelseasy` file: a folder
 * that Finder shows as a single document, holding the whole reel (edit, timeline,
 * video). The app and the pipeline work on a copy of it in `reels/<slug>/`;
 * Save copies that working copy back into the file, Don't Save copies the file
 * back over the working copy. Which file belongs to which working copy, and the
 * recent files, are kept in `.reelseasy/projects.json`.
 */
import { constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync, type Stats } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { slugify } from "./media";

export const EXTENSION = ".reelseasy";

/** Where new project files go. */
export const projectsDir = () => process.env.REELSEASY_PROJECTS ?? join(homedir(), "Movies", "ReelsEasy");

export type Project = { path: string; slug: string; at: number };

const storeFile = (root: string) => join(root, ".reelseasy", "projects.json");
const working = (root: string, slug: string) => join(root, "reels", slug);

function readStore(root: string): Project[] {
  try {
    return (JSON.parse(readFileSync(storeFile(root), "utf8")) as { projects: Project[] }).projects;
  } catch {
    return [];
  }
}

function writeStore(root: string, projects: Project[]) {
  mkdirSync(dirname(storeFile(root)), { recursive: true });
  writeFileSync(storeFile(root), JSON.stringify({ projects }, null, 2) + "\n");
}

/** Put a project at the top of the recents, replacing any entry for the same reel or file. */
function remember(root: string, slug: string, path: string): Project {
  const rest = readStore(root).filter((p) => p.slug !== slug && p.path !== path);
  const project = { path, slug, at: Math.max(Date.now(), ...rest.map((p) => p.at + 1)) };
  writeStore(root, [project, ...rest]);
  return project;
}

/**
 * Throw away a reel that was only just made: its working copy, the project
 * file made for it, and its line in the recents. Only for a reel cancelled on
 * "Making your reel", which nobody has opened or saved yet.
 */
export function forgetProject(root: string, slug: string) {
  rmSync(working(root, slug), { recursive: true, force: true });
  const known = readStore(root).find((p) => p.slug === slug);
  if (!known) return;
  rmSync(known.path, { recursive: true, force: true });
  writeStore(root, readStore(root).filter((p) => p.slug !== slug));
}

/** Recent project files, newest first, leaving out ones that were moved or deleted. */
export const listProjects = (root: string) =>
  readStore(root)
    .filter((p) => existsSync(join(p.path, "edit.json")))
    .sort((a, b) => b.at - a.at);

export const nameOf = (path: string) => basename(path, EXTENSION);

// Caches the editor and the pipeline rebuild by themselves, and look-before-render snapshots.
const skip = (rel: string) => rel.split("/").some((part) => part.startsWith(".")) || /^work\/(snaps[^/]*($|\/)|thumb\.jpg$)/.test(rel);

function files(dir: string, rel = "", out = new Map<string, Stats>()): Map<string, Stats> {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${entry.name}` : entry.name;
    if (skip(path)) continue;
    if (entry.isDirectory()) files(dir, path, out);
    else if (entry.isFile()) out.set(path, statSync(join(dir, path)));
  }
  return out;
}

const BIG = 1 << 20;

/** Files that differ between two reel folders: changed, added or removed in `from`. Video is compared by size and time, the rest by content. */
export function changes(from: string, to: string): string[] {
  const a = files(from);
  const b = files(to);
  const differ = [...a].filter(([rel, sa]) => {
    const sb = b.get(rel);
    if (!sb || sa.size !== sb.size) return true;
    if (sa.size > BIG) return Math.floor(sa.mtimeMs) !== Math.floor(sb.mtimeMs);
    return !readFileSync(join(from, rel)).equals(readFileSync(join(to, rel)));
  });
  return [...differ.map(([rel]) => rel), ...[...b.keys()].filter((rel) => !a.has(rel))].sort();
}

/** Make `to` hold what `from` holds. Copies are clones on APFS, so a video costs no extra space. */
function sync(from: string, to: string) {
  const a = files(from);
  mkdirSync(to, { recursive: true });
  for (const rel of changes(from, to)) {
    const target = join(to, rel);
    rmSync(target, { force: true });
    const source = a.get(rel);
    if (!source) continue;
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(join(from, rel), target, constants.COPYFILE_FICLONE);
    utimesSync(target, source.atime, source.mtime);
  }
}

/** A working copy name that is not taken yet. */
export function uniqueSlug(root: string, wanted: string): string {
  const base = wanted || "reel";
  const taken = new Set([...readStore(root).map((p) => p.slug), ...(existsSync(join(root, "reels")) ? readdirSync(join(root, "reels")) : [])]);
  let slug = base;
  for (let n = 2; taken.has(slug); n++) slug = `${base}-${n}`;
  return slug;
}

/** The project file of a reel. A reel that has none yet is saved as a new one in `dir`. */
export function projectOf(root: string, slug: string, dir = projectsDir()): Project {
  const known = readStore(root).find((p) => p.slug === slug);
  if (known) return known;
  if (!existsSync(join(working(root, slug), "edit.json"))) throw new Error(`There is no reel called ${slug}`);
  let path = join(dir, slug + EXTENSION);
  for (let n = 2; existsSync(path); n++) path = join(dir, `${slug} ${n}${EXTENSION}`);
  sync(working(root, slug), path);
  return remember(root, slug, path);
}

export const isDirty = (root: string, slug: string) => changes(working(root, slug), projectOf(root, slug).path).length > 0;

export function saveProject(root: string, slug: string): Project {
  const { path } = projectOf(root, slug);
  sync(working(root, slug), path);
  return remember(root, slug, path);
}

/** Save into another file, which this reel then belongs to. Only a new file or another project file can be written over. */
export function saveProjectAs(root: string, slug: string, path: string): Project {
  if (!path.endsWith(EXTENSION)) throw new Error(`A project file name ends in ${EXTENSION}`);
  if (existsSync(path) && !existsSync(join(path, "edit.json"))) throw new Error(`${basename(path)} is not a ${EXTENSION} project, so it was not replaced`);
  projectOf(root, slug);
  sync(working(root, slug), path);
  return remember(root, slug, path);
}

/** Don't Save: the working copy goes back to what the file holds. */
export function revertProject(root: string, slug: string) {
  sync(projectOf(root, slug).path, working(root, slug));
}

/** Open a project file and return its working copy. A working copy that is already there is kept, with any unsaved work in it. */
export function openProject(root: string, path: string): string {
  if (!path.endsWith(EXTENSION) || !existsSync(join(path, "edit.json"))) throw new Error(`${basename(path)} is not a ReelsEasy project`);
  const slug = readStore(root).find((p) => p.path === path)?.slug ?? uniqueSlug(root, slugify(path));
  if (!existsSync(join(working(root, slug), "edit.json"))) sync(path, working(root, slug));
  remember(root, slug, path);
  return slug;
}
