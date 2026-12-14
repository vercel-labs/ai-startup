import { getEnv } from "@/lib/env";

export function GET() {
  getEnv();
  return Response.json({ status: "ok", service: "reference-app" });
}
