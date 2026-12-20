import { build as esbuild } from "esbuild";
import { execSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";

console.log("Generating TypeScript declarations...");
execSync("tsc -p tsconfig.build.json", { stdio: "inherit" });

const formatSize = (bytes) => {
  if (bytes < 1024) return `${bytes}b`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}kb`;
  return `${(bytes / (1024 * 1024)).toFixed(2)}mb`;
};

const reportSize = (outfile) => {
  const content = readFileSync(outfile);
  const size = content.length;
  const gzipSize = gzipSync(content).length;

  console.log(
    `\n  ${outfile}  ${formatSize(size)} (gzip: ${formatSize(gzipSize)})`,
  );
  console.log(`⚡ Done\n`);
};

const targets = [
  { format: "esm", entry: "src/index.mts", extension: "mjs" },
  { format: "cjs", entry: "src/index.ts", extension: "cjs" },
];

for (const { format, entry, extension } of targets) {
  for (const minify of [false, true]) {
    const outfile = `dist/tokenizers${minify ? ".min" : ""}.${extension}`;
    await esbuild({
      entryPoints: [entry],
      bundle: true,
      platform: "neutral",
      logLevel: "silent",
      format,
      minify,
      outfile,
    });
    reportSize(outfile);
  }
}
