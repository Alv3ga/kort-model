import { DatabaseSync } from "node:sqlite";

// Optional builtin. Node 20 does not provide it; founder-status loads this module only when present.
export function readObserverDatabase(dbPath) {
  const db = new DatabaseSync(dbPath, { readOnly: true });
  try {
    return db.prepare("SELECT proyecto, momento, estado FROM cambios ORDER BY id DESC").all();
  } finally {
    db.close();
  }
}
