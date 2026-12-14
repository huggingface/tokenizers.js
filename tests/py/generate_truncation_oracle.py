#!/usr/bin/env python3
"""Generate truncation oracle fixtures from the Python `tokenizers` library.

Run from the repository root with `tokenizers==0.23.2`, project dependencies
installed, and the five tokenizer files cached under `tests/data/tokenizers`:

    python tests/py/generate_truncation_oracle.py
    pnpm exec prettier --write tests/fixtures/truncationOracle.json
    pnpm exec prettier --check tests/fixtures/truncationOracle.json
    pnpm test --runTestsByPath tests/truncation.test.ts
"""

from __future__ import annotations

import json
from pathlib import Path

import tokenizers
from tokenizers import Tokenizer

ROOT = Path(__file__).resolve().parents[2]
OUTPUT = ROOT / "tests" / "fixtures" / "truncationOracle.json"

# One model per post-processor shape: TemplateProcessing ([CLS] A [SEP] / B [SEP]),
# RobertaProcessing (<s> A </s></s> B </s>), TemplateProcessing with only a
# trailing EOS, and ByteLevel, which adds nothing.
MODELS = [
    "Xenova/bert-base-uncased",
    "Xenova/all-MiniLM-L6-v2",
    "Xenova/roberta-base",
    "Xenova/t5-small",
    "Xenova/gpt2",
]

LONG = "The quick brown fox jumps over the lazy dog while the cat watches from the old wooden fence."
MEDIUM = "A short second sentence about something else entirely."
SHORT = "Hi there."

# (name, text, text_pair, max_length, strategy, add_special_tokens)
CASES = [
    ("single_longest_first", LONG, None, 8, "longest_first", True),
    ("single_only_first", LONG, None, 8, "only_first", True),
    ("single_no_special_tokens", LONG, None, 8, "longest_first", False),
    ("single_fits_exactly", SHORT, None, None, "longest_first", True),
    ("pair_longest_first_both_long", LONG, MEDIUM, 12, "longest_first", True),
    ("pair_longest_first_short_kept", SHORT, LONG, 14, "longest_first", True),
    ("pair_longest_first_odd_budget", LONG, MEDIUM, 13, "longest_first", True),
    ("pair_only_first", LONG, SHORT, 14, "only_first", True),
    ("pair_only_second", SHORT, LONG, 14, "only_second", True),
    ("pair_no_special_tokens", LONG, MEDIUM, 10, "longest_first", False),
]


def main() -> None:
    fixtures: dict[str, dict] = {}
    for model_id in MODELS:
        cached = ROOT / "tests" / "data" / "tokenizers" / model_id / "tokenizer.json"
        tok = Tokenizer.from_file(str(cached)) if cached.exists() else Tokenizer.from_pretrained(model_id)
        tok.no_truncation()
        tok.no_padding()
        cases = {}
        inputs = CASES.copy()
        if model_id == "Xenova/bert-base-uncased":
            inputs.append(("pair_empty", SHORT, "", 4, "longest_first", True))
        for name, text, pair, max_length, strategy, add_special in inputs:
            full = tok.encode(text, pair, add_special_tokens=add_special)
            if max_length is None:
                # Exactly the untruncated length: the boundary must not cut.
                max_length = len(full.ids)
            tok.enable_truncation(max_length, strategy=strategy)
            capped = tok.encode(text, pair, add_special_tokens=add_special)
            tok.no_truncation()
            cases[name] = {
                "text": text,
                "text_pair": pair,
                "max_length": max_length,
                "truncation": strategy,
                "add_special_tokens": add_special,
                "ids": capped.ids,
            }
            if pair is not None and model_id in {"Xenova/bert-base-uncased", "Xenova/gpt2"}:
                cases[name]["type_ids"] = capped.type_ids
                cases[name]["untruncated"] = {"ids": full.ids, "type_ids": full.type_ids}
        fixtures[model_id] = cases

    payload = {"tokenizers_version": tokenizers.__version__, "models": fixtures}
    OUTPUT.write_text(json.dumps(payload, indent=1) + "\n")
    print(f"wrote {OUTPUT} ({sum(map(len, fixtures.values()))} cases)")


if __name__ == "__main__":
    main()
