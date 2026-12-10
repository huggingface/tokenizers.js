import { ByteLevelDecoder, Tokenizer, WordPieceDecoder } from "../src";
import fetchConfigById from "./utils/fetchConfigById";

async function load(model: string) {
  const { tokenizerJson, tokenizerConfig } = await fetchConfigById(model);
  return new Tokenizer(tokenizerJson, tokenizerConfig);
}

let gpt2: Tokenizer;
let bert: Tokenizer;
beforeAll(async () => {
  [gpt2, bert] = await Promise.all([load("openai-community/gpt2"), load("google-bert/bert-base-cased")]);
});

const cleanup = { clean_up_tokenization_spaces: true };

test("does not commit either removable space in the GPT-2 regression", () => {
  const ids = [1544, 220, 705, 264, 783];
  const stream = gpt2.decode_stream(cleanup)!;
  let text = ids
    .slice(0, 3)
    .map((id) => stream.step(id))
    .join("");
  expect(text).toBe("He");
  text += stream.step(ids.slice(3)) + stream.finish();
  expect(text).toBe(gpt2.decode(ids, cleanup));
  expect(text).toBe("He's now");
});

test.each(["He  ' s now", "ca n ' t", "word ' .", "word ' ", "a  ' ve"])("ordered cleanup across every split: %s", (raw) => {
  // One ID per ASCII character so even splits inside a contraction are tested.
  const ids = [...raw].flatMap((c) => gpt2.encode(c).ids);
  for (let split = 1; split <= ids.length; ++split) {
    const prefix = ids.slice(0, split);
    const stream = gpt2.decode_stream(cleanup)!;
    let text = stream.step(prefix);
    expect(gpt2.decode(prefix, cleanup).startsWith(text)).toBe(true);
    for (const id of ids.slice(split)) text += stream.step(BigInt(id));
    expect(text + stream.finish()).toBe(gpt2.decode(ids, cleanup));
  }
});

test("BERT cleanup emits only stable prefixes of a contraction", () => {
  const ids = bert.encode("I don't know", { add_special_tokens: false }).ids;
  const expected = bert.decode(ids, cleanup);
  expect(expected).toBe("I don't know");
  const stream = bert.decode_stream(cleanup)!;
  let text = "";
  for (const id of ids) {
    text += stream.step(id);
    expect(expected.startsWith(text)).toBe(true);
  }
  expect(text.length).toBeGreaterThan(0);
  expect(text + stream.finish()).toBe(expected);
});

test("filtered PADs preserve WordPiece position", () => {
  const options = { skip_special_tokens: true };
  const ids = ["hello", ...Array(8).fill("[PAD]"), "world"].map((t) => bert.token_to_id(t)!);
  for (const batches of [ids.map((id) => [id]), [ids.slice(0, -1), ids.slice(-1)]]) {
    const stream = bert.decode_stream(options)!;
    const text = batches.map((batch) => stream.step(batch)).join("") + stream.finish();
    expect(text).toBe(bert.decode(ids, options));
    expect(text).toBe("hello world");
  }
});

test("split UTF-8 is flushed only when resolved or finished", () => {
  const ids = gpt2.encode("😀").ids;
  expect(ids.length).toBeGreaterThan(1);
  for (const batches of [ids.map((id) => [id]), [ids]]) {
    const stream = gpt2.decode_stream()!;
    const chunks = batches.map((batch) => stream.step(batch));
    expect(chunks.join("")).not.toContain("�");
    expect(chunks.join("") + stream.finish()).toBe(gpt2.decode(ids));
  }
  const stream = gpt2.decode_stream()!;
  expect(stream.step(ids[0])).toBe("");
  expect(stream.finish()).toBe(gpt2.decode(ids.slice(0, 1)));
  expect(() => stream.step(ids)).toThrow(/closed/);
});

test.each(["ordinary English", "invalid bytes"])("%s makes progress with linear decoder input", (fixture) => {
  const english = fixture === "ordinary English";
  const ids = english ? gpt2.encode("The quick brown fox jumps over the lazy dog. ".repeat(100)).ids : Array<number>(512).fill(gpt2.token_to_id("ÿ")!);
  const expected = gpt2.decode(ids);
  const stream = gpt2.decode_stream()!;
  const decoder = gpt2.decoder as ByteLevelDecoder;
  // ByteLevel checks for added tokens once per token it visits.
  const added = decoder.added_tokens;
  decoder.added_tokens = added.slice();
  let processed = 0;
  decoder.added_tokens.some = (...args) => {
    ++processed;
    return added.some(...args);
  };
  try {
    let text = stream.step(ids[0]);
    expect(text).toBe(english ? "The" : "�");
    for (const id of ids.slice(1)) text += stream.step(id);
    expect(text + stream.finish()).toBe(expected);
    expect(processed).toBe(ids.length);
  } finally {
    decoder.added_tokens = added;
  }
});

test("added tokens flush incomplete bytes only in their own stream", () => {
  const emoji = gpt2.encode("😀").ids;
  const interrupted = [emoji[0], gpt2.token_to_id("<|endoftext|>")!, ...emoji.slice(1)];
  const first = gpt2.decode_stream()!;
  const second = gpt2.decode_stream()!;
  expect(first.step(emoji[0])).toBe("");
  expect(second.step(interrupted[0])).toBe("");
  expect(second.step(interrupted.slice(1)) + second.finish()).toBe(gpt2.decode(interrupted));
  expect(first.step(emoji.slice(1)) + first.finish()).toBe(gpt2.decode(emoji));
});

test("declines custom WordPiece decoding", async () => {
  const tokenizer = await load("google-bert/bert-base-cased");
  class CustomWordPiece extends WordPieceDecoder {
    decode(tokens: string[]) {
      return super.decode(tokens).toUpperCase() + tokens.length;
    }
  }
  tokenizer.decoder = new CustomWordPiece((tokenizer.decoder as WordPieceDecoder).config);
  expect(tokenizer.decode_stream({ skip_special_tokens: true })).toBeNull();
});

test.each(["subclass", "instance override"])("declines ByteLevel with a TextDecoder %s", async (kind) => {
  const tokenizer = await load("openai-community/gpt2");
  const decoder = tokenizer.decoder as ByteLevelDecoder;
  class Uppercase extends TextDecoder {
    decode(...args: Parameters<TextDecoder["decode"]>) {
      return super.decode(...args).toUpperCase();
    }
  }
  if (kind === "subclass") decoder.text_decoder = new Uppercase();
  else decoder.text_decoder.decode = Uppercase.prototype.decode;

  const id = tokenizer.token_to_id("a")!;
  const expected = tokenizer.decode([id]);
  expect(expected).toBe("A");
  expect(tokenizer.decode_stream()).toBeNull();
});

test("a future token can rewrite the beginning of a fused decoder sequence", async () => {
  const { tokenizerJson, tokenizerConfig } = await fetchConfigById("openai-community/gpt2");
  const tokenizer = new Tokenizer(
    {
      ...tokenizerJson,
      decoder: { type: "Sequence", decoders: [{ type: "Fuse" }, { type: "Replace", pattern: { Regex: "^a+b$" }, content: "!" }] },
    },
    tokenizerConfig,
  );
  const ids = [...Array(40).fill(tokenizer.token_to_id("a")), tokenizer.token_to_id("b")!];
  expect(tokenizer.decode(ids)).toBe("!");
  expect(tokenizer.decode_stream()).toBeNull();
});

test("end-of-word suffix replacement and trimming span steps", async () => {
  const { tokenizerJson, tokenizerConfig } = await fetchConfigById("openai-community/gpt2");
  const tokenizer = new Tokenizer(
    {
      ...tokenizerJson,
      model: { ...tokenizerJson.model, end_of_word_suffix: "xy" },
    },
    tokenizerConfig,
  );
  const ids = [..."xyAxyBxy"].map((c) => tokenizer.token_to_id(c)!);
  const options = { skip_special_tokens: true, clean_up_tokenization_spaces: false };
  const stream = tokenizer.decode_stream(options)!;
  const output = ids.map((id) => stream.step(id)).join("") + stream.finish();
  expect(output).toBe(tokenizer.decode(ids, options));
  expect(output).toBe("A B");

  const raw = "A" + " ".repeat(512) + "B" + " ".repeat(512);
  const spaced = [...raw].map((c) => tokenizer.token_to_id(c === " " ? "Ġ" : c)!);
  const expected = tokenizer.decode(spaced, options);
  const spacedStream = tokenizer.decode_stream(options)!;
  const trimEnd = String.prototype.trimEnd;
  let inspected = 0;
  let joined: string;
  try {
    String.prototype.trimEnd = function () {
      inspected += this.length;
      return trimEnd.call(this);
    };
    joined = spaced.map((id) => spacedStream.step(id)).join("") + spacedStream.finish();
  } finally {
    String.prototype.trimEnd = trimEnd;
  }
  expect(joined).toBe(expected);
  expect(inspected).toBeLessThanOrEqual(raw.length);
});
