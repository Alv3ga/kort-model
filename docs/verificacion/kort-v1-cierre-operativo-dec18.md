# Kort V1 — cierre operativo (18 dic 2026)

Rama de entrega: `cursor/kort-v1-cierre-operativo-22c2`.

Consolida la cadena abierta **#11 → #23** más **#19** (benchmark/voz) y **#20** (sync/OAuth) con corrección de scopes Gmail (**solo `gmail.readonly`**; borradores locales sin `gmail.compose`).

## Estado por fase

| Fase | Estado | Evidencia |
|------|--------|-----------|
| 1 Consolidación | Hecho en esta rama | Merge #19+#20; privacidad #21–#23 conservada; Gmail solo lectura |
| 2 Desktop Windows | Hecho (simulado en CI; físico pendiente Acer) | `scripts/start-kort-desktop-windows.mjs`, bandeja, instancia única |
| 3 Inteligencia | Parcial | Ollama real en Acer; benchmark `--mock` en CI |
| 4 Asistente personal | Fixtures + OAuth dry-run | Sin cuentas reales en repo |
| 5 Extensibilidad | Verificado en test | `tests/kort-v1-extensibility.test.mjs` |
| 6 Validación | Tests + manifiesto portable | Ver comandos abajo |

## Arranque diario (Windows 11)

```powershell
cd <repo>
cd apps\desktop-windows; npm install; cd ..\..
node scripts/start-kort-desktop-windows.mjs
```

- **Servicio** loopback `127.0.0.1` (credencial en `%USERPROFILE%\.kort-local\credencial.txt`).
- **Ventana** Electron: cerrar oculta a bandeja; **Salir** en menú de bandeja detiene el proceso unificado.
- **Segunda instancia** de la UI se redirige a la ventana existente.
- Sin Ollama: degradación `--no-model` (Founder/memoria/personal siguen).

Variables: ver `docs/verificacion/kort-desktop-windows-v0.md` (`KORT_DESKTOP_*`).

## Protocolo de prueba física (Acer)

1. Clonar rama `cursor/kort-v1-cierre-operativo-22c2`.
2. `ollama pull qwen3.5:4b` (o el modelo de `KORT_DESKTOP_MODEL`).
3. Ejecutar arranque unificado (arriba).
4. Smoke: «¿Cómo van mis proyectos?», «modo concentración», doble clic avatar (regreso a casa).
5. Benchmark live (opcional): `node scripts/benchmark-ollama-acer.mjs --endpoint http://127.0.0.1:11434` → resultados en `runs/` (gitignored).
6. OAuth: **solo el propietario** ejecuta `node scripts/setup-personal-oauth.mjs --apply` tras `KORT_GMAIL_CLIENT_ID` local.

## Pruebas automatizadas (repo)

```bash
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node scripts/harness.mjs
node scripts/eval-provider-contract.mjs
node scripts/benchmark-ollama-acer.mjs --mock
node scripts/demo-finance.mjs
node apps/desktop-windows/scripts/prepare-portable.mjs
```

## Resultados reales vs simulados

| Capacidad | En CI / agente cloud | En Acer con Ollama |
|-----------|---------------------|-------------------|
| Conversación + memoria + recibos | Simulado (sin Ollama) | Real |
| Personal Gmail/Calendar | Fixtures sintéticas | Requiere OAuth humano |
| Sync Acer↔Pixel | Tests loopback E2E | Requiere red de confianza |
| Benchmark RTX 5060 | `--mock` determinista | `--endpoint` live |
| Voz | Contrato + mocks | STT/TTS real no incluido |

## Limitaciones y decisiones pendientes

- `visualIdentityStatus`: **PENDING_HUMAN_APPROVAL** (avatar PLACEHOLDER).
- Sin merge automático de PR #11–#23; revisión humana antes de integrar a `main`.
- Empaquetado: `prepare-portable.mjs` solo escribe el **manifiesto** `dist/kort-desktop-portable-manifest.json` y prepara runtime; el **`.exe` portable real** lo genera `apps/desktop-windows/scripts/build-windows.mjs` (`electron-builder`). En CI Linux se puede obtener `Kort-Desktop-*-portable-x64.exe` sin firma Authenticode.
- Borrado de memoria: **borrado lógico** (`forget`) distinto de **purga de datos de la aplicación** (`purgeData`, rama V1.1); ninguno equivale a destrucción forense SSD/OS.
- `gmail.compose.draft` es acción **local** en recibos; no scope OAuth.

## PRs relacionados (abiertos, sin fusionar)

Cadena principal hasta #23; #19 y #20 integrados en esta rama. PR de entrega: crear sobre `main` cuando el Founder apruebe revisión de esta rama.