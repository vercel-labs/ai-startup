// Read from package.json, which esbuild inlines, so the banner and `--version`
// always name the version npm actually served.
import packageJson from "../package.json" with { type: "json" };

export const VERSION: string = packageJson.version;
