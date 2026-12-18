import { Callable } from "@utils";

import type { TokenizerConfigPostProcessor } from "@static/tokenizer";

/** @internal */
export interface TokenOccurrence {
  readonly text: string;
  readonly id: number;
}

// Built-ins move whole tokens, whether called with strings or during encoding.
export interface Processed<T> {
  tokens: T[];
  tokens_pair?: T[] | null;
  token_type_ids?: number[];
}

export interface PostProcessedOutput extends Processed<string> {
  ids?: number[];
  ids_pair?: number[];
}

/**
 * Optional fourth argument during encoding for processors that opt in.
 * Return IDs in the same order as the output tokens; use resolve_id for new
 * tokens. Legacy processors keep IDs by position for unchanged token arrays
 * and copies; edited arrays use the usual string lookup. Reordering identical
 * strings with different IDs requires explicit IDs.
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
  /** Opt in to the fourth argument when implementing a custom processor. */
  declare accepts_token_ids?: boolean;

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

/** @internal */
export interface ProcessingOptions<T> {
  add_special_tokens: boolean;
  return_token_type_ids: boolean;
  special(text: string, id?: number): T;
  custom(
    process: BuiltinPostProcessor["post_process"],
    input: Processed<T>,
    accepts_token_ids?: boolean,
  ): Processed<T>;
}

/** @internal */
export function string_options(
  add_special_tokens: boolean,
  return_token_type_ids: boolean,
  receiver?: object,
): ProcessingOptions<string> {
  return {
    add_special_tokens,
    return_token_type_ids,
    special: (text) => text,
    custom: (process, input) =>
      Reflect.apply(process, receiver, [
        input.tokens,
        input.tokens_pair,
        add_special_tokens,
      ]),
  };
}

/** @internal Describe the template once for both rendering and truncation. */
export interface TemplateWriter {
  pair: boolean;
  sequence(id: "A" | "B", type_id: number): void;
  special?(type_id: number, text: string, id?: number): void;
}

/** @internal */
export const template = Symbol("template");
/** @internal */
export const stages = Symbol("stages");

/** Shared string API for the built-in processors, including calls via super. */
export abstract class BuiltinPostProcessor extends PostProcessor {
  /** @internal */
  [template]?(output: TemplateWriter): void;
  /** @internal */
  [stages]?(): PostProcessor[];

  post_process(
    tokens: string[],
    tokens_pair: string[] | null = null,
    add_special_tokens = true,
    context?: PostProcessorIds,
  ): PostProcessedOutput {
    if (!context) {
      const options = string_options(add_special_tokens, true);
      return apply_builtin(this, { tokens, tokens_pair }, options);
    }

    const { ids, ids_pair } = context;
    const processors = this[stages]?.();
    // Direct ByteLevel and empty Sequence calls leave even missing IDs alone.
    if (!this[template] && !processors?.length) {
      return { tokens, tokens_pair, ids, ids_pair };
    }

    const resolve_id = (text: string) => context.resolve_id(text);
    // A nonempty sequence must align both sets of IDs. If every stage passes
    // through its inputs, only the side that needs repair has to be read.
    if (processors?.every(is_identity)) {
      return {
        tokens,
        tokens_pair,
        ids: aligned_ids(tokens, ids) ?? tokens.map(resolve_id),
        ids_pair: tokens_pair
          ? (aligned_ids(tokens_pair, ids_pair) ?? tokens_pair.map(resolve_id))
          : undefined,
      };
    }

    const options = new EncodingOptions(add_special_tokens, resolve_id);
    if (!tokens_pair || ids_pair) {
      const input = options.from_output({ tokens, tokens_pair, ids, ids_pair });
      return to_output(apply_builtin(this, input, options));
    }

    // Only direct calls can supply B without IDs. A template can omit B,
    // and the first stage of a sequence can replace it before any lookup.
    const first = options.attach(tokens, ids);
    if (!processors) {
      return to_output(
        apply_template(this, first, () => options.attach(tokens_pair), options),
      );
    }
    const stage = processors[0];
    const result = options.custom(
      stage.post_process.bind(stage),
      { tokens: first },
      is_builtin(stage) || stage.accepts_token_ids,
      tokens_pair.slice(),
    );
    return to_output(apply_sequence(processors, result, options, 1));
  }
}

function apply_template<T>(
  processor: BuiltinPostProcessor,
  first: T[],
  second: T[] | (() => T[]) | null,
  options: ProcessingOptions<T>,
): Processed<T> {
  const tokens: T[] = [];
  const token_type_ids: number[] | undefined = options.return_token_type_ids
    ? []
    : undefined;
  // Resolve at most once, even when a template repeats B.
  function pair() {
    if (typeof second === "function") second = second();
    return second;
  }
  const output: TemplateWriter = {
    pair: second != null,
    sequence(id, type_id) {
      for (const token of id === "A" ? first : pair()) {
        tokens.push(token);
        token_type_ids?.push(type_id);
      }
    },
  };
  if (options.add_special_tokens) {
    output.special = (type_id, text, id) => {
      tokens.push(options.special(text, id));
      token_type_ids?.push(type_id);
    };
  }
  processor[template](output);
  return { tokens, token_type_ids };
}

function is_builtin(
  processor: PostProcessor,
): processor is BuiltinPostProcessor {
  return (
    processor instanceof BuiltinPostProcessor &&
    processor.post_process === BuiltinPostProcessor.prototype.post_process
  );
}

function is_identity(stage: PostProcessor): boolean {
  return (
    is_builtin(stage) &&
    !stage[template] &&
    (stage[stages]?.().every(is_identity) ?? true)
  );
}

function apply_sequence<T>(
  processors: PostProcessor[],
  input: Processed<T>,
  options: ProcessingOptions<T>,
  start = 0,
): Processed<T> {
  for (let i = start; i < processors.length; ++i) {
    const stage = processors[i];
    input = is_builtin(stage)
      ? apply_builtin(stage, input, options)
      : options.custom(
          stage.post_process.bind(stage),
          input,
          stage.accepts_token_ids,
        );
  }
  return input;
}

function apply_builtin<T>(
  processor: BuiltinPostProcessor,
  input: Processed<T>,
  options: ProcessingOptions<T>,
): Processed<T> {
  if (processor[template]) {
    return apply_template(processor, input.tokens, input.tokens_pair, options);
  }

  // Match post_process's default argument when a previous stage merged B.
  // A custom stage called directly after a template still receives undefined.
  if (input.tokens_pair === undefined) {
    input = {
      tokens: input.tokens,
      tokens_pair: null,
      token_type_ids: input.token_type_ids,
    };
  }
  const processors = processor[stages]?.();
  return processors ? apply_sequence(processors, input, options) : input;
}

/** @internal Only the original callable can safely bypass a Proxy's apply trap. */
export function process_encoding<T>(
  processor: PostProcessor,
  configured: PostProcessor,
  input: Processed<T>,
  options: ProcessingOptions<T>,
): Processed<T> {
  const builtin =
    is_builtin(processor) && processor._call === PostProcessor.prototype._call;
  if (builtin && processor === configured) {
    return apply_builtin(processor, input, options);
  }
  return options.custom(
    processor,
    input,
    builtin || processor.accepts_token_ids,
  );
}

/** @internal Count the template's output on empty inputs without resolving IDs. */
export function count_special_tokens(
  processor: PostProcessor,
  configured: PostProcessor,
  pair: boolean,
): number | undefined {
  if (
    processor !== configured ||
    processor._call !== PostProcessor.prototype._call
  ) {
    return;
  }
  let count = 0;
  function visit(stage: PostProcessor): boolean {
    if (!is_builtin(stage)) return false;
    const processors = stage[stages]?.();
    if (processors) return processors.every(visit);
    if (!stage[template]) return true;

    // Each template merges the pair. Later templates can repeat or omit A.
    const previous = count;
    count = 0;
    stage[template]({
      pair,
      sequence(id) {
        if (id === "A") count += previous;
      },
      special() {
        ++count;
      },
    });
    pair = false;
    return true;
  }
  return visit(processor) ? count : undefined;
}

/** @internal */
export function to_output(
  input: Processed<TokenOccurrence>,
): PostProcessedOutput {
  const output: PostProcessedOutput = {
    tokens: input.tokens.map((token) => token.text),
    ids: input.tokens.map((token) => token.id),
  };
  if (input.tokens_pair != null) {
    output.tokens_pair = input.tokens_pair.map((token) => token.text);
    output.ids_pair = input.tokens_pair.map((token) => token.id);
  } else if (input.tokens_pair === null) {
    output.tokens_pair = null;
  }
  if (input.token_type_ids) output.token_type_ids = input.token_type_ids;
  return output;
}

function aligned_ids(tokens: string[], ids?: number[]) {
  return Array.isArray(ids) && ids.length === tokens.length ? ids : undefined;
}

/** @internal Convert between token occurrences and strings at the public API. */
export class EncodingOptions implements ProcessingOptions<TokenOccurrence> {
  constructor(
    readonly add_special_tokens: boolean,
    readonly resolve_id: PostProcessorIds["resolve_id"],
    readonly return_token_type_ids = true,
  ) {}

  special(text: string, id?: number): TokenOccurrence {
    return { text, id: id ?? this.resolve_id(text) };
  }

  attach(texts: string[], ids?: number[]): TokenOccurrence[] {
    const valid = aligned_ids(texts, ids);
    return texts.map((text, i) => this.special(text, valid?.[i]));
  }

  from_output({
    tokens,
    tokens_pair,
    token_type_ids,
    ids,
    ids_pair,
  }: PostProcessedOutput): Processed<TokenOccurrence> {
    return {
      tokens: this.attach(tokens, ids),
      tokens_pair: tokens_pair && this.attach(tokens_pair, ids_pair),
      token_type_ids: aligned_ids(tokens, token_type_ids),
    };
  }

  custom(
    process: BuiltinPostProcessor["post_process"],
    input: Processed<TokenOccurrence>,
    accepts_token_ids?: boolean,
    second = input.tokens_pair && input.tokens_pair.map((token) => token.text),
  ): Processed<TokenOccurrence> {
    const first = input.tokens.map((token) => token.text);
    if (accepts_token_ids) {
      const output = process(first, second, this.add_special_tokens, {
        ids: input.tokens.map((token) => token.id),
        ids_pair: input.tokens_pair?.map((token) => token.id),
        resolve_id: this.resolve_id,
      });
      return this.from_output(output);
    }

    // Legacy processors receive exactly three arguments. The occurrences
    // retain the original spellings even if the processor edits its inputs.
    const { tokens, tokens_pair, token_type_ids } = process(
      first,
      second,
      this.add_special_tokens,
    );
    const restore = (texts: string[], original?: TokenOccurrence[]) => {
      if (
        original?.length === texts.length &&
        original.every((token, i) => token.text === texts[i])
      ) {
        return original;
      }
      return texts.map((text) => this.special(text));
    };

    // Copies belong to their slot. Returning an input array can swap slots.
    return {
      tokens: restore(
        tokens,
        tokens === second ? input.tokens_pair : input.tokens,
      ),
      tokens_pair:
        tokens_pair &&
        restore(
          tokens_pair,
          tokens_pair === first ? input.tokens : input.tokens_pair,
        ),
      token_type_ids: aligned_ids(tokens, token_type_ids),
    };
  }
}

export default PostProcessor;
