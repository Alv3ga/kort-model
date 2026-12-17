# Kort · asistente personal local para modelos pequeños

[English](README.en.md) · [Arranque y especialidades](docs/arranque.md) · [Visión y límites](docs/vision.es.md) · [Proyectos comparables](docs/alternativas.md) · [Contribuir](CONTRIBUTING.md) · [Comunidad](docs/comunidad.md)

**Un asistente personal libre y gratuito que recuerde lo que tú decidas, te ayude con tareas cotidianas y funcione en ordenador y móvil sin depender de un servicio de IA.** Diseño en español y una traducción inglesa inicial pendiente de revisión humana.

**Estado — 17 de diciembre de 2026:** proyecto experimental. Hay un prototipo de conversación local con memoria en el perfil del usuario y consulta de solo lectura del observador de Founder. Sigue sin haber app, sincronización cifrada ni modelo Kort entrenado.

## Para quién y para qué

Queremos que alguien con un teléfono corriente y un ordenador normal pueda hablar con un asistente, consultar recuerdos que controla, recibir avisos y trabajar con sus propios documentos. Debe seguir siendo útil sin cuenta ni suscripción. Después de descargar el modelo, el chat básico y la memoria local deben funcionar sin conexión. Correo, calendarios o búsquedas externas necesitan red y autorización específica.

**Primera experiencia objetivo:** «Recuerda que prefiero entrenar los martes; enséñame lo que has guardado, corrígelo y avísame mañana». El asistente no debe decir que creó el aviso hasta que el servicio local confirme la acción. La persona puede inspeccionar, editar, exportar y borrar su memoria.

**Recorridos posteriores:** recordar una cita; repetir una búsqueda autorizada de pisos o empleos y avisar solo de novedades; proponer una respuesta a un correo para revisión; y usar el ordenador para abrir, leer, editar y comprobar tareas mediante herramientas locales. Las búsquedas y el correo requieren conexión con el servicio correspondiente. La ejecución en el ordenador tendrá permisos por tarea, registro y comprobación del resultado.

## Cómo caben modelos pequeños

- **Ordenador:** candidato inicial `qwen3.5:4b`, ya disponible en nuestra máquina de prueba. Se compara con `gemma3:4b`; ninguno se declara ganador universal.
- **Móvil:** candidatos Qwen3.5 2B y 0.8B cuantizados, sujetos a pruebas de latencia, memoria, temperatura y batería. El Pixel 10 es el primer dispositivo de prueba, no el requisito mínimo del proyecto.
- **Mismo producto, modelos distintos:** el teléfono debe poder responder por sí mismo; si se empareja con un ordenador, puede pedirle tareas más pesadas por un canal cifrado elegido por el usuario. El núcleo no se ata a un proveedor o una familia de pesos.
- **Conocimiento y acciones:** fuentes recuperables, memoria editable y herramientas con permisos explícitos hacen más por un modelo pequeño que prometer entrenamiento desde cero. Solo probaremos LoRA/QLoRA si mejora una evaluación reservada.

La aspiración de accesibilidad incluye un modo más ligero y funciones útiles sin LLM para equipos incapaces de cargar 2B. «Para todos» es un objetivo de compatibilidad que hay que medir, no una garantía actual.

## Qué es público

Código genérico, especificaciones, ejemplos sintéticos, preguntas originales, resultados agregados, documentación, fichas de fuentes con derechos verificados y adaptadores construidos con datos ficticios. El corpus de pensamiento hispánico, hispanoamericano y sus conexiones europeas, filipinas y ecuatoguineanas es **una biblioteca opcional**: se estudiará críticamente con fuentes y perspectivas diversas, sin imponer una visión política.

## Qué queda privado

Conversaciones, memoria real, Gmail, agenda, salud, patrimonio, documentos familiares, claves, tokens y telemetría identificable. Tampoco se copian aquí repositorios privados, código de integraciones comerciales ni textos ajenos sin permiso. Abrir el código no abre los datos de nadie. Consulta las reglas de [publicación y arquitectura](docs/vision.es.md).

## Primera prueba reproducible

Con [Ollama](https://ollama.com/) y Node.js 18+:

```bash
ollama pull qwen3.5:4b
node scripts/run_eval.mjs --model qwen3.5:4b
```

El script usa solo `127.0.0.1:11434`, produce resultados en `runs/` (excluido de Git) y ejecuta [preguntas sintéticas sobre el asistente](data/eval/asistente_v0.jsonl). Consulta la [rúbrica](docs/evaluacion.md). Hay un piloto cultural separado en `data/eval/piloto_es.jsonl`, invocable con `--input`. La prueba rápida de dos modelos descrita en [alternativas](docs/alternativas.md) es exploratoria; todavía falta evaluación completa y prueba real en móvil. `run_eval.mjs` mide el modelo sin la memoria del prototipo.

## Conversación local

```bash
node --test tests/memory-store.test.mjs tests/founder-status.test.mjs tests/conversation.test.mjs tests/ollama-client.test.mjs
node scripts/kort.mjs --say "recuerda que prefiero entrenar los martes"
node scripts/kort.mjs --say "enséñame lo que has guardado"
node scripts/kort.mjs --say "estado de Founder"
node scripts/kort.mjs
node scripts/kort.mjs --serve
```

La memoria y la sesión quedan en `%USERPROFILE%\.kort-local`, fuera del repositorio. El contrato público está en `data/contracts/memoria-v0.json`: identificador, origen, fecha, valor, estado y versión, más un recibo `solicitada`, `confirmada` o `fallida`. Guardar, corregir y borrar solo se confirman después de escribir; un aviso o un correo sin herramienta queda fallido. Borrar es una baja lógica: el recuerdo sale de la lista activa, y el historial y los recibos conservan el valor. En Windows, un perfil nuevo cifra esos JSON con AES-256-GCM y guarda la clave fuera del archivo, envuelta por el almacén del sistema. Un perfil que ya está en texto claro no se convierte, no se migra y no se borra. Si no hay almacén seguro, un perfil nuevo no se crea en texto claro. Borrar sigue siendo una baja lógica. No guardes datos reales: la baja no elimina el historial. Una decisión pendiente muestra la fecha observada y no ejecuta nada. Pedir un borrador deja un recibo fallido que no puede confirmarse ni inicia Founder. Ese borrador es un contrato local, no un despacho al Director. Un segundo proceso no escribe el mismo perfil: si el que tenía el bloqueo ya no existe, el siguiente arranque lo recupera y conserva los recibos. `--serve` escucha únicamente en `127.0.0.1:8794`, crea una credencial local que no se imprime ni se publica, y exige esa credencial, el host de loopback y `Content-Type: application/json` para conversar o exportar. No abre otro panel ni acepta otro origen. El modelo, si Ollama responde en `127.0.0.1:11434`, solo redacta. La consulta de Founder recibe la lectura del cliente existente, sin copiar el archivo. Si esa lectura no llega, usa `--founder-observer`, `KORT_OBSERVER` o la ruta local por defecto, en solo lectura. No llama a GitHub. Si falta, dice que el observador local no está. Si no se puede leer, dice que no se pudo leer. Si la observación supera dos horas, dice que el registro está obsoleto. Un registro no demuestra que el equipo esté encendido ni que haya un proceso en ejecución. `--sintetico` exige un `--home` distinto del perfil privado y no usa la clave del sistema. `--sample` usa `data/demo/founder-status.json`. Para usarlo, abre el acceso de escritorio ya existente y deja su consola: cerrar solo el navegador no detiene el servicio; cerrar esa consola sí. No cierres otros programas.

Este prototipo reutiliza el contrato del laboratorio local: destino de loopback, borrador del modelo, control determinista de memoria y de autorización, y abstención cuando falta evidencia. No copia datos privados ni activa el límite térmico del banco de pruebas.

## Piloto activo

La primera especialidad pública es una **consulta financiera de solo lectura** con cifras y fuentes ficticias. [Plan acotado y demo ejecutable](docs/arranque.md). Una prueba local con Qwen3.5 4B produjo importes erróneos en el texto; el prototipo bloqueó ese borrador y conservó el resumen calculado por código. No hay integración con datos reales.

## Hitos verificables

1. **V0:** benchmark repetible y prototipo de chat local con memoria inspeccionable; ningún acceso a cuentas.
2. **V1:** avisos locales y app Android que funcione sin ordenador ni red tras instalar los modelos.
3. **V2:** emparejamiento y sincronización cifrada optativa, con resolución de conflictos y exportación/borrado.
4. **V3:** búsquedas periódicas autorizadas, correo y calendario con permisos mínimos; respuestas como borradores revisables y avisos de cambios.
5. **V4:** control del ordenador por herramientas locales, primero lectura y cambios reversibles en un entorno de prueba; después tareas reales por aplicación con verificación y permiso.
6. **V5:** voz natural con reconocimiento y síntesis locales, interrupción, indicador visible de escucha y botón de parada inmediato; evaluar latencia y batería en PC y móvil.
7. **Más adelante:** bibliotecas opcionales, adaptadores privados e investigación de ajuste si supera el baseline.

El criterio de avance es una demo reproducible en dispositivos reales, no el número de funciones prometidas. [Comparación de proyectos](docs/alternativas.md) y [tareas abiertas](https://github.com/Alv3ga/kort-model/issues) muestran dónde colaborar. Código y documentación propios: [Apache-2.0](LICENSE); pesos y contenidos de terceros mantienen sus licencias.
