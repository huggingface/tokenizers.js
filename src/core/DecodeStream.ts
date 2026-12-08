import { cleanup_rules, is_integral_number } from "@utils/core";
import type Decoder from "./Decoder";
import ByteLevel from "./decoder/ByteLevel";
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
    text = whitespace + text;
    if (!started) text = text.trimStart();
    const stable = text.trimEnd();
    started ||= stable.length > 0;
    whitespace = final ? "" : text.slice(stable.length);
    return stable;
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
  if (decoder instanceof WordPiece || decoder instanceof Metaspace) {
    return (tokens) => {
      if (!tokens.length) return "";
      const text = decoder.decode_chain(tokens, started ? 1 : 0).join("");
      started = true;
      return text;
    };
  }
  if (
    decoder instanceof Fuse ||
    decoder instanceof Strip ||
    decoder instanceof Replace
  ) {
    return (tokens) => decoder(tokens);
  }

  let pending: string[] = [];
  if (decoder instanceof ByteLevel) {
    let emitted = 0;
    return (tokens, final) => {
      pending = pending.concat(tokens);
      const text = decoder(pending);
      // Only the last UTF-8 error can be an unfinished code point. Also
      // preserve JS code-point iteration across a split surrogate pair.
      let i = pending.length - 1;
      while (i >= 0 && !pending[i]) --i;
      const last = pending[i];
      const incomplete =
        !final &&
        (text.endsWith("\uFFFD") || /[\uD800-\uDBFF]$/.test(last ?? ""));
      const end = incomplete ? text.length - 1 : text.length;
      const delta = text.slice(emitted, end);
      if (incomplete) {
        emitted = end;
      } else {
        pending = [];
        emitted = 0;
      }
      return delta;
    };
  }

  // An arbitrary decoder sequence can apply a regex to the entire fused
  // string. Without a restart contract even its first character may change.
  return (tokens, final) => {
    for (const token of tokens) pending.push(token);
    if (!final) return "";
    const text = decoder(pending);
    pending = [];
    return text;
  };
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
