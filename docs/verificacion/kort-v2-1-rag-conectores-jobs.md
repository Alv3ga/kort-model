# KORT V2.1 — RAG híbrido, conectores Gmail/Calendar readonly y `kort_jobs`

Encargo apilado sobre el núcleo V2.0 (`cursor/kort-v2-nucleo-cognitivo-multilingue-236c`). Sin credenciales personales, sin secretos en repo, fixtures sintéticos por defecto en CI.

## 1. Verificado en CI / VM (comandos y resultados)

Entorno de esta verificación: **Node v22.24.0** en la VM del agente (`node:sqlite` disponible con aviso experimental). GitHub Actions usa **Node 20** (`.github/workflows/synthetic.yml`); si `node:sqlite` no está disponible, el motor usa **fallback JSON + BM25 en memoria** sin romper la suite.

| Comando | Resultado |
|---------|-----------|
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **240 pass**, 1 skip (heredado), **0 fail** |
| `node --test tests/kort-v2-1-rag.test.mjs tests/kort-v2-1-jobs-attention.test.mjs tests/personal-assistant/google-http-readonly.test.mjs` | **18 pass**, **0 fail** |
| `node scripts/harness.mjs` | `casos: 7`, `fallos: 0` |
| `node scripts/eval-provider-contract.mjs` | fases determinista + DEV, **fallos: 0** |
| `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | `mode: mock`, modelos evaluados OK |

### Módulos nuevos (rutas)

- RAG: `src/rag/` (`local-rag.mjs`, `fts-index.mjs`, `path-security.mjs`, `text-extract.mjs`, `embeddings-ollama.mjs`)
- SQLite opcional: `src/storage/sqlite-backend.mjs`
- OAuth HTTP: `src/personal-assistant/oauth/google-token-client.mjs`
- Gmail/Calendar readonly: `src/personal-assistant/adapters/gmail/gmail-http-readonly.mjs`, `.../calendar/calendar-http-readonly.mjs`
- Presupuesto de atención: `src/personal-assistant/proactivity/attention-budget.mjs` (integrado en `engine.mjs`)
- Jobs persistentes: `src/jobs/kort-jobs.mjs`

### Invariantes preservados (sin relajar)

`READ_ONLY_ALLOWLIST`, `wrapUntrustedData`, recibos SHA-256, loopback estricto `127.0.0.1` para embeddings Ollama, scopes mínimos `gmail.readonly` + `calendar.readonly`, fixtures por defecto en `createPersonalAssistant` / adaptadores.

## 2. Simulado / mock en repo y CI

| Componente | Qué se simula |
|------------|----------------|
| Embeddings Ollama | `fetch` inyectado en tests (`tests/kort-v2-1-rag.test.mjs`); degradación real a BM25 si no hay servidor en `127.0.0.1:11434` |
| Gmail / Calendar HTTP | `fetch` mock loopback en `tests/personal-assistant/google-http-readonly.test.mjs`; asistente por defecto sigue en **fixtures JSON** |
| Almacén DPAPI | `createWindowsDpapiCredentialStore({ injectProtector, forcePlatform: 'win32' })` en Linux/CI; credenciales de prueba en `createInMemoryCredentialStore` |
| `kort_jobs` en Node 20 sin `node:sqlite` | Persistencia **JSON** en la misma ruta de datos (semántica de tests: recuperación tras “reinicio” del engine) |

## 3. Requiere prueba física en Acer Windows 11

1. **DPAPI real** (`createWindowsDpapiCredentialStore` sin `injectProtector`) con tokens OAuth Google cifrados en `%USERPROFILE%\.kort-local\credential-vault\`.
2. **OAuth readonly real** contra Google (`gmail.readonly`, `calendar.readonly`) — flujo humano con `scripts/setup-personal-oauth.mjs` y `createGmailAdapterFromConfig({ mode: 'live' })` / `createCalendarAdapterFromConfig({ mode: 'live' })`.
3. **Ollama embeddings** en GPU/local con `nomic-embed-text` (u otro modelo de embeddings) en `http://127.0.0.1:11434` y consultas cross-lingual es ↔ fr/nl sobre documentos reales.
4. **Ingesta RAG** de carpetas locales autorizadas (`.txt`, `.md`, `.pdf` reales) con allowlist explícita y comprobación de aislamiento entre los 7 dominios (`personal`, `kortia`, `founder`, `dev`, `sport`, `learning`, `workspace`).
5. **Jobs largos** con SQLite en disco (`kort-jobs.sqlite`) reiniciando el proceso desktop/servicio y confirmando checkpoints idempotentes y parada en `waiting_human` ante acciones fuera de allowlist.