import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { rejectAuthBots } from "@/lib/botid";

const handlers = toNextJsHandler((request: Request) =>
  getAuth().handler(request),
);

export const GET = handlers.GET;

export async function POST(request: Request) {
  const rejection = await rejectAuthBots(request);
  if (rejection) return rejection;
  return handlers.POST(request);
}
