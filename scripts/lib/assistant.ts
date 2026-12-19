/**
 * Editing by chat: ReelsEasy does not contain an AI. It hands the reel folder
 * to a coding agent the user already has (Claude Code, or Codex from the
 * makers of ChatGPT), which reads CLAUDE.md or AGENTS.md there and runs the
 * same commands a person would. This module remembers which one the user
 * picked and starts it in the right folder.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export type AssistantId = "claude" | "codex";

export const ASSISTANTS: Record<AssistantId, { name: string; label: string; command: string; install: string }> = {
  claude: { name: "Claude Code", label: "Claude", command: "claude", install: "https://claude.com/download" },
  codex: { name: "Codex", label: "ChatGPT (Codex)", command: "codex", install: "https://openai.com/codex/" },
};

export const isAssistant = (value: unknown): value is AssistantId => value === "claude" || value === "codex";

/** `asked` is set once the user has answered the first-launch question, whatever the answer; `welcomed` once the first-launch steps are finished or skipped. */
/** `step`: how far the first launch got, so it opens there again after a quit. */
export type Settings = { welcomed?: boolean; asked?: boolean; assistant?: AssistantId | "none"; step?: "ai" };

const settingsFile = (root: string) => join(root, ".reelseasy.json");

export function readSettings(root: string): Settings {
  try {
    return JSON.parse(readFileSync(settingsFile(root), "utf8")) as Settings;
  } catch {
    return {};
  }
}

export function writeSettings(root: string, settings: Settings): void {
  writeFileSync(settingsFile(root), JSON.stringify(settings, null, 2) + "\n");
}

/** Where a command line tool is, or undefined. An app started from the Dock gets a short PATH, so the usual install folders are searched too. */
export function findTool(
  command: string,
  env: { PATH?: string; HOME?: string } = process.env,
  there: (path: string) => boolean = existsSync,
): string | undefined {
  const home = env.HOME ?? "";
  const folders = [...(env.PATH ?? "").split(":"), `${home}/.local/bin`, `${home}/.claude/local`, "/opt/homebrew/bin", "/usr/local/bin"];
  return folders.filter(Boolean).map((folder) => join(folder, command)).find(there);
}

/** The Claude app for the Mac, which has Claude Code in it, or undefined. */
export function findClaudeApp(env: { HOME?: string } = { HOME: process.env.HOME }, there: (path: string) => boolean = existsSync): string | undefined {
  return ["/Applications/Claude.app", `${env.HOME ?? ""}/Applications/Claude.app`].find(there);
}

/**
 * A link that opens Claude Code in the Claude app, on the reel folder, with the start of a request
 * typed in. The app asks the user to confirm the folder, and nothing is sent until they press Return.
 * https://support.claude.com/en/articles/14729294-open-claude-desktop-with-a-link
 */
export function claudeAppLink(root: string, reel?: string): string {
  const start = reel ? `In my reel ${reel}, ` : "Edit the new clip in my inbox into a reel.";
  return `claude://code/new?folder=${encodeURIComponent(root)}&q=${encodeURIComponent(start)}`;
}

const quoted = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;

/** A script Terminal runs: go to the reel folder, say what to ask for, start the assistant. */
export function launcherScript(root: string, id: AssistantId): string {
  const { name, command, install } = ASSISTANTS[id];
  return `#!/bin/zsh
# Opens ${name} in your ReelsEasy folder. Written by ReelsEasy; safe to delete.
export PATH="$HOME/.local/bin:$HOME/.claude/local:/opt/homebrew/bin:/usr/local/bin:$PATH"
cd ${quoted(root)} || exit 1
clear
print "ReelsEasy: ${name} is starting in your reel folder."
print "Tell it what you want, for example:"
print "  Edit the new clip in my inbox into a reel."
print ""
if ! command -v ${command} >/dev/null 2>&1; then
  print "${name} is not installed on this Mac yet. Get it here:"
  print "  ${install}"
  print "Then press the button in ReelsEasy again."
  exit 0
fi
exec ${command}
`;
}

/** Writes the launcher for an assistant and returns its path. */
export function prepareLauncher(root: string, id: AssistantId): string {
  const folder = join(root, ".reelseasy");
  mkdirSync(folder, { recursive: true });
  const path = join(folder, `Open ReelsEasy with ${ASSISTANTS[id].name}.command`);
  writeFileSync(path, launcherScript(root, id));
  chmodSync(path, 0o755);
  return path;
}

/** Whether Claude Code is signed in, and a way to start its sign-in. Only yes or no is read, never who. */
export interface ClaudeAccount {
  /** true or false, or null when Claude Code's answer could not be read. */
  status(): Promise<{ signedIn: boolean | null }>;
  /** Starts Claude Code's own sign-in, which opens Claude's page in the browser. */
  login(): void;
}

const runText = async (command: string[]) => {
  const proc = Bun.spawn(command, { stdout: "pipe", stderr: "ignore", stdin: "ignore" });
  const text = await new Response(proc.stdout).text();
  await proc.exited;
  return text;
};

export function claudeAccount(
  cli: string,
  io: { run: (command: string[]) => Promise<string>; start: (command: string[]) => void } = {
    run: runText,
    start: (command) => void Bun.spawn(command, { stdout: "ignore", stderr: "ignore", stdin: "ignore" }),
  },
): ClaudeAccount {
  return {
    async status() {
      try {
        const answer = JSON.parse(await io.run([cli, "auth", "status", "--json"])) as { loggedIn?: unknown };
        return { signedIn: typeof answer.loggedIn === "boolean" ? answer.loggedIn : null };
      } catch {
        return { signedIn: null };
      }
    },
    login: () => io.start([cli, "auth", "login", "--claudeai"]),
  };
}

export const PRETEND_SIGN_IN = ["no-login", "slow"] as const;

/**
 * For trying the sign-in without signing out: signed out until sign-in starts, signed in `after` ms later.
 * `fail` tries what goes wrong: the sign-in cannot be opened (B3), or Claude Code never answers (B4).
 */
export function pretendAccount(opts: { after?: number; clock?: () => number; fail?: (typeof PRETEND_SIGN_IN)[number] } = {}): ClaudeAccount {
  const clock = opts.clock ?? Date.now;
  let started: number | undefined;
  if (opts.fail === "slow") return { status: () => new Promise(() => {}), login: () => {} };
  if (opts.fail === "no-login")
    return {
      status: async () => ({ signedIn: false }),
      login: () => {
        throw new Error("Pretend: the sign-in could not be opened");
      },
    };
  return {
    status: async () => ({ signedIn: started !== undefined && clock() - started >= (opts.after ?? 4000) }),
    login: () => void (started ??= clock()),
  };
}
