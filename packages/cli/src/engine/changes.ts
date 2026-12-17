import { randomUUID } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { ResolveError } from "@ai-startup/feature-kit";
import { underRoot } from "./paths.ts";

// An existing app can contain symlinks and edits, including edits made while
// the review prompt is open. Snapshot only the files this operation touches.
export function projectPath(root: string, file: string) {
  const path = underRoot(root, file);
  let current = root;
  for (const part of file.split("/")) {
    current = join(current, part);
    const entry = lstatSync(current, { throwIfNoEntry: false });
    if (!entry) break;
    if (entry.isSymbolicLink() || (current !== path && !entry.isDirectory()))
      throw new ResolveError(`Cannot update ${file} through ${current}.`);
  }
  return path;
}

export class Changes {
  private readonly originals = new Map<string, Buffer | undefined>();
  private readonly writes = new Map<string, Buffer>();
  readonly root: string;

  constructor(root: string) {
    this.root = root;
  }

  private snapshot(file: string) {
    const path = projectPath(this.root, file);
    const entry = lstatSync(path, { throwIfNoEntry: false });
    if (!entry) return;
    if (!entry.isFile()) throw new ResolveError(`Expected a file at ${file}.`);
    return readFileSync(path);
  }

  read(file: string, fallback?: string) {
    if (!this.originals.has(file))
      this.originals.set(file, this.snapshot(file));
    const value = this.writes.get(file) ?? this.originals.get(file);
    if (value) return value.toString("utf8");
    if (fallback === undefined)
      throw new ResolveError(
        `Missing ${file}. Restore it before adding this feature.`,
      );
    return fallback;
  }

  create(file: string, value: string | Buffer) {
    if (
      this.writes.has(file) ||
      lstatSync(projectPath(this.root, file), { throwIfNoEntry: false })
    )
      throw new ResolveError(
        `${file} already exists. Move or rename it before continuing.`,
      );
    this.originals.set(file, undefined);
    this.writes.set(file, Buffer.from(value));
  }

  update(file: string, value: string) {
    if (!this.originals.has(file))
      throw new Error(`Missing snapshot for ${file}`);
    this.writes.set(file, Buffer.from(value));
  }

  get files() {
    return [...this.writes.keys()];
  }

  commit() {
    for (const [file, before] of this.originals) {
      const current = this.snapshot(file);
      if (before ? !current?.equals(before) : current)
        throw new ResolveError(`${file} changed during review. Preview again.`);
    }
    const applied: string[] = [];
    try {
      for (const [file, data] of this.writes) {
        const path = projectPath(this.root, file);
        if (this.originals.get(file)) replaceFile(path, data);
        else {
          mkdirSync(dirname(path), { recursive: true });
          writeFileSync(path, data, { flag: "wx" });
        }
        applied.push(file);
      }
    } catch (error) {
      for (const file of applied.reverse()) {
        const previous = this.originals.get(file);
        const path = projectPath(this.root, file);
        if (previous) replaceFile(path, previous);
        else rmSync(path);
      }
      throw error;
    }
  }
}

function replaceFile(path: string, contents: Buffer) {
  const temp = `${path}.${randomUUID()}.tmp`;
  try {
    writeFileSync(temp, contents, {
      flag: "wx",
      mode: lstatSync(path).mode & 0o777,
    });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}
