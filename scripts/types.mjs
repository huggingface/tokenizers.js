import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const tsc = fileURLToPath(import.meta.resolve("typescript/bin/tsc"));

export function buildTypes() {
  console.log("Generating TypeScript declarations...");
  execFileSync(process.execPath, [tsc, "-p", "tsconfig.build.json"], {
    stdio: "inherit",
  });

  // Node16 and NodeNext resolve extensionless imports in the shared .d.ts
  // files as CommonJS. The explicit .d.mts entry remains ESM.
  writeFileSync("types/package.json", '{"type":"commonjs"}\n');
}
