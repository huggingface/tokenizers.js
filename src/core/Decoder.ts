import Callable from "../utils/Callable";

import type AddedToken from "./AddedToken";
import type { TokenizerConfigDecoder } from "../static/tokenizer";

/**
 * The base class for token decoders.
 */
abstract class Decoder extends Callable<[string[]], string> {
  config: TokenizerConfigDecoder;
  end_of_word_suffix: string | null;
  trim_offsets?: boolean;

  /** @internal */
  private _added_tokens: AddedToken[];
  /** @internal The contents of `added_tokens`, for lookups while decoding. */
  added_token_contents: ReadonlySet<string>;

  /**
   * Creates an instance of `Decoder`.
   * @param config The configuration object.
   **/
  constructor(config: TokenizerConfigDecoder) {
    super();

    this.config = config;
    this.added_tokens = [];
    this.end_of_word_suffix = null;
    this.trim_offsets =
      "trim_offsets" in config ? (config.trim_offsets as boolean) : false;
  }

  get added_tokens(): AddedToken[] {
    return this._added_tokens;
  }

  /** Assign a new array to change the added tokens; do not edit it in place. */
  set added_tokens(added_tokens: AddedToken[]) {
    this._added_tokens = added_tokens;
    this.added_token_contents = new Set(added_tokens.map((x) => x.content));
  }

  /**
   * Calls the `decode` method.
   *
   * @param tokens The list of tokens.
   * @returns The decoded string.
   */
  _call(tokens: string[]): string {
    return this.decode(tokens);
  }

  /**
   * Decodes a list of tokens.
   * @param tokens The list of tokens.
   * @returns The decoded string.
   */
  decode(tokens: string[]): string {
    return this.decode_chain(tokens).join("");
  }

  /**
   * Apply the decoder to a list of tokens.
   *
   * @param tokens The list of tokens.
   * @returns The decoded list of tokens.
   */
  abstract decode_chain(tokens: string[]): string[];
}

export default Decoder;
