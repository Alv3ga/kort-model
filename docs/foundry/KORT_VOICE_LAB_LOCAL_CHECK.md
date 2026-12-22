# KORT VOICE LAB — Evaluación Local y Protocolo (0 CCU)

- **Fecha:** 2026-12-20
- **Estado:** `LOCAL_ENV_BLOCKED_IN_SANDBOX` (cero descargas, cero CCU, cero entrenamiento de voz).
- **Verificación local:** en el entorno sandbox actual `python.exe` devolvió `NativeCommandFailed` (sin acceso al binario fuera de sandbox), y previamente se constató que el Python local no incluye `torch`, `transformers`, `peft` ni `safetensors`.

## 1. Idiomas objetivo
- **Prioridad 1:** Español (`es`), Francés (`fr`), Inglés (`en`), Neerlandés (`nl`).
- **Extensión posterior:** Alemán (`de`), Italiano (`it`), Portugués (`pt`).

## 2. Protocolo de prueba local sin entrenamiento (para GrokBot / Acer)

Ejecutar en un entorno virtual aislado (`venv-voice`) fuera del Python productivo de Kort:

1. **Candidato A — Kokoro (82M, Apache 2.0):**
   - Ideal para perfil **LITE** (CPU / móvil).
   - Evaluar voces sintéticas originales en `es`, `fr`, `en` (y verificar soporte/calidad real en `nl`, `de`, `it`, `pt`).
2. **Candidato B — Qwen3-TTS (0.6B–1.7B):**
   - Ideal para perfil **STANDARD / ADVANCED** (RTX 5060 8 GB).
   - Evaluar consistencia de timbre original entre idiomas y prosodia en cifras financieras (`14.000 €`, `2.750 USD`).

## 3. Rúbrica de evaluación humana ciega (Alberto)

| Métrica | Escala / unidad |
|---|---|
| Naturalidad y calidez | 1–5 |
| Prosodia y ritmo pausado | 1–5 |
| Pronunciación financiera (importes, monedas, fechas) | Acierto / total |
| Expresividad adecuada (aviso prudente vs saludo) | 1–5 |
| Consistencia de identidad vocal entre idiomas | 1–5 |
| Latencia al primer audio (TTFA) | ms |
| Consumo RAM / VRAM | MB |

## 4. Restricciones
- **No clonar voces humanas** sin consentimiento explícito.
- **No mezclar** con Ollama productivo ni con los worktrees de Kort Unified.
- **No consumir CCU** para entrenamiento de voz sin autorización posterior.
