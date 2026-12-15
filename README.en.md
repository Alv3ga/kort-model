# Kort Model

[Español](README.md) · [Contributing](CONTRIBUTING.md) · [Evaluation](docs/evaluacion.md)

**An open experiment to improve a local Spanish-language assistant with sources, tests and, only if it yields a measurable gain, adaptation of a small model.**

Kort is the conversational assistant we aim to build. This repository covers its **language, verifiable knowledge and evaluation**. It does not contain the private Kortia/WealthOS or Founder applications, or grant access to their data. Status: **experimental start**. No custom-trained model or measured results have been published yet.

## First goal

Answer clearly in Spanish, separate facts from interpretations, cite only available sources and acknowledge uncertainty. The initial collection will pay particular attention to Hispanic and Latin American legal, philosophical, scientific and cultural traditions in dialogue with Europe and historically connected places including the Philippines and Equatorial Guinea. We welcome work on achievements, conflicts, limits and affected voices; this is not a political allegiance test.

Changing facts and long texts belong in a searchable, referenced corpus. LoRA/QLoRA adaptation may follow if it improves style, method and use of sources over the baseline. We are not training a model from scratch.

## Local V0 test

The provisional baseline is [Qwen3 4B Instruct 2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507), available in Ollama as `qwen3:4b-instruct`.

1. Install [Ollama](https://ollama.com/) and Python 3.10+.
2. Run `ollama pull qwen3:4b-instruct`.
3. From the repository root, run `python scripts/run_eval.py --model qwen3:4b-instruct`.
4. Inspect the JSON in `runs/` and score it manually using [the rubric](docs/evaluacion.md). Results stay on your machine.

The script only calls `127.0.0.1:11434`; it does not install packages, download models or send prompts to an external service. The [pilot set](data/eval/piloto_es.jsonl) contains original questions, not canonical answers. **The test has not yet been run on the Acer laptop.**

## How to help

Submit original evaluation questions, source records with rights and limitations, reviewed translations, language corrections or small reproducible code changes. Read [CONTRIBUTING.md](CONTRIBUTING.md) first. Do not upload complete third-party works, model weights, private chat histories, health or financial data, credentials, or content from the private applications.

Original repository code and documentation are under [Apache-2.0](LICENSE). Third-party works retain their own licenses and require individual review.

## Milestones

1. Run the local pilot and publish aggregate results without personal conversations.
2. Expand to 30–50 human-reviewed cases with separate development and test sets.
3. Record reusable primary sources and build local retrieval with citations.
4. Compare baseline and retrieved-source performance, then consider a small LoRA.
5. Connect this component to Kortia through a local interface with separate permissions.

Evidence-based disagreement and different perspectives are welcome. Historical claims should be open to examination through sources.
