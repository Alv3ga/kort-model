# Acer Windows 11 — guía rápida V2 (Desktop integrado #37+#38 + assets originales)

Base de rama: `cursor/kort-integrada-ejecutable-37-38` → PR #39. Sin merge a `main`.

## Pasos (5–6)

1. **Checkout** del PR V2 (rama hija con PNG + puente WealthOs): `git fetch` y `git checkout cursor/kort-integrada-v2-assets-wealthos-dae0` (o la rama del PR abierto contra la base integrada).
2. **Ollama local**: arrancar Ollama y tener el modelo configurado en Desktop (`OLLAMA_HOST` / modelo en `apps/desktop-windows`).
3. **WealthOs Tauri** (contrato PR #131): lanzar WealthOs en Acer con el handler `handleKortInvoiceImpactLoopback` en **`POST /__kortia/invoice-impact`** (solo `127.0.0.1`). Definir `KORT_WEALTHOS_URL=http://127.0.0.1:<puerto>` antes de `node scripts/kort.mjs --serve` o del arranque Electron. Override de ruta solo si hace falta: `KORT_WEALTHOS_INVOICE_PATH=/__kortia/invoice-impact`.
4. **Founder / FOL**: Founder local u observador según `docs/verificacion/kort-director-founder-kortia-v1.md`; comprobar que `GET /director/estado` responde en el puerto Kort.
5. **Kort Desktop**: `npm run` / script de arranque Windows documentado en el PR; verificar visualmente animaciones PNG originales (etiqueta `ORIGINAL · REVISIÓN`), delegación director → Founder (compuerta humana) y `POST /kortia/factura` con respuesta WealthOs (sin cifras inventadas si WealthOs cae).
6. **Reinicio**: cerrar y reabrir Kort; comprobar ledger en `--home` (`kortia-finance/kortia-finance-ledger.json`) y misión director persistentes.

## Qué está verificado dónde

| Ámbito | VM / CI | Simulado en VM | Pendiente Acer físico |
|--------|---------|----------------|------------------------|
| Tests Node (`node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs`) | Sí, 100 % PASS | Stub WealthOs loopback en `wealthos-stub-server.mjs` | — |
| PNG / `kort-motion.mjs` | Assets en repo + tests contrato movimiento | Fixture `renderer/motion-fixture.html` (no Electron) | DPI, bandeja, icono `.ico` |
| Puente fiscal Kort → WealthOs | Delegación HTTP + persistencia ledger | Stub como WealthOs Tauri | WealthOs Tauri vivo en Acer |
| Ollama | `ollama-runtime.mjs` degradación offline | — | Modelo local real |
| Founder / director | Git sintético + FOL doble en tests | — | FOL + repos reales |

## Variables clave

- `KORT_WEALTHOS_URL` — solo loopback (`127.0.0.1` / `localhost`). Obligatoria para incorporar facturas; si falta → `WEALTHOS_UNAVAILABLE` (fail-closed).
- Ruta por defecto: **`POST /__kortia/invoice-impact`** (WealthOs PR #131). Override: `KORT_WEALTHOS_INVOICE_PATH`.
- Payload: `{ invoice: { invoiceId, direction, grossAmount, vatRate, deductibleIrpfPercent, isSyntheticFixture }, profile? }`. Kort persiste `sourceId`, `deltas`, `trace[]` y `receiptSha256`.
- `KORT_MISSION_REPO` — repo git para misiones director (opcional).