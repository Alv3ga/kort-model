# Kort Model

[English](README.en.md) · [Contribuir](CONTRIBUTING.md) · [Evaluación](docs/evaluacion.md)

**Experimento abierto para mejorar un asistente local en español mediante fuentes, pruebas y, solo si aporta una mejora medible, adaptación de un modelo pequeño.**

Kort es el asistente conversacional al que aspiramos; este repositorio se ocupa de su **lenguaje, conocimiento verificable y evaluación**. No contiene la aplicación privada Kortia/WealthOS ni Founder, ni da acceso a sus datos. Estado: **inicio experimental**. No hay un modelo propio entrenado ni resultados publicados todavía.

## Primer objetivo

Responder con claridad en español, distinguir hechos de interpretaciones, citar únicamente las fuentes disponibles y reconocer incertidumbre. La selección inicial prestará atención a la tradición jurídica, filosófica, científica y cultural hispánica e hispanoamericana, en relación con Europa y otros espacios conectados históricamente, como Filipinas y Guinea Ecuatorial. Queremos estudiar aportaciones, conflictos, límites y voces afectadas; no producir un relato de adhesión política.

El conocimiento cambiante y los textos extensos irán en un corpus consultable con referencias. Un ajuste LoRA/QLoRA se estudiará después, para mejorar estilo, método y uso de fuentes si supera al punto de partida. No entrenaremos un modelo desde cero.

## Prueba local (V0)

Base provisional: [Qwen3 4B Instruct 2507](https://huggingface.co/Qwen/Qwen3-4B-Instruct-2507), disponible en Ollama como `qwen3:4b-instruct`. Es una elección para medir, no una afirmación de que ya esté adaptado para Kort.

1. Instala [Ollama](https://ollama.com/) y Python 3.10+.
2. Descarga el modelo: `ollama pull qwen3:4b-instruct`.
3. Ejecuta `python scripts/run_eval.py --model qwen3:4b-instruct` desde la raíz.
4. Abre el JSON creado en `runs/` y puntúa manualmente con [la rúbrica](docs/evaluacion.md). El archivo de resultados se queda en tu equipo.

El script solo llama a `127.0.0.1:11434`; no instala paquetes, no descarga modelos y no envía las preguntas a un servicio externo. El [conjunto piloto](data/eval/piloto_es.jsonl) contiene preguntas originales, no respuestas canónicas. **No hemos ejecutado todavía esta prueba en el Acer**.

## Qué se puede aportar

- Preguntas difíciles y respuestas de referencia **redactadas por ti**, con enlaces a fuentes primarias y fechas.
- Fichas de fuentes con titular, institución, URL, licencia, edición, ámbito y limitaciones.
- Correcciones de español, traducciones inglesas revisadas por personas y criterios de evaluación.
- Propuestas de código pequeño y reproducible para búsqueda, citas y comparación de modelos.

Lee [CONTRIBUTING.md](CONTRIBUTING.md) antes de enviar una propuesta. No subas libros, documentos completos, pesos, historiales privados, datos de salud o finanzas, credenciales ni contenidos de las aplicaciones privadas. El código y la documentación original del repositorio se publican bajo [Apache-2.0](LICENSE); los materiales de terceros conservan sus licencias y se evalúan caso por caso.

## Próximos hitos

1. Ejecutar el piloto local y publicar resultados **agregados**, sin conversaciones personales.
2. Ampliar a 30–50 casos con revisión humana y división entre desarrollo y prueba.
3. Registrar fuentes primarias reutilizables y construir búsqueda local con citas.
4. Comparar base vs. base + fuentes; solo después valorar un LoRA pequeño.
5. Conectar el componente a Kortia mediante una interfaz local y permisos separados.

Este proyecto acepta críticas fundadas, perspectivas distintas y mejoras concretas. Una afirmación histórica debe poder discutirse con fuentes.
