# Kort Unified V5 — matriz de capacidades

Candidata única sobre `cursor/kort-desktop-motion-v3-b77e` (`a8bff76d7348ec9eb4b2fa272262e2a9a3b30fc3`) más Misión 02 e Inteligencia Personal V4 (`02dc5c88..2fa822b5`).

PR revisable contra `cursor/kort-unificada-p52-p53-33b4`. **No fusionar a `main`.**
Identidad visual: `PENDING_HUMAN_APPROVAL`. Los 19 PNG/ICO originales no se modifican.

Evidencia V5 (`6ae2941`): **(1) CI/VM** · **(2) Simulado** · **(3) Físico Acer 574/574 PASS**.
Evidencia Ola 1 / V5.1: **(1) CI/VM** · **(2) Simulado** · **(3) Físico en Acer pendiente**.
Evidencia Ola 2 / Kort Knowledge: **(1) CI/VM** · **(2) Simulado** · **(3) Físico en Acer pendiente**.
Evidencia Ola 3 / Intelligence Lab Fase 3 + 8 flujos: **(1) CI/VM** · **(2) Simulado** · **(3) Físico en Acer pendiente**.

## Matriz

| Capacidad | Implementación (archivo) | Procedencia Git (SHA/rama) | Prueba de aceptación | Estado |
|---|---|---|---|---|
| Base Desktop Motion V3, STOP, SSE 15 s, multi-monitor, privacidad journal | `apps/desktop-windows/**`, `src/local-server.mjs`, `src/privacy/journal.mjs` | PR #55 `a8bff76` / `cursor/kort-desktop-motion-v3-b77e` | `tests/kort-v3-*.test.mjs`, `tests/kort-motion-stop-guards.test.mjs`, `tests/privacy-journal-retention.test.mjs` | CI/VM + Simulado + físico Acer V5 |
| Misión 01 Founder/FOL/Kortia (solo lectura / preview) | `src/mission/**` | `02dc5c88` ancestro común | `tests/kort-mission-chat-desktop.test.mjs`, `tests/kort-wealthos-loopback-contract.test.mjs` | CI/VM + Simulado + físico Acer V5 |
| OAuth PKCE loopback Gmail/Calendar readonly | `src/personal-assistant/oauth/loopback-connect.mjs`, `scripts/setup-personal-oauth.mjs` | `5a5d2b5`, `0f49ca05` | `tests/kort-mission-02-gmail-calendar.test.mjs` | CI/VM + Simulado + físico Acer V5 |
| Live briefing local, anti-inyección, sin cuentas reales en UI | `src/personal-assistant/live-briefing.mjs` | `5a5d2b5` | M2.4 / M2.5 | CI/VM + Simulado |
| Weather adapter fail-closed | `src/personal-assistant/adapters/weather/weather-adapter.mjs` | `2fa822b5` | `tests/kort-v4-personal-intelligence.test.mjs` | CI/VM + Simulado |
| Kort Events persistentes y deduplicados | `src/personal-assistant/events/event-store.mjs` | `2fa822b5` + V5 P0 | V4 reboot + `tests/kort-v5-personal-events-privacy.test.mjs` | CI/VM + Simulado |
| Inteligencia personal Calendar+Gmail+clima+memoria | `src/personal-assistant/personal-intelligence.mjs` | `2fa822b5` | V4 §13/§14 | CI/VM + Simulado |
| P0 `realSignal` / procedencia | `src/kort-runtime-actions.mjs`, `src/kort-identity/signal-provenance.mjs` | V5 | `tests/kort-v5-p0-realsignal.test.mjs` | CI/VM + Simulado |
| Cifrado y purga en cascada de `personal-events.json` | `event-store.mjs`, `src/privacy/surfaces.mjs`, `src/conversation.mjs` | V5 | `tests/kort-v5-personal-events-privacy.test.mjs` | CI/VM + Simulado |
| Pantalla Conectores Personales | `apps/desktop-windows/renderer/expanded.*`, `connectors-status.mjs` | V5 | `tests/kort-v5-connectors-events.test.mjs` | CI/VM + Simulado + físico Acer V5 |
| Decisiones de usuario sobre acontecimientos | `GET/POST /eventos-personales*` | V5 | `tests/kort-v5-connectors-events.test.mjs` | CI/VM + Simulado + físico Acer V5 |
| Independencia de modelo | `src/llm/local-model-router.mjs` | base unificada | `tests/kort-v5-model-continuity.test.mjs` | CI/VM + Simulado |
| Contratos Kortia / Founder intactos | `src/mission/kortia-finance-bridge.mjs`, `director-bridge.mjs` | M01 + PR #55 | tests Kortia/Founder existentes | CI/VM + Simulado |
| RAG FTS5 fallback OR | `src/rag/fts-index.mjs` | Lab V5 `6d35552c` | `tests/kort-unified-v5-1.test.mjs` | CI/VM + Simulado |
| Intelligence Lab V5 Fase 1+2 | `src/intelligence/**`, `lab/intelligence-v5/**` | `eabf075d` + `6d35552c` | `tests/kort-intelligence-lab-v5.test.mjs`, `tests/kort-intelligence-lab-fase2.test.mjs` | CI/VM + Simulado |
| Seguimientos persistentes V5.1 | `src/personal-assistant/followups/followup-engine.mjs` | V5.1 | `tests/kort-unified-v5-1.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Observador SME Fund 2027 | `src/personal-assistant/adapters/sme-fund/sme-fund-observer.mjs` | V5.1 | `tests/kort-unified-v5-1.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Limpieza UX de etiquetas humanas | `apps/desktop-windows/renderer/expanded.js`, `app.js` | V5.1 | `tests/kort-unified-v5-1.test.mjs`, `apps/desktop-windows/renderer/kort-motion.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Kort Knowledge: biblioteca, FTS5, cifrado, revocación y paquetes | `src/rag/knowledge-library.mjs`, `src/rag/local-rag.mjs`, `expanded.js` | Ola 2 | `tests/kort-knowledge-ola2.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Intelligence Lab V5 Fase 3: documental, coordinador, skills 40/40, `gemma3:4b` OCR | `src/intelligence/document-intelligence.mjs`, `ai-coordinator.mjs`, `skill-library.mjs`, `model-registry.mjs`, `subscription-optimizer.mjs` | `35ff4cad` | `tests/kort-fase3-applied-and-knowledge.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Espacio de Kort: 8 flujos (autorizar, citas, proyecto, Founder, delegación, seguimientos, revocar) | `src/local-server.mjs`, `apps/desktop-windows/**` | Ola 3 | `tests/kort-fase3-espacio-flujos.test.mjs` | CI/VM + Simulado; físico Acer pendiente |
| Conectores: `implementationStatus` + `liveVerificationStatus` | `src/personal-assistant/connectors-status.mjs`, `expanded.js` | Ola 3 | `tests/kort-fase3-espacio-flujos.test.mjs`, `tests/kort-v5-connectors-events.test.mjs` | CI/VM + Simulado; físico Acer pendiente |

## Qué cancela STOP (Sección 13)

STOP / silencio / doble Escape cancelan de inmediato:

- Cola de `/conversar` (STOP no espera; un turno tardío no reanima; `409 STOP_ACTIVE`).
- Voz local, PTT, TTS y barge-in.
- Overlay de guía UIA y permiso pendiente.
- Animación de estado hacia `silencio`.

Requieren mecanismo adicional de cancelación segura (STOP no los borra por sí solo):

- Trabajos persistentes `kort_jobs` (`queued` / `running` / `waiting_human`): hay que pausar o marcar el trabajo; STOP no reescribe el ledger.
- Misiones Founder/FOL ya lanzadas: usar `POST /misiones/cancelar` o la frase de cancelación; Founder sigue en solo lectura desde Kort.
- Conexión OAuth loopback en curso: cerrar el servidor loopback / revocar en Conectores.
- Purga de privacidad interrumpida: el diario `privacy-purge.journal` conserva el checkpoint (`5ab30259` / `8087b88`).
- Sincronización de dispositivos y RAG en vuelo: no hay rollback automático de índices; reintentar o purgar superficie.

## Rollback limpio (Sección 21)

1. No fusionar esta candidata a `main`.
2. Para volver a Desktop Motion V3: checkout `cursor/kort-desktop-motion-v3-b77e` en `a8bff76d7348ec9eb4b2fa272262e2a9a3b30fc3`.
3. Para volver a la unificada P52/P53: checkout `cursor/kort-unificada-p52-p53-33b4` en `78628ccc8962596821f0c977d5e183bd56aacb93`.
4. Perfil sintético: borrar solo el `--home` sintético. No tocar `~/.kort-local` ni DPAPI privado.
5. Si hay `personal-events.json` de esta candidata, la purga total de privacidad lo vacía; un checkout anterior ignora el archivo cifrado.
6. Revocar conectores desde el espacio ampliado o borrando la bóveda `credential-vault` del home sintético.

## Limitaciones verificadas

- V5 `6ae2941` quedó validado físicamente en el Acer Windows 11 (574/574 PASS). Esta VM no ejecuta la prueba física de Ola 1 / V5.1.
- No se conectan cuentas Google reales.
- Meteorología en vivo queda `no_disponible` sin proveedor local.
- `application_purge` no afirma destrucción forense.
- Identidad visual sigue `PENDING_HUMAN_APPROVAL`.
- Node CI objetivo: 20. `Promise.withResolvers` no se usa.
