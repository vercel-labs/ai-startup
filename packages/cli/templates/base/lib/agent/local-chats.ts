import { mkdirSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { ChatCursor } from "./chat-history.ts";

// Next and Eve are separate processes. Share just the ownership index on
// disk, never the transcript. Keep SQLite out of the production runtime.
export function chatIndex(db: DatabaseSync) {
  db.exec(`PRAGMA busy_timeout=3000;
    CREATE TABLE IF NOT EXISTS chats (
      id TEXT PRIMARY KEY, owner TEXT NOT NULL, title TEXT NOT NULL, updated INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS recent_cursor ON chats(owner,updated DESC,id DESC);`);
  return {
    owns(userId: string, id: string) {
      return Boolean(
        db
          .prepare("SELECT 1 FROM chats WHERE id=? AND owner=?")
          .get(id, userId),
      );
    },
    recent(userId: string, cursor: ChatCursor | null, limit: number) {
      const before = cursor ? new Date(cursor.updatedAt).getTime() : null;
      return db
        .prepare(
          "SELECT id,title,updated FROM chats WHERE owner=? AND (? IS NULL OR (updated,id) < (?,?)) ORDER BY updated DESC,id DESC LIMIT ?",
        )
        .all(userId, before, before, cursor?.id ?? "", limit)
        .map((row) => ({
          id: String(row.id),
          title: String(row.title),
          updatedAt: new Date(Number(row.updated)).toISOString(),
        }));
    },
    record(userId: string, id: string, title: string) {
      db.prepare(
        "INSERT INTO chats(id,owner,title,updated) VALUES(?,?,?,?) ON CONFLICT(id) DO NOTHING",
      ).run(id, userId, title, Date.now());
    },
    touch(userId: string, id: string) {
      db.prepare("UPDATE chats SET updated=? WHERE id=? AND owner=?").run(
        Date.now(),
        id,
        userId,
      );
    },
  };
}

let index: ReturnType<typeof chatIndex> | undefined;
export function localChats() {
  if (!index) {
    const root = join(process.cwd(), ".eve", "local-chats");
    mkdirSync(root, { recursive: true, mode: 0o700 });
    const sqlite = process.getBuiltinModule("node:sqlite");
    if (!sqlite)
      throw new Error("Local chat history requires Node.js 24 or newer.");
    index = chatIndex(new sqlite.DatabaseSync(join(root, "index.sqlite")));
  }
  return index;
}
