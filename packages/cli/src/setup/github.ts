// Repository hosting is independent of the app's per-user GitHub connector.
import { realpathSync } from "node:fs";
import { resolve } from "node:path";
import type { Plan } from "../engine/plan.ts";
import { setupStep, success, warn, withProgress } from "../tui/output.ts";
import { confirm, PromptCancelledError, select, text } from "../tui/prompt.ts";
import { formatCommand, readVercel, run } from "./process.ts";
import { type ProjectLink, scopeArgs } from "./vercel.ts";

const ownerPattern = /^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/;
function validName(name: string) {
  return /^[a-zA-Z0-9._-]{1,100}$/.test(name) && !/^\.+$|\.git$/i.test(name);
}

export function repositoryName(value: string) {
  const slug = value
    .trim()
    .replace(/^(https:\/\/github\.com\/|git@github\.com:)/i, "")
    .replace(/\/$/, "")
    .replace(/\.git$/i, "");
  const [owner, name, extra] = slug.split("/");
  if (
    owner &&
    ownerPattern.test(owner) &&
    name &&
    validName(name) &&
    extra === undefined
  )
    return slug;
}

function gh(cwd: string, argv: string[], interactive = false) {
  return run("gh", argv, {
    cwd,
    interactive,
    timeoutMs: interactive ? undefined : 30_000,
    env: {
      GH_HOST: "github.com",
      GH_PROMPT_DISABLED: interactive ? undefined : "1",
    },
  });
}

async function account(cwd: string) {
  const login = () =>
    withProgress(
      "Checking GitHub account",
      gh(cwd, ["api", "user", "--jq", ".login"]),
    );
  let user = await login();
  if (user.missing) {
    warn(
      "GitHub CLI is missing. Keeping your code local.",
      "Install gh from https://cli.github.com to publish later.",
    );
    return;
  }
  if (user.code !== 0) {
    if (
      !(await confirm({
        message: "Sign in with gh auth login --hostname github.com?",
        initialValue: false,
        yesLabel: "Sign in",
        noLabel: "Keep local",
      }))
    )
      return;
    const auth = await gh(
      cwd,
      ["auth", "login", "--hostname", "github.com"],
      true,
    );
    if (auth.cancelled) throw new PromptCancelledError();
    if (auth.code === 0) user = await login();
  }
  const name = user.stdout.trim();
  if (user.code === 0 && ownerPattern.test(name)) return name;
  warn(
    "Could not verify your GitHub account. Keeping your code local.",
    "Check gh auth status and your network connection.",
  );
}

async function newRepository(cwd: string, login: string, projectName: string) {
  const orgs = await withProgress(
    "Checking GitHub organizations",
    gh(cwd, ["api", "user/orgs", "--paginate", "--jq", ".[].login"]),
  );
  const owners =
    orgs.code === 0
      ? orgs.stdout.split(/\s+/).filter((name) => ownerPattern.test(name))
      : [];
  const choice = await select({
    message: "Repository owner",
    options: [
      { value: login, label: login, hint: "Personal account" },
      ...owners.map((value) => ({ value, label: value, hint: "Organization" })),
      { value: "", label: "Enter an organization name" },
    ],
  });
  const owner =
    choice ||
    (await text({
      message: "GitHub organization",
      validate: (value) =>
        ownerPattern.test(value) ? undefined : "Enter an organization login.",
    }));
  const name = await text({
    message: "Repository name",
    placeholder: projectName,
    validate: (value) =>
      validName(value)
        ? undefined
        : "Use a GitHub repository name without the .git suffix.",
  });
  const visibility = await select({
    message: "Repository visibility",
    options: [
      {
        value: "private",
        label: "Private",
        hint: "Only people with access can see your code.",
      },
      { value: "public", label: "Public", hint: "Anyone can see your code." },
    ],
  });
  return { slug: `${owner}/${name}`, visibility };
}

async function existingRepository(cwd: string, login: string) {
  const input = await text({
    message: "Empty GitHub repository",
    hint: `Signed in as ${login}. Enter owner/repo or a GitHub URL.`,
    validate: (value) =>
      repositoryName(value)
        ? undefined
        : "Enter owner/repo or a github.com repository URL.",
  });
  const slug = repositoryName(input);
  if (!slug) return;
  const result = await withProgress(
    "Checking repository access",
    gh(cwd, [
      "repo",
      "view",
      slug,
      "--json",
      "nameWithOwner,isEmpty,isArchived,visibility,viewerPermission",
    ]),
  );
  try {
    if (result.code !== 0) throw new Error();
    const repo = JSON.parse(result.stdout);
    if (
      repo.nameWithOwner.toLowerCase() !== slug.toLowerCase() ||
      !["PRIVATE", "PUBLIC", "INTERNAL"].includes(repo.visibility) ||
      repo.isArchived !== false ||
      !["ADMIN", "MAINTAIN", "WRITE"].includes(repo.viewerPermission)
    )
      throw new Error();
    if (repo.isEmpty !== true) {
      warn(
        "This repository already has commits. Keeping your code local.",
        "Choose how to merge the generated files manually.",
      );
      return;
    }
    return { slug, visibility: String(repo.visibility).toLowerCase() };
  } catch {
    warn(
      "Could not verify write access. Keeping your code local.",
      "Check the repository name and permissions on GitHub.",
    );
  }
}

function git(cwd: string, argv: string[], stdin?: string) {
  return run("git", argv, {
    cwd,
    stdin,
    timeoutMs: 90_000,
    env: { GIT_TERMINAL_PROMPT: "0" },
  });
}

// Stage only the files the generator owns. Install scripts and ignored local
// state can leave unrelated files in an otherwise brand new directory.
async function initialCommit(cwd: string, plan: Plan, eveFiles: string[]) {
  const root = await git(cwd, ["rev-parse", "--show-toplevel"]);
  if (root.code !== 0 || resolve(root.stdout.trim()) !== realpathSync(cwd))
    return false;
  const head = await git(cwd, ["rev-parse", "--verify", "--quiet", "HEAD"]);
  const remotes = await git(cwd, ["remote"]);
  const index = await git(cwd, ["ls-files", "-z"]);
  if (
    head.code !== 1 ||
    remotes.code ||
    remotes.stdout ||
    index.code ||
    index.stdout
  )
    return false;

  const allowed = new Set([
    ...plan.files.map((file) => file.to),
    ...plan.generated.filter((file) => !file.secret).map((file) => file.to),
    ...eveFiles,
    "package.json",
    ".env.example",
    "SETUP.md",
    ".ai-startup.json",
    "package-lock.json",
    "pnpm-lock.yaml",
    "yarn.lock",
    "bun.lock",
    "bun.lockb",
  ]);
  const list = await git(cwd, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "-z",
  ]);
  const paths = list.stdout
    .split("\0")
    .filter(
      (path) =>
        allowed.has(path) &&
        (path === ".env.example" ||
          !/(^|\/)(\.env[^/]*|\.vercel|\.eve|node_modules)(\/|$)/i.test(path)),
    );
  if (
    list.code ||
    !paths.includes("package.json") ||
    !paths.includes(".gitignore")
  )
    return false;
  const add = await git(
    cwd,
    [
      "--literal-pathspecs",
      "add",
      "--pathspec-from-file=-",
      "--pathspec-file-nul",
    ],
    `${paths.join("\0")}\0`,
  );
  if (
    add.code ||
    (await git(cwd, ["symbolic-ref", "HEAD", "refs/heads/main"])).code
  )
    return false;
  const commit = await git(cwd, ["commit", "-m", "Initial commit"]);
  if (commit.code !== 0) return false;
  // Hooks may stage extra files. Check the actual commit before publishing.
  const tree = await git(cwd, ["ls-tree", "-rz", "--name-only", "HEAD"]);
  const committed = new Set(tree.stdout.split("\0").filter(Boolean));
  return (
    tree.code === 0 &&
    committed.size === paths.length &&
    paths.every((path) => committed.has(path))
  );
}

/** Called only for a new, standalone Git repository initialized by create. */
export async function publishToGitHub(
  cwd: string,
  plan: Plan,
  eveFiles: string[],
) {
  const choice = await select({
    message: "Where should we store your code?",
    initialValue: "local",
    options: [
      {
        value: "new",
        label: "Create a new GitHub repository",
        hint: "Private by default. Choose your account or an organization.",
      },
      {
        value: "existing",
        label: "Connect an existing repository",
        hint: "Push to an empty GitHub repository you can write to.",
      },
      {
        value: "local",
        label: "Keep local for now",
        hint: "You can still deploy to Vercel.",
      },
    ],
  });
  if (choice === "local") return;
  const login = await account(cwd);
  if (!login) return;
  const repo =
    choice === "new"
      ? await newRepository(cwd, login, plan.projectName)
      : await existingRepository(cwd, login);
  if (!repo) return;
  const url = `https://github.com/${repo.slug}`;
  const create = ["repo", "create", repo.slug, `--${repo.visibility}`];
  const push = ["push", "-u", "origin", "main"];
  setupStep({
    title: `${repo.slug} · ${repo.visibility}`,
    detail:
      "Commit the generated app and push main. Local environment files stay on this computer.",
    command: [
      ...(choice === "new" ? [formatCommand("gh", create)] : []),
      formatCommand("git", push),
    ],
  });
  if (
    !(await confirm({
      message:
        choice === "new"
          ? "Create the repository and push the first commit?"
          : "Push the first commit to this repository?",
      yesLabel: choice === "new" ? "Create and push" : "Push",
      noLabel: "Keep local",
      initialValue: false,
    }))
  )
    return;

  if (
    !(await withProgress(
      "Committing generated files",
      initialCommit(cwd, plan, eveFiles),
    ))
  ) {
    warn(
      "Could not verify the initial commit. Nothing was pushed.",
      "Check git status, your Git author settings and any commit hooks.",
    );
    return;
  }
  if (
    choice === "new" &&
    (await withProgress("Creating GitHub repository", gh(cwd, create))).code !==
      0
  ) {
    warn(
      "Could not confirm repository creation. The commit is local.",
      `Check ${url} and your GitHub permissions before retrying.`,
    );
    return;
  }
  const protocol = await gh(cwd, [
    "config",
    "get",
    "git_protocol",
    "--host",
    "github.com",
  ]);
  const ssh = protocol.stdout.trim() === "ssh";
  const remote = ssh ? `git@github.com:${repo.slug}.git` : `${url}.git`;
  if ((await git(cwd, ["remote", "add", "origin", remote])).code !== 0) {
    warn(
      "Could not add origin. The commit is local.",
      `Check git remote -v before connecting ${url}.`,
    );
    return;
  }
  // Scope gh's credential helper to this HTTPS push, leaving Git config alone.
  const helper = "credential.https://github.com.helper";
  const auth = ssh
    ? []
    : ["-c", `${helper}=`, "-c", `${helper}=!gh auth git-credential`];
  const result = await withProgress(
    "Pushing main to GitHub",
    git(cwd, [...auth, ...push]),
  );
  if (result.code !== 0) {
    warn(
      "Could not confirm the push. Your commit is saved locally.",
      `Check ${url} before retrying git push -u origin main.`,
    );
    return;
  }
  success("Pushed main to GitHub");
  return repo.slug;
}

async function deploymentConnection(
  cwd: string,
  link: ProjectLink,
  slug: string,
) {
  const result = await readVercel(cwd, [
    "api",
    `/v9/projects/${link.projectId}`,
    "--raw",
    ...scopeArgs(link),
  ]);
  if (result.code !== 0) return "Unverified";
  try {
    const project = JSON.parse(result.stdout);
    if (project.id !== link.projectId || project.accountId !== link.orgId)
      return "Unverified";
    const remote = project.link;
    if (remote == null) return "Not connected";
    if (
      remote.type !== "github" ||
      `${remote.org}/${remote.repo}`.toLowerCase() !== slug.toLowerCase()
    )
      return "Different repository connected";
    return "Connected";
  } catch {
    return "Unverified";
  }
}

export async function connectGitHubDeployments(
  cwd: string,
  link: ProjectLink,
  slug: string,
  canOffer: boolean,
) {
  const check = () =>
    withProgress(
      "Checking deploy on push",
      deploymentConnection(cwd, link, slug),
    );
  const status = await check();
  if (status !== "Not connected" || !canOffer) return status;
  const argv = [
    "git",
    "connect",
    `https://github.com/${slug}.git`,
    "--project",
    link.projectId,
    ...scopeArgs(link),
    "--yes",
  ];
  setupStep({
    title: "Deploy on push",
    command: formatCommand("vercel", argv),
  });
  if (
    !(await confirm({
      message: `Connect ${slug} to ${link.projectName ?? link.projectId} for automatic deployments?`,
      yesLabel: "Connect",
      noLabel: "Skip",
    }))
  )
    return status;
  const result = await run("vercel", argv, { cwd, interactive: true });
  if (result.cancelled) throw new PromptCancelledError();
  const verified = await check();
  if (verified !== "Connected")
    warn(
      "Could not verify deploy on push.",
      "Check the Git settings in your Vercel project.",
    );
  return verified;
}
