import Callable from "../utils/Callable";
import { model_byte_vocab } from "../utils/core";

import type { TokenizerModelConfig } from "../static/tokenizer";

// Omit the construction data from each member of the model union separately
// so that narrowing by `type` still exposes the model-specific settings.
export type TokenizerModelSettings<
  T extends TokenizerModelConfig = TokenizerModelConfig,
> = T extends unknown ? Omit<T, "vocab" | "merges"> : never;

/**
 * Abstract base class for tokenizer models.
 */
abstract class TokenizerModel extends Callable<[string[]], string[]> {
  /** Runtime settings, excluding the serialized vocabulary and merges. */
  config: TokenizerModelSettings;
  vocab: string[];
  /** A mapping of tokens to ids. */
  tokens_to_ids: Map<string, number>;
  unk_token_id?: number;
  unk_token?: string;
  end_of_word_suffix?: string;
  /** Whether to fuse consecutive unknown tokens. */
  fuse_unk: boolean;

  constructor(config: TokenizerModelConfig | TokenizerModelSettings) {
    super();
    this.config = config;
    this.fuse_unk = "fuse_unk" in config && (config.fuse_unk ?? false);
    this.vocab = [];
    this.tokens_to_ids = new Map();
    this.unk_token_id = undefined;
    this.unk_token = undefined;
    this.end_of_word_suffix = undefined;
  }

  /**
   * Internal function to call the TokenizerModel instance.
   * @param tokens The tokens to encode.
   * @returns The encoded tokens.
   */
  _call(tokens: string[]): string[] {
    const encoded = this.encode(tokens);
    return this.fuse_unk ? fuse_unknown_tokens(this, encoded) : encoded;
  }

  /**
   * Encodes a list of tokens into a list of token IDs.
   * @param tokens The tokens to encode.
   * @returns The encoded tokens.
   */
  abstract encode(tokens: string[]): string[];
}

export default TokenizerModel;

/** Build both lookups without allocating an Object.entries pair per token. */
export function load_vocab(
  model: TokenizerModel,
  vocab: Record<string, number>,
  unk_token?: string | null,
): void {
  const tokens = Object.keys(vocab);
  model.vocab = new Array(tokens.length);
  for (const token of tokens) {
    const id = vocab[token];
    model.tokens_to_ids.set(token, id);
    model.vocab[id] = token;
  }
  model.unk_token = unk_token;
  model.unk_token_id = model.tokens_to_ids.get(unk_token);
}

// Keep only the entries overwritten by added-token registration. An undefined
// entry means the spelling was absent from the original model vocabulary.
const original_ids = new WeakMap<
  Map<string, number>,
  Map<string, number | undefined>
>();
const byte_vocabs = new WeakMap<TokenizerModel, Set<string>>();

export function register_added_token(
  model: TokenizerModel,
  token: string,
  id: number,
): void {
  const vocab = model.tokens_to_ids;
  let original = original_ids.get(vocab);
  if (!original) {
    original = new Map();
    original_ids.set(vocab, original);
  }
  if (!original.has(token)) {
    original.set(token, vocab.get(token));
  }
  vocab.set(token, id);
  model.vocab[id] = token;
}

export function model_token_id(
  model: TokenizerModel,
  token: string,
): number | undefined {
  const vocab = model.tokens_to_ids;
  const original = original_ids.get(vocab);
  return original?.has(token) ? original.get(token) : vocab.get(token);
}

export function model_vocab(
  { vocab, tokens_to_ids }: TokenizerModel,
  with_added_tokens: boolean,
): Map<string, number> {
  // Preserve ID order for dense vocabularies. Gaps and shared IDs can
  // leave spellings missing from the reverse lookup.
  let copy = new Map<string, number>();
  if (vocab.length === tokens_to_ids.size) {
    vocab.forEach((token, id) => copy.set(token, id));
  }
  if (copy.size !== tokens_to_ids.size) copy = new Map(tokens_to_ids);
  if (with_added_tokens) return copy;

  // Restore only the entries shadowed by added-token registration.
  for (const [token, id] of original_ids.get(tokens_to_ids) ?? []) {
    if (id === undefined) copy.delete(token);
    else copy.set(token, id);
  }
  return copy;
}

export function model_byte_tokens(model: TokenizerModel): Set<string> {
  let bytes = byte_vocabs.get(model);
  if (!bytes) {
    const vocab = model.tokens_to_ids;
    // Models enabled at construction still have their original map. A flag
    // enabled later must exclude entries added since construction.
    bytes = model_byte_vocab(
      original_ids.has(vocab)
        ? { has: (token) => model_token_id(model, token) !== undefined }
        : vocab,
    );
    byte_vocabs.set(model, bytes);
  }
  return bytes;
}

export function fuse_unknown_tokens(
  model: TokenizerModel,
  encoded: string[],
): string[] {
  const fused: string[] = [];
  let previous_unknown = false;
  for (const token of encoded) {
    const id = model_token_id(model, token) ?? model.unk_token_id;
    const unknown = id === model.unk_token_id;
    if (unknown && previous_unknown) {
      const last = fused.length - 1;
      if (model_token_id(model, fused[last]) !== model.unk_token_id) {
        fused[last] += token;
      }
    } else {
      fused.push(token);
    }
    previous_unknown = unknown;
  }
  return fused;
}
