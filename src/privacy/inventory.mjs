import os from "node:os";
import path from "node:path";
import { DELETION_LEVEL, FORENSIC_DESTRUCTION, honestResult } from "./contract.mjs";
import { discoverExisting, pathExists, resolvePrivacyPaths } from "./paths.mjs";

function founderObserverPath() {
  const base = process.env.LOCALAPPDATA || path.join(os.homedir(), "AppData", "Local");
  return path.join(base, "FounderKortSupervisor", "historial.sqlite");
}

function surface(entry) {
  return {
    deletionLevel: DELETION_LEVEL,
    forensicDestruction: FORENSIC_DESTRUCTION,
    ...entry
  };
}

/**
 * Inventario ejecutable: qué puede purgar Kort en local, qué pertenece a
 * sistemas externos y qué limitaciones reales existen.
 */
export async function buildPrivacyInventory(home, options = {}) {
  const paths = resolvePrivacyPaths(home, options.paths);
  const found = await discoverExisting(paths);
  const local = [];

  const localDefs = [
    {
      id: "memory",
      title: "Memoria conversacional",
      path: paths.memory,
      kortCanPurge: true,
      notes: "Almacén local memoria.json, historial y recibos."
    },
    {
      id: "session",
      title: "Turnos de sesión",
      path: paths.session,
      kortCanPurge: true,
      notes: "Historial persistente de la conversación local."
    },
    {
      id: "rules",
      title: "Reglas procedimentales",
      path: paths.rules,
      kortCanPurge: true,
      notes: "Copias secundarias de instrucciones locales."
    },
    {
      id: "rag_index",
      title: "Índice RAG y embeddings",
      path: found.ragSqlite ?? paths.ragSqlite,
      extraPaths: [
        found.ragVectors ?? paths.ragVectors,
        found.knowledgeLibrarySealed ?? paths.knowledgeLibrarySealed,
        found.knowledgeIndexSealed ?? paths.knowledgeIndexSealed,
        found.knowledgeLibraryJson ?? paths.knowledgeLibraryJson,
        found.knowledgeIndexJson ?? paths.knowledgeIndexJson,
        paths.ragSqliteWal,
        paths.ragSqliteShm,
        paths.ragSqliteJournal
      ],
      kortCanPurge: true,
      notes: "Chunks FTS/BM25, vectores, catálogo/índice sellados KORT1 y derivados legados en claro."
    },
    {
      id: "derived_docs",
      title: "Documentos derivados bajo el perfil Kort",
      path: paths.ragDocs,
      kortCanPurge: true,
      notes: "Copias o extractos en rag-docs del home de Kort. Los originales fuera del perfil no se tocan por defecto."
    },
    {
      id: "jobs",
      title: "Trabajos persistentes kort_jobs",
      path: found.jobsSqlite ?? found.jobsJson ?? paths.jobsSqlite,
      extraPaths: [found.jobsJson, found.jobsSqlite].filter(Boolean),
      kortCanPurge: true,
      notes: "Cola local JSON o SQLite de kort_jobs y recibos."
    },
    {
      id: "finance_ledger",
      title: "Ledger local del puente WealthOs",
      path: paths.financeLedger,
      kortCanPurge: true,
      notes: "Copia local kortia-finance-ledger.json, recibos y caché temporal de escritura. El registro remoto de WealthOs es externo."
    },
    {
      id: "missions_local",
      title: "Misiones locales de Kort",
      path: paths.missionLedger,
      kortCanPurge: true,
      notes: "Ledger local mission-ledger.json. El runtime Founder/FOL es externo."
    },
    {
      id: "director_history",
      title: "Historial local del director",
      path: paths.directorHistory,
      kortCanPurge: true,
      notes: "Lecciones persistidas por Kort en director-history.json."
    },
    {
      id: "caches",
      title: "Cachés locales",
      path: paths.cacheDir,
      kortCanPurge: true,
      notes: "Caché de aplicación bajo el home de Kort."
    },
    {
      id: "exports",
      title: "Exportaciones temporales",
      path: paths.exportsDir,
      kortCanPurge: true,
      notes: "Copias exportadas bajo el perfil. Exportaciones ya copiadas fuera del perfil quedan fuera de control."
    },
    {
      id: "tmp",
      title: "Temporales de escritura",
      path: paths.tmpDir,
      extraPaths: [paths.home],
      kortCanPurge: true,
      notes: "Ficheros *.tmp de escritura atómica y directorio tmp."
    },
    {
      id: "logs",
      title: "Registros locales de Kort",
      path: paths.logsDir,
      kortCanPurge: true,
      notes: "Logs bajo el home de Kort. Journals del SO y del disco no se controlan."
    },
    {
      id: "sync_local",
      title: "Copia local de sincronización",
      path: paths.syncStore,
      kortCanPurge: true,
      notes: "Almacén local si existe. Los pares remotos conservan su propia copia."
    },
    {
      id: "personal_events",
      title: "Acontecimientos personales derivados",
      path: paths.personalEvents,
      kortCanPurge: true,
      notes: "Kort Events cifrado con la clave del perfil. Incluye summary, context y suppressedKeys."
    },
    {
      id: "privacy_journal",
      title: "Diario de purga integral",
      path: paths.journal,
      kortCanPurge: true,
      notes: "Checkpoint de recuperación; se destruye al completar application_purge."
    }
  ];

  for (const def of localDefs) {
    const exists = def.path ? await pathExists(def.path) : false;
    local.push(
      surface({
        ...def,
        locus: "local_kort",
        exists,
        owner: "kort"
      })
    );
  }

  const external = [
    surface({
      id: "wealthos_remote",
      title: "WealthOs remoto",
      locus: "external",
      owner: "wealthos",
      kortCanPurge: false,
      exists: null,
      path: options.wealthOsUrl ?? "loopback WealthOs /api/kort/invoice-register",
      notes: "Kort persiste una copia local del recibo. El registro fiscal remoto pertenece a WealthOs."
    }),
    surface({
      id: "founder_observer",
      title: "Observador Founder",
      locus: "external",
      owner: "founder",
      kortCanPurge: false,
      exists: await pathExists(founderObserverPath()),
      path: founderObserverPath(),
      notes: "historial.sqlite del supervisor Founder. Kort solo lee; no gobierna ese almacén."
    }),
    surface({
      id: "founder_fol",
      title: "Misiones Founder / FOL",
      locus: "external",
      owner: "founder",
      kortCanPurge: false,
      exists: null,
      path: "runtime Founder/FOL",
      notes: "La autoridad de ejecución y evidencia FOL no es un almacén de Kort."
    }),
    surface({
      id: "google_gmail_calendar",
      title: "Gmail y Calendar",
      locus: "external",
      owner: "google",
      kortCanPurge: false,
      exists: null,
      path: "cuentas Google",
      notes: "Los conectores son de solo lectura. Kort no borra correo ni eventos remotos."
    }),
    surface({
      id: "sync_peers",
      title: "Pares de sincronización",
      locus: "external",
      owner: "peer_device",
      kortCanPurge: false,
      exists: null,
      path: "Acer↔Pixel u otros nodos",
      notes: "Purgar el nodo local no elimina copias ya sincronizadas en otro dispositivo."
    }),
    surface({
      id: "os_credential_vault",
      title: "Almacén de credenciales del SO",
      locus: "external",
      owner: "os",
      kortCanPurge: false,
      exists: null,
      path: "DPAPI / keychain / credential-vault",
      notes: "Los secretos de cuenta OAuth no son recuerdos. El envoltorio DPAPI pertenece al sistema."
    }),
    surface({
      id: "os_ssd_forensic",
      title: "SSD, TRIM y sistema de ficheros",
      locus: "external",
      owner: "os",
      kortCanPurge: false,
      exists: null,
      path: "bloques físicos / journal del SO",
      notes: "Fuera del alcance de Node. application_purge no garantiza irrecuperabilidad forense."
    }),
    surface({
      id: "source_docs_outside_home",
      title: "Documentos originales fuera del perfil",
      locus: "external",
      owner: "user_filesystem",
      kortCanPurge: false,
      exists: null,
      path: "raíces RAG autorizadas fuera de home",
      notes: "Kort puede retirar el índice derivado. No borra por defecto el fichero original del usuario."
    })
  ];

  return honestResult({
    kind: "privacy_inventory",
    home: paths.home,
    local,
    external,
    limitations: [
      "Kort solo purga superficies locales bajo su control de aplicación.",
      "WealthOs, Founder, Google, pares de sync y el SO conservan sus propios almacenes.",
      "Un perfil sin cifrar puede dejar needles en el diario mientras la purga está incompleta.",
      "SQLite/JSON reescritos no equivalen a sanitizado forense de páginas libres del disco."
    ]
  });
}

export const LOCAL_PURGE_SURFACES = Object.freeze([
  "memory",
  "session",
  "rules",
  "rag_index",
  "derived_docs",
  "jobs",
  "finance_ledger",
  "missions_local",
  "director_history",
  "caches",
  "exports",
  "tmp",
  "logs",
  "sync_local",
  "personal_events"
]);
