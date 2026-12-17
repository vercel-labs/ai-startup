# Diagnostics

Use `doctor` inside a trusted app to check the toolchain, project link, environment, and database. By default it reports issues without making repairs.

> **Release preview.** Check that `npx ai-startup@latest --help` lists `doctor` before using these examples.

## Basic usage

```bash
# Check the current project
npx ai-startup doctor

# Get a report for a coding agent
npx ai-startup doctor --json
```

A failed required check returns exit code `1`. Review the reported issue before continuing.

## Review repairs

```bash
npx ai-startup doctor --fix
```

Repairs require an interactive terminal. Confirm each change individually. When the issue is resolved, run [setup](/docs/setup) again.

## File conflicts

If `add` stops on a file conflict, check the named file in your diff. Move custom code outside the `ai-startup:begin` and `ai-startup:end` markers, restore the generated section, and preview the addition again.

If an Eve install failed, check for partially written files and follow Eve’s recovery instructions before retrying.
