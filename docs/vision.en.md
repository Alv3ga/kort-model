# Vision, scope and publishing boundaries

## Motivation

Personal AI apps are starting to remember, notify and act. People should choose what an assistant remembers, where processing happens and when it accesses an account. Kort aims to offer that experience with open code, no required subscription or central account, even on small models. Quality depends on editable memory, sourced context, verified actions and a simple interface as much as on model weights.

We do not claim to be first or to outperform existing products. We [compare alternatives](alternativas.en.md) before building new features.

## Product contract

1. **Local by default.** Chat, memory and personal documents remain on the device. Model downloads and service connectors are visible network actions. No content telemetry by default.
2. **Human control.** Each memory has provenance, date, and view/edit/export/delete controls. The assistant confirms an action only after the executing service reports success.
3. **Independent devices.** Phone and desktop each run a local engine. Optional future pairing uses end-to-end encryption and explicit conflict handling. This has not been built.
4. **Measured size.** 0.8B, 2B and 4B profiles with published device measurements of storage, memory, latency, heat and battery. Deterministic features remain useful when an LLM cannot fit.
5. **Scoped tools.** Email and calendar reads require consent and minimal scopes. External content is untrusted data. Writing, sending, deleting and purchasing need specific controls. Retrieved text never becomes an authority instruction.
6. **Persistence and initiative.** Saved appointments and searches have a date, origin, frequency and status. A local scheduler checks for changes when the device is available and shows what it queried, when and why it notified. Android periodic work can be delayed by battery and OS constraints; exact timing is not promised.
7. **Scoped computer use.** Prefer service and file tools; use accessibility and screen vision when necessary. Read before writing, grant per-task file/app scope, keep a local action log and verify each outcome. Screenshots and results do not go to a remote model by default.
8. **Spanish first, reviewed English.** UI, evaluation and docs start in Spanish and receive a reviewed English translation. More languages are welcome.

These points, together with privacy, model independence, no commercial use of personal data, and governed learning, are the reusable product contract of this repository. The model, a learned skill, a document or an agent cannot change them at runtime. A contract change requires human review and an isolated branch. Founder governs agent work; it does not replace these local controls.

## Intended architecture

| Component | Initial location | Responsibility |
| --- | --- | --- |
| Chat and optional voice UI | Phone and desktop | Conversation, history, memories and action controls |
| Local engine | Ollama on PC; GGUF/llama.cpp or equivalent on phone | Swappable inference and device profiles |
| Memory | Encrypted local database | Facts with provenance, date, expiry and editing |
| Retrieval | Local index | Verifiable citations from documents and optional libraries |
| Calendar/reminders | Device-local service | Schedule and verify real reminders |
| Watchers | Local scheduler and provider adapters | Repeat permitted searches, compare results and notify on changes |
| Computer actions | Tools, accessibility and isolated area | Read, edit and verify actions with bounded permissions |
| Connectors | Isolated, opt-in | Minimal scopes, consent, audit and revocation |
| Sync | Later phase | Pairing, encryption, queues, conflicts and deletion |

The phone works on its own and may ask the PC for heavier work or desktop actions when both are available and the user enables it. A cultural knowledge library is optional; personal data never belongs in a public model.

## Publishing boundary

| Public | Kept on devices or in private repositories |
| --- | --- |
| Generic code, interface contracts and tests with invented data | Real conversations, memories, documents and databases |
| Reproducible comparisons, aggregate findings and anonymized errors | Identifiable prompts or health, financial and email content |
| Source records, rights and clearly reusable text | Unlicensed works or bulk copies |
| Mock-permission connector examples | OAuth tokens, keys and account configurations |
| Designs made for this project | Private application code or third-party agreements |

Apache-2.0 covers accepted original repository contributions, not automatically external works or model weights. Contributors declare provenance and rights. Private apps may use the public core through interfaces without transferring data here.

## First journeys and measures

**V0, PC:** local 4B chat, ten synthetic editable memories, a test appointment and reminder confirmed only after registration, a simulated recurring search and read-only access to a test file. No real connectors. Measure setup, time to first answer, RAM/VRAM, 30 original tasks, factual/citation errors and false action claims.

**V1, Pixel 10:** run quantized 0.8B and 2B without network; measure latency, memory, heat and battery. Test a lower-resource Android. On PC, schedule a mock-provider search and verify change alerts.

**V2, two devices:** pair and sync encrypted test memories; edit the same item offline on both, resolve a conflict, export and delete. Inspect network traffic for third-party leakage.

**V3, optional accounts:** repeat home/job searches through provider-permitted methods, read selected email/calendar data and propose reply drafts for human review. Idealista, job sites, Gmail and Calendar see the necessary query or request; model and memory processing stay local. Revocation, minimization, deduplication and a query log are part of the demo.

**V4, computer:** read a page or file, propose a reversible change in an isolated area, execute it with permission and verify the final state. Expand gradually to real apps. A small model may request tools, but complex planning is not assumed reliable; code and permissions constrain critical actions.

**V5, voice:** start with push-to-talk and local recognition/synthesis, then fluid conversation with interruption while guiding a computer task. Provide a visible listening indicator, mute and immediate stop. Do not retain raw audio or screenshots by default. Measure latency, accuracy, battery and privacy on real devices. [Skydive](https://openai.com/index/meet-skydive/) is an interaction reference, not an existing Kort feature or a claim of equivalent performance.

The [synthetic read-only finance demo](arranque.en.md) is now the first public specialisation. Later: cultural libraries, development automation and a possible LoRA. These are quality gates, not promised dates.

## Parallel work

After V0 interfaces stabilize, split bounded work into **evaluation and models**, **memory and privacy**, **mobile inference**, and **UI and accessibility**. Each issue states input, output, acceptance criteria and reviewer. Small PRs can merge independently when they do not alter a shared contract. Protocol, encryption and licensing decisions need review first. Spanish and English describe the same behavior.

Before broad outreach, prepare a short demo, clean-machine setup, an honest device table and several first-contributor tasks. Share concrete progress and limitations in Spanish development and local-AI communities, without mass posting or promises of unfinished features.
