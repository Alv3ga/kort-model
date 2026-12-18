# Kort · a local personal assistant for small models

[Español](README.md) · [Kickoff and specialisations](docs/arranque.en.md) · [Vision and boundaries](docs/vision.en.md) · [Related projects](docs/alternativas.en.md) · [Contributing](CONTRIBUTING.md) · [Community](docs/comunidad.en.md)

**A free, open personal assistant that remembers what you choose, helps with everyday tasks, and runs on a computer and phone without depending on an AI service.** Designed in Spanish, with an initial English translation awaiting human review.

**Status — 17 December 2026:** experimental. A local conversation prototype stores memory in the user profile and can read the local Founder observer. There is still no finished app, encrypted sync or Kort-trained model.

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

The runner only calls `127.0.0.1:11434`, writes to gitignored `runs/`, and uses [synthetic assistant questions](data/eval/asistente_v0.jsonl). Use the [scoring guide](docs/evaluacion.en.md). The separate cultural pilot is `data/eval/piloto_es.jsonl` and can be selected with `--input`. A tiny exploratory comparison appears in [related projects](docs/alternativas.md); full evaluation and real mobile tests remain to be done. `run_eval.mjs` measures the model without the prototype memory.

## Local conversation

```bash
node --test tests/memory-store.test.mjs tests/founder-status.test.mjs tests/conversation.test.mjs tests/ollama-client.test.mjs
node scripts/kort.mjs --say "recuerda que prefiero entrenar los martes"
node scripts/kort.mjs --say "enséñame lo que has guardado"
node scripts/kort.mjs --say "estado de Founder"
node scripts/kort.mjs
node scripts/kort.mjs --serve
```

Memory and the session stay in the user profile (`.kort-local`), outside the repository. The public contract is `data/contracts/memoria-v0.json`: id, origin, date, value, status and version, plus a receipt that is `solicitada`, `confirmada` or `fallida`. Saves, corrections and deletions are confirmed only after they are written. A reminder or email without a tool stays failed. Deletion is logical: the memory leaves the active list, while the history and receipts keep the value. On Windows, a new profile encrypts those JSON files with AES-256-GCM and keeps the key outside the file, wrapped by the system store. An existing plaintext profile is not converted, migrated or deleted. If there is no secure store, a new profile is not created in plaintext. Deletion remains logical. Do not store real data: deletion does not remove history. A pending decision shows the observed time and does not execute anything. Asking for a draft leaves a failed receipt that cannot be confirmed and does not start Founder. That draft is a local contract, not a dispatch to the Director. A second process cannot write the same profile: if the process holding the lock is gone, the next start recovers it and keeps the receipts. `--serve` listens only on `127.0.0.1:8794`, creates a local credential that is neither printed nor published, and requires that credential, the loopback host and `Content-Type: application/json` to converse or export. It does not open a second panel or accept another origin. When Ollama answers on `127.0.0.1:11434`, the model only drafts text. Founder status receives the reading from the existing client and does not copy the file. If that reading does not arrive, it uses `--founder-observer`, `KORT_OBSERVER` or the default local path, read-only. It does not call GitHub. If the file is missing, Kort says the local observer is not there. If it cannot be read, Kort says so. If the observation is older than two hours, Kort says the register is stale. A register entry does not mean the computer is on or a process is running. `--sintetico` requires a `--home` other than the private profile and does not use the system key. `--sample` uses `data/demo/founder-status.json`. To use it, open the existing desktop access and leave its console: closing only the browser does not stop the service; closing that console does. Do not close unrelated programs.

This prototype keeps the local-lab contract: loopback only, model text as a draft, deterministic control of memory and authorization, and abstention when evidence is missing. It does not copy private data or enable the benchmark thermal cutoff.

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
