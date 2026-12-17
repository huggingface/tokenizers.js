import PostProcessor, {
  register_id_aware,
  type PostProcessedOutput,
  type PostProcessorIds,
} from "../PostProcessor";
import { merge_arrays } from "@utils/core";

import type { TokenizerConfigPostProcessorTemplateProcessing } from "@static/tokenizer";

/**
 * Post processor that replaces special tokens in a template with actual tokens.
 */
class TemplateProcessing extends PostProcessor {
  declare config: TokenizerConfigPostProcessorTemplateProcessing;

  /**
   * Replaces special tokens in the template with actual tokens.
   * @param tokens The list of tokens for the first sequence.
   * @param tokens_pair The list of tokens for the second sequence (optional).
   * @param add_special_tokens Whether to add the special tokens to the beginning and end of the input.
   * @returns An object containing the list of tokens with the special tokens replaced with actual tokens.
   */
  post_process(
    tokens: string[],
    tokens_pair: string[] = null,
    add_special_tokens: boolean = true,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    const type = tokens_pair === null ? this.config.single : this.config.pair;

    let processed_tokens = [];
    let types = [];
    let ids = [];
    for (const item of type) {
      if ("SpecialToken" in item) {
        if (!add_special_tokens) continue;
        // The template ID names a definition that can expand to several
        // tokens. Looking up their spellings can select an added-token alias.
        const { id, type_id } = item.SpecialToken;
        const special = this.config.special_tokens?.[id] ?? item.SpecialToken;
        const pieces = special.tokens ?? [id];
        for (let i = 0; i < pieces.length; ++i) {
          const piece = pieces[i];
          processed_tokens.push(piece);
          types.push(type_id);
          if (context) ids.push(special.ids?.[i] ?? context.resolve_id(piece));
        }
      } else if ("Sequence" in item) {
        if (item.Sequence.id === "A") {
          processed_tokens = merge_arrays(processed_tokens, tokens);
          if (context) ids = merge_arrays(ids, context.ids);
          types = merge_arrays(
            types,
            new Array(tokens.length).fill(item.Sequence.type_id),
          );
        } else if (item.Sequence.id === "B") {
          processed_tokens = merge_arrays(processed_tokens, tokens_pair);
          if (context) ids = merge_arrays(ids, context.ids_pair);
          types = merge_arrays(
            types,
            new Array(tokens_pair.length).fill(item.Sequence.type_id),
          );
        }
      }
    }

    const output: PostProcessedOutput = {
      tokens: processed_tokens,
      token_type_ids: types,
    };
    if (context) output.ids = ids;
    return output;
  }
}

register_id_aware(TemplateProcessing.prototype.post_process);

export default TemplateProcessing;
