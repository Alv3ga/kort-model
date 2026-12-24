# Fase 1 · Matriz breve de cobertura de gobierno y seguridad

**Fecha:** 24 de diciembre de 2026.  
**Rama:** `cursor/kort-fase1-gobierno-seguridad-22e6`.  
**Base de integración en GitHub:** candidata Unified V5 `cursor/kort-unified-v5-9735` (`81bc0f56`, PR #56).  
**Commit de endurecimiento de esta rama:** `9d8d254`.  
**PR:** [#67](https://github.com/Alv3ga/kort-model/pull/67), borrador. No fusionar a `main`.

Este documento es inventario de cobertura. No sustituye contratos. No incluye rutas personales, nombres de equipo, identificadores de máquina, tokens ni datos familiares.

## Cómo leer las columnas

| Columna | Significado |
|---|---|
| Documentada | Hay un texto o contrato en el repositorio que describe la responsabilidad. |
| Implementada | Hay código o un almacén ejecutable en esta rama. |
| Aplicación efectiva | El control se aplica en runtime de forma determinista, sin depender del LLM. |
| Validación física | Prueba en Windows/Android. En esta VM **no se ha revalidado**. Si el repo publica evidencia previa, se cita; no se da por repetida aquí. |

Estados usados: **Sí**, **Parcial**, **No**, **Sin fuente canónica**, **No verificada**.

La candidata local Kort Desktop 0.1.15 no está en GitHub. Esta matriz no cubre ni reescribe soberanía de modelos remotos, validación física de 0.1.15, citas de página del RAG ni el primer demostrador de aprendizaje.

## Trabajo de Antigravity citado (solo lectura)

No hay rama Git llamada `antigravity` en este repositorio. El trabajo localizado que afecta a estas responsabilidades es:

| Referencia | Qué aporta | Relación con esta matriz |
|---|---|---|
| PR [#44](https://github.com/Alv3ga/kort-model/pull/44), rama `cursor/kort-consolidacion-candidata-v1-e235`, SHA `1f87bd052f159ac40730bcf933325d350c99ccf1` | Cierres de la auditoría independiente de Antigravity del 19/12/2026 | Identidad visual, CI Windows, puente Kortia en loopback, RAG como dato no fiable, jobs `waiting_human`, Ollama en loopback |
| `docs/verificacion/consolidacion-candidata-2026-12-19.md` | Inventario preparado para esa auditoría | Misma línea de consolidación |
| Comentarios de PR [#56](https://github.com/Alv3ga/kort-model/pull/56) del 21/12/2026, titulados «Antigravity · M02» | Pedido y ACK de revalidación física sintética de Unified V5 sobre SHA `efc46179` y evidencia previa `062bb91` | Seguridad, memoria, STOP, guardián fiscal, Bridge V3. Esta VM no repitió esa pasada física |
| Comentario de PR #56 «Antigravity · Data Foundry — M03b / M03c» | Encargo de laboratorio E08: catálogo cerrado, abstención y ejecución gobernada | Contrato de herramientas y aprendizaje; no se modificó |
| `docs/contratos/KORT_INTELLIGENCE_V5_INTEGRACION_GROK_BUILD.md` | Contrato de integración que nombra a Antigravity 02 para Kortia | Coordinación; no es un segundo motor de gobierno |

PR [#48](https://github.com/Alv3ga/kort-model/pull/48) y `docs/auditoria/PRIVACIDAD_INTEGRAL_PR43.md` son una auditoría independiente de privacidad. El documento no atribuye esa autoría a Antigravity.

## Matriz

| Responsabilidad | Archivo canónico | Versión / commit | Documentada | Implementada | Aplicación efectiva determinista | Validación física | Duplicados | Huecos |
|---|---|---|---|---|---|---|---|---|
| Arquitectura y gobierno | `docs/vision.es.md`; Founder `SECURITY_POLICY.md` y `factory/contracts/FOUNDER_SECURITY_ARCHITECTURE_GATE.md` (repo privado `Alv3ga/founder-control`); `data/contracts/founder-puente-v0.json` | visión de producto en esta rama; Founder Level 0–5; puente v0 | Parcial | Parcial | Parcial: Founder se lee en solo lectura; los controles locales no esperan a Founder | No verificada | No hay `AGENTS.md` ni `SECURITY_POLICY.md` en `kort-model`. Founder gobierna agentes; no es el runtime de Kort | No existe una constitución única de Kort, ejecutable e inmutable, que cubra soberanía, privacidad, seguridad, control humano, independencia de modelos, no comercialización de datos y aprendizaje gobernado. Se reutilizó `docs/vision.es.md` |
| Seguridad y modelo de amenazas | Controles: `src/personal-assistant/security/*.mjs`, `src/llm/deterministic-guardian.mjs`. Modelo de amenazas: issue [#6](https://github.com/Alv3ga/kort-model/issues/6) | issue #6 abierta desde 2026-12-15; guardián en V5 `81bc0f56`; endurecimiento `9d8d254` | Parcial: hay controles y la issue #6; **no hay documento canónico de modelo de amenazas** | Sí para allowlist, datos no fiables, recibos y guardián | Sí en conversación V5: `guardModelOutput` intercepta el borrador. El LLM no concede permisos | No verificada. PR #56 documenta un ACK de Antigravity sobre revalidación física de V5; no se repitió aquí | `main` público no contiene el guardián | Issue #6 sigue en backlog. El detector de mutación de políticas de `9d8d254` es una lista de patrones, no un modelo de amenazas completo |
| Soberanía local | `src/ollama-client.mjs` (`assertLoopback`); `docs/vision.es.md` punto 1 | loopback `127.0.0.1:11434` | Sí | Sí para destino loopback | Sí: un endpoint que no sea loopback falla cerrado | No verificada | Inventario de proveedores en `src/mission/provider-inventory.mjs` marca etiquetas `:cloud` | `ollamaChat` no rechaza por sí mismo un nombre de modelo `:cloud`. Ese cierre pertenece al bloque local de soberanía de modelos remotos y no se duplicó aquí |
| Permisos y mandatos | `src/personal-assistant/security/action-receipt.mjs`; `src/personal-assistant/oauth/mutation-policy.mjs` | allowlist fail-closed; `9d8d254` congela la allowlist y mantiene `EXTERNAL_MUTATIONS_LOCKED` | Parcial | Sí | Sí: mutación externa bloqueada; allowlist ya no admite `.add()` | No verificada | No hay contrato unificado de mandatos. S01 quedó como propuesta fuera de este repo | Mandatos temporales, revocables y por tarea no están unificados |
| Clasificación de datos | `src/privacy/inventory.mjs`, `src/privacy/contract.mjs`, `src/rag/secret-exclusion.mjs` | `application_purge`; PRs #43 y #48 | Parcial | Parcial | Parcial: exclusión de secretos en RAG y redacción de trazas | No verificada | Inventario de privacidad y exclusiones RAG son piezas distintas, no dos taxonomías rivales | No hay clasificación canónica público / personal / familiar / secreto con retención por clase |
| Memoria | `data/contracts/memoria-v0.json`; `src/memory-store.mjs`; privacidad en `src/memory-privacy.mjs` y `src/privacy/` | contrato v0; memoria bitemporal en V5 | Sí | Sí | Sí para guardar, corregir, borrar y purgar. Un recuerdo no amplía la allowlist | No verificada. El repo documenta pruebas de purga; esta VM no las repitió en Windows | Perfil longitudinal en `src/longitudinal/` convive con `memory-store.mjs` | La baja lógica conserva historial. La purga de aplicación no afirma destrucción forense |
| Conectores y tráfico saliente | `src/personal-assistant/oauth/google-scopes.mjs`; `src/personal-assistant/oauth/google-token-client.mjs`; `docs/vision.es.md` punto 5 | scopes readonly congelados en `9d8d254` | Sí | Sí para Gmail/Calendar readonly y fixtures | Sí: scopes de escritura rechazados; envío bloqueado | No verificada | Adaptadores fixture y HTTP readonly | Inferencia local, internet autorizado y conectores no están separados en un único registro de tráfico saliente. No se reevaluó aquí ninguna comprobación de red de bóveda |
| Identidad y credenciales | `src/personal-assistant/security/credential-store.mjs`; DPAPI en la implementación Windows de ese módulo | KORT1 / fail-closed fuera de Windows | Parcial | Sí en V5 | Sí: credencial en claro rechazada; el almacén de sistema falla cerrado fuera de Windows | No verificada | Almacén en memoria de pruebas vs almacén del sistema | El keychain real solo puede comprobarse en Windows |
| Registro real de capacidades | Documental: `docs/verificacion/KORT_UNIFIED_V5_CAPABILITY_MATRIX.md`. Runtime: `listUnifiedCapabilities()` en `src/kort-unified-runtime.mjs` | matriz V5; runtime `kort-unified-runtime-v1` | Sí la matriz documental | Parcial: el runtime comprueba si existen módulos, no si la capacidad está verificada | Parcial: inventario de solo lectura; no autoriza acciones | No verificada. La matriz V5 declara validación física Windows 574/574 para SHA `6ae2941` y deja olas posteriores pendientes; no se revalidó | `capability-inventory.mjs` de 0.1.15 no está en GitHub | No hay un registro único de «sé hacerlo / necesito supervisión / no puedo» |
| Registro de modelos autorizados | `src/intelligence/model-registry.mjs`; router `src/llm/local-model-router.mjs` | registro V5; diario `qwen3.5:4b` | Sí | Sí | Parcial: el registro y `evaluateModelSwap` son deterministas; la selección conversacional no se reaudita aquí | No verificada | `src/mission/provider-inventory.mjs` y `src/model-router.mjs` | El registro no es la única puerta de `ollamaChat`. El filtro `:cloud` del inventario no se extendió en este bloque |
| Contrato de habilidades | `src/intelligence/skill-library.mjs` | habilidades `1.0.0` / `1.1.0`; `9d8d254` impide sustituir una verificada | Parcial | Parcial | Sí para allowlist de permisos, autoescalada y rechazo de candidata que pida mutación | No verificada | `src/domains/skill-packs.mjs` declara dominios, no el ciclo de vida | Faltan procedencia estructurada, compatibilidad, caducidad, revisión, revocación y estados DRAFT→ACTIVE. El runtime de conversación no consulta esta biblioteca |
| Aprendizaje continuo | `src/procedural-rules-store.mjs` | reglas versionadas; `9d8d254` rechaza reglas que pidan cambio de permisos | Parcial | Parcial | Sí: una regla no puede persistir ni entrar al prompt si pide mutar permisos o políticas | No verificada | Laboratorio E08/E09 en ramas `lab/*` y PR #57; no es el runtime diario | No hay aprendizaje gobernado con caducidad, revisión humana y revocación. El demostrador de aprendizaje local no se duplicó |
| Ejecución gobernada | `action-receipt.mjs`; `src/tool-registry.mjs`; `src/desktop-guide/authorized-action.mjs`; STOP en la matriz V5 | fail-closed; jobs `waiting_human` | Sí | Sí | Sí: herramienta fuera de allowlist bloqueada; contenido no fiable no autoriza `gmail.send` | No verificada | Recibos de memoria (`src/receipts.mjs`) y recibos de acción personal | STOP no cancela por sí solo jobs persistentes ni misiones ya lanzadas; la matriz V5 lo documenta |
| Protección familiar | **Sin fuente canónica** | — | No | No | No | No verificada | Hay temas `familia` en memoria longitudinal; no son un control de protección | No existe motor determinista de perfiles, edades o bloqueo de contenidos |
| Sincronización | Frente J: `src/device-sync/` y `docs/sync/PROTOCOLO_CIFRADO_ACER_PIXEL.md`. Pila previa: `src/personal-assistant/sync/` | `device-sync` con X25519/SAS; sync v0 conservado | Sí | Parcial | Sí en laboratorio loopback: cifrado, anti-replay, bind local | No verificada. Android no comprobado aquí | **Duplicada:** `src/device-sync/*` y `src/personal-assistant/sync/*` | `docs/vision.es.md` aún dice que la sincronización cifrada no está implementada. No hay cliente Android cifrado verificado en este bloque |
| Recuperación | `src/privacy/contract.mjs`; diario de purga; rollback de modelo en `evaluateModelSwap`; rollback documental en la matriz V5 §21 | `application_purge` | Sí | Parcial | Sí para purga de aplicación y rechazo de swap de modelo | No verificada | Rollback de consolidación de memoria en `src/intelligence/memory-consolidation.mjs` | No hay rollback automático de índices RAG. La purga no es destrucción forense |
| Actualizaciones y rollback | `docs/entregas/KORT_WINDOWS_INSTALABLE_SINTETICA.md`; `docs/verificacion/KORT_UNIFIED_V5_CAPABILITY_MATRIX.md` §21; `.github/workflows/synthetic.yml` | instalable sintético; CI de tests | Parcial | Parcial: hay build Windows; no hay actualizador firmado | Parcial: un test rojo hace fallar CI; el build Windows del workflow tiene `continue-on-error: true` | No verificada | Portable y NSIS | Sin firma Authenticode, sin SBOM, sin gate de secretos/licencias. `main` no tiene checks obligatorios. Un fallo crítico de test no bloquea por sí solo la promoción |
| Identidad visual | `docs/contratos/KORT_VISUAL_INTEGRATION_KIT_V3.md`; `docs/verificacion/kort-v3-asset-hash-provenance.md` | `PENDING_HUMAN_APPROVAL`; 19 PNG/ICO | Sí | Sí: activos originales en el árbol | Sí para no alterar runtime al cambiar superficie; la aprobación sigue humana | No verificada en esta VM. El kit y los hashes están documentados | Cierres de Antigravity en PR #44 cablearon icono y hojas de movimiento; no se modificaron aquí | La identidad visual no está aprobada. Esta rama no la cambia |

## Distinción pedida

| Capa | Qué cubre hoy | Qué no cubre |
|---|---|---|
| Documentación | Visión, matriz V5, privacidad, sync, identidad visual, contratos Founder/Kortia | Modelo de amenazas (issue #6 abierta); protección familiar; constitución única de Kort |
| Implementación | Allowlist, OAuth readonly, credenciales, memoria, RAG, guardián, registro de modelos, habilidades, reglas, sync de laboratorio | Mandatos unificados, Familia, registro vivo de capacidades verificadas |
| Aplicación efectiva | Fail-closed de mutaciones, loopback, datos no fiables, guardián en conversación V5, inmutabilidad añadida en `9d8d254` | Filtro `:cloud` en la llamada de chat; gates de promoción; sync Android |
| Validación física | El repo publica evidencias previas de V5 y un ACK de Antigravity en PR #56 | Esta VM no ejecutó Windows ni Android. Todo queda **no verificado** en este bloque |

## Huecos críticos

1. No hay fuente canónica única e inmutable de principios de Kort; `docs/vision.es.md` es el contrato reutilizable de este repo.
2. No hay modelo de amenazas canónico: la issue #6 sigue abierta.
3. Protección familiar: sin fuente canónica y sin implementación.
4. Los gates de promoción no bloquean de forma fiable una candidata: faltan secretos, SBOM, licencias y firma; el build Windows de CI no tumba el job.
5. El contrato de habilidades no cubre caducidad, revisión, revocación ni la separación capacidad / competencia / disponibilidad / autorización.
6. Sincronización duplicada; rollback de instalables sin firma.
7. Validación física de esta rama, de 0.1.15 y de Android: no verificada aquí.

## Fuera de alcance de este documento

- Soberanía de modelos remotos y etiquetas `:cloud` en la selección diaria.
- Validación física de Kort Desktop 0.1.15.
- Citas de página del RAG.
- Primer demostrador de aprendizaje.
- Cambios de identidad visual.
