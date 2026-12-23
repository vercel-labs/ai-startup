# Diagnostics

Use `doctor` inside a trusted app to check the toolchain, project link, environment, and database. By default it reports issues without making repairs.

## Basic usage

```bash
# Check the current project
npx ai-startup doctor

# Get a report for a coding agent
npx ai-startup doctor --json
```

A failed required check returns exit code `1`. Review the reported issue before continuing.

For assistant apps, setup and doctor report local and deployed readiness separately.
A deployment can be reachable while its database schema is missing or its primary
model is blocked in AI Gateway. Apply the migrations to the deployed database or
check Gateway access, then run doctor again. Older apps without the readiness
route report deployed assistant access as unverified.

## Review repairs

```bash
npx ai-startup doctor --fix
```

Repairs require an interactive terminal. The CLI can install dependencies, sign in, refresh development settings, or allow a retry after you check the previous operation. It never applies SQL or deploys during repairs. Confirm each change individually. When the issue is resolved, run [setup](setup.md) again.

## File conflicts

If `add` stops on a file conflict, check the named file in your diff. Move custom code outside the `ai-startup:begin` and `ai-startup:end` markers, restore the generated section, and preview the addition again.

If an Eve install failed, check for partially written files and follow Eve’s recovery instructions before retrying.
