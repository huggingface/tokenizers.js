import { execFileSync } from "node:child_process";
import { PrecompiledNormalizer } from "../src";
import fetchConfigById from "./utils/fetchConfigById";

// One double-array trie key: root offset 1 XOR 'a' = 96, then offset 2 XOR 96 = 98.
function charsmap(replacement: string) {
  const units = Buffer.alloc(256 * 4);
  units.writeUInt32LE(1 << 10, 0);
  units.writeUInt32LE((2 << 10) | 256 | 97, 96 * 4);
  units.writeUInt32LE(0x80000000, 98 * 4);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(units.length);
  return Buffer.concat([header, units, Buffer.from(replacement + "\0")]).toString("base64");
}

function mapped(replacement: string) {
  return new PrecompiledNormalizer({ type: "Precompiled", precompiled_charsmap: charsmap(replacement) });
}

describe("PrecompiledNormalizer", () => {
  test("segments complete graphemes before looking up prefixes", async () => {
    const { tokenizerJson } = await fetchConfigById("Xenova/bge-reranker-base");
    const sequence = tokenizerJson.normalizer;
    if (sequence?.type !== "Sequence") throw new Error("Expected a BGE normalizer sequence");
    const config = sequence.normalizers.find((n) => n.type === "Precompiled");
    if (!config) throw new Error("Missing BGE charsmap");
    const normalizer = new PrecompiledNormalizer(config);
    expect(normalizer.normalize("e\u0301")).toBe("\u00E9");
    for (let i = 0; i < 2; ++i) {
      expect(normalizer.normalize("😀\u200D™\u0301")).toBe("😀 TM\u0301");
    }
  });

  test("matches a whole grapheme only below six UTF-8 bytes", () => {
    const normalizer = mapped("X");
    expect(normalizer.normalize("a\u0301\u0301")).toBe("X");
    expect(normalizer.normalize("a\u0301\u20DD")).toBe("X\u0301\u20DD");
  });

  test("preserves a leading BOM in replacement data", () => {
    expect(mapped("\uFEFFX").normalize("a")).toBe("\uFEFFX");
  });

  test("caches deletions", () => {
    const normalizer = mapped("");
    expect(normalizer.normalize("a")).toBe("");
    expect(normalizer["map"]!["cache"].get("a")).toBe("");
    expect(normalizer.normalize("a")).toBe("");
  });

  test.each([
    ["truncated header", Buffer.alloc(3)],
    ["missing root", Buffer.alloc(4)],
    ["unaligned trie", Buffer.from([6, 0, 0, 0, 0, 0, 0, 0, 0, 0])],
    ["truncated trie", Buffer.from([8, 0, 0, 0, 0, 0, 0, 0])],
  ] as const)("rejects a %s", (_, bytes) => {
    expect(() => new PrecompiledNormalizer({ type: "Precompiled", precompiled_charsmap: bytes.toString("base64") })).toThrow(/Invalid precompiled_charsmap/);
  });

  test("skips long cache keys without losing combining marks", () => {
    const normalizer = mapped("X");
    const marks = "\u0301".repeat(10000);
    expect(normalizer.normalize("a" + marks)).toBe("X" + marks);
    const cache = normalizer["map"]!["cache"];
    expect(cache.has("a" + marks)).toBe(false);
    expect(normalizer.normalize("a")).toBe("X");
    expect(cache.get("a")).toBe("X");
  });

  test.each(["X".repeat(65), "é".repeat(33), "é".repeat(32)])("bounds cached output in UTF-8 bytes: %s", (value) => {
    const normalizer = mapped(value);
    expect(normalizer.normalize("a")).toBe(value);
    expect(normalizer["map"]!["cache"].has("a")).toBe(Buffer.byteLength(value) <= 64);
  });

  test.each(["TextEncoder", "TextDecoder", "Intl.Segmenter", "Intl"])("requires %s only when constructing with a charsmap", (missing) => {
    execFileSync(process.execPath, [
      "-e",
      `
        const assert = require("node:assert/strict");
        globalThis.${missing} = undefined;
        const { PrecompiledNormalizer } = require("@huggingface/tokenizers");
        const create = precompiled_charsmap => new PrecompiledNormalizer({ type: "Precompiled", precompiled_charsmap });
        for (const map of [undefined, null, ""]) {
          assert.equal(create(map).normalize("Ａ\\t"), "A ");
        }
        assert.throws(() => create("${charsmap("X")}"), error =>
          error.message.includes("${missing === "Intl" ? "Intl.Segmenter" : missing}"));
      `,
    ]);
  });
});
