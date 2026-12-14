import assert from "node:assert/strict";
import test from "node:test";
import { botIdProtectedRoutes, isBotIdProtectedRoute } from "../lib/botid.ts";

test("BotID protects only the email signup and signin POSTs", () => {
  assert.deepEqual(botIdProtectedRoutes, [
    { path: "/api/auth/sign-up/email", method: "POST" },
    { path: "/api/auth/sign-in/email", method: "POST" },
  ]);

  assert.equal(isBotIdProtectedRoute("/api/auth/sign-up/email", "POST"), true);
  assert.equal(isBotIdProtectedRoute("/api/auth/sign-in/email", "POST"), true);
  assert.equal(isBotIdProtectedRoute("/api/auth/sign-in/email", "GET"), false);
  assert.equal(isBotIdProtectedRoute("/api/auth/session", "POST"), false);
});
