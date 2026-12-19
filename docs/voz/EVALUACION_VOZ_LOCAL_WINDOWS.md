# Evaluación técnica · voz local Windows y multimodalidad de Kort

Fecha: 19 de diciembre de 2026  
Rama: `cursor/voz-local-windows-fbd1`  
Base: `cursor/kort-consolidacion-candidata-v1-e235`  
Alcance: contrato aislado en `src/voice/`. Sin auto-merge. Sin instalación global. Sin descarga automática de modelos.

Esta nota es una evaluación de ingeniería, no una medición hecha en el Acer. Las cifras de VRAM, WER y latencia vienen de documentación pública de los proyectos (faster-whisper README, whisper.cpp, Piper, Kokoro, Windows) y de tablas publicadas; hay que repetirlas en la RTX 5060 Laptop 8 GB antes de elegir un motor de producción.

## 1. Qué había ya en `Alv3ga/kort-model`

Auditoría del árbol de la candidata (`src/`, `apps/desktop-windows/` —no existe carpeta `desktop/`—, `scripts/`, `docs/`, `tests/`).

| Superficie | Qué hay | Límite real |
|------------|---------|-------------|
| `src/voice-contract/` | Máquina v0: `idle`, `listening`, `transcribing`, `thinking`, `speaking`, `muted`, `error`. PTT, `allowCloudAudio: false`, mocks `kort-mock:`. | `speaking` solo vuelve a `idle`. No hay `barge_in`. El micrófono no es una compuerta estructural. |
| `tests/voice-contract.test.mjs` | Recorre PTT hasta `thinking` y el enrutado Founder. | No cubre interrupción ni STT/TTS reales. |
| `apps/desktop-windows/lib/voice-desktop-bridge.mjs` | Puente PTT con mocks. | `completeUtterance` transcribe y enruta; no habla ni interrumpe. |
| `apps/desktop-windows/renderer/app.js` | Botón PTT, `getUserMedia`, `MediaRecorder`. | Tras el primer PTT el `MediaStream` **no se detiene** (`mediaStream.getTracks()` nunca se llama). Eso contradice “micrófono apagado fuera de escucha”. |
| `apps/desktop-windows/electron/main-app.mjs` | IPC `kort:voicePushStart` / `voicePushEnd`. | Siempre `useMocks: true`. Si el audio es corto, el renderer inyecta `kort-mock:utt-founder-projects`. |
| `src/rag/text-extract.mjs` | Lectura local `.txt`, `.md`, `.pdf` (heurística + FlateDecode). | Sin OCR. PDF escaneado → `[pdf-sin-texto-extraíble]`. |
| `src/rag/path-security.mjs` | Allowlist fail-closed. | Extensiones RAG: solo `.txt`, `.md`, `.pdf`. Un `.png` se rechaza. |
| Drop de escritorio | `receiveDocument({ name, sizeBytes, mime })`. | No lee el contenido del archivo. |
| Imágenes | PNG de identidad visual (`kort-asset://`). | No hay pipeline de visión ni de lectura de fotos del usuario. |
| `qwen3.5:4b` | Fallback diario de texto. | Aunque el tag Ollama pueda anunciar visión, Kort no envía imágenes al modelo. |
| Idiomas | i18n `es`/`en`/`fr`/`nl`. Voz v0 sin locale. | Esta entrega fija voz en `es-ES` (principal) y `fr-FR` / `en-US`. |

Ramas históricas (`cursor/benchmark-ollama-voice-4228`, v1.1 desktop) aportaron el contrato v0 y el PTT mock. No hay Whisper, Piper, SAPI ni OCR cableados.

## 2. Qué implementa esta rama (aislado)

`src/voice/` no sustituye todavía el shell. El contrato v0 y los tests existentes siguen intactos.

- Estados públicos: `idle` (micrófono apagado), `listening` (solo PTT), `thinking`, `speaking`.
- `barge_in` corta TTS (`stop()` + `AbortSignal`) y vuelve a `listening` o `idle`.
- Privacidad fail-closed: `localOnly: true`, prohibición estructural de transmitir audio, micrófono cerrado fuera de `listening`, sin grabación en segundo plano.
- Adaptadores STT/TTS desacoplados: mock determinista para CI; backend Windows que solo acepta rutas locales (`KORT_WHISPER_CLI`, `KORT_WHISPER_MODEL`, `KORT_PIPER_BIN`, `KORT_PIPER_MODEL`) y falla si faltan, sin descargar nada.
- Pipeline multimodal: reutiliza `extractDocumentText` para documentos; en imágenes solo lee cabeceras PNG/JPEG/GIF/WebP. OCR = no disponible.

## 3. Hardware objetivo

| Recurso | Valor de trabajo |
|---------|------------------|
| Equipo | Windows 11 + NVIDIA RTX 5060 Laptop |
| VRAM | 8 GB GDDR (laptop; el escritorio también comparte GPU con el compositor) |
| LLM diario | `qwen3:8b` primario, `qwen3.5:4b` fallback (`keep_alive` 5m) |
| Presupuesto | STT+TTS no pueden expulsar al LLM ni dejar la GPU sin margen para el escritorio |

Estimaciones de ocupación Ollama Q4 (órdenes de magnitud publicados, no medidos aquí):

| Modelo | Pesos Q4 aprox. | Uso típico con contexto corto |
|--------|-----------------|-------------------------------|
| `qwen3:8b` | ~4.6–5.2 GB | ~6.0–6.6 GB con KV/runtime |
| `qwen3.5:4b` | ~2.5–3.3 GB | ~4.0–4.8 GB |

Con `qwen3:8b` residente quedan **del orden de 1.5–2.5 GB** libres en una 8 GB, menos lo que reserve Windows/Electron. Cualquier STT GPU grande (Whisper medium/large) pelea por ese hueco.

## 4. STT local compatible con Windows 11

### 4.1 whisper.cpp

- Binario C/C++, sin Python. En Windows hay zip CPU (`whisper-bin-x64.zip`, ~9 MB) y zip CUDA.
- Modelos GGML: `tiny`/`base`/`small`/`medium`/`large-v3`/`large-v3-turbo`.
- Calidad publicada (FLEURS / Common Voice; WER más bajo = mejor). Cifras de referencia, no del Acer:

| Modelo | ES | FR | EN (orden de magnitud) |
|--------|----|----|-------------------------|
| small | ~5–11 % | ~13–19 % | small es usable; large-v3 baja a ~3 % en LibriSpeech clean |
| medium | ~4–7 % | ~9–13 % | mejor que small |
| large-v3 | ~3–5 % | ~5–9 % | mejor calidad; más VRAM |

El francés degrada antes que el español en todos los tamaños. Para Kort, `es-ES` es el caso principal: `small` puede bastar en PTT corto; `fr-FR` pide al menos `medium` o `large-v3-turbo` si se exige dictado fiable.

- Latencia PTT (frase de 3–8 s): en CPU laptop, `small` suele ir de ~0.5–2 s según hilos; con CUDA, décimas de segundo. El arranque en frío (carga del modelo) domina el primer turno.
- VRAM orientativa: `small` ~1–2 GB; `medium` ~2–5 GB según cuantización; `large-v3` fp16 puede pasar de 3 GB (GGML) y el runtime original declara ~10 GB. En 8 GB **junto a qwen3:8b**, `small` en GPU es el único tamaño holgado; `medium`/`large` deben ir a CPU o exigir descargar el LLM (`keep_alive` corto).
- Riesgo RTX 50: las builds CUDA antiguas pueden no incluir kernels Blackwell. Hay que probar el zip CUDA reciente o caer a CPU. Esta VM no lo ha comprobado.

### 4.2 faster-whisper (CTranslate2)

- Más rápido que openai/whisper a igual calidad; int8 reduce VRAM.
- El README midió large-v2 en RTX 3070 Ti 8 GB: fp16 4525 MB; int8 2926 MB; whisper.cpp flash-attn 4127 MB.
- En 8 GB **cabe large-v3 int8 si el LLM no está en GPU**. Junto a `qwen3:8b` (~6 GB) **no cabe** large-v3. `small` int8 sí puede coexistir, con margen justo.
- Coste operativo: Python + CUDA 12 + cuDNN 9. Eso choca con “sin instalación global” salvo un venv aislado en carpeta de laboratorio. No es el primer candidato para el portable de Kort.

### 4.3 Windows SpeechRecognizer (WinRT / OneCore)

- Offline si están el paquete de idioma y “reconocimiento de voz mejorado” (`es-ES`, `fr-FR`, `en-US`).
- Cero VRAM, cero descarga desde Kort.
- Calidad y puntuación peores que Whisper medium/large en dictado libre; aceptable para comandos cortos.
- Acopla el producto a paquetes del SO y a APIs WinRT. Útil como fallback de comandos, no como dictado principal.

**Recomendación STT para 8 GB + qwen3:8b:** whisper.cpp `small` (o `small` cuantizado) en CPU para la primera prueba aislada; GPU solo si `nvidia-smi` muestra margen. Subir a `medium`/`large-v3-turbo` únicamente con el LLM en 4B o con STT en CPU.

## 5. TTS local compatible con Windows 11

| Motor | Dónde corre | ES/FR/EN | Latencia | Memoria | Calidad percibida |
|-------|-------------|----------|----------|---------|-------------------|
| **Piper** | CPU, un ONNX por voz (~25–114 MB) | Voces `es_ES`, `fr_FR`, `en_US` publicadas | TTFA típico 30–150 ms en CPU; muy por encima de tiempo real | ~200–500 MB RAM, 0 VRAM | Correcta, algo robótica; suficiente para respuestas cortas |
| **Kokoro-82M** | CPU o CUDA | Un modelo; ES/FR/EN vía G2P (espeak-ng) | En GPU, TTFA bajo (~70 ms en bancos Windows de gama alta). En CPU, más lento que Piper medium; hay que partir por frases | ~0.7 GB VRAM en CUDA; ~1–2 GB RAM | Más natural que Piper en muchos oídos; un solo modelo cubre los tres idiomas |
| **SAPI 5** | SO | Voces Desktop clásicas; ES/FR dependen de lo instalado | Muy baja | 0 VRAM | Antigua, inteligible |
| **OneCore / Narrator natural** | SO, offline tras instalar voces (Elvira/Álvaro, Denise/Henri, Jenny/Aria/Guy) | Sí, si el usuario instaló las voces | Baja | 0 VRAM de Kort | Natural en Narrador; Microsoft no las ofrece de forma estable a apps de terceros. No basar Kort en el adaptador no oficial |

**Recomendación TTS:** Piper en CPU (cero pelea de VRAM con Qwen). Kokoro CUDA solo si el LLM está en 4B o el STT no usa GPU. SAPI como fallback de emergencia si no hay voz Piper en disco.

## 6. Convivencia con qwen3:8b / qwen3.5:4b

Escenarios honestos para 8 GB:

1. **Seguro:** `qwen3:8b` en GPU + whisper.cpp `small` en CPU + Piper CPU. Latencia de voz mayor; VRAM estable.
2. **Equilibrado:** `qwen3.5:4b` en GPU (~4–5 GB) + whisper.cpp `small` CUDA (~2 GB) + Piper CPU. Cabe con margen para el escritorio.
3. **Arriesgado:** `qwen3:8b` + Whisper `medium`/`large` en GPU. Probable OOM o swapping. No es el default.
4. **Kokoro CUDA + qwen3:8b + Whisper GPU:** tres residentes; evitar.

Ollama `keep_alive: 5m` puede dejar el 8B y el 4B a la vez. Antes de cargar STT GPU hay que mirar `ollama ps` y `nvidia-smi`.

## 7. Prueba aislada (sin instalación global ni descarga automática)

Nada de esto lo ejecuta Kort solo. El operador lo hace en una carpeta de laboratorio fuera del repo, por ejemplo `%USERPROFILE%\kort-lab\voice\`.

### 7.1 Contrato (cualquier SO, CI)

```bash
node --test tests/voice-local-contract.test.mjs
node --test tests/voice-contract.test.mjs
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
```

### 7.2 whisper.cpp en Windows, carpeta aislada

1. Crear `%USERPROFILE%\kort-lab\voice\whisper\`.
2. Extraer ahí un zip oficial de whisper.cpp (CPU primero). No usar instalador ni `PATH` global.
3. Copiar un modelo GGML ya obtenido por el operador (`ggml-small.bin`). Kort no lo descarga.
4. En esa consola, sin tocar el sistema:

```powershell
$env:KORT_WHISPER_CLI = "$env:USERPROFILE\kort-lab\voice\whisper\whisper-cli.exe"
$env:KORT_WHISPER_MODEL = "$env:USERPROFILE\kort-lab\voice\whisper\ggml-small.bin"
& $env:KORT_WHISPER_CLI -m $env:KORT_WHISPER_MODEL -l es -f .\muestra-es.wav -nt
nvidia-smi
ollama ps
```

5. Repetir con `-l fr` y `-l en`. Anotar latencia de la primera y de la segunda pasada.
6. Solo después, probar el zip CUDA. Si falla en RTX 5060, quedarse en CPU.

El adaptador `createWindowsLocalSttAdapter` lee esas variables y falla cerrado si los archivos no existen.

### 7.3 Piper aislado

1. Extraer Piper y una voz `es_ES` en `%USERPROFILE%\kort-lab\voice\piper\`.
2. `KORT_PIPER_BIN` y `KORT_PIPER_MODEL` apuntan a esos archivos.
3. Sintetizar una frase corta y medir tiempo hasta el WAV. Repetir `fr_FR` y `en_US`.
4. No instalar Piper con pip global.

### 7.4 Windows SAPI / OneCore (solo inventario)

```powershell
Add-Type -AssemblyName System.Speech
$s = New-Object System.Speech.Synthesis.SpeechSynthesizer
$s.GetInstalledVoices() | ForEach-Object { $_.VoiceInfo.Name + " " + $_.VoiceInfo.Culture }
```

Esto lista voces locales. No demuestra calidad ni que OneCore natural esté expuesto a una app Win32.

### 7.5 Multimodal

```bash
node --test tests/voice-local-contract.test.mjs
node --test tests/kort-v2-1-rag.test.mjs
```

Comprobar a mano: un `.txt` en `rag-docs` se indexa; un `.png` sigue fuera de la allowlist RAG; `readLocalMultimodalInput` devuelve cabecera PNG y `ocrAvailable: false`.

## 8. Riesgos residuales

1. El shell Desktop actual mantiene el micrófono abierto tras el primer PTT. Esta rama no lo recablea a propósito (archivos aislados).
2. El renderer sustituye audio corto por un mock Founder: una prueba física puede “funcionar” sin STT real.
3. No hay medición propia en RTX 5060. Las cifras de VRAM son de otras GPU.
4. whisper.cpp CUDA en Blackwell puede exigir build reciente.
5. OCR de imágenes y visión del LLM siguen fuera de alcance.
6. `src/voice/` aún no está enchufado a `voice-desktop-bridge.mjs`.

## 9. Decisión propuesta (no ejecutada)

Para la siguiente prueba física en Acer, sin comprometer la 8 GB:

- STT: whisper.cpp `small` CPU, locale `es`.
- TTS: Piper `es_ES` CPU.
- LLM: mantener `qwen3:8b`; no cargar Whisper GPU hasta ver `nvidia-smi` con Ollama en marcha.
- Privacidad: cablear `src/voice/` al PTT y **cerrar tracks** del `MediaStream` al soltar el botón.
