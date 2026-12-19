# Auditoría independiente — privacidad integral y PR #43

Fecha: 2026-12-19  
Rama de trabajo: `cursor/privacidad-integral-pr43-4a15`  
Base: `cursor/kort-consolidacion-candidata-v1-e235` (`044546259e255a6c8184f8a2d55032980923cf46`)  
PR auditada: [#43](https://github.com/Alv3ga/kort-model/pull/43) · cabeza `3148c3590a3442451c01840205b8fba184fb01dc` · rama `cursor/memory-privacy-purge-b4d1`  
SHA de esta entrega: se registra en el commit de la PR de Frente C.

Esta auditoría es independiente del autor de PR #43. Distingue **verificado en código/test** de **limitación estructural**. No se afirma destrucción forense.

## 1. Encargo y método

1. Lectura de la PR #43, su diff y su documento `docs/verificacion/kort-p0-privacidad-memoria.md`.
2. Ejecución independiente de `node --test tests/memory-privacy-purge.test.mjs` sobre el worktree de la cabeza `3148c35`.
3. Sonda de restos: ingerir un secreto sintético en RAG y `kort_jobs`, aplicar la purga conversacional de PR #43 y releer los almacenes.
4. Revisión de superficies de persistencia en la candidata de consolidación (RAG, jobs, misiones, WealthOs, Founder, sync, logs, cachés, exportaciones).
5. Implementación aislada en `src/privacy/` + `tests/privacy-integral.test.mjs` **sin cablear** el runtime conversacional ni fusionar PR #43.

Datos usados: únicamente secretos sintéticos (`secreto-sintetico-…`). Ningún dato personal real.

## 2. Qué trae realmente PR #43

PR #43 **no** contiene `src/memory/` ni `src/vault/`, ni scripts de purga dedicados. Esos directorios no existen en la cabeza auditada ni en la candidata. La implementación real está en:

| Ruta | Rol |
| --- | --- |
| `src/memory-privacy.mjs` | Contrato de niveles, needles, diario `purga-memoria.journal` |
| `src/memory-store.mjs` | Purga de valor actual, versiones y recibos |
| `src/session.mjs` | Limpieza de turnos, incluidos secretos cortos |
| `src/conversation.mjs` | Orquestación fail-closed; no reescribe la petición sensible |
| `src/procedural-rules-store.mjs` | Almacén secundario `scrubNeedles` |
| `tests/memory-privacy-purge.test.mjs` | 11 pruebas sintéticas |
| `docs/verificacion/kort-p0-privacidad-memoria.md` | Alcance declarado |

La base de PR #43 es `cursor/kort-integrada-v2-assets-wealthos-dae0` (`b220ce6`), no la candidata de consolidación. Los commits posteriores de la PR son arreglos Windows/CI, no ampliación del perímetro de privacidad.

### 2.1 Verificado en código/test (PR #43)

Ejecución independiente en este entorno:

```text
node --test tests/memory-privacy-purge.test.mjs
# tests 11 · pass 11 · fail 0
```

Queda verificado, dentro del ciclo de recuerdos:

- Distinción explícita entre borrado lógico, purga de aplicación y destrucción forense.
- Purga de versiones anteriores y recibos; conservación de recuerdos ajenos.
- Secretos de menos de 4 caracteres en memoria y sesión.
- `speak` no reintroduce la petición sensible ni el secreto citado.
- Fail-closed: si falla la sesión, no hay confirmación global.
- Fallo de escritura de memoria no confirma y no pierde el recuerdo ajeno.
- Diario de recuperación tras interrupción; reapertura sin reexponer el secreto en memoria/sesión.
- Perfil cifrado: los ficheros sellados no contienen el secreto en claro.
- Concurrencia de purga y alta.
- Reintento tras fallo de sesión.
- Reglas procedimentales que copian el secreto se redactan.

La propia PR declara, con honestidad, que RAG, jobs, misiones, WealthOs, Founder, OAuth y sync **quedan fuera** de ese ciclo.

### 2.2 Hallazgos independientes (huecos)

Sonda ejecutada sobre la cabeza de PR #43 con el secreto sintético `secreto-sintetico-auditoria-rag-jobs`:

| Superficie | Tras `purga el recuerdo <id>` con `purgeComplete: true` | Resultado |
| --- | --- | --- |
| `memoria.json` | secreto ausente | verificado |
| `sesion.json` | secreto ausente | verificado |
| `rag.sqlite` (`rag_chunks.body`) | secreto **presente** | hueco |
| `kort-jobs.json` | secreto **presente** | hueco |
| documento fuente `docs/nota.md` | secreto **presente** | limitación / fuera de ciclo |

PR #43 confirma purga global de recuerdos mientras el mismo secreto sigue indexado en RAG y persistido en jobs. Eso es coherente con su alcance declarado, e insuficiente para privacidad integral.

Otros hallazgos:

- El diario `purga-memoria.journal` guarda needles en claro si el perfil no está cifrado, mientras la transacción está incompleta. La PR lo declara.
- No hay inventario ejecutable de superficies locales vs externas.
- No hay purga por alcance tema/documento/sesión/total sobre RAG, derivados, jobs, ledger local, cachés o exportaciones.
- La candidata de consolidación **aún no incorpora** PR #43: su `purgeTurnsForMemory` ignora needles de menos de 4 caracteres y `speak` reescribe `purga el recuerdo «xy»` en sesión. Sonda local: el secreto corto permanece en el turno de usuario tras la confirmación.

## 3. Superficies de persistencia revisadas

### 3.1 Locales controladas por Kort (purgables a nivel aplicación)

| Superficie | Persistencia observada | ¿PR #43 la cubre? | Frente C |
| --- | --- | --- | --- |
| Memoria | `memoria.json` | Sí (en su rama) | Coordinador redacta/vacía |
| Sesión | `sesion.json` | Sí (en su rama) | Coordinador |
| Reglas | `reglas-procedimentales.json` | Sí (en su rama) | Coordinador |
| RAG / embeddings | `rag/rag.sqlite`, `rag/rag-vectors.json` | No | Purga de chunks, FTS y vectores + VACUUM |
| Documentos derivados | `rag-docs/` bajo el home | No | Borra copias derivadas del perfil |
| Jobs | `jobs/kort-jobs.sqlite` o JSON; tabla `kort_jobs` | No | Borra jobs y recibos coincidentes |
| Ledger WealthOs local | `kortia-finance-ledger.json` + `*.tmp` | No | Reescritura atómica; recálculo de totales |
| Misiones locales | `mission-ledger.json` | No | Copia local de Kort |
| Director | `director-history.json` | No | Lecciones locales |
| Cachés | `cache/` | No | Sí |
| Exportaciones temporales | `exports/` | No | Sí |
| Logs locales | `logs/` | No | Sí |
| Sync local | `sync-store.json` si existe | No | Copia local |
| Temporales | `*.tmp` de escritura atómica | Parcial (memoria/sesión/reglas) | Barrido del home |
| Diario | `privacy-purge.journal` | Diario distinto (`purga-memoria.journal`) | Checkpoint multi-superficie |

### 3.2 Externas o estructurales (Kort no puede garantizar el borrado)

| Superficie | Motivo |
| --- | --- |
| WealthOs remoto | `POST /api/kort/invoice-register` persiste en el motor WealthOs. Kort solo guarda copia local. |
| Founder / FOL | Observador `FounderKortSupervisor/historial.sqlite` y autoridad FOL. Kort lee; no gobierna. |
| Gmail / Calendar | Conectores de solo lectura. |
| Pares de sincronización | Acer↔Pixel: purgar un nodo no borra el otro. |
| Credenciales OAuth / DPAPI | Secretos de cuenta; el envoltorio pertenece al SO. |
| Documentos originales fuera del home | El índice se puede retirar; el fichero del usuario no se borra por defecto. |
| SSD, TRIM, wear-leveling, journal del SO | Fuera de Node/`application_purge`. |
| Exportaciones ya copiadas fuera del perfil | Salieron del control de Kort. |

## 4. Matriz de fronteras de privacidad

| Frontera | Qué puede hacer Kort | Qué no puede afirmar | Evidencia |
| --- | --- | --- | --- |
| Aplicación local | Reescribir o vaciar almacenes bajo el home | Irrecuperabilidad física | `src/privacy/*`, tests |
| Recuerdo conversacional | PR #43 cubre memoria/sesión/reglas en su rama | Que el secreto no viva en RAG/jobs | Sonda §2.2 |
| RAG | Borrar chunks, FTS y vectores locales | Borrar el original fuera del perfil | inventario `derived_docs` vs `source_docs_outside_home` |
| Jobs | Borrar filas `kort_jobs` locales | Side effects ya ejecutados fuera | `src/jobs/kort-jobs.mjs` |
| WealthOs | Purgar `kortia-finance-ledger.json` local | Borrar el registro remoto | puente `createKortiaFinanceBridge` |
| Founder | Purgar `mission-ledger.json` / `director-history.json` locales | Borrar observador o evidencia FOL | `founder-status.mjs`, `fol-authority.mjs` |
| Sync | Vaciar copia local | Borrar pares | `src/personal-assistant/sync/store.mjs` (mapa en proceso / blob local) |
| SO / SSD | Nada forense | Wipe, TRIM, undelete | contrato `forensicDestruction: false` |

Toda respuesta del coordinador lleva:

- `deletionLevel: "application_purge"`
- `forensicDestruction: false`
- texto de honestidad que niega destrucción de SSD/OS/sistemas externos

## 5. Coordinador integral (esta entrega)

Archivos aislados:

- `src/privacy/contract.mjs` — etiquetado obligatorio `application_purge`
- `src/privacy/inventory.mjs` — inventario ejecutable local vs externo
- `src/privacy/journal.mjs` — diario/checkpoint `privacy-purge.journal`
- `src/privacy/surfaces.mjs` — purga real por superficie
- `src/privacy/coordinator.mjs` — alcances `topic` / `document` / `session` / `total`, recuperación
- `src/privacy/index.mjs`
- `tests/privacy-integral.test.mjs`

Garantías de aplicación:

- Escritura atómica (`writeAtomic`) en JSON locales.
- Diario previo a mutar; checkpoint por superficie; recuperación tras interrupción, reinicio o fallo de escritura.
- Fail-closed: una purga incompleta no se confirma; un segundo `purge` exige `recover`.
- Verificación posterior: barrido de needles en el home.

No se cablea todavía a `conversation.mjs` ni se fusiona PR #43. El runtime diario sigue usando la purga de recuerdos de la candidata, con los huecos de §2.2, hasta una integración posterior.

## 6. Limitaciones estructurales (no son bugs ocultables)

1. `application_purge` ≠ destrucción forense.
2. SQLite `VACUUM` reduce restos en el fichero de aplicación; no sanitiza páginas libres del SSD.
3. El diario incompleto puede contener needles si el perfil no aporta clave de sellado.
4. Recuperar exige el diario; si el diario se pierde a mitad, hace falta una nueva purga por alcance.
5. Sistemas externos requieren sus propios procedimientos de borrado.
6. Esta rama no sustituye la integración de PR #43 en el flujo conversacional.

## 7. Pruebas de esta entrega

```text
node --test tests/privacy-integral.test.mjs
npm test
```

`npm test` no existe en este repositorio (no hay `package.json` en la raíz; el proyecto se prueba con `node --test`). La suite equivalente de CI se ejecuta además:

```text
node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs
node --test tests/kort-consolidacion-candidata.test.mjs
node --test tests/kort-auditoria-cierres-2026-12-19.test.mjs
```

Resultados de esta entrega (Node v22.24.0, Linux):

| Comando | Resultado |
| --- | --- |
| `node --test tests/privacy-integral.test.mjs` | **8 pass, 0 fail** |
| `npm test` | **no ejecutable**: no hay `package.json` en la raíz (`ENOENT`) |
| `node --test tests/*.test.mjs tests/personal-assistant/*.test.mjs` | **318 tests, 317 pass, 1 skipped, 0 fail** (local Node 22). En CI Node 20 la persistencia RAG/jobs usa fallback JSON. |
| `node --test tests/kort-v2-*.test.mjs` | **32 pass, 0 fail** |
| `node --test tests/kort-v2-1-*.test.mjs tests/personal-assistant/google-http-readonly.test.mjs` | **22 pass, 0 fail** |
| `node --test tests/kort-consolidacion-candidata.test.mjs` | **7 pass, 0 fail** |
| `node --test tests/kort-auditoria-cierres-2026-12-19.test.mjs` | **8 pass, 0 fail** |
| PR #43 `node --test tests/memory-privacy-purge.test.mjs` (auditoría) | **11 pass, 0 fail** |

Cero regresiones en la suite de la candidata. El skip heredado corresponde a DPAPI Windows.
