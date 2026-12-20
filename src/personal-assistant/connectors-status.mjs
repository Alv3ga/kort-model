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
  },
  smeFund: {
    id: "sme-fund",
    fuente: "EUIPO SME Fund (página pública)",
    permisos: ["Lectura pública de solo lectura. Sin formularios, pagos ni datos personales."],
    datos: "Texto público de la convocatoria y cambios confirmados.",
    frecuencia: "Cuando pides el estado del observador o hay un seguimiento activo.",
    conservado: "Acontecimiento derivado cifrado. No se envía nada a la EUIPO."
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
    scopes: status.scopes ?? [],
    implementationStatus: status.implementationStatus,
    liveVerificationStatus: status.liveVerificationStatus,
    verifiedAt: status.verifiedAt ?? null,
    verificationEvidence: status.verificationEvidence ?? null
  };
}

function googleAxes({ connected, synthetic, googleMode }) {
  if (synthetic || googleMode === "fixture" || googleMode === "synthetic_fixture") {
    return {
      implementationStatus: "implemented",
      liveVerificationStatus: "tested_synthetic_only",
      verificationEvidence: "Fixture sintético local. No se ha consultado una cuenta Google real."
    };
  }
  if (connected) {
    return {
      implementationStatus: "implemented",
      liveVerificationStatus: "verified_live_readonly",
      verificationEvidence: "Sesión OAuth de solo lectura activa en este equipo."
    };
  }
  return {
    implementationStatus: "implemented",
    liveVerificationStatus: "untested_against_external_service",
    verificationEvidence: "Conector implementado; esta sesión no ha verificado el servicio externo real."
  };
}

export async function describePersonalConnectors({
  personalBriefing = null,
  weatherMode = "unavailable",
  lastSync = {},
  synthetic = false,
  smeFundSnapshot = null
} = {}) {
  const google = personalBriefing?.checkConnectionStatus
    ? await personalBriefing.checkConnectionStatus()
    : { connected: false, mode: "not_connected", scopes: [], detail: "Módulo de conectores no inicializado." };

  const googleAxis = googleAxes({
    connected: google.connected === true,
    synthetic,
    googleMode: google.mode
  });
  const verifiedAt = new Date().toISOString();

  const googleStatus = {
    conectado: google.connected === true,
    estado: google.connected ? "conectado_solo_lectura" : (google.mode ?? "no_conectado"),
    ultimaSincronizacion: lastSync.google ?? null,
    puedeRevocar: google.connected === true,
    modo: google.mode ?? "not_connected",
    scopes: google.connected ? [...(google.scopes ?? GOOGLE_OAUTH_SCOPES_MINIMAL)] : [],
    ...googleAxis,
    verifiedAt
  };

  const weatherConnected = weatherMode === "synthetic" && synthetic;
  const weatherStatus = {
    conectado: weatherConnected,
    estado: weatherConnected ? "sintetico" : "no_disponible",
    ultimaSincronizacion: lastSync.weather ?? null,
    puedeRevocar: false,
    modo: weatherConnected ? "synthetic_fixture" : "unavailable",
    scopes: [],
    implementationStatus: "implemented",
    liveVerificationStatus: weatherConnected ? "tested_synthetic_only" : "untested_against_external_service",
    verifiedAt,
    verificationEvidence: weatherConnected
      ? "Previsión sintética local. No se ha consultado un proveedor meteorológico real."
      : "Meteorología en vivo no disponible en esta candidata."
  };

  const smeMode = smeFundSnapshot?.dataMode ?? (synthetic ? "synthetic_fixture" : "untested");
  const smeBlocked = /HTTP 403|WAF/i.test(String(smeFundSnapshot?.reason ?? smeFundSnapshot?.verificationEvidence ?? ""));
  const smeLiveOk = smeFundSnapshot?.realSignal === true && smeMode === "live_readonly";
  const smeStatus = {
    conectado: smeLiveOk,
    estado: smeBlocked ? "bloqueado_externo" : smeLiveOk ? "lectura_publica" : synthetic ? "sintetico" : "no_verificado",
    ultimaSincronizacion: smeFundSnapshot?.checkedAt ?? lastSync.smeFund ?? null,
    puedeRevocar: false,
    modo: smeMode,
    scopes: [],
    implementationStatus: "implemented",
    liveVerificationStatus: smeBlocked
      ? "verified_live_blocked_external"
      : smeLiveOk
        ? "verified_live_readonly"
        : synthetic || smeMode === "synthetic_fixture"
          ? "tested_synthetic_only"
          : "untested_against_external_service",
    verifiedAt: smeFundSnapshot?.checkedAt ?? verifiedAt,
    verificationEvidence: smeBlocked
      ? "EUIPO SME Fund HTTP 403 WAF: el servicio externo bloqueó la lectura."
      : smeLiveOk
        ? "Lectura pública de solo lectura verificada contra la página EUIPO."
        : synthetic || smeMode === "synthetic_fixture"
          ? "Fixture sintético del SME Fund. No equivale a una comprobación en vivo."
          : "Observador implementado; esta sesión no ha verificado el servicio externo."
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
      publicConnector(CONNECTOR_COPY.weather, weatherStatus),
      publicConnector(CONNECTOR_COPY.smeFund, smeStatus)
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
