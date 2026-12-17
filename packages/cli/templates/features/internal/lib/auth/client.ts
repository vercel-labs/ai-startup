"use client";

import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient({
  fetchOptions: {
    onRequest(ctx) {
      if (
        new URL(ctx.url, window.location.origin).pathname ===
        "/api/auth/sign-up/email"
      ) {
        ctx.headers.set("x-workspace-invite", window.location.hash.slice(1));
      }
    },
  },
});
