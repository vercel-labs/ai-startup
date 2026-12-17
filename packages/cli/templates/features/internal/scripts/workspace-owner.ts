import { inviteMember } from "../lib/workspace/access";

import { createInterface } from "node:readline/promises";

async function owner() {
  let email = process.argv.slice(2).find((arg) => arg !== "--");
  if (!email && process.stdin.isTTY) {
    const prompt = createInterface({
      input: process.stdin,
      output: process.stdout,
    });
    try {
      email = await prompt.question("Workspace owner email? ");
    } finally {
      prompt.close();
    }
  }
  if (!email) throw new Error("Provide the owner's email address.");
  return inviteMember(email, true);
}

owner()
  .then((path) =>
    console.log(
      `Open this private path on the workspace within 48 hours\n${path}`,
    ),
  )
  .catch(() => {
    console.error(
      "Could not invite the owner. Check the email and database schema. Only one owner is allowed.",
    );
    process.exitCode = 1;
  });
