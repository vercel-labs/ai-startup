# Agent-led setup

Run all terminal commands yourself. Never ask the user to run commands,
share private links or paste secrets. Use the selected ai-startup CLI and
preserve its version. Check `vercel whoami`. If signed out, offer sign-in,
account creation or finishing later. Start `vercel login` for existing users.
For a new user, run `vercel signup --email <email>` with their chosen signup
email or open https://vercel.com/signup for private entry and run login
afterward. Leave verification, terms and plans to the user. Verify sign-in,
then check `vercel teams ls --json`. If empty, help them finish onboarding
or accept an invitation and recheck. Link with the confirmed scope.

Run `ai-startup setup --agent`. For Neon and Stripe,
check project resources and team installations first. Use the scoped Vercel
CLI for approved free Neon and Stripe sandbox connections. Never change
a team plan, accept terms or import live accounts. Resume with `--agent`
to verify Development. Only open a browser for a confirmed user action.
Use `--wait` only during manual connection. Ask one question at a time. Pass
`--allow-deploy` only with approval covering a possible Production deploy.
For a new internal workspace, confirm the owner email and matching database.
Use `ai-startup owner --email <email> --origin <origin> --json` on their
desktop to open private sign-up. Keep the invitation out of agent output.

# Extending this app

Read `.ai-startup.json` for installed features, pages and connections. Use
the selected CLI for every command. Without one, prefer `npx -y ai-startup@<cliVersion>`
using the recorded version, falling back to `@latest` for older projects.
Keep custom code outside the `ai-startup:begin` and `ai-startup:end` markers.

1. Discover built-in options with `ai-startup list --json`.
   For Eve connections, channels and extensions use `list --registry --json`.
2. Preview only the requested additions. For example,
   `ai-startup add --pages dashboard/reports --integrations github --json`.
   Internal workspaces accept dashboard pages only and exclude billing and blog.
3. Apply the same selection with `--yes` in place of `--json`. Customize the
   generated pages, review the diff, then run the project's typecheck and
   relevant test scripts with its package manager.

Edit `agent/instructions.md` for shared guidance. Add reusable procedures in
`agent/skills/<name>/SKILL.md` with a `description` in YAML frontmatter.
Eve discovers these during the build. Internal workspaces list them on Skills.

Dashboard integrations use per-user grants. Eve registry items such as
`add connection/linear` install agent code directly. Check credential scope
and approval requirements before making these tools available to users.
Follow any remaining setup steps printed by the CLI. Keep credentials out
of chat, source files and command arguments.

Read the relevant version-matched Next.js guides in
`node_modules/next/dist/docs/` before editing routes or layouts.
