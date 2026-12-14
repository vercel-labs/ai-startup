import { getDb } from "@/lib/db";
import { projects } from "@/lib/db/schema";

export const dynamic = "force-dynamic";

export async function GET() {
  try {
    // Query a declared table, not just SELECT 1, to detect an unapplied schema.
    await getDb().select({ id: projects.id }).from(projects).limit(1);
    return Response.json(
      { status: "ok", database: "reachable" },
      { headers: { "Cache-Control": "no-store" } },
    );
  } catch {
    // Driver errors can contain connection details; never serialize them.
    return Response.json(
      { status: "unavailable" },
      { status: 503, headers: { "Cache-Control": "no-store" } },
    );
  }
}
