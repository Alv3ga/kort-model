# KORT VOICE LAB — Propuesta V2 Multilingüe (Fase 2, Misión 3)

- **Fecha:** 2026-12-20
- **Estado:** `PROPOSAL_READY` (0 CCU, cero entrenamiento, cero clonación de voces humanas).
- **Objetivo de identidad sonora:** voz **original, cálida, cercana, pausada y no robótica**, reconocible entre idiomas.

## Idiomas por oleadas
1. **Oleada 1 (prioritaria):** Español (`es`), Francés (`fr`), Inglés (`en`), Neerlandés (`nl`).
2. **Oleada 2 (extensión):** Alemán (`de`), Italiano (`it`), Portugués (`pt`).

## Comparativa de candidatos locales (sin entrenamiento)

| Candidato | Perfil Kort Universal | Fortaleza principal | Riesgo / verificación pendiente |
|---|---|---|---|
| **Kokoro (82M, Apache 2.0)** | **LITE** (CPU / equipos modestos) | Muy rápido, baja huella (< 350 MB cuantizado), prosodia limpia en frases cortas | Verificar disponibilidad y calidad real en **`nl`** (y oleada 2 `de/it/pt`) y consistencia de timbre cross-idioma |
| **Qwen3-TTS (0.6B–1.7B)** | **STANDARD / ADVANCED** (RTX 5060 8 GB) | Mayor expresividad conversacional, pausas naturales y mejor continuidad de timbre entre idiomas | Mayor latencia/VRAM; requiere `venv-voice` aislado fuera del entorno productivo de Kort |

## Banco de prueba común (100% sintético)
- 7 categorías × idiomas: saludo cálido, pregunta aclaratoria breve, aviso prudente de dato faltante, bloqueo amable por seguridad, resumen de liquidez con cifras (`14.000 €`, `2.750 USD`), pausa silenciosa y despedida.
- **Métricas separadas:** naturalidad (1–5 ciega), pronunciación financiera, pausas/respiración, expresividad adecuada, consistencia de identidad entre idiomas, latencia al primer audio (TTFA ms) y consumo RAM/VRAM (MB).

## Puerta de ejecución
- **Opción local (0 CCU):** ejecutar en el Acer dentro de un `venv-voice` aislado con `soundfile` + candidato seleccionado.
- **Opción Colab comparativa (si se desea evitar descargas locales en el Acer):** **≤ 1.0 CCU** en T4 sin entrenamiento (pendiente de autorización).
