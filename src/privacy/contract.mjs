/**
 * Contrato de honestidad de la purga integral.
 * Toda operación se etiqueta `application_purge`. Nunca se afirma destrucción
 * forense de SSD, sistema operativo ni sistemas externos.
 */

export const DELETION_LEVEL = "application_purge";

export const FORENSIC_DESTRUCTION = false;

export const APPLICATION_PURGE_LABEL = "purga_datos_aplicacion";

export const REDACTED = "[purga-datos-aplicacion]";

export const HONESTY_STATEMENT =
  "Purga de aplicación (application_purge) sobre almacenes controlados por Kort. " +
  "Esto no es destrucción forense de SSD, TRIM, wear-leveling, sistema operativo " +
  "ni de sistemas externos (WealthOs, Founder, Google, pares de sincronización).";

export const FORENSIC_LIMITATION =
  "La destrucción forense de bloques físicos, SSD y copias del sistema operativo " +
  "queda fuera del alcance de Node/OS en esta aplicación.";

const FORBIDDEN_FORENSIC_CLAIMS = [
  /destrucci[oó]n forense (completada|garantizada|realizada|confirmada)/i,
  /borrado forense (completado|garantizado)/i,
  /SSD (wipe|wiped|borrado de forma irrecuperable)/i,
  /irrecuperable a nivel (f[ií]sico|ssd|hardware)/i,
  /wipe forense/i
];

export const PURGE_SCOPES = Object.freeze(["topic", "document", "session", "total"]);

export function assertHonestPayload(payload) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Resultado de privacidad ausente");
  }
  if (payload.deletionLevel !== DELETION_LEVEL) {
    throw new Error("La operación debe etiquetarse application_purge");
  }
  if (payload.forensicDestruction !== false) {
    throw new Error("Nunca se afirma destrucción forense");
  }
  const text = JSON.stringify(payload);
  for (const pattern of FORBIDDEN_FORENSIC_CLAIMS) {
    if (pattern.test(text)) {
      throw new Error("Afirmación forense prohibida en el resultado de privacidad");
    }
  }
  return payload;
}

export function honestResult(fields) {
  return assertHonestPayload({
    deletionLevel: DELETION_LEVEL,
    forensicDestruction: FORENSIC_DESTRUCTION,
    applicationPurge: true,
    honesty: HONESTY_STATEMENT,
    forensicLimitation: FORENSIC_LIMITATION,
    ...fields
  });
}

export function assertScope(scope) {
  const kind = scope?.kind;
  switch (kind) {
    case "topic":
    case "document":
    case "session":
    case "total":
      return kind;
    default: {
      const unexpected = kind;
      throw new Error("Alcance de purga no reconocido: " + unexpected);
    }
  }
}
