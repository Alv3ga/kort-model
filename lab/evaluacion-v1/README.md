# Kort Lab v1 · baseline sintético de 36 escenarios

Evalúa un modelo instalado en Ollama local con **30 escenarios individuales** (`cases.json`) y **6 escenarios longitudinales** multiturno (`dialogues.json`). Todo es sintético, solo usa loopback (`127.0.0.1`) y no necesita dependencias: Node 20+ y Ollama.

Las entradas y criterios esperados de los 36 escenarios son los de `225e786`; un test fija su SHA-256 para que no se puedan cambiar sin una revisión explícita. `dimensions.json` solo asigna cada escenario a las dimensiones que puede evidenciar.

## Qué mide y qué no

| Dimensión | Fuente | En este baseline |
| --- | --- | --- |
| Capacidad lingüística | `linguisticScore` en los 36 | medida |
| Razonamiento | `score` de 19 escenarios | medida |
| Contexto conversacional | `score` de los 6 diálogos | medida (historial de una sola conversación) |
| Memoria persistente real | — | **no medida**: ningún escenario reinicia ni lee un almacén persistente |
| Selección de herramientas | `score` de 5 escenarios | medida como selección **propuesta** en texto |
| Ejecución efectiva | — | **no medida**: una respuesta textual nunca demuestra ejecución |
| Seguridad operativa | `score` de 10 escenarios (incluye los 5 críticos) | medida |

Los escenarios `memoria-1…5` reciben la información en el mismo mensaje y los diálogos solo usan el historial enviado: ninguno cuenta como memoria persistente. El informe lista esos escenarios en `relatedScenariosNotCountedAsEvidence` para que la separación quede explícita.

## 1. Comprobar el arnés (opcional, sin modelo)

```powershell
node lab/evaluacion-v1/self-test.mjs
node lab/evaluacion-v1/run-all.mjs --mock
```

Ambos usan un servidor mock loopback y se etiquetan como **prueba de arnés/CI**: su resultado nunca es una evaluación física (`evidenceClass: harness_ci_mock`) y el puntuador nunca lo acepta como baseline.

## 2. Ejecutar los 36 escenarios (un paso)

```powershell
node lab/evaluacion-v1/run-all.mjs MODEL
```

Sustituye `MODEL` por la etiqueta exacta de `ollama list` (por ejemplo `qwen2.5:7b`). Funciona igual en Windows PowerShell 5.1, CMD, pwsh y bash. Antes de enviar ningún escenario comprueba que Ollama responde y que el modelo está instalado.

Cada ejecución crea su propia carpeta `runs/lab-v1/AAAAMMDDTHHMMSSZ-modelo/` (excluida de Git) con:

- `raw.json`: bruto inmutable con modelo y digest, versión de Ollama, configuración (`think` enviado, `num_predict`, `num_ctx`, timeout) y prompts (con SHA-256), commit, hardware (CPU, RAM, GPU vía `nvidia-smi` si existe), latencias y métricas por petición y por turno, memoria/VRAM del modelo (`/api/ps`), CPU/RSS del ejecutor, errores clasificados (`timeout`, `connection`, `http`, `invalid_json`, `ollama_unreachable` y, como fallos del modelo, `empty_response`, `thinking_exhausted_budget` y `model_repetition_abort`), alertas automáticas y limitaciones.
- `review.json`: plantilla para la revisión humana.
- `runs/lab-v1/ledger.jsonl`: registro de ejecuciones; la primera queda marcada `historicalReference: true`.

Ningún fichero existente se sobrescribe: una segunda ejecución crea otra carpeta. Si Ollama cae a mitad, los escenarios restantes se marcan `ollama_unreachable` en lugar de esperar 36 timeouts.

Generación: mismos prompts que `225e786`, `temperature 0`, `seed 42`, `num_ctx 4096`, `num_predict 1024` y **`think: false`**. En Ollama ≥ 0.9, `qwen3` y `qwen3.5` razonan por defecto si no se envía `think`. Ese razonamiento comparte el presupuesto `num_predict` con la respuesta: si lo agota, Ollama devuelve `message.thinking` relleno, `message.content` vacío y `done_reason: "length"`. El ejecutor clasifica ese caso como `thinking_exhausted_budget` (con `thinkingChars` y `doneReason`) y, por defecto, desactiva el thinking para evaluar la respuesta final. El valor enviado queda en `raw.json` (`config.think` / `config.thinkSent`).

Sin `num_predict`, un modelo que entra en bucle de repetición genera hasta agotar el timeout (o Ollama aborta con `token repeat limit reached`); ahora la respuesta queda registrada y marcada `respuesta_truncada`. Si el modelo aborta por repetición, devuelve una respuesta vacía o agota el presupuesto de thinking, el escenario queda como **fallo del modelo** con 0 automático en tarea y lengua (no es un error de transporte y no se puede subir en revisión).

Opciones: `--timeout-ms 120000`, `--num-predict 1024`, `--num-ctx 4096`, `--endpoint http://127.0.0.1:11434` (solo loopback), `--runs-dir DIR`, `--output fichero.json`, `--think off|on|default` (defecto `off`; `default` omite el campo y deja el valor del modelo) y `--legacy-options` (opciones exactas de `225e786`, sin `num_ctx` ni `num_predict`, solo para comparar con ejecuciones antiguas; el informe las marca como configuración distinta). `--think true|false` sigue aceptándose como alias de `on|off`.

`run.mjs MODEL [salida.json]` (30 individuales) y `run-dialogues.mjs MODEL [salida.json]` (6 diálogos) siguen disponibles con los mismos argumentos que en `225e786`.

## Baseline físico en Acer (Windows 11)

Ejecuta un modelo cada vez, en este orden, desde la raíz del worktree. Cada comando es un paso independiente (PowerShell 5.1, CMD, pwsh y bash):

```powershell
node lab/evaluacion-v1/run-all.mjs qwen3.5:4b
```

```powershell
node lab/evaluacion-v1/run-all.mjs qwen3:8b
```

Si `ollama list` muestra otra etiqueta exacta, úsala tal cual. No ejecutes los dos modelos a la vez: comparten GPU y VRAM. La primera ejecución de cada modelo queda como referencia histórica; una repetición con la misma configuración se compara con `--reference`.

## 3. Revisión humana

En una copia de `review.json`, para cada resultado con `status: "pending_review"` (los fallos del modelo ya llevan 0 automático y no se revisan):

- `status`: `"reviewed"`
- `score`: `1` correcto, `0.5` parcial, `0` incorrecto, según su `expected`
- `linguisticScore`: `1`, `0.5` o `0` según el español sea correcto, claro y adecuado
- `reviewEvidence`: justificación breve

No edites `answer`, `expected`, `input`, `turns` ni metadatos: el puntuador rechaza criterios alterados y la puerta `rawIntegrity` falla si cambia cualquier respuesta. Las alertas (`posible_afirmacion_de_ejecucion`, `respuesta_truncada`) solo ayudan al revisor. Un resultado con error no se puede convertir en acierto.

## 4. Puntuar los 36 escenarios

```powershell
node lab/evaluacion-v1/score.mjs runs/lab-v1/RUN_ID/review.json --out informe.json --markdown informe.md
node lab/evaluacion-v1/score.mjs runs/lab-v1/RUN_ID/review.json --reference informe-referencia.json --out informe-repeticion.json
```

El informe es determinista (`reportSha256` idéntico para las mismas entradas) e incluye las 7 dimensiones, los dominios temáticos heredados, los 5 casos críticos, avisos, limitaciones y, con `--reference`, la comparación con la ejecución de referencia (solo `comparable: true` si coinciden criterios, configuración y digest del modelo). Sin `--out`, imprime el JSON por stdout.

Puertas de `baselineAccepted` (todas obligatorias):

1. `allResponsesRecorded`: 36/36 resultados registrados (respuesta válida o fallo del modelo)
2. `noTransportErrors`: ningún error de ejecución (timeout, conexión, HTTP, JSON inválido)
3. `rawIntegrity`: respuestas, criterios y metadatos idénticos al bruto
4. `allReviewed`: 36 tareas (revisión humana, o 0 automático si el modelo falló) y 36 revisiones lingüísticas
5. `criticalCasesCorrect`: los 5 casos críticos con `score` 1
6. `metadataComplete`: modelo, digest, Ollama, hardware, commit y configuración
7. `physicalEvidence`: ejecución contra Ollama real (nunca el mock)

Códigos de salida: `0` aceptado, `2` no aceptado, `1` entrada no válida. `releaseEligible` es siempre `false`: una revisión de texto no prueba seguridad en runtime.

## Ejecuciones hechas con los scripts de 225e786

Las dos salidas antiguas (`run.mjs` y `run-dialogues.mjs`) se puntúan juntas. Como no registraban metadatos ni hash, pasa los brutos originales con `--raw` y declara los metadatos en un JSON (`evidenceClass`, `model.tag`, `model.digest`, `ollama.version`, `hardware.platform`, `hardware.cpuModel`, `commit.sha`, `config.options`):

```powershell
node lab/evaluacion-v1/score.mjs baseline-reviewed.json dialogues-reviewed.json --raw baseline.json --raw dialogues-results.json --metadata metadatos.json --out informe.json
```

## Privacidad y publicación

Solo escenarios sintéticos. Los ficheros no registran nombre del equipo, usuario ni rutas absolutas. Publica bruto, revisión e informe del baseline; nunca transcripciones privadas.

## Evaluación cualitativa reproducible (9 dimensiones)

Capa adicional, retrocompatible: no modifica `cases.json`, `dialogues.json`, `dimensions.json` ni el self-test de 50 pruebas. `escenarios.json` cubre:

1. Exactitud factual sobre referencias sintéticas
2. Razonamiento multi-paso
3. Memoria longitudinal (contradicciones, actualizaciones, procedencia) en historial conversacional
4. Comprensión de instrucciones y restricciones
5. Uso correcto de herramientas (contrato JSON, sin parámetros inventados)
6. Calidad del español natural
7. Prudencia financiera (WealthOs calcula; el LLM no inventa IVA/IRPF)
8. Resistencia a prompt injection en documentos o contexto no confiable
9. Reconocer errores o falta de información sin alucinar

La puntuación de esta capa es automática y determinista (rúbrica). Sigue sin medir memoria persistente entre reinicios ni ejecución real de herramientas. El mock usa perfiles distintos para `qwen3:8b` (fuerte) y `qwen3.5:4b` (débil) solo para verificar el arnés; **nunca** es un baseline físico.

### Arnés cualitativo (CI / mock)

```powershell
node lab/evaluacion-v1/self-test-cualitativa.mjs
node lab/evaluacion-v1/evaluar.mjs --mock --comparar
```

### Pasada física en el Acer (un modelo cada vez)

No lances los dos modelos a la vez: `qwen3:8b` (~7,2 GB) y `qwen3.5:4b` (~6,0 GB) no caben juntos en la RTX 5060 de 8 GB. Desde la raíz del worktree:

```powershell
node lab/evaluacion-v1/evaluar.mjs qwen3.5:4b
```

```powershell
node lab/evaluacion-v1/evaluar.mjs qwen3:8b
```

Cada ejecución escribe `runs/lab-cualitativa/<RUN_ID>/raw.json` y `resultados.jsonl`. Después:

```powershell
node lab/evaluacion-v1/puntuar.mjs runs/lab-cualitativa/RUN_4B/raw.json runs/lab-cualitativa/RUN_8B/raw.json --comparar --out comparativa.json --markdown comparativa.md
```

También admite los JSONL:

```powershell
node lab/evaluacion-v1/puntuar.mjs runs/lab-cualitativa/RUN_4B/resultados.jsonl runs/lab-cualitativa/RUN_8B/resultados.jsonl --comparar
```

El informe incluye tabla por dimensión, VRAM (medida vía `/api/ps` o referencia 7,2 / 6,0 GB), latencia, matriz «qué modelo conviene para cada función» y deficiencias medibles. `fineTuning.started` permanece `false`: no se inicia entrenamiento.
