import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";

const handlers = toNextJsHandler((request: Request) =>
  getAuth().handler(request),
);

export const GET = handlers.GET;

export async function POST(request: Request) {
  // ai-startup:begin bot-protection
  // ai-startup:end bot-protection
  return handlers.POST(request);
}
