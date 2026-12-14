"use client";

import { createAuthClient } from "better-auth/react";

// Same-origin requests; no server credentials belong in this module.
export const authClient = createAuthClient();
