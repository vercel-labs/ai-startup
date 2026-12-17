# Author skills in chat

An optional example for an app generated with `--mode internal`. The default
workspace already shares the skills in `agent/skills/` through Git. Add this
example when teammates want to save procedures directly in dashboard chats.
It uses Eve’s experimental custom skills extension for storage, versions and
approval prompts. The API may change between Eve releases.

1. Connect a private Vercel Blob store to the generated app. Use a separate
   store for each workspace and environment, since they would otherwise share
   skill data. Provide `BLOB_READ_WRITE_TOKEN` or `BLOB_STORE_ID` with Vercel
   OIDC to the server. Keep credentials out of Git.
2. Copy [agent/extensions/skills.ts](agent/extensions/skills.ts) to the same
   path in the generated app. Create the `agent/extensions` directory if needed.
3. Run the app and sign in as a member. Try “Save a personal skill called
   brief-replies that starts every email draft with the decision I need.”
4. As the workspace owner, try “Save a team skill called launch-review that
   lists blockers and the responsible person before recommending a launch.”
   Review the approval prompt. Once published, ask another member to use it in
   a new chat. Only the owner can change team skills.

Use chat to list and manage saved skills. The Skills page shows the skills
compiled into the agent at build time. This example checks for an active dashboard
member. A scheduled run using that member's identity can also see their skills.
External channels with their own identities have no access. Removing the
extension and redeploying leaves the stored versions in Blob.
