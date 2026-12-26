import { spawnSync } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const require = createRequire(import.meta.url);
const scriptDir = dirname(fileURLToPath(import.meta.url));
const repoRoot = resolve(scriptDir, "..");
const defaultDevConfig =
  resolve(process.cwd(), "src-tauri", "tauri.dev.conf.json") ===
  resolve(repoRoot, "src-tauri", "tauri.dev.conf.json")
    ? "src-tauri/tauri.dev.conf.json"
    : resolve(repoRoot, "src-tauri", "tauri.dev.conf.json");

export function resolveTauriArgs(args, devConfigPath = defaultDevConfig) {
  if (args[0] !== "dev") {
    return [...args];
  }

  const separatorIndex = args.indexOf("--");
  const cliArgs = separatorIndex === -1 ? args.slice(1) : args.slice(1, separatorIndex);

  const hasExplicitConfig = cliArgs.some(
    (arg) =>
      arg === "-c" ||
      arg === "--config" ||
      arg.startsWith("--config=") ||
      (arg.startsWith("-c") && arg.length > 2)
  );
  const isHelpOrVersion = cliArgs.some(
    (arg) => arg === "-h" || arg === "--help" || arg === "-V" || arg === "--version"
  );

  if (hasExplicitConfig || isHelpOrVersion) {
    return [...args];
  }

  return ["dev", "--config", devConfigPath, ...args.slice(1)];
}

const isDirectRun =
  process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isDirectRun) {
  const tauriBin = require.resolve("@tauri-apps/cli/tauri.js");
  const finalArgs = resolveTauriArgs(process.argv.slice(2));
  const result = spawnSync(process.execPath, [tauriBin, ...finalArgs], {
    stdio: "inherit",
  });
  if (result.error) {
    console.error(result.error);
    process.exit(1);
  }
  process.exit(result.status ?? 0);
}
