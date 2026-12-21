import WordPiece from "./WordPiece";
import Unigram from "./Unigram";
import BPE from "./BPE";
import Legacy from "./Legacy";

import type TokenizerModel from "../TokenizerModel";
import type {
  TokenizerConfig,
  TokenizerConfigUnigramModel,
  TokenizerModelConfig,
} from "../../static/tokenizer";

function create_tokenizer_model(
  model: TokenizerModelConfig,
  config: TokenizerConfig,
): TokenizerModel {
  const { type, vocab } = model;
  if (!vocab) throw new Error(`Unknown TokenizerModel type: ${type}`);

  // Older files omit the type. BPE can also have a continuing_subword_prefix.
  const untyped = type == null;
  if (
    (untyped && "merges" in model && Array.isArray(model.merges)) ||
    type === "BPE"
  ) {
    return new BPE(model);
  }
  if (
    (untyped && "continuing_subword_prefix" in model) ||
    type === "WordPiece"
  ) {
    return new WordPiece(model);
  }
  if (type === "Unigram" || (untyped && Array.isArray(vocab))) {
    return new Unigram(model as TokenizerConfigUnigramModel, config.eos_token);
  }
  return new Legacy(model, config);
}

export default create_tokenizer_model;
