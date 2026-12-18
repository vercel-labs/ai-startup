# Internal workspaces

Create an invite-only assistant for one team. Members share skills. Each member has their own chats, connections, and scheduled tasks.

## Create the workspace

```bash
npx ai-startup acme --mode internal
cd acme
```

Use one installation and database per team. Complete [Vercel setup](setup.md) or follow `SETUP.md` to configure the database and apply the schema. The workspace has no Stripe plans, public marketing pages, or blog. Model usage and Vercel services can still incur charges.

## Invite the owner

Run the owner script against the same database the app uses. Enter the owner's email when prompted. Start the development server if you want to use the app locally.

```bash
npm run workspace:owner
npm run dev
```

Open the printed private path on your workspace domain or local server and register with the invited email.

Alternatively, with the local server already running, use the CLI to open the private sign-up page directly. Replace the example email and origin with your own. Use one invitation method per workspace.

```bash
npx ai-startup owner --email owner@example.com --origin http://localhost:3000
```

A workspace has one owner. In **Settings**, invite teammates, reissue links, or suspend and restore access. Share each link privately. The app does not send email. Each link works once, lasts 48 hours, and belongs to one address.

## Use team skills

Open **Skills** to prepare for a meeting, draft a weekly update, or hand off a project. Each skill starts a private chat with a prompt you can edit before sending. Use your notes or connect your own accounts.

## Customize team skills

Edit `agent/instructions.md` for guidance the assistant should always follow.
For a repeatable task, copy `agent/skills/weekly-update/` to a new folder under
`agent/skills/` and edit its `SKILL.md`. Give the new skill a description in the YAML frontmatter and instructions in the body.

See the [weekly update skill](https://github.com/vercel-labs/ai-startup/blob/main/packages/cli/templates/_authored/internal/agent/skills/weekly-update/SKILL.md) for a complete example. Review your change and redeploy. The Skills page reads names and descriptions directly from Eve.

For in-chat skill authoring, see the [custom skills example](https://github.com/vercel-labs/ai-startup/tree/main/examples/custom-skills). It uses an experimental Eve extension and a private Vercel Blob store.
