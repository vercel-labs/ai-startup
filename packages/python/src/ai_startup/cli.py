"""Hands the command line to the bundled Node CLI.

The generator, and the Next.js app it writes, both need Node.js, so this
package carries the npm build and finds a `node` on PATH rather than
reimplementing anything in Python.
"""

import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import NoReturn

# Matches "engines.node" in packages/cli/package.json.
MIN_NODE = (22, 13)
ENTRY = Path(__file__).parent / "_vendor" / "bin" / "ai-startup.mjs"


def _fail(message: str) -> NoReturn:
    print(f"ai-startup: {message}", file=sys.stderr)
    sys.exit(1)


def _find_node() -> str:
    node = os.environ.get("AI_STARTUP_NODE") or shutil.which("node")
    if not node:
        _fail(
            "Node.js >= %d.%d is required but `node` was not found on PATH.\n"
            "Install it from https://nodejs.org (or set AI_STARTUP_NODE)." % MIN_NODE
        )
    try:
        out = subprocess.run([node, "--version"], capture_output=True, text=True, check=True).stdout
    except (OSError, subprocess.CalledProcessError) as error:
        _fail(f"could not run {node}: {error}")
    match = re.match(r"v(\d+)\.(\d+)", out.strip())
    if not match or tuple(map(int, match.groups())) < MIN_NODE:
        _fail("Node.js >= %d.%d is required; found %s." % (*MIN_NODE, out.strip() or "unknown"))
    return node


def main() -> None:
    if not ENTRY.is_file():
        _fail(f"bundled CLI missing at {ENTRY}; reinstall the package.")
    argv = [_find_node(), str(ENTRY), *sys.argv[1:]]
    if os.name == "posix":
        # Replace this process so the interactive prompts own the TTY and
        # Ctrl-C reaches Node directly.
        os.execv(argv[0], argv)
    try:
        sys.exit(subprocess.call(argv))
    except KeyboardInterrupt:
        sys.exit(130)
