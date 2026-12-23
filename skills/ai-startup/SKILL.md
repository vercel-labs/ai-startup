---
name: ai-startup
description: >-
  Use the ai-startup CLI to preview, scaffold, extend, or deploy a Next.js app
  with an Eve assistant and Vercel Connect integrations. Use when asked to
  create an invite-only internal AI workspace with shared team skills, build
  an AI startup or subscription SaaS app, or add pages, features, connections,
  or Eve extensions to an existing .ai-startup.json project.
---

# ai-startup

You operate the terminal for the entire session. **Never ask the user to run
a command**, paste terminal output, or switch to a terminal, even for login,
provider installation, recovery, or the first owner invitation. Open the
relevant browser page yourself. The user signs in, chooses plans, accepts
terms, authorizes accounts and enters secrets privately. If you cannot open
their browser, offer a safe public provider link. Never share private links.
Keep only one question or browser action pending at a time.

If the user specifies a local CLI or a particular version, use it for every
command, including discovery and troubleshooting. Otherwise, when this
skill is linked directly from a trusted ai-startup source checkout with
a built CLI, use `node <checkout>/packages/cli/bin/ai-startup.mjs`. Resolve
the skill symlink first. For a standalone skill use `npx -y ai-startup@latest`.
Respect the user's package manager security settings, including minimum
release age, on every install and retry. Resolve local paths before changing
directories. Pass explicit flags to avoid prompts.
Check `ai-startup --version` and announce once that you are using the
ai-startup skill, the CLI version and whether the CLI is local or pinned.
Check feature support with `create --help` and `setup --help`. If using an older
CLI without `--summary`, preview with full JSON. If it lacks `--agent` or
`owner`, use a compatible build with the user's agreement. Never substitute
unattended `setup --yes` for agent mode.

For a preview-only request, summarize the JSON plan and stop. For a local scaffold, stop
after generation. Only start Vercel setup when requested.

## Extend an existing app

If `.ai-startup.json` exists and the user wants additions, work from that
directory. Read the installed selections and use `ai-startup add`. For
setup alone, skip to step 4 below. Internal workspaces only accept dashboard
pages and exclude blog and billing. Channels such as `channel/slack` need
separate authorization.

1. Use `ai-startup list --json` for built-in IDs. Use
   `ai-startup list --registry --json` for live Eve IDs and setup needs.
   Prefer built-in integrations for per-user dashboard grants. Check the
   scope of agent-wide Eve tools and credentials before installing.
2. Preview only the additions with `ai-startup add --json` and explicit
   selections, for example `--pages dashboard/reports`,
   `--integrations github`, or `--eve connection/linear`. Review files,
   commands and setup needs. Billing gates the dashboard behind plan selection.
3. Apply the requested additions with the same flags and `--yes` in place of
   `--json`. Keep edits outside the generated markers. Customize new page
   content in the generated routes and run the project's typecheck and tests.
4. Handle remaining configuration yourself. Eve installs
   skip service setup under `--yes`. Check `pendingEve` in `.ai-startup.json`.
   If Slack is pending, respect any request to defer it. When the user wants
   to connect Slack, follow [Slack recovery](references/troubleshooting.md#slack-setup)
   yourself. For dashboard integrations and billing,
   continue with the setup steps below as needed.

## Create an app

### 1. Choose the mode and integrations

- For an invite-only team workspace, use `--mode internal`. This includes
  shared Eve skills and omits public marketing pages, blog, and Stripe.
- For a paid product, use `--mode subscription`. This includes Stripe billing.
- For a public app without billing, omit `--mode` and pass `--yes` even for
  the preview to skip the interactive mode picker.

Propose an absolute, non-conflicting destination in the initial plan.
Honor a requested location, including the Desktop. Otherwise prefer a new
subdirectory of the user's workspace. Avoid nesting in an unrelated Git
repository. Label this as a suggestion and check it before generation.

Infer the mode from the request. Ask only about unresolved choices. Use the
directory name as the project name by default, `pnpm` if available, and
`--integrations none` unless the user selects services. Google requires a
user-registered OAuth client.

Use [references/catalog.md](references/catalog.md) or `ai-startup list --json`
to check IDs. Omit `--features` for mode defaults. If customizing, list all
desired optional features. Never pass `internal` as a feature. Removing
`deploy` skips deployment during setup.

### 2. Preview the plan

Adapt this example to the user's choices.

```bash
ai-startup create acme --mode internal --integrations github,notion \
  --package-manager pnpm --yes --json --summary
```

On `create`, `--json` previews the app without writing it, even with `--yes`.
Summarize `mode`, `features`, `addedByDependency`, `connections`, `fileCount`,
`sharedSkills`, and `setup`. Tell the user what you will handle. Explain
`requiresUserAction` and distinguish it from `mayRequireUserAction`. Neon
and Stripe may need no browser interaction, even when an older CLI lists
them as required. If deployment is planned, say that the first release may go to
Production. A request to preview first is not authorization to generate or deploy.

### 3. Generate

Once the user has requested generation, keep the preview selections, remove
`--json --summary`, and add `--no-setup`. For a files-only test with built-in
integrations, use `--no-install --no-git` in place of `--git`.

```bash
ai-startup create acme --mode internal --integrations github,notion \
  --package-manager pnpm --yes --git --no-setup
```

This writes the files, generates `BETTER_AUTH_SECRET` into a git-ignored
`.env.local`, installs dependencies, and runs `git init` (skipped inside an
existing repository). If install fails, the source is still available.
Run the package manager's install in `<dir>` and read the error.
When creating with `--eve channel/slack`, report pending Slack setup separately.
Follow [Slack recovery](references/troubleshooting.md#slack-setup) only if
the user wants to connect the workspace now.

### 4. Prepare Vercel when setup was requested

Check `vercel --version` and install a missing CLI yourself using a
project-external local prefix or ask before a global install. Do the same
for Stripe CLI with billing. Check capabilities before upgrading. A Stripe
CLI login and a separate Neon CLI are unnecessary for Marketplace setup.

Run `vercel whoami`. Diagnose connectivity or CLI errors before assuming
the user is signed out. If signed out, explain that Vercel hosts the app.
When their preference is unknown, offer **Sign in**, **Create account** or
**Finish later**. Honor a choice already made. Keep the app local if deferred.

- Existing account: start `vercel login` yourself.
- New account: check `vercel signup --help`. If the user supplies an email
  for signup and the command supports it, start `vercel signup --email <email>`
  yourself. Never infer an address from Git or another account. For private entry,
  Git provider signup or an older CLI, open https://vercel.com/signup for the
  user, then run `vercel login` once the account exists.
- Keep the active command running while the user finishes verification, terms
  and plan selection in their browser. Do not request codes, credentials or
  private links. Hobby is for personal, non-commercial use. Never select a
  paid plan for the user.
- Verify `vercel whoami` before continuing, even after a successful exit.
  If the browser flow expired, check whether the account was created before
  offering sign-in. Never start a second signup as a retry.

Use `vercel teams ls --json`, paging if needed. If a complete list is
empty, open https://vercel.com/dashboard and guide the signed-in user to
finish onboarding or accept a team invitation. Recheck the list before
linking. Do not repeat signup, guess a scope or create a team automatically.
If the lookup failed, troubleshoot access first. Match against slug and
display name. Confirm a fuzzy or ambiguous match with the user before
linking. Use the returned slug. For an existing link verify the intended
team and project without relinking. Otherwise run from the new app:

```bash
vercel link --yes --project <name> --scope <slug>
```

### 5. Run setup and handle one decision at a time

From the project run `ai-startup setup --agent --dry-run` to preview, then
`ai-startup setup --agent` to execute. Both return JSON on stdout. Read
`status`, `step`, `action` and `outcomes` even on exit code 0. See
[setup steps](references/setup-steps.md) for details.

- `needs_agent` means you resolve the prerequisite and resume.
- For `vercel-link`, follow step 4. Check `action.check` to distinguish
  account verification (`vercel-whoami`) from team onboarding (`vercel-teams`).
  Resume from this app once verified, without another scaffold.
- For `neon` and `stripe-install`, follow the [Marketplace checks](references/setup-steps.md#marketplace-checks)
  yourself first, even if an older CLI returns `waiting_for_user` with a URL.
  Check the linked project, team installation and plan. Use the Vercel CLI
  for approved free Neon and Stripe sandbox setup. Never change a team's
  plan. A missing Development variable does not establish a need for terms.
  Resume with `setup --agent` to verify each connection.
- `waiting_for_user` means handle only the current decision. Open a browser
  for a confirmed provider requirement. If approval alone installs the
  integration, finish connecting the resource yourself. Never treat a "yes"
  as evidence of provider completion.
- For Google, open the supplied developer console and give the redirect URL.
  Have the user save their OAuth client JSON outside the project. Pass only
  its path via `--oauth-file <path>`. Never inspect or paste credentials.
- For `deploy`, get explicit agreement covering a possible Production release
  unless already granted. Resume with `--allow-deploy` only for an approved
  deployment. Use `--allow-live-stripe` only after separate explicit approval
  of real Stripe product and webhook changes. Never import a live account.
  Carry applicable approvals across resumes, even after a browser pause.
- `failed`, `blocked` or `paused` means inspect outcomes and run
  `ai-startup doctor --json` yourself. Resolve the cause and resume with
  `--agent`. A saved deployment is verified on resume. Check uncertain remote
  writes with the provider before retrying. Review warnings and skipped
  checks even when `status` is `complete`.

### 6. Verify and onboard

1. Run `<pm> run typecheck` and `<pm> test`. When present, run
   `<pm> run test:integrations` (mocked connector checks). With a verified,
   disposable Development database, run `<pm> run db:check`, `<pm> run build`
   and `<pm> run test:auth`. The smoke test creates and removes a temporary
   member, verifies invitation gating and checks skill previews. It needs no
   real owner invitation. Never run it on a production database.
2. Choose a free local port. Set `APP_URL` and `BETTER_AUTH_URL` to the
   same origin for the dev process only. For example, on a free port 3100
   run `APP_URL=http://localhost:3100 BETTER_AUTH_URL=http://localhost:3100 pnpm run dev --port 3100`.
   Check the actual server URL. Verify `/api/health` and
   `/api/health/database`, and signed-out `/dashboard` redirects. Internal
   workspaces require invitations. Public apps have a landing page and
   registration, with `/plans` before the dashboard for billing.
3. Check deployed health separately. If redirected to provider login,
   report protected and unverified. Never disable protection. A successful
   deployment alone does not prove the hosted schema or sign-in works.
4. For a new internal workspace, confirm the owner email and the installation
   that uses the configured database. Development and Production may use
   separate branches. Never send a Development invite to a different database.
   On the owner's desktop run
   `ai-startup owner --email <email> --origin <verified-origin> --json`.
   This opens private sign-up in their browser. Do not inspect the browser
   during sign-up, copy the invitation, or run the raw `workspace:owner`
   script. Keep a local server running while needed. Report activation as
   unverified until confirmed. If a desktop browser is unavailable, keep
   this step pending without exposing the invite or delegating a command.
5. Once signed in, a skill should open an editable chat without sending.
   Individual account grants are separate from connector attachment.
   Ask before sending a potentially billable model message. Stop temporary
   servers when no longer needed.

If something fails, check [troubleshooting](references/troubleshooting.md).

### 7. Report

Summarize the path, configured services, verified checks, warnings and any
pending browser action. Include the deployment URL and actual `target` if
known. Distinguish deployment readiness, app health, and owner activation.
Give the user the next browser action only. Do not send terminal instructions.

Point them to the customization files present in their app.

- `agent/instructions.md`: the assistant's behavior.
- `agent/skills/<name>/SKILL.md` holds a shared Eve skill. Edit it in Git
  and redeploy to update it for the team.
- `agent/agent.ts`: model and limits. The $10 per-session cost cap pauses a session; it is not a guaranteed spending limit.
- `lib/integrations.ts`: the integration catalog.
- `app/(marketing)`: the landing page.
- `_posts/`: blog posts (placeholders to replace).
- `lib/billing/plans.ts`: plans and token quotas.

## Rules

- Never print, `cat`, echo, or commit `.env.local` or any secret. Check for a
  key by name only. Prefer `doctor --json` and `db:check` over shell parsing.
- Never put a secret in a command's arguments. The CLI pipes secrets on
  purpose.
- Never accept provider terms, choose a paid plan, or import a live Stripe
  account on the user's behalf.
- Use a disposable Development database for schema pushes and tests. Never
  point `db:push` or the smoke tests at Production.
- Do not "simplify" the generated app by removing protections:
  - auth checks
  - ownership checks
  - origin checks
  - usage limits
  - BotID
  - the sandbox's deny-all egress
- Do not edit `.ai-startup.json` by hand. Setup reads it to decide which
  steps apply.
