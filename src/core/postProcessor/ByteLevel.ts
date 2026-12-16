import PostProcessor, {
  register_id_aware,
  type PostProcessedOutput,
  type PostProcessorIds,
} from "../PostProcessor";

/**
 * A PostProcessor that returns the given tokens as is.
 */
class ByteLevel extends PostProcessor {
  /**
   * Post process the given tokens.
   * @param tokens The list of tokens for the first sequence.
   * @param tokens_pair The list of tokens for the second sequence (optional).
   * @returns An object containing the post-processed tokens.
   */
  post_process(
    tokens: string[],
    tokens_pair: string[] = null,
    _add_special_tokens?: boolean,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    return context
      ? { tokens, tokens_pair, ids: context.ids, ids_pair: context.ids_pair }
      : { tokens, tokens_pair };
  }
}

register_id_aware(ByteLevel.prototype.post_process);

export default ByteLevel;
