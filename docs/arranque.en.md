# Starting Kort · specialisations and value test

[Español](arranque.md) · 15 December 2026

## Product decision

Kort will have a **small local core** for conversation, inspectable memory, retrieval, permissions and verified action receipts, plus **task-specific capabilities**. A capability defines an input contract, allowed tools and tests; it does not require training a separate model. The first use case is explaining data from a private financial application without replacing its calculation engines.

| Track | First verifiable result | Priority |
| --- | --- | --- |
| Finance | A net-worth brief with code-computed amounts, provenance and a reviewable local explanation | Now |
| Personal | Time-aware preferences, appointments and scheduled checks with execution status | After the first finance pilot |
| Desktop | Read, propose, authorise, execute and verify bounded changes | After core and permissions measurements |
| Voice and mobile | Interfaces over the same capabilities; on-device inference where feasible | Parallel research, later product |

Integration with a real financial application belongs in its private repository. This public repo contains generic contracts, invented data and shareable evaluations. Deterministic tax and finance engines remain authoritative for figures, rules and business decisions.

## Runnable first slice

```bash
node --test tests/finance-brief.test.mjs
node scripts/demo-finance.mjs
node scripts/demo-finance.mjs --model qwen3.5:4b
```

The demo uses only `data/demo/finance-synthetic.json`. It computes integer cents and shows each amount's source. The optional model calls local Ollama at `127.0.0.1`; its text is a draft. A conservative gate hides drafts with figures absent from the verified brief. **This gate does not validate causality, natural language, OS privacy or every number format. It is not a basis for real financial data or advice.**

The local conversation (`scripts/kort.mjs`) stores memory with a receipt, answers this demo's finance brief from code, and reads the local Founder history without writing to it. The path is `--founder-observer` or `KORT_OBSERVER`; otherwise the default local path is used. The file is validated, opened read-only and never copied. If it is missing, Kort says the local observer is not there. If it cannot be read, Kort says so. If the observation is older than two hours, Kort says the register is stale. None of these readings claims a process is running or consults GitHub.

Deletion is logical. On Windows a new profile encrypts the JSON and wraps the key with the system store. If that store or the key is unavailable, a new profile is not created in plaintext. An existing profile is not converted, migrated or deleted. `--sintetico` requires a `--home` other than the private profile, uses a test key and does not touch the system key. Conversation requires a credential that stays in the profile. It does not create reminders or connect accounts. Do not use real data: history keeps the values.

From the existing desktop access, open Kort and leave its console. Closing only the browser does not stop the service. Closing that console does. Do not close unrelated programs.

The existing desktop client is the reader of the observer. It delivers that reading to the conversation service over loopback, without copying the file or opening another store. If that delivery does not arrive, the service tries the explicit path. If it cannot see that either, it says the local observer is not there.

Memory and the session do not store the model name. Changing `--model` does not rewrite them. After reopening, the next turn sees the previous ones. `scripts/harness.mjs` scores those contracts without a model; Qwen is used only when asked separately. A local application integrates through `data/contracts/aplicacion-local-v0.json`: it supplies read-only facts and does not create another memory. The fictional finance brief is the first case.

A draft prepared in conversation is a local contract, not a dispatch. The receipt stays `proponer` and `fallida`, and it cannot become `confirmada`. A future integration with the existing Director could read that contract only after separate authorization and governed-execution evidence. This version does not send the draft, open a job or add another orchestrator.

In one local development run, `qwen3.5:4b` divided several amounts by ten; the gate blocked the draft. This is an observation, not a model benchmark.

## Work method and investment cap

The public repository hosts the core and examples; the host application and its data stay private. Use one issue per outcome, small branches/PRs, reproducible tests and a short weekly review. Do not start new tracks before a useful demo exists.

**Initial experiment: two effective working weeks, about 12–20 hours total.**

1. Finalise the read-only query contract and synthetic tests, including wrong amounts, contradictions, missing data, deletion and abstention.
2. Add a private read-only adapter in the host app that supplies a minimal sourced brief; copy no real data into the public repo.
3. Measure on the test PC: numeric accuracy, abstention, critical errors, RAM/VRAM, latency and unexpected network calls.
4. Continue only if one concrete finance query is repeatedly useful without invented figures; adjust or stop if it merely generates polished text at high maintenance cost.

Pilot acceptance targets: correct deterministic calculations and provenance; **zero invented figures shown** on a reserved test set; explicit missing-data behaviour; no external AI service. These are targets, not achieved results. Model prose needs separate review, and real data requires additional local security review.

Replacing general paid coding, research or computer-control subscriptions is outside this pilot. A 4B model may help with bounded tasks; parity with commercial agents is unproven.

## Development tools

- **Acer terminal + Git + Node + Ollama:** primary editing, tests and local inference measurements.
- **Antigravity CLI:** optional coding assistant in the same Git checkout; inspect diffs and run tests before accepting changes. It is not Kort's private runtime.
- **Google Colab:** only for reproducible evaluations or tuning needing extra GPU, with synthetic or properly licensed data. Its hosted sessions and hardware availability vary.
- **Self-hosted n8n:** optional adapter to experiment with schedules, Ollama and approvals. Kort keeps its own scheduler, especially for mobile. Do not make n8n a dependency of the freely distributable product: its [Community licence](https://support.n8n.io/article/can-i-use-your-license-for-my-use-case) limits customer-configurable workflows in products. Review saved execution data before using personal accounts.

This environment has `agy` and Node installed; terminal Git access to GitHub is blocked by this session's network. Repository writes use the GitHub connector. That does not change the normal local-terminal workflow on the Acer.
