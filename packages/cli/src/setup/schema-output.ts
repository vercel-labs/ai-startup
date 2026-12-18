import { stripVTControlCharacters } from "node:util";

// Match this specific pg notice in full. Leave other warnings untouched.
const pgNotice = `Warning: SECURITY WARNING: The SSL modes 'prefer', 'require', and 'verify-ca' are treated as aliases for 'verify-full'.
In the next major version (pg-connection-string v3.0.0 and pg v9.0.0), these modes will adopt standard libpq semantics, which have weaker security guarantees.

To prepare for this change:
- If you want the current behavior, explicitly use 'sslmode=verify-full'
- If you want libpq compatibility now, use 'uselibpqcompat=true&sslmode=require'

See https://www.postgresql.org/docs/current/libpq-ssl.html for libpq SSL mode definitions.`;

// Only collapse Drizzle's initial table definitions. Leave destructive SQL,
// review questions, errors and unfamiliar output on the terminal verbatim.
export function compactSchemaOutput(raw: string) {
  const original = raw.replaceAll("\r\n", "\n").split("\n");
  const lines = original.map((line) => stripVTControlCharacters(line));
  const sql = lines.findIndex((line) =>
    /^\s*Warning\s+You are about to execute current statements:\s*$/.test(line),
  );
  let tables = 0;
  let indexes = 0;
  let keys = 0;
  const visible: string[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    if (!line.trim()) continue;
    if (/^\(node:\d+\) Warning: SECURITY WARNING:/.test(line)) {
      const end = i + pgNotice.split("\n").length;
      const notice = lines
        .slice(i, end)
        .join("\n")
        .replace(/^\(node:\d+\) /, "");
      if (notice === pgNotice) {
        visible.push(
          "   TLS warning · Set sslmode=verify-full before upgrading to pg 9",
          "                 to keep certificate verification.",
        );
        i = end - 1;
        continue;
      }
    }
    if (
      /^No config path provided, using default 'drizzle.config.ts'$|^Reading config file '.*drizzle.config.ts'$|^Using 'pg' driver for database querying$/.test(
        line,
      )
    )
      continue;
    if (/^\[[^\]]+\] Pulling schema from database\.\.\.$/.test(line)) continue;
    if (i === sql) continue;
    if (i > sql && sql >= 0) {
      if (/^CREATE TABLE "[\w-]+" \($/.test(line)) {
        let end = i + 1;
        while (/^\s+(?:"[\w-]+" |CONSTRAINT ").+[^;]$/.test(lines[end] ?? ""))
          end++;
        if (lines[end] === ");") {
          tables++;
          i = end;
          continue;
        }
      }
      if (/^CREATE (?:UNIQUE )?INDEX "[\w-]+" ON "[\w-]+" [^;]+;$/.test(line)) {
        indexes++;
        continue;
      }
      if (
        /^ALTER TABLE "[\w-]+" ADD CONSTRAINT "[\w-]+" FOREIGN KEY [^;]+;$/.test(
          line,
        )
      ) {
        keys++;
        continue;
      }
    }
    if (/^\[✓\] Changes applied$/.test(line)) continue;
    visible.push(original[i] ?? line);
  }
  // Do not label the statement counts as verified. Setup probes the schema
  // separately after the child exits.
  if (tables || keys || indexes) {
    const counts = [
      [tables, "table", "tables"],
      [indexes, "index", "indexes"],
      [keys, "foreign key", "foreign keys"],
    ] as const;
    const summary = counts
      .filter(([n]) => n)
      .map(([n, one, many]) => `${n} ${n === 1 ? one : many}`)
      .join(" · ");
    visible.unshift(`   Schema changes   ${summary}`);
  } else if (sql >= 0) return raw;
  return visible.length ? `${visible.join("\n")}\n` : "";
}

// Drizzle can split a statement across multiple PTY writes. Bound the batch
// and forward prompts immediately, including ones with no trailing newline.
const prompt = /data.loss|abort|do you|\?\s*$/im;

export function schemaOutput(write: (data: string) => void) {
  let batch = "";
  let timer: NodeJS.Timeout | undefined;
  function flush() {
    if (timer) clearTimeout(timer);
    if (!batch) return;
    const raw = batch;
    batch = "";
    // Preserve cursor controls for interactive selections and data-loss warnings.
    if (!raw.endsWith("\n") || prompt.test(raw)) {
      write(raw);
      return;
    }
    const reduced = compactSchemaOutput(raw);
    if (reduced) write(reduced);
  }
  return {
    data(chunk: string) {
      batch += chunk;
      if (timer) clearTimeout(timer);
      if (batch.length > 65536 || prompt.test(chunk)) flush();
      else timer = setTimeout(flush, 50);
    },
    flush,
  };
}
