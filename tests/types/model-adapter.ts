import type { Model, Tokenizer } from "../../types/index.js";

declare const adapter: Pick<Model, keyof Model> & ((tokens: string[]) => string[]);
declare const tokenizer: Tokenizer;
tokenizer.model = adapter;
