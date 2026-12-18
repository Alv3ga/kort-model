# Kort V2.0 — Núcleo cognitivo modular, memoria evolutiva y multilingüe

Rama de implementación: `cursor/kort-v2-nucleo-cognitivo-multilingue-236c`  
Base apilada: `cursor/portable-cero-dependencias-06b6` (PR #29).

## 1. Verificado en CI / VM (2026-12-18)

| Comando | Resultado |
|---------|-----------|
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | 222 pass, 0 fail, 1 skip |
| `node --test tests/kort-v2-*.test.mjs` | 13 pass |
| `node scripts/harness.mjs` | 7/7 casos OK |
| `node scripts/eval-provider-contract.mjs` | harness determinista + banco **DEV** sin fallos |
| `node scripts/benchmark-ollama-acer.mjs --mock --no-write` | OK (modo mock) |

Bloques cubiertos por tests dedicados:

1. **Dominios / Skill Packs** — `tests/kort-v2-domains.test.mjs`, aislamiento `personal` vs `dev` y grants explícitos.
2. **Memoria bitemporal + reglas procedimentales** — `tests/kort-v2-bitemporal-rules.test.mjs`.
3. **Router + tools + Ollama** — `tests/kort-v2-router-tools.test.mjs` (tiers, `redacted_thinking`, streaming mock, fail-closed).
4. **i18n es/fr/nl** — `tests/kort-v2-i18n.test.mjs` + `verifyCatalogIntegrity()` en eval DEV.
5. **Eval estructurado** — `data/eval/dev/v2-core.jsonl` en CI vía `eval-provider-contract.mjs`; `data/eval/held-out/` con verificador `--held-out` (no ejecuta juicios en CI).

Invariantes preservados (sin cambios a políticas): `READ_ONLY_ALLOWLIST`, loopback `127.0.0.1:11434`, recibos SHA-256 en herramientas, sandbox Electron y scopes Gmail/Calendar de solo lectura en el código existente.

## 2. Simulado

- Enrutamiento **Tier 0/1/2** con modelos reales en Ollama (sin GPU en el runner CI).
- Streaming Ollama en red real (sí con mock HTTP en tests).
- Benchmark Acer con `--mock` (latencias sintéticas).
- Banco **HELD-OUT**: estructura y carga JSONL; casos marcados `skipped` salvo ejecución manual `--held-out`.

## 3. Pendiente de prueba física en Acer Windows 11

- Cambio de idioma en caliente en la UI del escritorio (persistencia `language` en `persist-settings`; cableado visual completo del renderer / bandeja pendiente de sesión manual).
- Medición real de tiers `qwen3.5:4b` / `gemma3:4b` / `qwen3:8b` con Ollama local y strip de pensamiento en producción.
- Validación de tono `tú/usted` / `tu/vous` / `je/u` con usuarios reales por dominio Kortia.
- Empaquetado portable Windows tras integración i18n en bandeja y notificaciones proactivas.

## Notas de diseño

- Dominio por defecto sin indicar namespace: **`personal`** (compatibilidad con tests heredados).
- Memoria existente sin campo `namespace` se normaliza a `personal` al cargar.
- Reglas procedimentales en `reglas-procedimentales.json` (cifrado opcional vía `seal` como memoria).
- Plug-in i18n `it` / `de` / `pt`: catálogo ausente por diseño; CI falla si aparecen ficheros sin activación formal.