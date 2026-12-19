# Acer Windows 11 — guía rápida V2 (Desktop integrado #37+#38 + assets originales)

Base de rama: `cursor/kort-integrada-ejecutable-37-38` → PR #39. Sin merge a `main`.

Candidata consolidada (19 dic 2026): `cursor/kort-consolidacion-candidata-v1-e235`. Inventario: `docs/verificacion/consolidacion-candidata-2026-12-19.md`.

## Pasos (5–6)

1. **Checkout** de la candidata consolidada: `git fetch` y `git checkout cursor/kort-consolidacion-candidata-v1-e235` (parte del tip de PR #41).
2. **Ollama local**: arrancar Ollama. Primario diario `qwen3:8b`; fallback ligero co-residente `qwen3.5:4b`. El cliente envía `think: false` y `keep_alive: 5m`.
3. **WealthOs Tauri** (contrato PR #131, commit `3618ea06`): lanzar WealthOs en Acer, iniciar sesión y abrir `/kortia/lucia`. El puente escucha solo en **`127.0.0.1:4319`**. El token Bearer efímero queda en `%TEMP%\wealthos-kortia-bridge.json` (`{ host, port, token, pid }`). Kort lo descubre solo; override opcional: `KORT_WEALTHOS_URL=http://127.0.0.1:4319` y `KORT_WEALTHOS_TOKEN`.
4. **Founder / FOL**: Founder local u observador según `docs/verificacion/kort-director-founder-kortia-v1.md`; comprobar que `GET /director/estado` responde en el puerto Kort.
5. **Kort Desktop**: arranque Windows documentado en el PR; verificar animaciones PNG originales (`kort-asset://`, etiqueta `ORIGINAL · REVISIÓN`), delegación director → Founder y:
   - `POST /kortia/factura/preview` → cálculo WealthOs de solo lectura (UI Lucía no cambia).
   - `POST /kortia/factura` → registro autorizado (Dexie V52 + UI).
6. **Reinicio**: cerrar y reabrir Kort; comprobar ledger en `--home` (`kortia-finance/kortia-finance-ledger.json`) y misión director persistentes. Recargar Lucía: el disponible debe seguir el registro, no el preview.

## Contrato loopback Kort → WealthOs (PR #131)

| Método | URL | Auth | Efecto |
|--------|-----|------|--------|
| GET | `http://127.0.0.1:4319/api/kort/health` | no | `{ ok, contract: "kort-invoice-impact/v1", appConnected }` |
| POST | `http://127.0.0.1:4319/api/kort/invoice-impact` | `Authorization: Bearer <token>` | Cálculo. No muta Dexie ni UI. |
| POST | `http://127.0.0.1:4319/api/kort/invoice-register` | `Authorization: Bearer <token>` | Registro autorizado. Idempotente por perfil + `invoiceId`. |

Cabeceras: `Content-Type: application/json`. Kort **no** envía `Origin` (un `Origin` de navegador → 403 `browser_origin_rejected`).

Cuerpo:

```json
{
  "profileId": "kortia_lucia_synth_fixture_v1",
  "invoice": {
    "invoiceId": "SYNTH-2026-0042",
    "direction": "received",
    "grossAmount": 1210,
    "vatRate": 0.21,
    "deductibleIrpfPercent": 100,
    "isSyntheticFixture": true
  }
}
```

`grossAmount` es el total con IVA. Si Kort solo tiene `baseImposableCents`, convierte `base × (1 + vatRate)`.

| Código | Significado en Kort |
|--------|---------------------|
| 200 cálculo | `operation: compute`, `persisted: null` |
| 200 registro | `registration: created` o `idempotent_replay` |
| 401 | token ausente o incorrecto (`WEALTHOS_UNAUTHORIZED`) |
| 403 | `Origin`, host o perfil no admitido (`WEALTHOS_FORBIDDEN`) |
| 409 | duplicado conflictivo (`WEALTHOS_INVOICE_CONFLICT`); no muta |
| 503 | app no abierta (`wealthos_app_not_connected` → `WEALTHOS_UNAVAILABLE`) |

## Qué está verificado dónde

| Ámbito | VM / CI | Doble de contrato en VM | Pendiente Acer físico |
|--------|---------|-------------------------|------------------------|
| Tests Node (`node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs`) | Sí | Doble loopback con el contrato PR #131 | — |
| PNG / `kort-motion.mjs` / `kort-asset://` | Assets + resolución de rutas Windows | Fixture `renderer/motion-fixture.html` | DPI, bandeja, icono `.ico` |
| Puente fiscal Kort → WealthOs | Cliente alineado a `/api/kort/*` + token | Doble de códigos 200/401/403/409/503 | WealthOs Tauri vivo + Lucía abierta |
| Ollama | `ollama-runtime.mjs` degradación offline; fallback 8B→4B en mock | — | `qwen3:8b` + `qwen3.5:4b` reales, VRAM |
| RAG / Gmail / Calendar / jobs | Cableados en `--serve` con fixtures | Fixtures + allowlist RAG | OAuth readonly real y PDF del usuario |
| Founder / director | Git sintético + FOL doble en tests | — | FOL + repos reales |

## Variables clave

- `KORT_WEALTHOS_URL` — solo loopback. Si falta, Kort lee `%TEMP%\wealthos-kortia-bridge.json`. Sin URL ni descubrimiento → `WEALTHOS_UNAVAILABLE`.
- `KORT_WEALTHOS_TOKEN` / `KORTIA_BRIDGE_TOKEN` — override del Bearer; si faltan, se usa el token del fichero de descubrimiento.
- Rutas: cálculo `POST /api/kort/invoice-impact`, registro `POST /api/kort/invoice-register`. Overrides: `KORT_WEALTHOS_INVOICE_PATH`, `KORT_WEALTHOS_REGISTER_PATH`.
- `KORT_MISSION_REPO` — repo git para misiones director (opcional).
