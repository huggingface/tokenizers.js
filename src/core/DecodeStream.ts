import { cleanup_rules, is_integral_number } from "@utils/core";
import type Decoder from "./Decoder";
import ByteLevel from "./decoder/ByteLevel";
import { create_byte_level_stream } from "./decoder/byte_level_runs";
import WordPiece from "./decoder/WordPiece";
import Metaspace from "./decoder/Metaspace";
import Fuse from "./decoder/Fuse";
import Strip from "./decoder/Strip";
import Replace from "./decoder/Replace";

export interface DecodeStream {
  push(ids: number | bigint | readonly (number | bigint)[]): string;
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
    if (!started) text = text.trimStart();
    const stable = text.trimEnd();
    if (!stable) {
      whitespace = final ? "" : whitespace + text;
      return "";
    }
    started = true;
    const delta = whitespace + stable;
    whitespace = final ? "" : text.slice(stable.length);
    return delta;
  };
}

// Batching may bypass decode(), or change the inputs observed by it. A
// subclass or an instance with a custom implementation gets the full history.
function buffered_stage(decoder: Decoder) {
  let pending: string[] = [];
  return (tokens: string[], final: boolean) => {
    for (const token of tokens) pending.push(token);
    if (!final) return "";
    const text = decoder(pending);
    pending = [];
    return text;
  };
}

function token_stage(
  decoder: Decoder | null,
): (tokens: string[], final: boolean) => string {
  let started = false;
  if (!decoder) {
    return (tokens) => {
      if (!tokens.length) return "";
      const text = (started ? " " : "") + tokens.join(" ");
      started = true;
      return text;
    };
  }
  const prototype = Object.getPrototypeOf(decoder);
  if (
    decoder._call !== prototype._call ||
    decoder.decode !== prototype.decode ||
    decoder.decode_chain !== prototype.decode_chain
  ) {
    return buffered_stage(decoder);
  }
  if (prototype === WordPiece.prototype || prototype === Metaspace.prototype) {
    const positional = decoder as WordPiece | Metaspace;
    return (tokens) => {
      if (!tokens.length) return "";
      const text = positional.decode_chain(tokens, started ? 1 : 0).join("");
      started = true;
      return text;
    };
  }
  if (
    prototype === Fuse.prototype ||
    prototype === Strip.prototype ||
    prototype === Replace.prototype
  ) {
    return (tokens) => decoder(tokens);
  }

  if (
    prototype === ByteLevel.prototype &&
    decoder instanceof ByteLevel &&
    decoder.convert_tokens_to_string ===
      ByteLevel.prototype.convert_tokens_to_string &&
    Object.getPrototypeOf(decoder.text_decoder) === TextDecoder.prototype &&
    decoder.text_decoder.decode === TextDecoder.prototype.decode
  ) {
    return create_byte_level_stream(decoder);
  }

  // An arbitrary decoder sequence can apply a regex to the entire fused
  // string. Without a restart contract even its first character may change.
  return buffered_stage(decoder);
}

export function create_decode_stream(
  decoder: Decoder | null,
  get_tokens: (ids: readonly (number | bigint)[]) => string[],
  cleanup: boolean,
  skip_special_tokens: boolean,
): DecodeStream {
  const decode = token_stage(decoder);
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
    return stages.reduce(
      (text, stage) => stage(text, final),
      decode(tokens, final),
    );
  };
  return {
    push(ids) {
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
