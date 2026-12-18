# Kort v2.1 — cierre, cableado en vivo y pulido (PR apilado)

Fecha de referencia: 18 dic 2026. Rama objetivo: apilado sobre `cursor/kort-v2-1-rag-conectores-jobs-7eda` (PR #31).

## Verificado en CI / VM (Linux)

| Comando | Resultado |
|---------|-----------|
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **248 pass**, **1 skip** (DPAPI Windows heredado), **0 fail** |
| `node --test tests/kort-v2-*.test.mjs tests/kort-v2-1-*.test.mjs tests/personal-assistant/google-http-readonly.test.mjs` | **38 pass**, **0 fail** |
| `node scripts/harness.mjs --mock` | **7/7** casos OK |
| `node scripts/eval-provider-contract.mjs` | contrato OK (mock) |
| `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | OK (sin escritura) |

### Cambios cubiertos por tests nuevos o extendidos

- OAuth JSON unificado (`setup-personal-oauth.mjs` ↔ `google-token-client.mjs`) + E2E refresh mock.
- `humanAuthAt` obligatorio al reanudar jobs en `waiting_human`.
- Purga de reglas procedimentales (historial + recibos).
- Allowlist traversal multiplataforma (archivo real fuera de raíz, sin `/etc/passwd`).
- PDF `FlateDecode` con `node:zlib`, FTS con diacríticos, persistencia `rag_vectors`.
- Inglés (`en`) en catálogo, intenciones, `finance-brief` y patrones FR (`rappelle-toi`, `retiens`, `mémorise`).

## Simulado / mock en CI / VM

- Ollama real, embeddings en vivo y Gmail/Calendar HTTP contra Google (fixtures + `fetch` mock).
- Electron UI (bandeja, idioma en caliente, anti-doble-envío): cubierto por tests de shell/lib existentes; sin GUI headful en Linux CI.
- `KORT_MODEL_ROUTER=1`: lógica probada vía `model-router` / provider; probe `/api/tags` en CI usa fallback si no hay daemon.
- Avisos personales del bridge unificado: fixtures sintéticas por defecto.

## Verificación física pendiente (Acer Windows 11)

- Doble clic en `Kort-Desktop-0.1.1-portable-x64.exe` con conversación real `qwen3.5:4b`.
- Submenú **Idioma** (Español / English / Français / Nederlands) + persistencia `companion-settings.json`.
- Cambio de idioma en vivo en placeholder, tooltips, botón **Más** y turnos `/conversar` (memoria + reglas aprendidas).
- OAuth DPAPI real y `node:sqlite` FTS5 nativo (ya validados en Acer según contexto del PR; revalidar tras merge).
- Pulido UX: sin parpadeo ni doble envío bajo red lenta; margen del botón **→** con foco en el input.

## Portable `Kort-Desktop-0.1.1-portable-x64.exe` (VM Linux, 18 dic 2026)

- **Build:** `npm run build:win` en `apps/desktop-windows` generó el portable; el instalador NSIS falló después por **falta de Wine** (esperado en Linux).
- **Artefacto:** `dist/desktop-windows/Kort-Desktop-0.1.1-portable-x64.exe`
- **SHA-256 (portable generado en VM):** `08c1d106d9d86b117022689dede48d7b5a58d25809aa3ffb14c6fe6d5a38ff26`
- **`ELECTRON_RUN_AS_NODE=1`:** no ejecutable en Linux sobre el PE Windows; pendiente de revalidación en Acer (ya verificado en contexto PR #31 / build nativo Windows).

## Reglas inviolables (sin cambios)

- `sandbox: true`, `will-navigate` / `setWindowOpenHandler` bloqueados, `assertTrustedIpcSender`, `READ_ONLY_ALLOWLIST`, scopes `gmail.readonly` + `calendar.readonly`, `visualIdentityStatus: PENDING_HUMAN_APPROVAL`, loopback `127.0.0.1`, recibos SHA-256.
- Sin dependencias npm nuevas en el núcleo; solo APIs nativas de Node (`zlib`, `sqlite` experimental cuando existe).

## Fase 1 idiomas activos

`ACTIVE_LANGUAGES = ["es", "en", "fr", "nl"]`; `PLUGGABLE_LANGUAGES` sin cambio (`it`, `de`, `pt`). Paridad de catálogo verificada con `verifyCatalogIntegrity()` en CI.