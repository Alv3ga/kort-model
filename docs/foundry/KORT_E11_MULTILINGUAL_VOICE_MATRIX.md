# E11 — Matriz Técnica de Voz Local Multilingüe (ES / FR / EN / NL)

- **Hardware objetivo:** Acer Nitro V 16S AI (Windows 11 Pro, AMD Ryzen 7, 32 GB RAM, NVIDIA RTX 5060 Laptop **8 GB VRAM**, tope operativo seguro **7.2 GB**).
- **Requisito de privacidad:** 100% local offline, 0 envío de audio a la nube, 0 clonación de voces humanas, audio no retenido por defecto.
- **Harness reproducible:** `lab/data-foundry/e09-e12/e11/bench-e11-voice.mjs` (16 escenarios ES/FR/EN/NL + verificación de presupuestos VRAM/TTFA/barge-in).

## Hallazgo crítico verificado en fuente oficial

- **Kokoro-82M** (`hexgrad/Kokoro-82M/VOICES.md`): soporta EN (US/UK), ES (1F 2M), FR (1F, <11 h de entrenamiento), IT, PT-BR, JA, ZH, HI — **NO soporta neerlandés (`nl`)**. No puede usarse como TTS único para los 4 idiomas del mandato.

## Matriz comparativa de componentes locales

| Componente | Rol | Idiomas ES/FR/EN/NL | VRAM est. | Latencia / TTFA | Licencia | Observaciones Acer 8 GB |
|---|---|---|---|---|---|---|
| **faster-whisper `large-v3-turbo` (INT8)** | STT principal | ES, FR, EN, NL (4/4) | ~1.8 GB | RTF ~0.12 | MIT | Co-reside con `Qwen3.5:4b` (~3.2 GB) |
| **whisper.cpp `medium` Q5** | STT fallback CPU | ES, FR, EN, NL (4/4) | 0 GB | RTF ~0.45 | MIT | Ideal si GPU está ocupada |
| **Silero VAD v5 (ONNX CPU)** | Detección de voz / Barge-in | Agnóstico (4/4) | 0 GB | ~1.5 ms / frame 32 ms | MIT | Permite corte inmediato (<120 ms) al interrumpir |
| **Piper ONNX (VITS)** | TTS base 4 idiomas (CPU) | ES, FR, EN, **NL (`nl_BE` + `nl_NL`)** | 0 GB | ~65 ms TTFA | MIT | Cero VRAM, soporta neerlandés belga `nl_BE` |
| **Kokoro-82M (ONNX)** | TTS expresivo rápido | ES, FR (<11 h), EN (**falta NL**) | ~0.4 GB | ~110 ms TTFA | Apache-2.0 | Válido en stack híbrido junto a Piper `nl_BE` |
| **Chatterbox Multilingual** | TTS muy expresivo 23 idiomas | ES, FR, EN, NL (4/4) | ~3.6 GB | ~320 ms TTFA | MIT | Requiere descarga bajo demanda (no co-reside con LLM+STT en 8 GB: 8.6 GB) |
| **Qwen3-TTS (0.6B)** | TTS expresivo GPU | ES, FR, EN (verificar NL) | ~2.2 GB | ~280 ms TTFA | Apache-2.0 | Verificar pronunciación `nl` en `venv-voice` del Acer |

## Recomendación de arquitectura para el Acer

1. **Stack A (Despliegue inmediato co-residente, 5.0 GB VRAM con `Qwen3.5:4b`):** `faster-whisper large-v3-turbo INT8` + `Silero VAD v5` + `Piper ONNX (es_ES / fr_FR / en_GB / nl_BE)`.
2. **Stack C (Híbrido recomendado para mayor naturalidad co-residente, 5.4 GB VRAM):** `faster-whisper large-v3-turbo INT8` + `Silero VAD v5` + `Kokoro-82M` (ES/FR/EN) + `Piper nl_BE` (NL).
3. **Siguiente paso físico (tras liberar GPU de M07/M09):** ejecutar benchmark de audio en vivo en `venv-voice` del Acer sobre los 16 escenarios de `e11-voice-scenarios.json` midiendo TTFA real, WER, pronunciación de cifras (`14.250,40 €`) y tiempo de corte en barge-in.
