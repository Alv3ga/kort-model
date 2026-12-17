# Arranque de Kort · especialidades y prueba de valor

[English](arranque.en.md) · 15 de diciembre de 2026

## Decisión de producto

Kort será un **núcleo local pequeño** (conversación, memoria revisable, recuperación, permisos y comprobantes de acciones) con **capacidades especializadas por tarea**. Una capacidad es un contrato de datos, herramientas permitidas y pruebas; no exige entrenar un modelo nuevo. El primer caso de uso es explicar datos de una aplicación financiera privada, sin sustituir sus motores de cálculo.

| Línea | Primer resultado verificable | Prioridad |
| --- | --- | --- |
| Finanzas | Resumen patrimonial con importes calculados por código, origen de cada cifra y explicación local revisable | Ahora |
| Personal | Preferencias temporales, citas y seguimientos con estado de ejecución | Después del primer piloto financiero |
| Escritorio | Leer, proponer, autorizar, ejecutar y comprobar cambios acotados | Después de medir el núcleo y los permisos |
| Voz y móvil | Interfaces sobre las mismas capacidades; inferencia propia del dispositivo cuando sea viable | Investigación paralela, producto posterior |

La integración con una aplicación financiera real se desarrolla en su repositorio privado. Aquí solo hay contratos genéricos, datos inventados y evaluaciones publicables. Los motores fiscal y financiero deterministas mantienen autoridad sobre números, normas y decisiones de negocio.

## Prueba que ya se puede ejecutar

```bash
node --test tests/finance-brief.test.mjs
node scripts/demo-finance.mjs
node scripts/demo-finance.mjs --model qwen3.5:4b
```

La demo usa exclusivamente `data/demo/finance-synthetic.json`. Calcula en céntimos enteros y muestra la fuente de cada importe. El modelo opcional habla con Ollama en `127.0.0.1`; su texto es un borrador. Una barrera conservadora oculta borradores que introducen cifras no presentes en el resumen. **Esa barrera no valida causalidad, lenguaje natural, privacidad del sistema operativo ni todos los formatos numéricos; no autoriza datos reales o consejos financieros.**

La conversación local (`scripts/kort.mjs`) guarda memoria con recibo, responde al resumen financiero de esta demo desde el código y consulta el historial local de Founder en solo lectura. La ruta es `--founder-observer` o `KORT_OBSERVER`; si no se indica, se usa la ruta local por defecto. Se valida el archivo, se abre solo lectura y no se copia. Si falta, Kort dice que el observador local no está. Si no se puede leer, dice que no se pudo leer. Si la observación supera dos horas, dice que el registro está obsoleto. Ninguna de esas lecturas afirma que haya un proceso en ejecución ni consulta GitHub.

Borrar es una baja lógica. En Windows un perfil nuevo cifra el JSON y envuelve la clave con el almacén del sistema. Si ese almacén o la clave no están, un perfil nuevo no se crea en texto claro. Un perfil ya creado no se convierte, no se migra y no se borra. `--sintetico` exige un `--home` distinto del perfil privado, usa una clave de prueba y no toca la clave del sistema. Conversar exige una credencial que permanece en el perfil. No crea avisos ni conecta cuentas. No uses datos reales: el historial conserva los valores.

Para usarlo desde el acceso de escritorio ya existente, abre Kort y deja su consola. Cerrar solo el navegador no detiene el servicio. Cerrar esa consola lo detiene. No cierres otros programas.

El cliente de escritorio ya existente es quien lee el observador. Entrega esa lectura al servicio de conversación por loopback, sin copiar el archivo y sin abrir otro almacén. Si esa entrega no llega, el servicio intenta la ruta explícita. Si tampoco puede verla, dice que el observador local no está.

La memoria y la sesión no guardan el nombre del modelo. Cambiar `--model` no las reescribe. Al reabrir, el turno siguiente ve los anteriores. El harness `scripts/harness.mjs` puntúa esos contratos sin modelo; Qwen solo se usa cuando se pide aparte. Una aplicación local se integra con `data/contracts/aplicacion-local-v0.json`: entrega hechos de solo lectura y no crea otra memoria. El resumen financiero ficticio es el primer caso.

Un borrador preparado en la conversación es un contrato local, no un despacho. El recibo queda en `proponer` y `fallida`, y no puede pasar a confirmada. Una integración futura con el Director existente solo podría leer ese contrato después de una autorización distinta y de evidencia de ejecución gobernada. Esta versión no envía el borrador, no abre un trabajo y no añade otro orquestador.

Primera observación local: `qwen3.5:4b` dividió varios importes por diez en un borrador, que la barrera bloqueó. Es una única ejecución de desarrollo, no un benchmark del modelo.

## Método y límite de inversión

Un repositorio público para el núcleo y los ejemplos; la aplicación anfitriona y sus datos siguen privados. Un issue por resultado, una rama/PR pequeña por cambio, pruebas reproducibles y revisión semanal breve. No abrir otros frentes hasta que una demo pueda usarse.

**Experimento inicial acotado: dos semanas de trabajo efectivo, unas 12–20 horas en total.**

1. Cerrar el contrato de consulta de solo lectura y los tests sintéticos. Añadir casos de cifras, contradicciones, falta de datos, borrado y abstención.
2. En la aplicación privada, crear un adaptador de lectura que entregue un resumen mínimo con orígenes, sin copiar datos reales al repo público.
3. Medir en el Acer: precisión de cifras, respuestas que se abstienen, errores críticos, RAM/VRAM, latencia y cualquier conexión de red inesperada.
4. Decidir con resultados: seguir si una consulta financiera concreta aporta utilidad repetible y no inventa cifras; ajustar o parar si solo genera texto bonito con alto coste de mantenimiento.

Objetivo de aceptación del piloto: cálculos y fuentes correctos en todos los casos deterministas; **cero cifras inventadas mostradas** en el conjunto reservado; respuesta explícita ante información insuficiente; sin servicios externos de IA. Estos son criterios de proyecto, no resultados ya alcanzados. La calidad del texto del modelo se evalúa aparte y una validación con datos reales exige revisar seguridad y tratamiento local.

Sustituir suscripciones generales de programación, investigación o control del ordenador no es un objetivo del piloto. Un 4B puede ayudar en tareas acotadas; no se presume paridad con agentes comerciales. Más adelante se medirá por flujo de trabajo y coste real, no por una comparación abstracta de modelos.

## Herramientas de desarrollo

- **Terminal del Acer + Git + Node + Ollama:** entorno principal para editar, probar y medir la ejecución local.
- **Antigravity CLI:** ayudante opcional de programación en la misma copia Git; revisar diff y ejecutar pruebas antes de aceptar cambios. No es el motor de IA privada de Kort.
- **Google Colab:** solo para experimentos reproducibles de evaluación o ajuste que necesiten más GPU, con datos sintéticos o licenciados. Sus sesiones y hardware varían y el entorno está alojado fuera del dispositivo.
- **n8n autohospedado:** adaptador opcional para experimentar con disparadores, Ollama y aprobaciones. Kort conserva un planificador propio para citas y seguimientos, especialmente en móvil. No se integra n8n como dependencia del producto libre: su [licencia comunitaria](https://support.n8n.io/article/can-i-use-your-license-for-my-use-case) restringe que usuarios externos configuren flujos dentro de un producto. Revisar además qué datos guarda el historial de ejecuciones antes de usar cuentas personales.

En este entorno se verificó `agy` instalado y Node disponible; el acceso Git por terminal a GitHub está bloqueado por la red de la sesión. Los cambios al repo se suben mediante el conector de GitHub. Eso no altera la elección de terminal local como flujo normal en el Acer.
