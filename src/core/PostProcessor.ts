import { Callable } from "@utils";

import type { TokenizerConfigPostProcessor } from "@static/tokenizer";

export interface PostProcessedOutput {
  tokens: string[];
  tokens_pair?: string[];
  token_type_ids?: number[];
  ids?: number[];
  ids_pair?: number[];
}

/**
 * Optional fourth argument during encoding. Processors that rearrange tokens
 * can return their IDs in the same order as their output. New tokens can use
 * resolve_id. If no output IDs are provided, strings are resolved as before.
 */
export interface PostProcessorIds {
  ids: number[];
  ids_pair?: number[];
  resolve_id: (token: string) => number;
}

/**
 * Base class for post-processors.
 */
abstract class PostProcessor extends Callable<
  [string[], ...any[]],
  PostProcessedOutput
> {
  config: TokenizerConfigPostProcessor;

  /**
   * @param config The configuration for the post-processor.
   */
  constructor(config: TokenizerConfigPostProcessor) {
    super();
    this.config = config;
  }

  /**
   * Method to be implemented in subclass to apply post-processing on the given tokens.
   *
   * @param tokens The input tokens to be post-processed.
   * @param args Additional arguments required by the post-processing logic.
   * @returns The post-processed tokens.
   */
  abstract post_process(tokens: string[], ...args: any[]): PostProcessedOutput;

  /**
   * Alias for {@link PostProcessor#post_process}.
   * @param tokens The text or array of texts to post-process.
   * @param args Additional arguments required by the post-processing logic.
   * @returns The post-processed tokens.
   */
  _call(tokens: string[], ...args: any[]): PostProcessedOutput {
    return this.post_process(tokens, ...args);
  }
}

export default PostProcessor;
