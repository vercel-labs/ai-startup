import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmdirSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { ProjectLink } from "./vercel.ts";

export function atomicWrite(path: string, content: string) {
  const stage = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(stage, content, { flag: "wx", mode: 0o600, flush: true });
    renameSync(stage, path);
  } finally {
    rmSync(stage, { force: true });
  }
}

// Project-local, already excluded by both Git and Vercel in older starters.
function directory(root: string) {
  return join(root, ".vercel", "ai-startup");
}

export class SetupError extends Error {}

export function lockSetup(root: string) {
  const parent = directory(root);
  mkdirSync(parent, { recursive: true, mode: 0o700 });
  const dir = join(parent, "lock");
  const owner = join(dir, String(process.pid));
  const busy = new SetupError(
    "Another setup is running here. Wait for it to finish before retrying.",
  );
  try {
    mkdirSync(dir);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const [pid] = readdirSync(dir);
    if (!pid || !/^[1-9]\d*$/.test(pid)) throw busy;
    try {
      process.kill(Number(pid), 0);
      throw busy;
    } catch (check) {
      if ((check as NodeJS.ErrnoException).code !== "ESRCH") throw busy;
    }
    // Remove only this dead owner's marker. Never remove a new owner's lock.
    try {
      unlinkSync(join(dir, pid));
      rmdirSync(dir);
      mkdirSync(dir);
    } catch {
      throw busy;
    }
  }
  writeFileSync(owner, "", { flag: "wx", mode: 0o600 });
  const release = () => {
    process.off("exit", release);
    unlinkSync(owner);
    rmdirSync(dir);
  };
  process.once("exit", release);
  return release;
}

interface Checkpoint {
  version: 1;
  project?: string;
  steps: Record<string, string>;
  pending: string[];
  schema?: string;
  deployment?: string;
}

// Store only identifiers and outcomes. No command output or environment values.
// A pending write is ambiguous after a killed process. Verify it before retrying.
export class Progress {
  private readonly path: string;
  readonly data: Checkpoint;
  constructor(root: string) {
    this.path = join(directory(root), "progress.json");
    if (!existsSync(this.path)) {
      this.data = { version: 1, steps: {}, pending: [] };
      return;
    }
    try {
      const data = JSON.parse(readFileSync(this.path, "utf8"));
      if (
        data?.version !== 1 ||
        !data.steps ||
        typeof data.steps !== "object" ||
        !Array.isArray(data.pending)
      )
        throw new Error();
      this.data = data;
    } catch {
      throw new SetupError(
        "Cannot read .vercel/ai-startup/progress.json. Check the saved setup state before continuing.",
      );
    }
  }
  private save() {
    atomicWrite(this.path, `${JSON.stringify(this.data, null, 2)}\n`);
  }
  bind(link: ProjectLink) {
    const key = `${link.orgId}/${link.projectId}`;
    if (this.data.project && this.data.project !== key)
      throw new SetupError(
        "The linked Vercel project changed. Check the link and saved setup state before continuing.",
      );
    this.data.project = key;
    this.save();
  }
  start(id: string) {
    if (!this.data.pending.includes(id)) this.data.pending.push(id);
    this.save();
  }
  clear(id: string) {
    this.data.pending = this.data.pending.filter((key) => key !== id);
    this.save();
  }
  record(id: string, status: string) {
    this.data.steps[id] = status;
    if (status === "already" || status === "done") this.clear(id);
    else this.save();
  }
}
