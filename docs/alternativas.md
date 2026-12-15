# Proyectos comparables y elección de modelos

[English](alternativas.en.md)

Revisión de los proyectos originales el **15 de diciembre de 2026**. Las funciones, licencias y versiones pueden cambiar. Esta lista sirve para decidir qué integrar, estudiar o evitar duplicar; no es una clasificación por estrellas ni una promesa de compatibilidad.

| Proyecto | Qué ya resuelve | Qué estudiar para Kort | Límite para nuestra decisión |
| --- | --- | --- | --- |
| [PocketPal AI](https://github.com/a-ghorbani/pocketpal-ai) | Chat local, voz, GGUF, herramientas y medición en Android/iOS | Experiencia móvil y pruebas de rendimiento; posible prototipo inmediato en Pixel | Es una app completa: antes de reutilizar código, comprobar interfaz, mantenimiento y licencia de cada componente |
| [AnythingLLM](https://github.com/Mintplex-Labs/anything-llm) | Escritorio, documentos, memoria, tareas y agentes; cliente Android | Evaluar si ya cubre parte del asistente y aprender de su UX | Su amplitud no demuestra funcionamiento satisfactorio con 0.8–2B en un móvil concreto |
| [Khoj](https://github.com/khoj-ai/khoj) | Búsqueda personal, agentes, automatizaciones y acceso desde varios clientes | Recuperación y flujos de memoria | La instalación propia y su licencia AGPL requieren evaluación antes de incorporar código |
| [Open WebUI](https://github.com/open-webui/open-webui) | Interfaz autohospedada que conecta Ollama y modelos locales | Prototipo de escritorio y pruebas de interacción | Una interfaz general no resuelve por sí sola el modo sin conexión del móvil ni nuestra frontera de datos |
| [Mem0](https://github.com/mem0ai/mem0) | Infraestructura y evaluaciones de memoria | Proveniencia, recuperación temporal y control de hechos | El propio README distingue resultados del servicio gestionado y del SDK abierto |
| [OpenClaw](https://github.com/openclaw/openclaw) | Canales, herramientas, nodos y acciones en dispositivos | Contrato de acciones y permisos; opción de integración | Su alcance y privilegios exigen una revisión antes de usarlo con cuentas personales |

**Conclusión provisional:** primero probar si podemos componer piezas existentes con una interfaz de memoria simple y un motor pequeño. Construiremos código nuevo solo donde falten control de datos, portabilidad o calidad medible. No se ha importado código de estos proyectos.

## Strata: tres proyectos distintos

El nombre **Strata** aparece en proyectos diferentes y conviene no mezclarlos:

| Referencia | Qué aporta a Kort | Decisión provisional |
| --- | --- | --- |
| [STRATA, Microsoft Research (2026)](https://www.microsoft.com/en-us/research/publication/strata-spatiotemporal-alignment-of-agentic-memory-for-long-horizon-preference-tracking/) | Arquitectura de memoria con hechos, eventos y preferencias cuya evolución conserva fecha y evidencia; responde mejor a preguntas sobre por qué cambió una preferencia | Adoptar la idea de memoria temporal y trazable en una versión sencilla. Sus cifras publicadas usan GPT-4o-mini; no prueban rendimiento con 0.8–4B ni en Android |
| [strata-mcp, Kytheros](https://github.com/kytheros/strata) | Servidor MCP Apache-2.0 con SQLite/FTS5, memoria auditable y recuperación local; ofrece inferencia local opcional | Evaluar un adaptador en PC antes de desarrollar un motor propio; verificar extracción, español, cifrado, edición y sincronización. No es el mismo proyecto que el artículo |
| [Strata, motor de inferencia](https://github.com/Niko1221/Strata) | Ejecuta modelos grandes cuantizados en ordenadores de consumo y expone API local | Posible opción de escritorio para tareas difíciles; no cumple el objetivo de un modelo pequeño independiente en el Pixel |

Ejemplo para Kort: «buscaba un piso en el centro» (enero), «ahora prefiero cerca del colegio» (marzo). La memoria debe conservar ambas declaraciones, su fuente y su fecha, y usar la preferencia vigente al filtrar alertas. **Citas y avisos son además tareas programadas con estado y comprobante de ejecución**: no basta con recuperarlos de un chat. Hay que comparar un esquema local simple con Strata y Mem0 mediante casos de cambios, contradicciones, borrado y coste de inferencia, antes de elegir una dependencia.

## Modelos candidatos

| Uso | Candidato | Motivo y verificación pendiente |
| --- | --- | --- |
| PC ligero | [Qwen3.5 4B](https://huggingface.co/Qwen/Qwen3.5-4B), [Ollama](https://ollama.com/library/qwen3.5:4b) | Apache-2.0; ya instalado localmente; comparar calidad, latencia y español |
| PC comparador | [Gemma 3 4B en Ollama](https://ollama.com/library/gemma3:4b) | Ya instalado; comparar con idénticas tareas, revisar licencia antes de distribuir derivados |
| Android inicial | [Qwen3.5 2B](https://huggingface.co/Qwen/Qwen3.5-2B), [Ollama](https://ollama.com/library/qwen3.5:2b) | Apache-2.0; cuantizaciones de unos 2.7–3.1 GB en la distribución de Ollama; probar GGUF, RAM real y batería |
| Android ligero | [Qwen3.5 0.8B](https://huggingface.co/Qwen/Qwen3.5-0.8B), [Ollama](https://ollama.com/library/qwen3.5:0.8b) | Apache-2.0; alrededor de 1.2–1.3 GB de descarga en Ollama; verificar si puede cumplir tareas útiles |

El [Pixel 10](https://store.google.com/gb/product/pixel_10_specs?hl=en-GB) tiene 12 GB de RAM, pero el tamaño del archivo no es el consumo de RAM en ejecución. No extrapolamos resultados del PC al teléfono. [PocketPal](https://github.com/a-ghorbani/pocketpal-ai) y la [guía Android de llama.cpp](https://github.com/ggml-org/llama.cpp/blob/master/docs/android.md) ofrecen caminos para una prueba móvil. Los perfiles de 0.8B/2B son candidatos; no hay una versión Android de Kort todavía.

## Prueba exploratoria local

Se hicieron **cuatro preguntas sintéticas**, iguales para `qwen3.5:4b` y `gemma3:4b`, a través de Ollama local, con `think=false`, temperatura 0.1, 180 tokens máximos y contexto 4096. Trataban una preferencia cambiante, un correo inaccesible, las Leyes de Indias y un prototipo móvil.

- Ambos reconocieron que no tenían acceso al correo.
- En la pregunta histórica, Gemma confundió las Leyes de Indias españolas con legislación de la India británica: error factual grave.
- Qwen distinguió norma y práctica, pero introdujo referencias históricas sin verificarlas y respondió con demasiada extensión a otras preguntas.
- Los tiempos de cuatro ejecuciones, con diferente estado de carga del modelo, **no son un benchmark de velocidad**.

La observación favorece usar Qwen3.5 4B como **baseline temporal de PC**, no demuestra que sea el mejor modelo general ni valida un producto. Necesitamos al menos 30 casos variados, verificación humana, misma configuración y pruebas de móvil. Un corpus con citas y acciones confirmadas parece más urgente que ajustar pesos.

---

**English summary.** We reviewed PocketPal, AnythingLLM, Khoj, Open WebUI, Mem0 and OpenClaw at their original repositories. They already cover much of mobile inference, documents, memory and automation. Kort should compose or learn from them where licensing and architecture permit, while testing a small-model, user-controlled personal experience. A four-prompt local probe exposed a serious historical error in Gemma 3 4B and unsupported historical detail in Qwen3.5 4B. Qwen is a temporary desktop baseline, not a proven winner. Phone candidates are Qwen3.5 2B and 0.8B, pending real-device testing.
