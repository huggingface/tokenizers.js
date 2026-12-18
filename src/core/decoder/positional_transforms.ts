import { clean_up_tokenization } from "@utils/core";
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
  return decoder.cleanup ? clean_up_tokenization(token) : token;
}

export function decode_metaspace_token(
  decoder: Metaspace,
  token: string,
  is_first: boolean,
): string {
  const normalized = token.replaceAll(decoder.replacement, " ");
  return is_first && normalized.startsWith(" ")
    ? normalized.slice(1)
    : normalized;
}
