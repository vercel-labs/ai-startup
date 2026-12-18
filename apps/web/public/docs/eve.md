# Eve registry

Browse the live registry of Eve connections and extensions during project creation or from an existing app. Registry access requires an internet connection.

## Basic usage

```bash
# Browse the full catalog
npx ai-startup list --registry

# Preview a connection and an extension
npx ai-startup add connection/linear extension/board --dry-run
```

Copy the exact item IDs from your version of the registry. An installation can add code and dependencies directly to the agent.

## Search the registry

Run `npx ai-startup add connections` and choose **View more…** in the integration picker.

| Key | Action |
| --- | --- |
| Type | Filter the available items |
| ↑ or ↓ | Move between results |
| Space | Toggle the highlighted item |
| Esc | Clear the search |
| Enter | Finish choosing items |

## Install items

```bash
npx ai-startup add connection/linear extension/board
```

Review permissions and complete any service setup Eve prints before deployment. These tools can use shared credentials. Choose [per-user integrations](connections.md) when each user needs to authorize a separate account.

## Slack and Board

Run `npx ai-startup add channel/slack` to connect Slack. Approve the workspace request in the browser. If you choose **Later**, pass `--yes`, or let the request expire, the CLI records Slack as pending. Retry from the same project with the same command.

Channels have separate identities from dashboard users. Review access to shared tools before enabling a channel. The experimental `extension/board` adds shared task tools.
