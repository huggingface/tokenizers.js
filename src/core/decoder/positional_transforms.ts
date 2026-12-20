import { clean_up_wordpiece } from "@utils/core";
import type Metaspace from "./Metaspace";
import type WordPiece from "./WordPiece";

export function decode_wordpiece_token(
  decoder: WordPiece,
  token: string,
  is_first: boolean,
): string {
  if (!is_first) {
    const prefix = decoder.config.prefix;
    token =
      prefix && token.startsWith(prefix)
        ? token.slice(prefix.length)
        : " " + token;
  }
  return decoder.cleanup ? clean_up_wordpiece(token) : token;
}

export function decode_metaspace_token(
  decoder: Metaspace,
  token: string,
  is_first: boolean,
): string {
  // Rust drops every marker in the first token when a prefix can be added.
  const drop = is_first && decoder.config.prepend_scheme !== "never";
  return token.replaceAll(decoder.replacement, drop ? "" : " ");
}
