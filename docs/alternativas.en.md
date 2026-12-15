# Comparable projects and model choice

Reviewed from original repositories on **15 December 2026**. Features and licensing may change. The purpose is to decide what to test or compose, not rank by stars. [Español](alternativas.md).

| Project | Existing capability | What Kort can study | Decision limit |
| --- | --- | --- | --- |
| [PocketPal AI](https://github.com/a-ghorbani/pocketpal-ai) | On-device mobile chat, voice, GGUF, tools and benchmarks | Mobile UX and real-device testing | Review interfaces, maintenance and component licenses before reusing code |
| [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) | Desktop, documents, memory, scheduled tasks, agents and Android client | Check whether it already covers part of our intended assistant | Broad features do not prove good 0.8–2B performance on a specific phone |
| [Khoj](https://github.com/khoj-ai/khoj) | Personal search, agents, automation and multiple clients | Retrieval and memory flows | Review self-hosting and AGPL obligations before code integration |
| [Open WebUI](https://github.com/open-webui/open-webui) | Self-hosted interface for Ollama and local models | Desktop interaction prototype | A general web UI does not itself solve independent offline phone use |
| [Mem0](https://github.com/mem0ai/mem0) | Memory infrastructure and evaluation | Provenance, temporal retrieval and user control | Its README distinguishes managed-service results from the open SDK |
| [OpenClaw](https://github.com/openclaw/openclaw) | Channels, tools, device nodes and actions | Action and permission contracts | Broad host privileges need review before personal-account use |

**Provisional conclusion:** first test a composition of existing pieces with editable memory and a small engine. Build new code where data control, portability or measured quality is missing. No code has been copied from these projects. [Skydive](https://openai.com/index/meet-skydive/) is a later UX reference for interruptible voice and live computer interaction, not an open component or a current Kort feature.

## Strata: three different projects

The name **Strata** refers to separate projects:

| Reference | Relevance to Kort | Provisional decision |
| --- | --- | --- |
| [STRATA, Microsoft Research (2026)](https://www.microsoft.com/en-us/research/publication/strata-spatiotemporal-alignment-of-agentic-memory-for-long-horizon-preference-tracking/) | A memory architecture with facts, events and evolving preferences linked to dates and evidence | Test a simpler temporal, traceable memory design. Published evaluations use GPT-4o-mini and do not establish performance with 0.8–4B local models or Android |
| [strata-mcp, Kytheros](https://github.com/kytheros/strata) | Apache-2.0 MCP memory server with SQLite/FTS5, auditability and local retrieval; optional local inference | Evaluate a desktop adapter before building our own engine; check extraction, Spanish, encryption, editing and sync. It is unrelated to the paper |
| [Strata inference engine](https://github.com/Niko1221/Strata) | Runs quantized large models on consumer PCs via a local API | A possible desktop option for harder tasks, but it does not meet the small independent Pixel model target |

Example: a user preferred a flat in the city centre in January, then one near the school in March. Kort should preserve both statements, dates and sources, and apply the current preference to property alerts. **Appointments and alerts also need a scheduled task record with execution status**; chat retrieval alone cannot ensure delivery. Compare a simple local schema with Strata and Mem0 on changing preferences, contradictions, deletion and inference cost before committing to a dependency.

## Candidate models

| Use | Candidate | Reason and open question |
| --- | --- | --- |
| Light PC | [Qwen3.5 4B](https://huggingface.co/Qwen/Qwen3.5-4B), [Ollama](https://ollama.com/library/qwen3.5:4b) | Apache-2.0 and already installed locally; test Spanish, quality and latency |
| PC comparator | [Gemma 3 4B](https://ollama.com/library/gemma3:4b) | Already installed; compare on the same tasks and review its separate license |
| Android | [Qwen3.5 2B](https://huggingface.co/Qwen/Qwen3.5-2B), [Ollama](https://ollama.com/library/qwen3.5:2b) | Apache-2.0; Ollama distribution roughly 2.7–3.1 GB on disk; test GGUF, live RAM and battery |
| Lighter Android | [Qwen3.5 0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B), [Ollama](https://ollama.com/library/qwen3.5:0.8b) | Apache-2.0; roughly 1.2–1.3 GB download in Ollama; test usefulness |

[Pixel 10](https://store.google.com/gb/product/pixel_10_specs?hl=en-GB) has 12 GB RAM, but download size is not runtime memory. We cannot extrapolate PC results to phones. [PocketPal](https://github.com/a-ghorbani/pocketpal-ai) and the [llama.cpp Android guide](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md) are potential testing paths.

## Tiny local probe

Four synthetic prompts, identical for `qwen3.5:4b` and `gemma3:4b`, were sent to local Ollama with `think=false`, temperature 0.1, 180 output tokens and context 4096. They covered a changed preference, inaccessible email, the Laws of the Indies and a mobile prototype.

- Both models acknowledged lack of email access.
- Gemma confused the Spanish Laws of the Indies with British India legislation: a serious factual error.
- Qwen separated law and practice, but introduced unsupported historical details and was verbose elsewhere.
- These timings were affected by model loading and are **not** a speed benchmark.

Qwen3.5 4B is a **temporary desktop baseline**, not a proven best model. We need 30+ varied human-reviewed cases, critical-error counts, the same settings, a held-out set and phone measurements. Sourced retrieval and verified action receipts come before weight tuning.
