import { spawnSync } from "node:child_process";
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const gitleaks = process.env.GITLEAKS_BIN || "gitleaks";

function run(command, args, options = {}, reportPath) {
  const result = spawnSync(command, args, { cwd: root, stdio: "inherit", ...options });
  if (result.error) {
    // Never print subprocess arguments or source content from a failed scan.
    throw new Error(command === gitleaks
      ? "Gitleaks could not run. Install Gitleaks 8.30.1 or set GITLEAKS_BIN to its executable."
      : "The repository file listing could not run.");
  }
  if (result.status !== 0) {
    if (reportPath && existsSync(reportPath)) {
      const findings = JSON.parse(readFileSync(reportPath, "utf8"));
      for (const { RuleID, File, StartLine, Commit } of findings) {
        // Gitleaks redacts its report; expose only locations as an extra boundary.
        console.error(JSON.stringify({ rule: RuleID, file: File, line: StartLine, commit: Commit }));
      }
    }
    throw new Error("Secret scan failed; review the redacted finding locations above.");
  }
  return result.stdout;
}

const common = ["--redact=100", "--no-banner", "--no-color", "--ignore-gitleaks-allow"];
let workspace;
try {
  workspace = mkdtempSync(join(tmpdir(), "openbookly-secret-scan-"));
  const historyReport = join(workspace, "history.json");
  // Include merge diffs and every locally reachable ref, including deleted files.
  run(gitleaks, ["git", ...common, "--report-format=json", `--report-path=${historyReport}`, "--log-opts=--all --full-history -m", root], {}, historyReport);

  // Scan current edits and new, non-ignored files too. Do not copy .env.local,
  // dependency/build output, Git internals, or symlink targets into the snapshot.
  const paths = run("git", ["ls-files", "--cached", "--others", "--exclude-standard", "-z"], {
    stdio: ["ignore", "pipe", "inherit"], encoding: "utf8",
  }).split("\0").filter(Boolean);
  const snapshot = join(workspace, "current");
  mkdirSync(snapshot);
  let files = 0;
  for (const path of new Set(paths)) {
    const source = join(root, path);
    const info = lstatSync(source, { throwIfNoEntry: false });
    if (!info?.isFile()) continue;
    const target = join(snapshot, path);
    mkdirSync(dirname(target), { recursive: true });
    cpSync(source, target);
    files++;
  }
  const currentReport = join(workspace, "current.json");
  run(gitleaks, ["dir", ...common, "--report-format=json", `--report-path=${currentReport}`, snapshot], {}, currentReport);
  console.log(`PASS secret scan: reachable Git history and ${files} current repository files.`);
} catch (error) {
  console.error(error instanceof Error ? error.message : "Secret scan failed.");
  process.exitCode = 1;
} finally {
  if (workspace) rmSync(workspace, { recursive: true, force: true });
}
