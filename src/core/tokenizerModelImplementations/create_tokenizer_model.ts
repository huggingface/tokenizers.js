import WordPiece from "./WordPiece";
import Unigram from "./Unigram";
import BPE from "./BPE";
import Legacy from "./Legacy";

import type TokenizerModel from "../TokenizerModel";
import type {
  TokenizerConfig,
  TokenizerConfigBPEModel,
  TokenizerConfigUnigramModel,
  TokenizerConfigWordPieceModel,
  TokenizerModelConfig,
} from "@static/tokenizer";

function create_tokenizer_model(
  model_config: TokenizerModelConfig,
  config: TokenizerConfig,
): TokenizerModel {
  const { type, vocab } = model_config;
  if (!vocab) throw new Error(`Unknown TokenizerModel type: ${type}`);

  // Older files omit the type. Check merges first, since BPE can also
  // specify a continuing_subword_prefix.
  const has_merges =
    "merges" in model_config && Array.isArray(model_config.merges);
  if (type === "BPE" || (type == null && has_merges)) {
    return new BPE(model_config as TokenizerConfigBPEModel);
  }
  if (
    type === "WordPiece" ||
    (type == null && Object.hasOwn(model_config, "continuing_subword_prefix"))
  ) {
    return new WordPiece(model_config as TokenizerConfigWordPieceModel);
  }
  if (type === "Unigram" || (type == null && Array.isArray(vocab))) {
    return new Unigram(
      model_config as TokenizerConfigUnigramModel,
      config.eos_token,
    );
  }
  return new Legacy(model_config, config);
}

export default create_tokenizer_model;
