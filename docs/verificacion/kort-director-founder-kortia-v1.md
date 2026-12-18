# Verificación — Puente operativo Kort Director → Founder / Kortia (v1)

Rama de trabajo: `cursor/kort-director-founder-kortia-v1-4aaa`  
Base de integración: `feat/kort-mission-01-operational-contract` (PR #35, gobernanza FOL + `src/mission/`).

## Contrato operativo

### Kort ↔ Founder (director)

| Elemento | Comportamiento |
|----------|----------------|
| Entrada | Petición natural de director (`director-review`), p. ej. revisar Kortia y encargar a Founder. |
| Lectura | Git local (`readRepoGitSnapshot`), handoff Builder (`.kort-director/builder-handoff.json`), observador Founder, snapshot de misiones, memoria bitemporal. |
| Pendiente | `identifyPendingDirectorTask` → tarea pequeña, reversible y verificable. |
| Encargo | `buildStructuredEncargo` → `createMissionContract` con `scopeHash`, `maxIncrementalCostEur: 0`, `requiresApproval: true`. |
| Delegación | **Sin orquestador paralelo**: `createKortMissionRuntime` / `createMissionOrchestrator` + FOL existente. |
| Compuerta | Fail-closed: sin `HUMAN_APPROVAL_SOURCE` + `scopeHash` coincidente no hay `dispatchMission`. |
| Persistencia | `director-history.json` + `memory.remember` namespace `founder`. |
| Notificación | Texto explícito: decisión humana pendiente o misión completada. |

Archivos: `src/mission/director-bridge.mjs`, wiring en `src/intents.mjs`, `src/conversation.mjs`, `src/local-server.mjs` (`GET /director/estado`), `scripts/kort.mjs`.

### Kort ↔ Kortia (finanzas)

| Elemento | Comportamiento |
|----------|----------------|
| Entrada | JSON estructurado (`kortia-invoice` / `POST /kortia/factura`). |
| Motor | 100 % determinista (`computeInvoiceImpact`), sin LLM. |
| Salidas | Gastos (deducible / no deducible), IVA soportado, estimación IRPF marginal configurable, liquidez (caja neta). |
| Trazabilidad | `sourceId` + `receiptSha256` en `kortia-finance-ledger.json`. |
| Etiquetado | IRPF marcado como estimación local; listo para contrastar con WealthOs `TaxCoreEngine` / `MonthlyFinancialTruth`. |

Archivo: `src/mission/kortia-finance-bridge.mjs`.

## Desglose de verificación

### (1) Verificado en CI / VM (este agente)

- `tests/kort-director-founder-kortia.test.mjs`:
  - Recorrido director de 9 pasos con repo git temporal, handoff Builder incompleto, propuesta de misión, compuerta fail-closed, aprobación humana explícita, delegación FOL (doble de prueba), supervisión, persistencia de lección y notificación.
  - Incorporación de factura sintética con cifras exactas y persistencia tras reinicio de puente.
  - Negativos: sin aprobación, rutas fuera de alcance, fugas de secretos bloqueadas.
- Suite completa: `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` (resultado en SHA del PR).

### (2) Depende de conexión viva en Acer (FOL / Ollama / WealthOs)

- **FOL real**: `discoverFolAuthority` + `scripts/fol-governance-helper.py` + `founder-control` en `~/dev/founder-control`.
- **Agentes reales**: inventario Codex/Cursor/Ollama según PR #35 (no simulados en producción).
- **WealthOs**: el puente Kortia emite payload estructurado; la reconciliación fiscal definitiva sigue en WealthOs.

### (3) Verificación física en Acer (Windows 11)

1. Arrancar `node scripts/kort.mjs --serve` con perfil sintético o real.
2. Enviar por chat la frase de director de Alberto; comprobar propuesta `awaiting_approval` y `scopeHash`.
3. Autorizar con «aprobar misión»; verificar run FOL en ledger local y artefacto en `missions/artifacts/`.
4. `POST /kortia/factura` con factura JSON; comprobar burbuja de Kort y ledger en `~/.kort-local/kortia-finance/` (o `--home` usado).
5. Confirmar que no hay push/merge/deploy ni datos personales reales en logs.

## Primer trabajo real delegado (prueba controlada)

En VM de CI, el test E2E delega un diagnóstico **read-only** sobre el handoff Builder en un repositorio git aislado, con FOL simulado y adaptador `test_double`. No sustituye una corrida con FOL físico en Acer; establece el cableado y las compuertas antes de la verificación (3).