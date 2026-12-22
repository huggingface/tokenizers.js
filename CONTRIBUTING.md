# Contributing to Tokenizers.js

## Start with an issue

If Tokenizers.js gets in the way of something you're building, we'd like to hear about it. A report we can reproduce is useful on its own. Search the [issues](https://github.com/huggingface/tokenizers.js/issues) and [pull requests](https://github.com/huggingface/tokenizers.js/pulls) first. If someone has reported the same problem, add any new evidence there. Otherwise, [open an issue](https://github.com/huggingface/tokenizers.js/issues/new/choose).

- **Bugs:** Tell us how you found the problem, what broke in your project, and any workaround. Include the package and runtime versions and a minimal example we can run. For a tokenization mismatch, share the Hub tokenizer ID and revision (or a minimal local tokenizer configuration), the exact input and options, and the expected and actual tokens, IDs, or decoded text. Compare against the latest stable release of [Hugging Face Tokenizers](https://github.com/huggingface/tokenizers), using Rust or its Python bindings. Include the exact version you tested. If a prerelease behaves differently, mention that separately.
- **Features and tokenizer support:** Describe what you're building, where the current behavior falls short, and what you do instead. For a tokenizer request, a Hub link and an example input are more useful than a guess about which component needs changing.

We generally close speculative findings from source scans that nobody has encountered in practice. Security vulnerabilities are an exception; report them privately.

## Open a pull request

A maintainer adds [`contributions-welcome`](https://github.com/huggingface/tokenizers.js/labels/contributions-welcome) when an issue is ready for an outside contribution. Only open a PR for a labeled issue. Check for an existing PR first; if nobody is working on it, there's no need to ask for assignment.

1. Link the issue in your PR description with a closing keyword, such as `Fixes #123`.
2. Keep the diff focused. We don't accept cosmetic-only PRs. Include a regression test for changed behavior; for tokenizer mismatches, use the reported input and assert the expected output.
3. From the repository root, run `pnpm install --frozen-lockfile`, then `pnpm format:check`, `pnpm lint`, `pnpm build`, `pnpm test:types`, and `pnpm test`, as CI does. Rebuild after source changes because the package tests use the generated bundles and TypeScript declarations.

AI-assisted contributions are welcome. Review the whole diff yourself and be ready to explain the change and discuss it in review.
