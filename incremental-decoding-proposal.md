# Incremental decoding for `TextStreamer`

**Proposal for [tokenizers.js #72](https://github.com/huggingface/tokenizers.js/pull/72) and [Transformers.js #1993](https://github.com/huggingface/transformers.js/pull/1993):** the tokenizer decides which characters are safe to publish. `TextStreamer` decides when to deliver them to a callback. For example, a tokenizer can return `"hel"` as soon as those characters are final, while the streamer can hold them until it has a whole word to deliver.

The two PRs currently disagree on how to select this path. #1993 checks `stream.incremental`, but #72 exposes only `push()` and `finish()`. The check therefore sends even supported decoders through the fallback. The proposed API makes that decision explicit at stream creation.

## tokenizers.js #72: expose a Rust-shaped API

Rename `createDecodeStream` to `decode_stream` and `push` to `step`. Keep the public surface small:

```ts
interface DecodeStream {
  step(ids: number | bigint | readonly (number | bigint)[]): string;
  finish(): string;
}

// On Tokenizer:
// decode_stream(options?: DecodeOptions): DecodeStream | null
```

- **`null` means this decoder has no supported incremental path.** Return it for a configuration that would otherwise buffer the entire input until `finish()`. Callers can select their fallback before consuming any IDs.
- **`step(ids)` returns only new, stable text.** It accepts one ID or a nonempty batch. An empty string means “no text is ready yet,” as when a token ends halfway through a UTF-8 character. It does not mean the decoder is unsupported.
- **`finish()` returns the remaining text and closes the stream.** For any partition of the same IDs into steps, concatenating their results and the result of `finish()` must equal `tokenizer.decode(ids, options)`, including the existing cleanup and special-token defaults. A space held back because punctuation might follow can be released when the input ends.

[Xenova’s review](https://github.com/huggingface/tokenizers.js/pull/72#pullrequestreview-6275036894) asks what Rust exposes. We borrow Rust’s `decode_stream` and `step` names. Unlike Rust, the JS factory can decline an unsupported decoder, and a supported stream emits only text it will never revise. `finish()` releases any withheld suffix.

That difference matters because [Rust can report `Invalid prefix` on a later step](https://github.com/huggingface/tokenizers/blob/1fcc90c8c029d32da4349496961976b03a6e063b/tokenizers/tk-encode/src/tokenizer/pipeline/mod.rs#L989-L1067), but an application can’t retract a callback it already delivered. Rust also accepts prompt IDs as context; defer that argument here so #1993 can preserve its current prompt behavior.

## Transformers.js #1993: consume stable text and preserve callback timing

1. **Select the path once per stream.** For the standard tokenizer wrapper, call `tokenizer._tokenizer.decode_stream(decode_kwargs)` and use the result directly. Remove the `stream.incremental` check. If the result is `null`, or the wrapper overrides `decode` or `decode_single`, keep the existing fallback so the wrapper’s decoding behavior is respected.
2. **In `put()`, pass each generated row to `step(tokens)` once.** Combine the delta with pending text and apply the streamer’s existing word, newline, and CJK delivery rules. Keep token callbacks, prompt handling, and skipped special tokens behaving as before. An empty delta is a reason to wait for more IDs, not to switch paths.
3. **Flush at the existing boundaries.** Before delivering a separately decoded visible special token, deliver pending text plus `finish()` in order. At `end()`, deliver the same final remainder. Start a fresh decode stream before the next ordinary segment so a closed stream is never reused.

For tiny Llama’s byte-fallback decoder sequence, keep #1993’s word-start fallback until #72 supports that sequence incrementally. Returning a stream that stays silent until `end()` would preserve the final string but regress live callbacks. The fallback’s speedup depends on finding a suitable word start; it does not make every long line linear.

## How to verify the two PRs together

| Case | What to check |
| --- | --- |
| BERT WordPiece, cleanup enabled | Feed `I don't know` one ID at a time. No callback publishes a space that cleanup must later remove; joined output equals one-shot decode. |
| GPT-2 ByteLevel | Split an emoji across steps and repeat with batched IDs. No partial character is published. Ordinary prose produces a word callback before `end()`. |
| tiny Llama, unsupported sequence | Confirm the fallback delivers a completed word before `end()` and the final text equals one-shot decode. |
| Stream lifecycle and custom wrappers | Cover skipped prompts, skipped and visible special tokens, and streamer reuse after `end()`. Verify a custom `decode` override is still called. |

In #1993, assert that a supported tokenizer actually receives one `step()` call per ordinary generated row. Output equality alone would also pass if the capability check silently selected the fallback again.

**Merge order:** release #72 first. Then update the minimum `@huggingface/tokenizers` version and lockfile in #1993 and run the streamer tests against that release before merging.
