import { Tokenizer, type Encoding } from "@huggingface/tokenizers";

declare const tokenizerJson: object;
const tokenizer = new Tokenizer(tokenizerJson, {});
const encoded = tokenizer.encode("hello", { return_token_type_ids: true });
encoded satisfies Encoding;
encoded.token_type_ids satisfies number[];
tokenizer.decode(encoded.ids) satisfies string;

// If resolution silently falls back to any, these directives become unused.
// @ts-expect-error encode expects text
tokenizer.encode(123);
// @ts-expect-error token IDs are numbers
encoded.ids satisfies string[];

// A CommonJS consumer can also load the ESM build via dynamic import.
import("@huggingface/tokenizers").then((esm) => {
  tokenizer satisfies InstanceType<typeof esm.Tokenizer>;
  // @ts-expect-error the ESM build has no default export
  esm.default;
});
