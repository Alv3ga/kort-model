# Consolidación de privacidad de memoria (PR #43) en la candidata unificada

Fecha: 2026-12-19  
Base: `cursor/kort-unificada-candidata-d6ff` (`a449c77b`)  
PR de origen: [#43](https://github.com/Alv3ga/kort-model/pull/43) · auditoría [#48](https://github.com/Alv3ga/kort-model/pull/48)

No fusionar a `main`. Datos sintéticos únicamente.

## Qué faltaba en la candidata

La candidata unificada ya incluía el coordinador multi-superficie de PR #48 (`src/privacy/`), pero **no** el ciclo conversacional de PR #43:

- `src/memory-privacy.mjs` no existía
- `purgeTurnsForMemory` ignoraba needles de menos de 4 caracteres
- `speak` reescribía la petición sensible de purga
- RAG y jobs podían conservar el secreto tras una purga conversacional confirmada

## Qué se consolida ahora

- Contrato explícito: borrado lógico, purga de aplicación, destrucción forense fuera de alcance
- Diario `purga-memoria.journal` con recuperación fail-closed
- Purga de versiones, recibos, turnos (incluidos secretos cortos) y reglas procedimentales
- Tras la purga de recuerdos, el coordinador integral barre RAG, jobs, cachés y temporales
- Documentos y datos externos siguen envueltos como `untrusted_data` y no autorizan acciones
- Las trazas redactan needles y credenciales
- En Windows, DPAPI envuelve la clave; sin almacén seguro no se crea un perfil nuevo en claro

## Honestidad

Toda confirmación lleva el límite forense: `application_purge` no garantiza irrecuperabilidad en SSD/OS.

## Pruebas

```text
node --test tests/memory-privacy-purge.test.mjs
node --test tests/privacy-integral.test.mjs
node --test tests/privacy-regression-candidata.test.mjs
```
