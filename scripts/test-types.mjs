import { spawnSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));
const bundler = ["--module", "esnext", "--moduleResolution", "bundler"];

function check(cwd, ...options) {
  console.log("tsc", ...options);
  const args = [tsc, "--noEmit", "--strict", "--target", "es2022", ...options];
  const { error, status } = spawnSync(process.execPath, args, {
    cwd,
    stdio: "inherit",
  });
  if (error) throw error;
  if (status !== 0) process.exitCode = 1;
}

check(".", ...bundler, "tests/bundle.test.ts");

// Compile the same consumer in both module formats outside the source tree.
const cwd = mkdtempSync(join(tmpdir(), "tokenizers-types-"));
const esm = "consumer.mts";
const cjs = "consumer.cts";
try {
  const pkg = join(cwd, "node_modules/@huggingface/tokenizers");
  for (const file of ["package.json", "dist", "types"]) {
    cpSync(file, join(pkg, file), { recursive: true });
  }
  for (const file of [esm, cjs]) {
    copyFileSync("tests/fixtures/consumer.ts", join(cwd, file));
  }

  check(cwd, ...bundler, esm);
  check(cwd, "--module", "commonjs", "--moduleResolution", "node10", cjs);
  check(cwd, "--module", "node16", esm, cjs);
  check(cwd, "--module", "nodenext", esm, cjs);
  check(cwd, "--module", "nodenext", "--skipLibCheck", esm, cjs);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
