import { BertProcessingPostProcessor, ByteLevelPostProcessor, PostProcessor, SequencePostProcessor, Tokenizer, type PostProcessorIds } from "../src";
import type { TokenizerJSON } from "../src/static/tokenizer";

const create_tokenizer = (post_processor: TokenizerJSON["post_processor"]) =>
  new Tokenizer(
    {
      model: { type: "BPE", vocab: { a: 0, b: 1 }, merges: [], ignore_merges: false },
      added_tokens: [],
      normalizer: null,
      pre_tokenizer: null,
      post_processor,
      decoder: null,
    },
    {},
  );

describe("Post-processing", () => {
  it("only looks up model IDs when encoding the tokens", () => {
    const tokenizer = create_tokenizer({ type: "ByteLevel" });
    // The model already knows the pieces. Only encode needs their IDs.
    tokenizer.model.encode = (tokens) => tokens;
    const lookup = import.meta.jest.spyOn(tokenizer.model.tokens_to_ids, "get");
    expect(tokenizer.tokenize("a", { text_pair: "b" })).toEqual(["a", "b"]);
    expect(lookup).not.toHaveBeenCalled();
    expect(tokenizer.encode("a", { text_pair: "b" }).ids).toEqual([0, 1]);
    expect(lookup.mock.calls).toEqual([["a"], ["b"]]);
  });

  it("calls a wrapper without inspecting its methods when it explicitly accepts IDs", () => {
    const tokenizer = create_tokenizer({ type: "ByteLevel" });
    const lookups: PropertyKey[] = [];
    tokenizer.post_processor = new Proxy(tokenizer.post_processor, {
      get(target, key) {
        lookups.push(key);
        return key === "accepts_token_ids" || Reflect.get(target, key);
      },
      apply(target, receiver, [tokens, , , context]) {
        expect(receiver).toBe(context ? undefined : tokenizer);
        return { tokens: tokens.reverse(), ids: context?.ids.reverse() };
      },
    });
    expect(tokenizer.tokenize("ab")).toEqual(["b", "a"]);
    expect(lookups).toEqual([]);
    expect(tokenizer.encode("ab").ids).toEqual([1, 0]);
    expect(lookups).toEqual(["accepts_token_ids"]);
  });

  it("respects a configured _call override without reading post_process", () => {
    const tokenizer = create_tokenizer({ type: "ByteLevel" });
    tokenizer.post_processor._call = (tokens) => ({ tokens: tokens.reverse() });
    Object.defineProperty(tokenizer.post_processor, "post_process", {
      get() {
        throw new Error("The override does not use post_process");
      },
    });
    expect(tokenizer.tokenize("ab")).toEqual(["b", "a"]);
    expect(tokenizer.encode("ab").ids).toEqual([1, 0]);
  });

  it.each<TokenizerJSON["post_processor"]>([null, { type: "ByteLevel" }, { type: "Sequence", processors: [] }])("returns default type IDs only when requested with %j", (post_processor) => {
    const tokenizer = create_tokenizer(post_processor);
    const options = { return_token_type_ids: true } as const;
    expect(tokenizer.encode("", options).token_type_ids).toEqual([]);
    expect(tokenizer.encode("ab", options).token_type_ids).toEqual([0, 0]);
    expect(tokenizer.encode("a", { ...options, text_pair: "" }).token_type_ids).toEqual([0]);
    expect(tokenizer.encode("", { ...options, text_pair: "b" }).token_type_ids).toEqual([1]);
    expect(tokenizer.encode("ab", { ...options, text_pair: "ba", truncation: true, max_length: 3 })).toMatchObject({ ids: [0, 1, 0], token_type_ids: [0, 1, 1] });
    expect(tokenizer.encode("a", { text_pair: "b" })).not.toHaveProperty("token_type_ids");
    expect(tokenizer.encode("a", { return_token_type_ids: false })).not.toHaveProperty("token_type_ids");
  });

  it("defaults omitted template type IDs to zero and preserves explicit values", () => {
    const tokenizer = create_tokenizer({
      type: "TemplateProcessing",
      single: [{ Sequence: { id: "A" } }],
      pair: [{ Sequence: { id: "A", type_id: 3 } }, { SpecialToken: { id: "a" } }, { Sequence: { id: "B" } }],
    });
    expect(tokenizer.encode("a", { text_pair: "b", return_token_type_ids: true }).token_type_ids).toEqual([3, 0, 0]);
  });

  it("keeps RoBERTa type IDs zero when truncation leaves only the pair separators and CLS", () => {
    const tokenizer = create_tokenizer({ type: "RobertaProcessing", cls: ["<s>", 2], sep: ["</s>", 3] });
    const encoded = tokenizer.encode("a", { text_pair: "b", truncation: true, max_length: 4, return_token_type_ids: true });
    expect(encoded.ids).toEqual([2, 3, 3, 3]);
    expect(encoded.token_type_ids).toEqual([0, 0, 0, 0]);
  });

  it("uses the current template and special-token definitions when reserving space", () => {
    const prefix = { id: "prefix", tokens: ["<s>"], ids: [2] };
    const tokenizer = create_tokenizer({
      type: "TemplateProcessing",
      single: [{ SpecialToken: { id: "prefix", type_id: 2 } }, { Sequence: { id: "A", type_id: 0 } }],
      pair: [],
      special_tokens: { prefix },
    });
    const options = { truncation: true, max_length: 3, return_token_type_ids: true } as const;
    expect(tokenizer.encode("aba", options).ids).toEqual([2, 0, 1]);
    prefix.tokens.push("<extra>");
    prefix.ids.push(3);
    expect(tokenizer.encode("aba", options)).toMatchObject({ tokens: ["<s>", "<extra>", "a"], ids: [2, 3, 0], token_type_ids: [2, 2, 0] });
  });

  it("resolves a special token only when emitting it, even with truncation", () => {
    const tokenizer = create_tokenizer({
      type: "TemplateProcessing",
      single: [{ Sequence: { id: "A", type_id: 0 } }, { SpecialToken: { id: "b", type_id: 0 } }],
      pair: [],
    });
    const lookup = import.meta.jest.spyOn(tokenizer.model.tokens_to_ids, "get");
    expect(tokenizer.encode("aaa", { truncation: true, max_length: 2 }).ids).toEqual([0, 1]);
    expect(lookup.mock.calls.filter(([token]) => token === "b")).toHaveLength(1);
  });

  it.each(["TemplateProcessing", "BertProcessing", "RobertaProcessing"] as const)("reads explicit %s IDs only when emitting IDs", (type) => {
    let reads = 0;
    const cls: [string, number] = ["<s>", 2];
    const ids = [2];
    const template = type === "TemplateProcessing";
    Object.defineProperty(template ? ids : cls, template ? 0 : 1, {
      get() {
        ++reads;
        return 2;
      },
    });
    const tokenizer = create_tokenizer(
      template
        ? {
            type,
            single: [{ SpecialToken: { id: "<s>", ids } }, { Sequence: { id: "A" } }, { SpecialToken: { id: "</s>", ids: [3] } }],
            pair: [],
          }
        : { type, cls, sep: ["</s>", 3] },
    );
    expect(tokenizer.tokenize("a", { add_special_tokens: true })).toEqual(["<s>", "a", "</s>"]);
    expect(reads).toBe(0);
    expect(tokenizer.encode("ab", { truncation: true, max_length: 3 }).ids).toEqual([2, 0, 3]);
    expect(reads).toBe(1);
  });

  it("counts repeated special tokens after a nested processor merges an empty pair", () => {
    const a = { Sequence: { id: "A", type_id: 0 } };
    const tokenizer = create_tokenizer({
      type: "Sequence",
      processors: [
        { type: "Sequence", processors: [{ type: "ByteLevel" }, { type: "BertProcessing", cls: ["[CLS]", 2], sep: ["[SEP]", 3] }] },
        { type: "TemplateProcessing", single: [a, a], pair: [] },
      ],
    });
    const outer = tokenizer.post_processor as SequencePostProcessor;
    const inner = outer.processors[0] as SequencePostProcessor;
    const bert = inner.processors[1] as BertProcessingPostProcessor;
    bert.cls = ["<s>", 4];
    bert.sep = ["</s>", 5];
    const options = { text_pair: "", truncation: true, max_length: 6 };
    expect(tokenizer.encode("ab", options)).toMatchObject({
      tokens: ["<s>", "</s>", "</s>", "<s>", "</s>", "</s>"],
      ids: [4, 5, 5, 4, 5, 5],
    });
    expect(tokenizer.tokenize("a", { text_pair: "", add_special_tokens: true })).toEqual(["<s>", "a", "</s>", "</s>", "<s>", "a", "</s>", "</s>"]);
  });

  it("reserves space for a custom stage added to a configured sequence", () => {
    class Append extends PostProcessor {
      post_process(tokens: string[]) {
        return { tokens: tokens.concat("b") };
      }
    }
    const tokenizer = create_tokenizer({ type: "Sequence", processors: [{ type: "ByteLevel" }] });
    const sequence = tokenizer.post_processor as SequencePostProcessor;
    const options = { truncation: true, max_length: 2 };
    expect(tokenizer.encode("aaa", options).ids).toEqual([0, 0]);
    sequence.processors.push(new Append({ type: "ByteLevel" }));
    expect(tokenizer.encode("aaa", options).ids).toEqual([0, 1]);
  });
});

describe("SequencePostProcessor", () => {
  it("reads a custom pair once across pass-through stages", () => {
    let reads = 0;
    class WithPair extends PostProcessor {
      post_process(tokens: string[], pair: string[]) {
        return {
          tokens,
          get tokens_pair() {
            ++reads;
            return pair;
          },
        };
      }
    }
    const tokenizer = create_tokenizer({ type: "Sequence", processors: [{ type: "ByteLevel" }, { type: "ByteLevel" }] });
    const sequence = tokenizer.post_processor as SequencePostProcessor;
    sequence.processors.unshift(new WithPair({ type: "ByteLevel" }));
    expect(tokenizer.tokenize("a", { text_pair: "b" })).toEqual(["a", "b"]);
    expect(reads).toBe(1);
    expect(sequence.post_process(["a"], ["b"]).tokens_pair).toEqual(["b"]);
    expect(reads).toBe(2);
  });

  it.each([false, true])("reads custom type IDs only when requested (ID-aware: %s)", (id_aware) => {
    let reads = 0;
    class WithTypes extends PostProcessor {
      accepts_token_ids = id_aware;

      post_process(tokens: string[]) {
        return {
          tokens,
          get token_type_ids() {
            ++reads;
            return tokens.map(() => 7);
          },
        };
      }
    }
    const tokenizer = create_tokenizer({ type: "Sequence", processors: [{ type: "ByteLevel" }] });
    const sequence = tokenizer.post_processor as SequencePostProcessor;
    sequence.processors.unshift(new WithTypes({ type: "ByteLevel" }));
    expect(tokenizer.tokenize("a")).toEqual(["a"]);
    expect(tokenizer.encode("a")).not.toHaveProperty("token_type_ids");
    expect(reads).toBe(0);
    expect(tokenizer.encode("a", { return_token_type_ids: true }).token_type_ids).toEqual([7]);
    expect(reads).toBe(1);
  });

  it("uses the same template for direct string calls and calls with explicit IDs", () => {
    const processor = new SequencePostProcessor({
      type: "Sequence",
      processors: [
        { type: "ByteLevel" },
        {
          type: "TemplateProcessing",
          single: [{ Sequence: { id: "A", type_id: 7 } }],
          pair: [{ Sequence: { id: "B", type_id: 1 } }, { SpecialToken: { id: "prefix", tokens: ["special", "alias"], ids: [0], type_id: 1 } }, { Sequence: { id: "A", type_id: 0 } }],
        },
      ],
    });
    const expected = { tokens: ["b", "special", "alias", "a"], token_type_ids: [1, 1, 1, 0] };
    expect(processor.post_process(["a"], ["b"])).toEqual(expected);
    const context = {
      ids: [1],
      ids_pair: [2],
      aliases: new Map([["alias", 3]]),
      resolve_id(text: string) {
        return this.aliases.get(text) ?? 9;
      },
    };
    expect(processor(["a"], ["b"], true, context)).toEqual({ ...expected, ids: [2, 0, 3, 1] });
    expect(processor(["a"], [], false)).toEqual({ tokens: ["a"], token_type_ids: [0] });
  });

  it.each([
    ["ByteLevel", new ByteLevelPostProcessor({ type: "ByteLevel" })],
    ["an empty sequence", new SequencePostProcessor({ type: "Sequence", processors: [] })],
  ] as const)("does not resolve missing pair IDs for a direct call to %s", (_, processor) => {
    const pair = ["b"];
    const context = {
      ids: [1],
      resolve_id(text: string): number {
        throw new Error(`Unexpected lookup for ${text}`);
      },
    };
    const result = processor.post_process(["a"], pair, true, context);
    expect(result.tokens_pair).toBe(pair);
    expect(result.ids_pair).toBeUndefined();
  });

  it("passes aligned arrays through nested ByteLevel stages without reading each token", () => {
    const sequence = new SequencePostProcessor({ type: "Sequence", processors: [{ type: "ByteLevel" }, { type: "Sequence", processors: [{ type: "ByteLevel" }] }] });
    const tokens = ["a"];
    const pair = ["b"];
    let reads = 0;
    for (const texts of [tokens, pair]) {
      const text = texts[0];
      Object.defineProperty(texts, 0, {
        get() {
          ++reads;
          return text;
        },
      });
    }
    const context = { ids: [1], ids_pair: [2], resolve_id: () => 9 };
    const result = sequence.post_process(tokens, pair, true, context);
    expect(reads).toBe(0);
    expect(result.tokens).toBe(tokens);
    expect(result.tokens_pair).toBe(pair);
    expect(result.ids).toBe(context.ids);
    expect(result.ids_pair).toBe(context.ids_pair);
  });

  it.each([
    { ids: [1], ids_pair: undefined, expected: ["b"] },
    { ids: [1], ids_pair: [], expected: ["b"] },
    { ids: [], ids_pair: [2], expected: ["a"] },
    { ids: [9, 9], ids_pair: [], expected: ["a", "b"] },
  ])("resolves only missing or misaligned IDs in a ByteLevel sequence ($#)", ({ ids, ids_pair, expected }) => {
    const sequence = new SequencePostProcessor({ type: "Sequence", processors: [{ type: "ByteLevel" }] });
    const lookups: string[] = [];
    const context = {
      ids,
      ids_pair,
      resolve_id(text: string) {
        lookups.push(text);
        return text === "a" ? 1 : 2;
      },
    };
    expect(sequence.post_process(["a"], ["b"], true, context)).toEqual({
      tokens: ["a"],
      ids: [1],
      tokens_pair: ["b"],
      ids_pair: [2],
    });
    expect(lookups).toEqual(expected);
  });

  it.each<TokenizerJSON["post_processor"]>([null, { type: "ByteLevel" }, { type: "Sequence", processors: [] }])("preserves the pair argument after BERT with intervening stage %j", (stage) => {
    const tokenizer = create_tokenizer({
      type: "Sequence",
      processors: [{ type: "BertProcessing", cls: ["[CLS]", 2], sep: ["[SEP]", 3] }, ...(stage ? [stage] : [])],
    });
    const pairs: (string[] | null | undefined)[] = [];
    class ObservePair extends PostProcessor {
      post_process(tokens: string[], pair?: string[] | null) {
        pairs.push(pair);
        return { tokens };
      }
    }
    const sequence = tokenizer.post_processor as SequencePostProcessor;
    const direct = sequence.post_process(["a"], ["b"], true, { ids: [0], ids_pair: [1], resolve_id: () => 9 });
    expect(direct.tokens_pair).toBe(stage ? null : undefined);
    sequence.processors.push(new ObservePair({ type: "ByteLevel" }));
    const options = { text_pair: "b", add_special_tokens: true };
    expect(tokenizer.tokenize("a", options)).toEqual(["[CLS]", "a", "[SEP]", "b", "[SEP]"]);
    expect(tokenizer.encode("a", options).ids).toEqual([2, 0, 3, 1, 3]);
    expect(pairs).toStrictEqual(stage ? [null, null] : [undefined, undefined]);
  });

  it.each([
    { byte_level_first: false, ids_pair: undefined },
    { byte_level_first: false, ids_pair: [] },
    { byte_level_first: true, ids_pair: undefined },
    { byte_level_first: true, ids_pair: [] },
  ])("only resolves missing or misaligned pair IDs when a stage keeps B (%j)", ({ byte_level_first, ids_pair }) => {
    class DropPair extends PostProcessor {
      accepts_token_ids = true;

      post_process(tokens: string[], pair: string[], add_special_tokens: boolean, context: PostProcessorIds) {
        expect(pair).toEqual(["b"]);
        expect(add_special_tokens).toBe(true);
        expect(context.ids_pair).toEqual(byte_level_first ? [2] : undefined);
        return { tokens, ids: context.ids };
      }
    }

    const sequence = new SequencePostProcessor({ type: "Sequence", processors: byte_level_first ? [{ type: "ByteLevel" }] : [] });
    sequence.processors.push(new DropPair({ type: "ByteLevel" }));
    const result = sequence.post_process(["a"], ["b"], true, {
      ids: [1],
      ids_pair,
      resolve_id(text) {
        if (byte_level_first && text === "b") return 2;
        throw new Error(`Unexpected lookup for ${text}`);
      },
    });
    expect(result).toEqual({ tokens: ["a"], ids: [1] });
  });

  it.each([false, true])("resolves missing pair IDs once per input token when a template uses B (repeat B: %s)", (repeat) => {
    const a = { Sequence: { id: "A", type_id: 0 } };
    const b = { Sequence: { id: "B", type_id: 1 } };
    const sequence = new SequencePostProcessor({
      type: "Sequence",
      processors: [{ type: "TemplateProcessing", single: [], pair: repeat ? [b, a, b] : [a] }],
    });
    const lookups: string[] = [];
    const result = sequence.post_process(["a"], ["b"], true, {
      ids: [1],
      resolve_id(text) {
        lookups.push(text);
        return 2;
      },
    });
    expect(result.ids).toEqual(repeat ? [2, 1, 2] : [1]);
    expect(lookups).toEqual(repeat ? ["b"] : []);
  });

  it.each(["BertProcessing", "RobertaProcessing"] as const)("resolves missing pair IDs with %s", (type) => {
    const sequence = new SequencePostProcessor({ type: "Sequence", processors: [{ type, cls: ["[CLS]", 0], sep: ["[SEP]", 3] }] });
    const result = sequence.post_process(["a"], ["b"], true, {
      ids: [1],
      resolve_id(text) {
        expect(text).toBe("b");
        return 2;
      },
    });
    expect(result.ids).toEqual(type === "BertProcessing" ? [0, 1, 3, 2, 3] : [0, 1, 3, 3, 2, 3]);
  });

  it("respects callable overrides at the top level and post_process inside Sequence", () => {
    class CustomByteLevel extends ByteLevelPostProcessor {
      override _call(...args: Parameters<ByteLevelPostProcessor["post_process"]>) {
        expect(args).toHaveLength(3);
        args[0].reverse();
        return super._call(...args);
      }
    }

    const tokenizer = create_tokenizer(null);
    const custom = new CustomByteLevel({ type: "ByteLevel" });
    tokenizer.post_processor = custom;
    expect(tokenizer.encode("ab").ids).toEqual([1, 0]);
    expect(tokenizer.tokenize("ab")).toEqual(["b", "a"]);

    const sequence = new SequencePostProcessor({ type: "Sequence", processors: [] });
    sequence.processors.push(custom);
    tokenizer.post_processor = sequence;
    expect(tokenizer.encode("ab").ids).toEqual([0, 1]);
    expect(tokenizer.tokenize("ab")).toEqual(["a", "b"]);
  });
});
