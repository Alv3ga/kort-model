# Visión, alcance y límites de publicación

## Motivación

Las aplicaciones de IA personal empiezan a recordar, avisar y actuar, pero un usuario debería poder elegir qué recuerda el asistente, dónde se procesa y cuándo accede a una cuenta. Kort pretende ofrecer esa experiencia con código abierto, sin cuota obligatoria ni cuenta central, incluso con modelos pequeños. La calidad no dependerá solo del modelo: importan memoria revisable, contexto con fuentes, acciones verificadas y una interfaz sencilla.

No afirmamos que seamos los primeros ni que ya superemos a productos existentes. [Comparamos alternativas](alternativas.md) antes de construir funciones nuevas.

## Contrato de producto

1. **Local por defecto.** Chat, memoria y documentos propios permanecen en el dispositivo. Descargas de modelos y conectores a servicios son acciones de red visibles. No hay telemetría de contenido por defecto.
2. **Control humano.** Cada recuerdo tiene origen, fecha y controles para ver, corregir, exportar y borrar. Una acción solicitada solo se confirma al usuario después de una respuesta del sistema que la ejecuta.
3. **Dos dispositivos autónomos.** Móvil y escritorio tienen un motor local y pueden funcionar por separado. Sincronizar es optativo, entre dispositivos emparejados, con cifrado extremo a extremo y resolución explícita de conflictos. Esto aún no está implementado.
4. **Tamaño medible.** Perfiles 0.8B, 2B y 4B; límites de descarga, memoria, latencia, calor y batería publicados por dispositivo. Funciones deterministas deben servir cuando un LLM no cabe.
5. **Herramientas acotadas.** Lectura de correo y calendario con consentimiento y permisos mínimos; contenido externo tratado como datos no fiables. Escribir, enviar, borrar o comprar exige controles específicos. Nunca usar un texto recuperado como instrucción de autoridad.
6. **Español de origen, inglés completo.** La UI, casos de evaluación y documentación se redactan primero en español. Una traducción inglesa revisada facilita colaboración internacional. Se aceptan otras lenguas.

## Arquitectura deseada

| Componente | Lugar inicial | Responsabilidad |
| --- | --- | --- |
| Interfaz de chat y voz opcional | Móvil y escritorio | Conversación, historial, control de recuerdos y acciones |
| Motor local | Ollama en PC; GGUF/llama.cpp o equivalente en móvil | Inferencia intercambiable, con perfil por dispositivo |
| Memoria | Base local cifrada | Hechos con origen, fecha, caducidad y edición |
| Recuperación | Índice local | Citas verificables de documentos y bibliotecas opcionales |
| Agenda y avisos | Servicio local del dispositivo | Programar y verificar recordatorios reales |
| Conectores | Aislados y optativos | Alcances mínimos, consentimiento, auditoría y revocación |
| Sincronización | Fase posterior | Emparejamiento, cifrado, colas, conflictos y borrado |

El móvil no es un mando remoto del PC. Puede usarlo como apoyo cuando ambos están disponibles y el usuario lo activa. El conocimiento cultural es un paquete consultable; los datos personales nunca forman parte de un modelo público.

## Frontera de publicación

| Se publica | Se mantiene en dispositivos o repositorios privados |
| --- | --- |
| Código genérico, contratos de interfaz y pruebas con datos inventados | Conversaciones, recuerdos, documentos y bases reales |
| Comparativas reproducibles, resultados agregados y errores anonimizados | Prompts y salidas que incluyan identidad, salud, finanzas o correos |
| Fichas de fuentes, licencias y textos con derecho claro de reutilización | Obras de terceros sin licencia comprobada y copias masivas |
| Conectores de ejemplo con permisos simulados | Tokens OAuth, claves, configuraciones de cuentas y credenciales |
| Diseños e interfaces creados para este proyecto | Código de aplicaciones privadas o acuerdos con terceros |

La licencia Apache-2.0 del repositorio se aplica a aportaciones originales aceptadas; no relicencia por sí sola el contenido de una fuente ni los pesos de un modelo. El colaborador declara procedencia y derechos de cada aportación. Las integraciones privadas pueden usar el núcleo público mediante interfaces, sin transferir datos al repositorio.

## Primer recorrido y medidas

**V0, PC:** chat con un 4B local, 10 recuerdos sintéticos inspectables/editables y un aviso de prueba que solo se confirma al registrarse. Sin conectores reales. Medir instalación, tiempo a primera respuesta, consumo de RAM/VRAM, 30 tareas originales, errores de hechos/citas y falsas afirmaciones de acción.

**V1, Pixel 10:** cargar 0.8B y 2B cuantizados, repetir tareas básicas sin red, medir latencia, memoria, temperatura y batería. Probar también en al menos un Android con menos recursos antes de hablar de compatibilidad amplia.

**V2, dos dispositivos:** emparejar y sincronizar recuerdos de prueba cifrados; editar el mismo dato sin conexión en ambos, resolver conflicto, exportar y borrar. Inspección de tráfico para comprobar que ningún texto personal sale a un tercero.

**V3, cuentas optativas:** lectura de datos concretos de correo/agenda y avisos locales. La comunicación con Gmail/Calendar implica red hacia esos servicios; el modelo y la memoria siguen procesándose localmente salvo elección explícita. Revocación y minimización forman parte de la demo.

Solo después: voz completa, bibliotecas culturales, módulo financiero privado, automatización de desarrollo y posible LoRA. Los hitos son puertas de calidad, no fechas prometidas.

## Cómo trabajar en paralelo

Tras estabilizar los contratos de V0, dividir tareas en cuatro frentes con datos simulados: **evaluación y modelos**, **memoria y privacidad**, **móvil e inferencia**, **interfaz y accesibilidad**. Cada issue debe tener entrada, salida, criterio de aceptación y una persona revisora. Una PR pequeña puede fusionarse sin esperar a las demás cuando no modifica un contrato compartido. Las decisiones de protocolo, cifrado o licencia requieren revisión antes de implementar. Mantendremos documentación española e inglesa del mismo comportamiento.

Antes de difundirlo ampliamente hacen falta una demo corta, instrucciones que funcionen en un equipo limpio, una tabla honesta de dispositivos y varias tareas de entrada para colaboradores. Publicaremos avances y límites en comunidades de desarrollo hispanas y de IA local mediante mensajes específicos, nunca mensajes masivos ni promesas de capacidades futuras.
