import { assertAdapter } from "../base.mjs";

export const DRIVE_READONLY_SCOPE = "https://www.googleapis.com/auth/drive.readonly";

export const DRIVE_SYNTHETIC_FIXTURE = Object.freeze({
  source: "drive-synthetic-fixture",
  items: Object.freeze([
    Object.freeze({
      id: "drive-uoc-apuntes",
      name: "UOC-PEC1-apuntes.md",
      mimeType: "text/markdown",
      modifiedTime: "2026-11-02T10:00:00.000Z"
    })
  ])
});

/**
 * Adaptador Google Drive de solo lectura.
 * Reutiliza el marco de conectores. Por defecto usa fixture sintético; nunca escribe.
 */
export function createDriveReadonlyAdapter(options = {}) {
  const mode = options.mode === "live" ? "live" : "fixture";
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;
  const getAccessToken = options.getAccessToken ?? null;

  async function readSnapshot() {
    if (mode !== "live") {
      return {
        kind: "drive",
        source: DRIVE_SYNTHETIC_FIXTURE.source,
        dataMode: "synthetic_fixture",
        readonly: true,
        items: DRIVE_SYNTHETIC_FIXTURE.items.map((item) => ({ ...item }))
      };
    }
    if (typeof getAccessToken !== "function" || typeof fetchImpl !== "function") {
      return {
        kind: "drive",
        source: "drive-live-readonly",
        dataMode: "unavailable",
        readonly: true,
        items: [],
        reason: "Drive live exige token readonly inyectado; no hay cuentas reales en este entorno."
      };
    }
    const token = await getAccessToken();
    const response = await fetchImpl("https://www.googleapis.com/drive/v3/files?pageSize=20&fields=files(id,name,mimeType,modifiedTime)", {
      method: "GET",
      headers: { authorization: `Bearer ${token}` }
    });
    if (!response?.ok) {
      return {
        kind: "drive",
        source: "drive-live-readonly",
        dataMode: "unavailable",
        readonly: true,
        items: [],
        reason: `HTTP ${response?.status ?? "sin respuesta"}`
      };
    }
    const body = await response.json();
    return {
      kind: "drive",
      source: "drive-live-readonly",
      dataMode: "live_readonly",
      readonly: true,
      items: Array.isArray(body.files) ? body.files : []
    };
  }

  return assertAdapter({
    kind: "drive",
    mode,
    scope: DRIVE_READONLY_SCOPE,
    readSnapshot,
    filterByContext() {
      return DRIVE_SYNTHETIC_FIXTURE.items;
    }
  });
}
