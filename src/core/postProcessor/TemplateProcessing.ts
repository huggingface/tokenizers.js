import {
  BuiltinPostProcessor,
  resolve_pair,
  transform,
  unresolved_pair,
  type Processed,
  type ProcessingOptions,
} from "../PostProcessor";

import type { TokenizerConfigPostProcessorTemplateProcessing } from "@static/tokenizer";

/** Apply the selected template without changing the input tokens. */
class TemplateProcessing extends BuiltinPostProcessor {
  declare config: TokenizerConfigPostProcessorTemplateProcessing;

  /** @internal */
  [transform]<T>(
    input: Processed<T>,
    options: ProcessingOptions<T>,
  ): Processed<T> {
    const { single, pair, special_tokens } = this.config;
    let { tokens_pair } = input;
    const template = tokens_pair || input[unresolved_pair] ? pair : single;
    const output: T[] = [];
    const token_type_ids: number[] | undefined = options.return_token_type_ids
      ? []
      : undefined;
    for (const item of template) {
      if ("SpecialToken" in item) {
        if (!options.add_special_tokens) continue;
        // Explicit IDs, including 0, take precedence over added-token aliases.
        const { id, type_id } = item.SpecialToken;
        const definition = special_tokens?.[id] ?? item.SpecialToken;
        const pieces = definition.tokens ?? [id];
        for (let i = 0; i < pieces.length; ++i) {
          output.push(options.special(pieces[i], definition.ids?.[i]));
          token_type_ids?.push(type_id);
        }
      } else if ("Sequence" in item) {
        const { id, type_id } = item.Sequence;
        if (id !== "A" && id !== "B") continue;
        if (id === "B") tokens_pair ??= resolve_pair(input, options);
        for (const token of id === "A" ? input.tokens : tokens_pair) {
          output.push(token);
          token_type_ids?.push(type_id);
        }
      }
    }
    return { tokens: output, token_type_ids };
  }
}

export default TemplateProcessing;
