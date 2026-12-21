import {
  cleanup_rules,
  is_integral_number,
  python_strip_bounds,
} from "../utils/core";
import type Decoder from "./Decoder";
import ByteLevel, { create_byte_level_stream } from "./decoder/ByteLevel";
import WordPiece from "./decoder/WordPiece";
import Metaspace from "./decoder/Metaspace";
import {
  decode_metaspace_token,
  decode_wordpiece_token,
} from "./decoder/positional_transforms";
import Fuse from "./decoder/Fuse";
import Strip from "./decoder/Strip";
import Replace from "./decoder/Replace";

export interface DecodeStream {
  /** Accept one ID or a nonempty batch. Return "" while no text is stable. */
  step(ids: number | bigint | readonly (number | bigint)[]): string;
  /** Release any withheld suffix and close the stream. */
  finish(): string;
}

type TextStage = (text: string, final: boolean) => string;

// Each replaceAll sees only committed output from its predecessor. Keep a
// proper prefix of the next match *after* consuming all complete matches.
function replace_stage(pattern: string, replacement: string): TextStage {
  let pending = "";
  return (text, final) => {
    const parts = (pending + text).split(pattern);
    const tail = parts.pop()!;
    pending = "";
    if (!final) {
      for (let n = Math.min(pattern.length - 1, tail.length); n > 0; --n) {
        if (tail.endsWith(pattern.slice(0, n))) {
          pending = tail.slice(-n);
          break;
        }
      }
    }
    parts.push(tail.slice(0, tail.length - pending.length));
    return parts.join(replacement);
  };
}

function trim_stage(): TextStage {
  let started = false;
  let whitespace = "";
  return (text, final) => {
    // Scan only the new chunk. Pending whitespace becomes internal as soon
    // as the next non-whitespace character arrives.
    const [start, end] = python_strip_bounds(text, !started);
    if (start === end) {
      if (final) whitespace = "";
      else if (started) whitespace += text;
      return "";
    }
    started = true;
    const delta = whitespace + text.slice(start, end);
    whitespace = final ? "" : text.slice(end);
    return delta;
  };
}

type TokenStage = (tokens: string[], final: boolean) => string;

function positional_stage(
  transform: (token: string, is_first: boolean) => string,
): TokenStage {
  let is_first = true;
  return (tokens) =>
    tokens
      .map((token) => {
        const text = transform(token, is_first);
        is_first = false;
        return text;
      })
      .join("");
}

const whole_batch =
  (decoder: Decoder): TokenStage =>
  (tokens) =>
    decoder(tokens);

// Key by exact prototype: even subclasses of a supported decoder can change decode().
const stage_factories = new Map<
  Decoder,
  (decoder: Decoder) => TokenStage | null
>([
  [
    WordPiece.prototype,
    (d) =>
      positional_stage((token, is_first) =>
        decode_wordpiece_token(d as WordPiece, token, is_first),
      ),
  ],
  [
    Metaspace.prototype,
    (d) =>
      positional_stage((token, is_first) =>
        decode_metaspace_token(d as Metaspace, token, is_first),
      ),
  ],
  [ByteLevel.prototype, (d) => create_byte_level_stream(d as ByteLevel)],
  [Fuse.prototype, whole_batch],
  [Strip.prototype, whole_batch],
  [Replace.prototype, whole_batch],
]);

function incremental_token_stage(decoder: Decoder | null): TokenStage | null {
  if (!decoder)
    return positional_stage((token, is_first) =>
      is_first ? token : " " + token,
    );
  const prototype = Object.getPrototypeOf(decoder);
  const factory = stage_factories.get(prototype);
  if (
    !factory ||
    decoder._call !== prototype._call ||
    decoder.decode !== prototype.decode ||
    decoder.decode_chain !== prototype.decode_chain
  ) {
    return null;
  }
  return factory(decoder);
}

export function create_decode_stream(
  decoder: Decoder | null,
  get_tokens: (ids: readonly (number | bigint)[]) => string[],
  cleanup: boolean,
  skip_special_tokens: boolean,
): DecodeStream | null {
  const decode = incremental_token_stage(decoder);
  if (!decode) return null;
  const stages: TextStage[] = [];
  if (decoder?.end_of_word_suffix) {
    stages.push(replace_stage(decoder.end_of_word_suffix, " "));
    if (skip_special_tokens) stages.push(trim_stage());
  }
  if (cleanup) {
    for (const [from, to] of cleanup_rules)
      stages.push(replace_stage(from, to));
  }
  let closed = false;
  const apply = (tokens: string[], final: boolean) => {
    if (closed) throw new Error("Decode stream is closed.");
    closed = final;
    const delta = decode(tokens, final);
    if (!final && delta === "") return "";
    return stages.reduce((text, stage) => stage(text, final), delta);
  };
  return {
    step(ids) {
      const batch =
        typeof ids === "number" || typeof ids === "bigint" ? [ids] : ids;
      if (
        !Array.isArray(batch) ||
        !batch.length ||
        !batch.every(is_integral_number)
      ) {
        throw new Error("Expected one or more integer token IDs.");
      }
      return apply(get_tokens(batch), false);
    },
    finish: () => apply([], true),
  };
}
