#!/usr/bin/env node
// Thin launcher. Everything real lives in the bundled dist so that `npx
// ai-startup` pays for one file read instead of a dependency tree.
import { main } from "../dist/index.js";

main(process.argv.slice(2));
