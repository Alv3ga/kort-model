# Kort Desktop Windows v0 — arranque en un paso (Windows 11)

Repositorio público: sin datos personales, sin secretos en git. Memoria y credencial local solo en el perfil del usuario (`%USERPROFILE%\.kort-local` por defecto).

## Requisitos

- Windows 11 (probado en perfil Acer del piloto)
- [Node.js 20 LTS](https://nodejs.org/)
- (Opcional) [Ollama](https://ollama.com/) en `http://127.0.0.1:11434` con el modelo que elijas
- Stack del shell: **Electron 33** (Chromium embebido; capa Win32 transparente + click-through). El motor de estados sigue en `src/desktop-companion/` (agnóstico del shell).

## Un solo comando (PowerShell)

Desde la raíz del repositorio clonado:

```powershell
cd apps\desktop-windows; npm install; cd ..\..; node apps/desktop-windows/scripts/launch-kort-serve.mjs
```

En una **segunda** ventana de PowerShell (servidor loopback ya activo):

```powershell
cd apps\desktop-windows; npm start
```

> El primer bloque instala dependencias del shell, arranca `scripts/kort.mjs --serve` con modelo configurable y degradación `--no-model` si Ollama no responde. El segundo bloque abre la ventana flotante.

### Variables útiles (opcional)

| Variable | Default | Efecto |
| --- | --- | --- |
| `KORT_DESKTOP_MODEL` | `qwen3.5:4b` | Modelo Ollama al arrancar `--serve` |
| `KORT_DESKTOP_OLLAMA_ENDPOINT` | `http://127.0.0.1:11434` | Solo loopback |
| `KORT_DESKTOP_KORT_PORT` | `8794` | Puerto conversación |
| `KORT_DESKTOP_ALWAYS_ON_TOP` | `false` | `true` para pin encima |
| `KORT_DESKTOP_CLICK_THROUGH` | `true` | Click-through fuera de avatar/bocadillo/input |
| `KORT_HOME` | `%USERPROFILE%\.kort-local` | Perfil local (credencial) |

## Qué verificar manualmente

1. **Ventana**: sin marco, fondo transparente, compañero **PLACEHOLDER** (identidad visual pendiente de aprobación humana).
2. **Arrastre**: clic en el avatar y mover por el escritorio; posición independiente de la casita.
3. **Doble clic** en el avatar: `returnHome` suave hacia la ancla (`homeAnchor` persistida en datos de la app Electron).
4. **Entrada rápida**: escribir en el campo y enviar → estados `escucha` → `pensamiento` → `conversacion` con bocadillo.
5. **Avisos**: con el servidor activo, eventos harness (p. ej. fallos de recibo en pruebas) muestran chip `aviso` / `requiere_atencion` según prioridad; en `pensamiento` no interrumpe.
6. **Ollama offline**: detener Ollama y reiniciar `launch-kort-serve.mjs` → mensaje de degradación y respuestas sin modelo inventado.

## Pruebas automatizadas (desarrollo / CI)

En la raíz del repo (Linux/macOS/Windows):

```bash
node --test tests/*.test.mjs
```

Incluye `tests/desktop-windows-bridge.test.mjs` (máquina de estados, drag/home, avisos, bocadillos, Ollama mock, fallback).

## Arquitectura

- Motor: `src/desktop-companion/`
- Puente Windows: `apps/desktop-windows/lib/`
- Shell: `apps/desktop-windows/electron/` + `renderer/`
- Diseño de referencia: `docs/arquitectura/kort-desktop-windows-companion.md`