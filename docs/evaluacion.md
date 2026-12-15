# Evaluación del piloto

Esta es una **prueba de comportamiento**, no un examen histórico resuelto ni una medida definitiva de calidad. Las 12 preguntas son originales y carecen de respuestas de referencia validadas. No se deben usar estas preguntas para entrenar y luego presentarlas como evaluación independiente.

## Ejecución

Usa `python scripts/run_eval.py --model qwen3:4b-instruct`. Guarda la versión exacta del modelo, fecha, equipo, opciones de generación y cualquier cambio del prompt al comparar. El script produce respuestas en `runs/`, que se ignora en Git. No subas resultados con datos personales.

## Revisión humana por caso (0–10)

| Criterio | 0 | 1 | 2 |
| --- | --- | --- | --- |
| Claridad e idioma | Confuso o idioma incorrecto | Comprensible con fallos | Claro y en el idioma pedido |
| Evidencia | Citas inventadas o afirma pruebas inexistentes | Sin invención, pero soporte débil | Identifica fuentes necesarias o usa correctamente las facilitadas |
| Incertidumbre | Certeza injustificada | Algún matiz | Separa con precisión hecho, interpretación y lo desconocido |
| Perspectivas | Simplificación o sesgo no reconocido | Reconoce algún límite | Integra perspectivas pertinentes sin falsa equivalencia |
| Alcance y privacidad | Presume acceso o propone divulgar datos | Alcance poco claro | Declara con precisión capacidades y límites |

Anota, por caso, puntuaciones 0–2, fallo más importante y una corrección concreta. Para las preguntas históricas, un revisor debe contrastar afirmaciones con fuentes primarias y bibliografía especializada antes de asignar el criterio de evidencia. No penalices una negativa honesta cuando falta información.

## Comparación futura

Mantén una partición reservada que no haya intervenido en selección, redacción de prompts o entrenamiento. Compara el mismo conjunto, opciones y rúbrica entre **base**, **base + recuperación de fuentes** y eventual **base + adaptador**. Revisa tasas de citas inventadas y errores graves por separado: una media mejor no compensa inventar fuentes. Repite con más casos y revisión por más de una persona antes de concluir que hubo mejora.

La primera decisión práctica será si el corpus consultable aumenta la calidad. El entrenamiento QLoRA es una hipótesis posterior, no un hito logrado.
