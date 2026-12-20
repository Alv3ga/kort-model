# KORT VOICE LAB — Propuesta Experimental (Fase 5, 0 GPU)

- **Fecha:** 2026-12-20
- **Estado:** `PROPOSAL_ONLY` (cero entrenamiento de voz y cero consumo GPU hasta aprobación expresa).
- **Infraestructura prevista:** Reutilizar `colab-mcp` y el gobernador de presupuesto existente (`358.62 CCU` observadas).

## 1. Objetivo

Definir la identidad sonora de Kort: una voz **original, cálida, natural y coherente** entre idiomas prioritarios (**ES · FR · EN · NL**), compatible tanto con ejecución local en el Acer (RTX 5060 / CPU) como con dispositivos de recursos limitados a futuro.

## 2. Comparativa técnica: Kokoro vs Qwen3-TTS

| Dimensión | **Kokoro** (82M, Apache 2.0) | **Qwen3-TTS** (0.6B–1.7B, familia abierta) |
|---|---|---|
| **Tamaño / huella** | Muy ligero (~82M parámetros, < 350 MB cuantizado) | Medio (requiere más VRAM/RAM que Kokoro) |
| **Ejecución CPU / móvil** | Excelente (viable en perfil **LITE** y ordenadores sin GPU dedicada) | Mejor en perfil **STANDARD/ADVANCED** o GPU dedicada |
| **Latencia (primer audio)** | Muy baja en CPU y RTX 5060 | Moderada en RTX 5060; mayor en CPU pura |
| **Naturalidad y calidez** | Muy alta para su tamaño; prosodia estable en frases cortas | Superior expresividad conversacional y entonación larga |
| **Cobertura ES / FR / EN / NL** | Soporte nativo/comunitario fuerte en EN/ES/FR; verificar disponibilidad exacta de NL antes de asumirlo | Multilingüe amplio nativo; **verificar explícitamente NL** antes del piloto |
| **Consistencia de timbre entre idiomas** | Limitada al cambiar de voz por idioma (requiere blending/pruebas) | Mejor potencial de identidad vocal unificada cross-idioma |
| **Riesgo de derechos / ética** | Bajo con voces sintéticas originales (no clonar terceros) | Bajo si se usan **únicamente voces originales/sintéticas autorizadas** |

## 3. Diseño del piloto propuesto (pendiente de aprobación)

1. **Corpus de prueba sintético (0 datos personales):** 20 frases equivalentes en **ES · FR · EN · NL** (saludos breves, explicación económica prudente, aviso de dato faltante, pregunta de aclaración, pausa silenciosa).
2. **Métricas de evaluación (con revisión humana ciega de Alberto):**
   - Naturalidad y calidez percibida (escala 1–5).
   - Inteligibilidad y pronunciación de cifras/monedas (`14.000 €`, `2.750 USD`).
   - Consistencia de identidad vocal entre ES / FR / EN / NL.
   - Tiempo hasta el primer audio (TTFA) y consumo RAM/VRAM en Acer RTX 5060 y CPU.
3. **Presupuesto máximo estimado:** **0.5 – 1.0 CCU** en Colab T4 solo para generación comparativa (sin fine-tuning de voz en el primer piloto).
4. **Criterio de parada:** No iniciar fine-tuning ni clonar ninguna voz humana. No descargar pesos localmente hasta elegir el ganador del piloto.

## 4. Puerta de autorización requerida

Antes de ejecutar cualquier prueba GPU de voz:
- Confirmar si se autoriza el **piloto comparativo sin entrenamiento (≤ 1.0 CCU)** en Colab T4.
- Confirmar el perfil de voz deseado (timbre neutro/cálido, ritmo pausado, registro cercano pero profesional).
