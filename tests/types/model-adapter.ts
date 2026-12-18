import type { ByteLevelPostProcessor, Model, PostProcessor, Tokenizer, Unigram } from "../../types/index.js";

declare const adapter: Pick<Model, keyof Model> & ((tokens: string[]) => string[]);
declare const tokenizer: Tokenizer;
tokenizer.model = adapter;

declare const unigramAdapter: Pick<Unigram, keyof Unigram> & ((tokens: string[]) => string[]);
const concrete: Unigram = unigramAdapter;

// A string-only processor still satisfies ByteLevel's public interface.
declare const processor: PostProcessor;
const byteLevel: ByteLevelPostProcessor = processor;
