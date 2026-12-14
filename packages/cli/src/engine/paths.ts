// Path safety. Every destination the executor writes goes through here first,
// because a template inventory is data and data should never be able to escape
// the directory the user pointed at.

import { isAbsolute, normalize, resolve, sep } from "node:path";
import { ResolveError } from "@ai-startup/feature-kit";

const WINDOWS_RESERVED = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.|$)/i;

/**
 * Validates a template-relative destination: POSIX separators, no traversal,
 * no absolute paths, no reserved names, nothing that normalizes elsewhere.
 */
export function assertSafeRelative(path: string): string {
  if (path === "") throw new ResolveError("Empty destination path.");
  if (isAbsolute(path) || /^[a-zA-Z]:/.test(path)) {
    throw new ResolveError(`Destination "${path}" must be relative.`);
  }
  if (path.includes("\\")) {
    throw new ResolveError(`Destination "${path}" must use forward slashes.`);
  }
  if (path.includes("\0")) {
    throw new ResolveError(`Destination "${path}" contains a null byte.`);
  }
  const segments = path.split("/");
  for (const segment of segments) {
    if (segment === "" || segment === "." || segment === "..") {
      throw new ResolveError(
        `Destination "${path}" contains an unsafe segment.`,
      );
    }
    if (WINDOWS_RESERVED.test(segment)) {
      throw new ResolveError(`Destination "${path}" uses a reserved filename.`);
    }
  }
  if (normalize(path) !== path.split("/").join(sep)) {
    throw new ResolveError(
      `Destination "${path}" does not normalize to itself.`,
    );
  }
  return path;
}

/** Resolves a checked relative path under a root, refusing any escape. */
export function underRoot(root: string, relative: string): string {
  assertSafeRelative(relative);
  const absoluteRoot = resolve(root);
  const target = resolve(absoluteRoot, relative);
  if (target !== absoluteRoot && !target.startsWith(absoluteRoot + sep)) {
    throw new ResolveError(
      `Destination "${relative}" escapes the target directory.`,
    );
  }
  return target;
}

/**
 * Case-insensitive filesystems make `Lib/Env.ts` and `lib/env.ts` the same
 * file, so two features claiming those paths is a collision even though the
 * strings differ.
 */
export function collisionKey(path: string): string {
  return path.normalize("NFC").toLowerCase();
}
