import { log } from "../tui/output.ts";
import { confirm, select } from "../tui/prompt.ts";
import type { SetupProgress } from "../tui/setup.ts";
import { openBrowser, run } from "./process.ts";

export const signupUrl = "https://vercel.com/signup";
export const teamUrl = "https://vercel.com/dashboard";

// Only the interactive wizard and doctor --fix run these commands. Agent
// mode lets the coding agent keep the appropriate browser flow running.
export async function promptVercelAccount(
  cwd: string,
  progress?: SetupProgress,
) {
  let command = await select({
    inline: true,
    progress,
    step: {
      title: "Connect your Vercel account",
      detail:
        "Vercel hosts your project. Sign in or create an account in your browser. You can also finish setup later.",
    },
    message: "Vercel account",
    options: [
      { value: "login", label: "Sign in" },
      { value: "signup", label: "Create account" },
      { value: "skip", label: "Set up later" },
    ],
  });
  if (command === "skip") return;
  if (command === "signup") {
    const help = await run("vercel", ["signup", "--help"], {
      cwd,
      timeoutMs: 15000,
    });
    if (help.code !== 0 || !(help.stdout + help.stderr).includes("--email")) {
      if (!(await openBrowser(cwd, signupUrl))) log(signupUrl);
      if (
        !(await confirm({
          message:
            "After creating your account in the browser, sign in to the Vercel CLI?",
          initialValue: true,
        }))
      )
        return;
      command = "login";
    }
  }
  return run("vercel", [command], { cwd, interactive: true });
}
