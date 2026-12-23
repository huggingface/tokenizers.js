import { ByteLevelDecoder, ByteLevelPreTokenizer } from "../src";
import { BYTES_TO_UNICODE } from "../src/static/constants";

const pre_tokenizer = new ByteLevelPreTokenizer({ type: "ByteLevel", add_prefix_space: false, trim_offsets: false, use_regex: false });
const create_decoder = () => new ByteLevelDecoder({ type: "ByteLevel" });

const text_encoder = new TextEncoder();
const map_bytes = (text: string) => Array.from(text_encoder.encode(text), (byte) => BYTES_TO_UNICODE[byte]).join("");

test("maps the UTF-8 bytes of every BMP code unit, alone and inside ASCII", () => {
  // Lone surrogates are included; UTF-8 encoding replaces them with U+FFFD.
  const mismatches: string[] = [];
  for (let code = 0; code <= 0xffff; ++code) {
    const char = String.fromCharCode(code);
    for (const text of [char, ` a${char}b`]) {
      if (pre_tokenizer(text)[0] !== map_bytes(text)) mismatches.push(code.toString(16));
    }
  }
  expect(mismatches).toEqual([]);
});

test.each(["", "plain ASCII\t\r\n\0\x7f", "né 世界 😀 end", "😀", "👩‍🚀 a 👩‍🚀", "\ud83d 😀 \ude00"])("maps and restores %j", (text) => {
  const mapped = map_bytes(text);
  expect(pre_tokenizer(text)).toEqual([mapped]);
  // Splitting the bytes across tokens does not change the text.
  expect(create_decoder()([...mapped])).toBe(new TextDecoder("utf-8", { ignoreBOM: true }).decode(text_encoder.encode(text)));
});

test("the lookup table agrees with the public mapping", () => {
  const decoder = create_decoder();
  // A replaced mapping is read directly, so a copy gives the reference output.
  const reference = create_decoder();
  reference.byte_decoder = { ...reference.byte_decoder };
  const mismatches: string[] = [];
  for (let code = 0; code <= 0xffff; ++code) {
    const tokens = ["Ġa", String.fromCharCode(code), "b"];
    if (decoder(tokens) !== reference(tokens)) mismatches.push(code.toString(16));
  }
  expect(mismatches).toEqual([]);
  // Each code point is one byte, including those outside the byte alphabet.
  for (const text of ["[PA D]", "a😀b", "😀😀", "\ud83da", "\ude00\ud83d", "漢ĠðŁĺĢ"]) {
    expect(decoder([text])).toBe(reference([text]));
  }
});

test("a replaced public mapping still takes effect", () => {
  const decoder = create_decoder();
  decoder.byte_decoder = { ...decoder.byte_decoder, a: 98 };
  expect(decoder(["Ġa"])).toBe(" b");
});
