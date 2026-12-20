import { GOOGLE_OAUTH_SCOPES_MINIMAL } from "./oauth/google-scopes.mjs";
import { OAUTH_CREDENTIAL_KEYS } from "./oauth/credential-keys.mjs";

const CONNECTOR_COPY = Object.freeze({
  gmail: {
    id: "gmail",
    fuente: "Gmail solo lectura",
    permisos: ["Leer correo. Sin enviar, borrar ni modificar."],
    datos: "Asuntos, remitentes y extractos necesarios para el resumen local.",
    frecuencia: "Cuando pides un resumen o Kort revisa el día. No hay vigilancia continua.",
    conservado: "Tokens cifrados en la bóveda local y, si hay seguimiento, un acontecimiento derivado cifrado."
  },
  calendar: {
    id: "calendar",
    fuente: "Calendar solo lectura",
    permisos: ["Leer agenda. Sin crear, mover ni borrar citas."],
    datos: "Títulos, horarios y posibles solapes de tus citas.",
    frecuencia: "Cuando pides la agenda o el resumen del día.",
    conservado: "Tokens cifrados y acontecimientos derivados cifrados en este equipo."
  },
  weather: {
    id: "weather",
    fuente: "Meteorología",
    permisos: ["Consulta local de previsión. Sin cuenta personal."],
    datos: "Condición, probabilidad de lluvia y viento de la franja consultada.",
    frecuencia: "Al evaluar el día, si hay una actividad al aire libre.",
    conservado: "Solo el acontecimiento derivado cifrado, no un historial meteorológico remoto."
  }
});

function publicConnector(base, status) {
  return {
    ...base,
    estado: status.estado,
    ultimaSincronizacion: status.ultimaSincronizacion,
    conectado: status.conectado === true,
    puedeRevocar: status.puedeRevocar === true,
    modo: status.modo,
    scopes: status.scopes ?? []
  };
}

export async function describePersonalConnectors({
  personalBriefing = null,
  weatherMode = "unavailable",
  lastSync = {},
  synthetic = false
} = {}) {
  const google = personalBriefing?.checkConnectionStatus
    ? await personalBriefing.checkConnectionStatus()
    : { connected: false, mode: "not_connected", scopes: [], detail: "Módulo de conectores no inicializado." };

  const googleStatus = {
    conectado: google.connected === true,
    estado: google.connected ? "conectado_solo_lectura" : (google.mode ?? "no_conectado"),
    ultimaSincronizacion: lastSync.google ?? null,
    puedeRevocar: google.connected === true,
    modo: google.mode ?? "not_connected",
    scopes: google.connected ? [...(google.scopes ?? GOOGLE_OAUTH_SCOPES_MINIMAL)] : []
  };

  const weatherConnected = weatherMode === "synthetic" && synthetic;
  const weatherStatus = {
    conectado: weatherConnected,
    estado: weatherConnected ? "sintetico" : "no_disponible",
    ultimaSincronizacion: lastSync.weather ?? null,
    puedeRevocar: false,
    modo: weatherConnected ? "synthetic_fixture" : "unavailable",
    scopes: []
  };

  return {
    ok: true,
    synthetic: synthetic === true,
    aviso: synthetic
      ? "Modo sintético: no se conectan cuentas personales reales."
      : "Los conectores personales son de solo lectura. Esta candidata no conecta cuentas reales desde el escritorio.",
    conectores: [
      publicConnector(CONNECTOR_COPY.gmail, googleStatus),
      publicConnector(CONNECTOR_COPY.calendar, googleStatus),
      publicConnector(CONNECTOR_COPY.weather, weatherStatus)
    ],
    detalleGoogle: google.detail ?? null
  };
}

export async function revokePersonalGoogleConnectors(credentialStore) {
  if (!credentialStore?.delete) {
    throw new Error("No hay almacén de credenciales para revocar");
  }
  for (const key of Object.values(OAUTH_CREDENTIAL_KEYS)) {
    await credentialStore.delete(key);
  }
  return {
    ok: true,
    revoked: true,
    connected: false,
    detail: "He desconectado Gmail y Calendar en este equipo. No se ha enviado nada a Google desde Kort."
  };
}
