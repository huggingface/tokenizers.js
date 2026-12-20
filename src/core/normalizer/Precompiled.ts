import Normalizer from "../Normalizer";

import type { TokenizerConfigNormalizerPrecompiled } from "../../static/tokenizer";

/**
 * Read-only view over the double-array trie (darts-clone layout) stored in a SentencePiece
 * `precompiled_charsmap`. Mirrors the `spm_precompiled` crate used by the Rust `tokenizers` library.
 */
class DoubleArray {
  private readonly units: Uint32Array;

  constructor(units: Uint32Array) {
    this.units = units;
  }

  private static has_leaf(unit: number): boolean {
    return ((unit >>> 8) & 1) === 1;
  }

  private static value(unit: number): number {
    return unit & 0x7fffffff;
  }

  private static label(unit: number): number {
    return unit & (0x80000000 | 0xff);
  }

  private static offset(unit: number): number {
    return (unit >>> 10) << ((unit & (1 << 9)) >>> 6);
  }

  /** Values of every key in the trie that is a prefix of `key`, shortest first. */
  common_prefix_search(key: Uint8Array): number[] {
    const results: number[] = [];
    let node_pos = 0;
    let unit = this.units[node_pos];
    node_pos ^= DoubleArray.offset(unit);
    for (const c of key) {
      if (c === 0) break;
      node_pos ^= c;
      unit = this.units[node_pos];
      if (unit === undefined || DoubleArray.label(unit) >>> 0 !== c)
        return results;
      node_pos ^= DoubleArray.offset(unit);
      if (DoubleArray.has_leaf(unit)) {
        const leaf = this.units[node_pos];
        if (leaf === undefined || (leaf & 0x80000000) === 0) {
          throw new Error("Invalid precompiled_charsmap: invalid trie leaf");
        }
        results.push(DoubleArray.value(leaf));
      }
    }
    return results;
  }
}

const decode_base64 = (b64: string): Uint8Array => {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; ++i) bytes[i] = binary.charCodeAt(i);
  return bytes;
};

const MAX_CACHE_SIZE = 16384;
const MAX_CACHED_RESULT_BYTES = 64;

/** UTF-8 byte length of a string, without allocating. */
const utf8_length = (s: string): number => {
  let n = 0;
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    n += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return n;
};

class CharsMap {
  private readonly trie: DoubleArray;
  private readonly normalized: Uint8Array;
  private readonly segmenter: Intl.Segmenter;
  private readonly encoder: TextEncoder;
  private readonly decoder: TextDecoder;
  private readonly cache = new Map<string, string>();

  constructor(charsmap: string) {
    if (typeof Intl === "undefined" || typeof Intl.Segmenter !== "function") {
      throw new Error(
        "Precompiled charsmap requires Intl.Segmenter. Install a grapheme segmenter polyfill before creating the tokenizer.",
      );
    }
    if (typeof TextEncoder !== "function") {
      throw new Error("Precompiled charsmap requires TextEncoder.");
    }
    if (typeof TextDecoder !== "function") {
      throw new Error("Precompiled charsmap requires TextDecoder.");
    }

    // A little-endian byte count, the trie units, then NUL-terminated replacements.
    const bytes = decode_base64(charsmap);
    if (bytes.byteLength < 4) {
      throw new Error("Invalid precompiled_charsmap: truncated header");
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const trie_size = view.getUint32(0, true);
    if (
      trie_size < 4 ||
      trie_size % 4 !== 0 ||
      trie_size > bytes.byteLength - 4
    ) {
      throw new Error("Invalid precompiled_charsmap: invalid trie size");
    }
    const units = new Uint32Array(trie_size / 4);
    for (let i = 0; i < units.length; ++i)
      units[i] = view.getUint32(4 + i * 4, true);
    this.trie = new DoubleArray(units);
    this.normalized = bytes.subarray(4 + trie_size);
    this.segmenter = new Intl.Segmenter(undefined, { granularity: "grapheme" });
    this.encoder = new TextEncoder();
    // A leading U+FEFF is replacement data, not a stream marker.
    this.decoder = new TextDecoder("utf-8", {
      fatal: true,
      // eslint-disable-next-line @typescript-eslint/naming-convention
      ignoreBOM: true,
    });
    // Validate even unreferenced bytes, keeping trie offsets in UTF-8 bytes.
    try {
      this.decoder.decode(this.normalized);
    } catch {
      throw new Error(
        "Invalid precompiled_charsmap: invalid UTF-8 in replacement table",
      );
    }
  }

  /** Replacement for `chunk` if a charsmap key is a prefix of it, else `null`. */
  private transform(chunk: string): string | null {
    const results = this.trie.common_prefix_search(this.encoder.encode(chunk));
    if (results.length === 0) return null;
    const start = results[0];
    // Entries can share suffixes, but must start on a UTF-8 character boundary.
    if (
      start >= this.normalized.byteLength ||
      (this.normalized[start] & 0xc0) === 0x80
    ) {
      throw new Error(
        "Invalid precompiled_charsmap: invalid replacement offset",
      );
    }
    const end = this.normalized.indexOf(0, start);
    if (end === -1) {
      throw new Error("Invalid precompiled_charsmap: unterminated replacement");
    }
    return this.decoder.decode(this.normalized.subarray(start, end));
  }

  private normalize_characters(grapheme: string): string {
    let out = "";
    for (const ch of grapheme) out += this.transform(ch) ?? ch;
    return out;
  }

  /** Only short graphemes qualify for whole-cluster prefix lookup and caching. */
  private normalize_grapheme(grapheme: string): string {
    if (utf8_length(grapheme) >= 6) return this.normalize_characters(grapheme);
    const cached = this.cache.get(grapheme);
    if (cached !== undefined) return cached;
    const out = this.transform(grapheme) ?? this.normalize_characters(grapheme);
    if (utf8_length(out) <= MAX_CACHED_RESULT_BYTES) {
      if (this.cache.size >= MAX_CACHE_SIZE) this.cache.clear();
      this.cache.set(grapheme, out);
    }
    return out;
  }

  normalize(text: string): string {
    let out = "";
    for (const { segment } of this.segmenter.segment(text)) {
      out += this.normalize_grapheme(segment);
    }
    return out;
  }
}

/** Applies a SentencePiece precompiled charsmap to complete grapheme clusters. */
class Precompiled extends Normalizer {
  charsmap: string | null;
  private readonly map: CharsMap | null;

  constructor(config: TokenizerConfigNormalizerPrecompiled) {
    super(config);
    this.charsmap = config.precompiled_charsmap ?? null;
    this.map = this.charsmap ? new CharsMap(this.charsmap) : null;
  }

  normalize(text: string): string {
    return this.map
      ? this.map.normalize(text)
      : this.approximate_nmt_nfkc(text);
  }

  /**
   * Approximation of SentencePiece's default `nmt_nfkc` rule, used only when no charsmap is provided.
   * See https://github.com/google/sentencepiece/blob/master/doc/normalization.md
   */
  private approximate_nmt_nfkc(text: string): string {
    text = text.replace(
      /[\u0001-\u0008\u000B\u000E-\u001F\u007F\u008F\u009F]/gm,
      "",
    ); // Remove control characters
    text = text.replace(
      /[\u0009\u000A\u000C\u000D\u00A0\u1680\u2000-\u200F\u2028\u2029\u202F\u205F\u2581\u3000\uFEFF\uFFFD]/gm,
      " ",
    ); // Replace certain characters with a space

    if (text.includes("\uFF5E")) {
      // NFKC maps the Fullwidth Tilde (U+FF5E) to "~", but sentencepiece's nmt_nfkc does not.
      const parts = text.split("\uFF5E");
      return parts.map((part) => part.normalize("NFKC")).join("\uFF5E");
    }
    return text.normalize("NFKC");
  }
}

export default Precompiled;
