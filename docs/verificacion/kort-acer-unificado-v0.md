# Verificación · Kort Acer unificado v0 (Windows 11)

Rama de integración: `cursor/kort-acer-unificado-v0-ee29` (base: `grok/kort-integracion-real-v0`).

## Qué integra

| Pieza | Origen | Rol |
|-------|--------|-----|
| Núcleo Founder + 5 preguntas | PR #16 (`grok/kort-integracion-real-v0`) | Evidencia, antigüedad, abstención |
| Kort Desktop Windows | PR #15 (`grok/kort-desktop-windows-v0`) | Electron 33, casita, bocadillos, Ollama configurable |
| Personal Assistant | PR #17 (`grok/kort-personal-assistant-v0`) | Gmail/Calendar sintéticos, proactividad 0 tokens, `kort.personal.alert` |
| Puente unificado | `src/unified-acer-bridge.mjs` | Personal ↔ cola de bocadillos; contextos separados |

`visualIdentityStatus` permanece en **PENDING_HUMAN_APPROVAL** (avatar placeholder).

## Arranque en Acer (Windows 11) — 2 pasos

### Requisitos

- Node.js 20+
- (Opcional) Ollama en `127.0.0.1:11434` con el modelo de `KORT_DESKTOP_MODEL` (por defecto `qwen2.5:7b`)

### Paso 1 — Servidor local unificado

Desde la raíz del repo:

```powershell
node scripts/start-kort-acer-unificado.mjs
```

Equivalente manual: `node apps/desktop-windows/scripts/launch-kort-serve.mjs`

Si Ollama no responde, el servidor arranca con `--no-model` (Founder/memoria/personal siguen operativos).

### Paso 2 — Ventana flotante Kort Desktop

En otra terminal:

```powershell
cd apps\desktop-windows
npm install
npm start
```

La app lee la credencial loopback de `%USERPROFILE%\.kort-local\credencial.txt` (generada al arrancar `--serve`).

## Smoke test reproducible

1. En el bocadillo: **«¿Cómo van mis proyectos?»** → texto con líneas `[evidencia]` o abstención explícita.
2. **«modo concentración»** → confirma modo `focus`; avisos personales de baja prioridad se filtran.
3. Espera ~1 min o reinicia Desktop → aviso `kort.personal.alert` en cola (fixtures sintéticas).
4. **«acepta el borrador»** → mensaje fail-closed; sin mutación real ni recibo `authorized`.
5. Cambiar modelo sin tocar harness: `$env:KORT_DESKTOP_MODEL="qwen3:latest"` y reiniciar paso 1.

## Tests de integración cruzada

```bash
node --test tests/unified-acer-experience.test.mjs
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node scripts/demo-finance.mjs
```

## Seguridad (repo público)

- Cero datos personales: solo fixtures en `data/personal-assistant/`.
- Correo/documentos envueltos como `untrusted_data`.
- Acciones externas bloqueadas por defecto; recibos SHA-256 verificables en memoria local.
- Sin merge a `main` ni despliegue desde esta rama.