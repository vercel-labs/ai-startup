# Coding agents

Your coding agent can extend a generated app with the same CLI you use in the terminal. New projects include instructions in `AGENTS.md`.

## Install the skill

```bash
npx skills add vercel-labs/ai-startup
```

## Example prompt

> Add a signed-in reports page and GitHub integration. Use the ai-startup CLI. Show me the planned file changes before applying them, then run the project’s type check.

## Preview changes

Run this from the generated project directory. The `-y` before the package name lets npx download the CLI. The `--json` flag tells `add` to print a plan without writing files.

```bash
npx -y ai-startup@latest add --pages dashboard/reports --integrations github --json
```

| Field | What to review |
| --- | --- |
| `root` | The selected project directory |
| `added` | New pages, features, integrations, and Eve items |
| `files` | Project files the CLI plans to update |
| `commands` | Installation commands to run |

## Apply the plan

After the user approves the plan, replace `--json` with `--yes` to apply it without prompts. Eve skips interactive service setup in this mode. Complete any remaining provider setup before deployment.

Keep credentials out of prompts and command arguments. For a read-only setup preview, use `setup --dry-run --json`. On its own, `setup --json` reports the results of running setup.

## Agent setup protocol

Preview the project before writing files. For example, run the following from the parent directory.

```bash
npx ai-startup create acme --mode internal --json --summary
```

After approval, replace `--json --summary` with `--yes --no-setup`. Open the generated directory and run `npx ai-startup setup --agent`.
A successful process exit can mean setup paused. Read the JSON status.

For `vercel-link`, check `action.check`. With `vercel-whoami`, offer sign-in,
[new account creation](setup.md#your-first-vercel-account) or finishing later
if the user is signed out. The agent runs `vercel login` or starts
`vercel signup --email <email>` with the user's chosen signup address.
For private entry, open `action.signupUrl` and run login after signup.
Verify `vercel whoami`. With `vercel-teams`, check team access or help the
signed-in user finish onboarding. Verify `vercel teams ls --json` before
linking the project to the intended team and resuming setup.

- `needs_agent` asks the agent to resolve a prerequisite. For Neon and Stripe,
  setup checks the project's Development variables, connected resources and,
  when needed, the team's installation. The agent can use the scoped Vercel
  CLI to connect an approved free database or Stripe sandbox. Resume with
  `setup --agent` to verify. Never change the team's plan or accept terms for the user.
- `waiting_for_user` includes the step and action. Open a provider page only
  for a confirmed browser step. During a manual connection, `setup --agent --wait`
  polls Development for up to five minutes. Add `--open` to launch the Marketplace
  page if needed. After a timeout, recheck the resource and team before retrying.
  For Google, pass the path to the user's private OAuth JSON outside the app
  with `--oauth-file`.
- Pass `--allow-deploy` only after approval covering a possible Production
  deploy. Live Stripe changes require separate approval and `--allow-live-stripe`.
- `failed` calls for diagnostics. `complete` reports setup outcomes, including
  model warnings and the verified deployment target when available. Check
  application health and owner activation separately.

On the owner's desktop, `owner --email <address> --origin <url> --json`
runs the workspace invitation script against the configured database.
Choose a running local origin or verified linked deployment using that
same database. The CLI opens sign-up via a temporary private HTML file and
removes it after launch. The invitation never appears in the command line or
agent output. The browser handoff does not verify account activation.
