import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));
const cwd = mkdtempSync(join(tmpdir(), "tokenizers-types-"));
const esm = "consumer.mts";
const cjs = "consumer.cts";

function check(...options) {
  console.log("tsc", ...options);
  const args = [tsc, "--noEmit", "--strict", "--target", "es2022", ...options];
  const { error, status } = spawnSync(process.execPath, args, {
    cwd,
    stdio: "inherit",
  });
  if (error) throw error;
  if (status !== 0) process.exitCode = 1;
}

try {
  // Keep the consumer isolated from the repo's source files and tsconfig paths.
  const pkg = join(cwd, "node_modules/@huggingface/tokenizers");
  for (const file of ["package.json", "dist", "types"]) {
    cpSync(file, join(pkg, file), { recursive: true });
  }
  for (const file of [esm, cjs]) {
    copyFileSync("tests/fixtures/consumer.ts", join(cwd, file));
  }

  check("--module", "esnext", "--moduleResolution", "bundler", esm);
  check("--module", "commonjs", "--moduleResolution", "node10", cjs);
  check("--module", "node16", esm, cjs);
  check("--module", "nodenext", esm, cjs);
  check("--module", "nodenext", "--skipLibCheck", esm, cjs);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
