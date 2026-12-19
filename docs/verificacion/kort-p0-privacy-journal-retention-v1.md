# P0 — No sobrescribir una purga sin verificación final

Fecha: 2026-12-19. Base revisada: `9bea12a875e7d74c4a08b3b7e6fe69447c3adfbd` (PR #54).
Trabajo aislado; no modifica la rama de otro agente ni autoriza merge.

## Hallazgo

PR #43 ya aborda historial/recibos de memoria; #48 amplía superficies;
#53 y #54 incorporan la candidata integrada. No duplicar esos trabajos.

En `src/privacy/coordinator.mjs`, `purge` rechazaba un diario previo
solo si quedaban checkpoints pendientes. Pero `runSurfaces` marca las
superficies done antes de la verificación final. Un resto detectado después
de la última visita deja el diario completo en checkpoints, no verificado.
Una segunda purga podía reemplazar ese diario y perder las needles necesarias
para recuperar la primera solicitud.

## Cambio acotado

Rechazar toda nueva purga mientras exista cualquier diario previo. Solo
`recover` o una purga que realmente verifica y destruye el diario permiten
continuar. No reautoriza tareas ni amplía la purga a superficies externas.

## Evidencia y límites

Sonda ejecutada sobre el texto exacto del coordinador recuperado por conector,
en motor JavaScript con dependencias simuladas de diario/superficies:
- Antes: primera purga incompleta, checkpoints done; segunda aceptada, diario
  original perdido, no se recupera el opId original.
- Después: segunda bloqueada, diario original conservado, recuperación con
  el mismo opId tras retirar el resto, siguiente solicitud aceptada.

Regresión de disco añadida: `node --test tests/privacy-journal-retention.test.mjs`
(dos variantes, diario en claro sintético y diario cifrado). Simula una
escritura tardía, reapertura del coordinador, bloqueo, conservación de bytes
del diario y datos ajenos, resolución explícita y recuperación del opId.
La ejecución completa Node/GitHub Actions y la prueba física en Acer quedan
pendientes a la publicación: no confundir sonda simulada con validación real.

Limitaciones pendientes: la recuperación no vuelve a limpiar automáticamente
una superficie ya marcada done; el resto debe resolverse por el responsable
antes de declarar éxito. La protección concurrente de todo el ciclo (no solo
del acceso al diario) y la verificación semántica de datos cifrados/SQLite
requieren revisión independiente. No garantiza destrucción forense.
