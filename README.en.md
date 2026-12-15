# Kort · a local personal assistant for small models

[Español](README.md) · [Kickoff and specialisations](docs/arranque.en.md) · [Vision and boundaries](docs/vision.en.md) · [Related projects](docs/alternativas.en.md) · [Contributing](CONTRIBUTING.md) · [Community](docs/comunidad.en.md)

**A free, open personal assistant that remembers what you choose, helps with everyday tasks, and runs on a computer and phone without depending on an AI service.** Designed in Spanish, with an initial English translation awaiting human review.

**Status — 15 December 2026:** experimental. This repository contains a vision, evaluation criteria and tests. There is no finished app, encrypted sync or Kort-trained model yet. We do not advertise unbuilt features.

## Who it is for

We want someone with an ordinary phone and computer to talk to an assistant, inspect memories they control, receive reminders and work with their own documents. It should remain useful without an account or subscription. After model download, basic chat and local memory should work offline. Email, calendars and external search require a connection and specific permission.

**Target first experience:** “Remember that I prefer to train on Tuesdays; show me what you saved, correct it and remind me tomorrow.” The assistant must not claim it set a reminder until the local service confirms the action. The user can inspect, edit, export and delete memory.

**Later journeys:** remember an appointment; rerun an authorized home or job search and notify only on changes; propose an email reply for review; and operate the computer to open, read, edit and verify tasks through local tools. Searches and email require a connection to the relevant service. Computer actions will have per-task permissions, an action log and outcome checks.

## Small-model design

- **Computer:** initial candidate `qwen3.5:4b`, already installed on our test machine. We compare it with `gemma3:4b`; neither is a universal winner.
- **Phone:** quantized Qwen3.5 2B and 0.8B are candidates pending tests of latency, memory, heat and battery. Pixel 10 is the first test device, not the minimum requirement.
- **One product, different models:** the phone must work independently. If paired with a computer, it may delegate heavier tasks through an encrypted, user-enabled channel. The core is model-agnostic.
- **Knowledge and actions:** retrievable sources, editable memory and tools with explicit permissions are the first improvements. LoRA/QLoRA will be tested only if it beats a held-out baseline.

Accessibility also calls for a lighter mode and useful non-LLM functions on devices unable to load 2B. “For everyone” is a compatibility goal to measure, not a current guarantee.

## Public and private boundaries

Public: generic code, specifications, synthetic examples, original evaluation questions, aggregate results, documentation, rights-checked source records and mock-data adapters. The Hispanic and Latin American thought corpus, including European, Philippine and Equatorial Guinean connections, is an **optional library** examined critically with multiple perspectives, not a required political worldview.

Private: real chats, memory, Gmail, calendar, health, finances, family documents, credentials, identifiable telemetry, private repository code and unlicensed third-party works. Open code never implies open personal data. See [architecture and publishing rules](docs/vision.en.md).

## Reproducible first test

With [Ollama](https://ollama.com/) and Node.js 18+:

```bash
ollama pull qwen3.5:4b
node scripts/run_eval.mjs --model qwen3.5:4b
```

The runner only calls `127.0.0.1:11434`, writes to gitignored `runs/`, and uses [synthetic assistant questions](data/eval/asistente_v0.jsonl). Use the [scoring guide](docs/evaluacion.en.md). The separate cultural pilot is `data/eval/piloto_es.jsonl` and can be selected with `--input`. A tiny exploratory comparison appears in [related projects](docs/alternativas.md); full evaluation and real mobile tests remain to be done.

## Current pilot

The first public specialisation is a **read-only finance query** using invented figures and sources. See the [bounded kickoff plan and runnable demo](docs/arranque.en.md). In one local run, Qwen3.5 4B generated wrong figures; the prototype blocked the draft and kept the code-computed brief. No real-data integration exists.

## Verifiable milestones

1. **V0:** repeatable benchmark and local chat prototype with inspectable memory; no account access.
2. **V1:** local reminders and an Android app that works without the computer or network after model installation.
3. **V2:** optional encrypted pairing and sync, conflict handling and export/deletion.
4. **V3:** authorized recurring searches, least-privilege email and calendar connectors, reviewable reply drafts and change alerts.
5. **V4:** local computer control, starting with reading and reversible changes in a test area, then scoped real-app tasks with verified outcomes and permission.
6. **V5:** natural voice with local speech recognition and synthesis, interruption, a visible listening indicator and immediate stop; measure latency and battery on PC and phone.
7. **Later:** optional libraries, private integration with personal apps and an adapter only if it beats the baseline.

Progress means a reproducible demo on real devices, not a list of promised features. Browse [related projects](docs/alternativas.md) and [open tasks](https://github.com/Alv3ga/kort-model/issues). Original code and docs: [Apache-2.0](LICENSE); external weights and content retain their own licenses.
