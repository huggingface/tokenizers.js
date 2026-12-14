import { execFileSync } from "node:child_process";
import { PrecompiledNormalizer } from "../src";
import fetchConfigById from "./utils/fetchConfigById";

// One double-array trie key: root offset 1 XOR 'a' = 96, then offset 2 XOR 96 = 98.
function charsmapBytes(replacement: string, offset = 0) {
  const units = Buffer.alloc(256 * 4);
  units.writeUInt32LE(1 << 10, 0);
  units.writeUInt32LE((2 << 10) | 256 | 97, 96 * 4);
  units.writeUInt32LE(0x80000000 + offset, 98 * 4);
  const header = Buffer.alloc(4);
  header.writeUInt32LE(units.length);
  return Buffer.concat([header, units, Buffer.from(replacement + "\0")]);
}

function fromBytes(bytes: Buffer) {
  return new PrecompiledNormalizer({ type: "Precompiled", precompiled_charsmap: bytes.toString("base64") });
}

function mapped(replacement: string) {
  return fromBytes(charsmapBytes(replacement));
}

async function bgeConfig() {
  const { tokenizerJson } = await fetchConfigById("Xenova/bge-reranker-base");
  const sequence = tokenizerJson.normalizer;
  if (sequence?.type !== "Sequence") throw new Error("Expected a BGE normalizer sequence");
  const config = sequence.normalizers.find((n) => n.type === "Precompiled");
  if (!config) throw new Error("Missing BGE charsmap");
  return config;
}

describe("PrecompiledNormalizer", () => {
  test("segments complete graphemes before looking up prefixes", async () => {
    const normalizer = new PrecompiledNormalizer(await bgeConfig());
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
  ] as const)("rejects invalid layout: %s", (_, bytes) => {
    expect(() => fromBytes(bytes)).toThrow(/Invalid precompiled_charsmap/);
  });

  test("rejects a matched branch pointing outside the trie", () => {
    const bytes = charsmapBytes("X");
    bytes.writeUInt32LE((256 << 10) | 256 | 97, 4 + 96 * 4);
    expect(() => fromBytes(bytes).normalize("a")).toThrow(/Invalid precompiled_charsmap/);
  });

  test("rejects a leaf without the Darts value bit", () => {
    const bytes = charsmapBytes("X");
    bytes.writeUInt32LE(0, 4 + 98 * 4);
    expect(() => fromBytes(bytes).normalize("a")).toThrow(/Invalid precompiled_charsmap/);
  });

  test.each([
    ["offset at table end", charsmapBytes("X", 2)],
    ["offset past table end", charsmapBytes("X", 3)],
    ["UTF-8 continuation byte", charsmapBytes("é", 1)],
    ["missing terminator", charsmapBytes("X").subarray(0, -1)],
  ] as const)("rejects invalid replacement: %s", (_, bytes) => {
    expect(() => fromBytes(bytes).normalize("a")).toThrow(/Invalid precompiled_charsmap/);
  });

  test("allows shared suffixes and preserves unmapped characters", () => {
    expect(fromBytes(charsmapBytes("éX", 2)).normalize("ab")).toBe("Xb");
  });

  test("rejects a BGE charsmap truncated after the trie", async () => {
    const bytes = Buffer.from((await bgeConfig()).precompiled_charsmap, "base64");
    const truncated = bytes.subarray(0, 4 + bytes.readUInt32LE(0));
    expect(() => fromBytes(truncated).normalize("ＡＢＣ")).toThrow(/Invalid precompiled_charsmap/);
  });

  test("rejects invalid replacement UTF-8 at construction", () => {
    const bytes = charsmapBytes("X");
    bytes[bytes.length - 2] = 0xff;
    expect(() => fromBytes(bytes)).toThrow("Invalid precompiled_charsmap: invalid UTF-8 in replacement table");
  });

  test("rejects incomplete UTF-8 after a valid NUL-terminated entry at construction", () => {
    const bytes = Buffer.concat([charsmapBytes("X"), Buffer.from([0xc3])]);
    expect(() => fromBytes(bytes)).toThrow("Invalid precompiled_charsmap: invalid UTF-8 in replacement table");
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
        assert.throws(() => create("${charsmapBytes("X").toString("base64")}"), error =>
          error.message.includes("${missing === "Intl" ? "Intl.Segmenter" : missing}"));
      `,
    ]);
  });
});
