import { randomUUID } from "node:crypto";
import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { acquireWriter, writeAtomic } from "../durable-file.mjs";
import { resolveMemoryReference } from "../memory-reference.mjs";
import { createReceipt, transitionReceipt } from "../receipts.mjs";
import { isSealed, openText, sealText } from "../seal.mjs";
import {
  CLAIM_KINDS,
  DEFAULT_RETRIEVAL_BUDGET,
  INSUFFICIENT_PREFIX,
  LONGITUDINAL_PURGE_REDACTED,
  STORE_FILE,
  STORE_LABEL,
  STORE_LOCK
} from "./constants.mjs";
import { extractClaims, normalizeValue } from "./extract.mjs";
import { deriveInferences, relateEvents } from "./infer.mjs";
import { retrieveWithBudget, tokenizeQuery } from "./retrieve.mjs";

function emptyState() {
  return {
    version: 1,
    conversations: [],
    entries: [],
    events: [],
    relations: [],
    contradictions: [],
    receipts: []
  };
}

function clone(value) {
  return structuredClone(value);
}

function isVigent(entry, atIso) {
  if (entry.estado !== "activo" && entry.estado !== "en_conflicto") return false;
  if (entry.validTo && entry.validTo <= atIso) return false;
  if (entry.validFrom && entry.validFrom > atIso) return false;
  return true;
}

function currentEntries(state, atIso) {
  return state.entries.filter((item) => isVigent(item, atIso) && item.estado === "activo");
}

function stateFromData(data) {
  if (!data || data.version !== 1 || !Array.isArray(data.entries) || !Array.isArray(data.conversations)) {
    throw new Error("Archivo de perfil longitudinal no válido");
  }
  return {
    version: 1,
    conversations: data.conversations,
    entries: data.entries,
    events: Array.isArray(data.events) ? data.events : [],
    relations: Array.isArray(data.relations) ? data.relations : [],
    contradictions: Array.isArray(data.contradictions) ? data.contradictions : [],
    receipts: Array.isArray(data.receipts) ? data.receipts : []
  };
}

async function load(file, key) {
  let bytes;
  try {
    bytes = await readFile(file);
  } catch (error) {
    if (error?.code === "ENOENT") return { state: emptyState(), sealed: Boolean(key) };
    throw error;
  }
  if (isSealed(bytes)) {
    if (!key) throw new Error("No hay clave para abrir el perfil longitudinal");
    return { state: stateFromData(JSON.parse(openText(bytes, key, STORE_LABEL))), sealed: true };
  }
  return { state: stateFromData(JSON.parse(bytes.toString("utf8"))), sealed: false };
}

function provenanceText(entry) {
  const source = entry.provenance ?? {};
  if (entry.estado === "purga_aplicacion") {
    return "La procedencia de esta entrada fue purgada junto con su contenido.";
  }
  return (
    `Lo sé por la conversación ${source.conversationId} del ${source.at}, ` +
    `mensaje ${source.messageId}: «${source.excerpt}»`
  );
}

function insufficient(query) {
  return {
    sufficient: false,
    invented: false,
    text: `${INSUFFICIENT_PREFIX} sobre ${query || "esa consulta"}.`,
    entries: [],
    provenance: []
  };
}

export async function openLongitudinalProfile(dir, options = {}) {
  const now = options.now ?? (() => new Date().toISOString());
  const nextId = options.nextId ?? (() => randomUUID());
  const claim = await acquireWriter(dir, STORE_LOCK);
  const file = path.join(dir, STORE_FILE);
  const key = options.seal?.key ?? null;
  let state;
  let sealed = false;
  try {
    await mkdir(dir, { recursive: true });
    const loaded = await load(file, key);
    state = loaded.state;
    sealed = loaded.sealed;
  } catch (error) {
    await claim.release();
    throw error;
  }

  function receipt(accion, estado, recuerdoId, detalle) {
    return createReceipt({ id: nextId(), accion, estado, recuerdoId, detalle, fecha: now() });
  }

  async function commit(next) {
    const persist = options.persist ?? (async (value) => {
      const json = JSON.stringify(value, null, 2) + "\n";
      await writeAtomic(file, sealed ? sealText(json, key, STORE_LABEL) : json);
    });
    await persist(next);
    state = next;
  }

  function guarded(work) {
    return claim.exclusive(work);
  }

  function findConversation(id) {
    return state.conversations.find((item) => item.id === id) ?? null;
  }

  function resolveEntry(ref, { allowForgotten = false } = {}) {
    const mapped = state.entries.map((item) => ({
      id: item.id,
      valor: item.estado === "purga_aplicacion" ? LONGITUDINAL_PURGE_REDACTED : item.value,
      estado: item.estado === "superseded" || item.estado === "en_conflicto" ? "activo" : item.estado
    }));
    return resolveMemoryReference(ref, mapped, { allowForgotten, allowPurged: false });
  }

  function vigenteBySubject(subject, atIso) {
    return state.entries.filter(
      (item) => item.subject === subject && isVigent(item, atIso) && item.estado === "activo"
    );
  }

  function rebuildRelations(next) {
    return { ...next, relations: relateEvents(next.events).map((item) => ({ id: nextId(), ...item })) };
  }

  async function persistInferences(next, stamp, provenance) {
    const derived = deriveInferences(next.entries, next.events);
    const expired = next.entries.map((item) => {
      if (item.kind !== "inference" || item.estado !== "activo" || item.validTo) return item;
      const stillSupported = derived.some((row) => row.subject === item.subject && row.value === item.value);
      if (stillSupported) return item;
      return {
        ...item,
        estado: "superseded",
        validTo: stamp,
        historial: [
          ...item.historial,
          { version: item.version + 1, valor: item.value, fecha: stamp, cambio: `vigencia_cerrada:${stamp}` }
        ]
      };
    });
    const added = [];
    const living = expired.filter((item) => item.estado === "activo" && item.kind === "inference");
    for (const item of derived) {
      if (living.some((row) => row.subject === item.subject && row.value === item.value)) continue;
      const entry = {
        id: nextId(),
        kind: "inference",
        topic: item.topic,
        subject: item.subject,
        value: item.value,
        confidence: item.confidence,
        observedAt: stamp,
        validFrom: stamp,
        validTo: null,
        estado: "activo",
        version: 1,
        basedOn: item.basedOn,
        provenance: {
          conversationId: provenance.conversationId,
          messageId: provenance.messageId,
          at: stamp,
          excerpt: `inferencia a partir de ${item.basedOn.join(", ")}`
        },
        historial: [{ version: 1, valor: item.value, fecha: stamp, cambio: "inferido" }]
      };
      added.push(entry);
    }
    return { ...next, entries: [...expired, ...added] };
  }

  function makeEntry(claimItem, stamp, provenance) {
    return {
      id: nextId(),
      kind: claimItem.kind,
      topic: claimItem.topic,
      subject: claimItem.subject,
      value: claimItem.value,
      confidence: claimItem.confidence,
      observedAt: stamp,
      validFrom: stamp,
      validTo: null,
      estado: "activo",
      version: 1,
      basedOn: claimItem.basedOn ?? [],
      provenance,
      historial: [{ version: 1, valor: claimItem.value, fecha: stamp, cambio: "creado" }]
    };
  }

  function applyClaim(next, claimItem, stamp, provenance, sourceText) {
    const existing = next.entries.filter(
      (item) => item.subject === claimItem.subject && isVigent(item, stamp) && item.estado === "activo"
    );
    const same = existing.find((item) => normalizeValue(item.value) === normalizeValue(claimItem.value));
    if (same) {
      const updated = {
        ...same,
        confidence: Math.min(0.99, Math.max(same.confidence, claimItem.confidence)),
        historial: [
          ...same.historial,
          { version: same.version, valor: same.value, fecha: stamp, cambio: "reafirmado" }
        ]
      };
      return {
        state: {
          ...next,
          entries: next.entries.map((item) => (item.id === same.id ? updated : item))
        },
        entry: updated,
        contradiction: null,
        superseded: null
      };
    }

    const created = makeEntry(claimItem, stamp, provenance);
    if (existing.length === 0) {
      return {
        state: { ...next, entries: [...next.entries, created] },
        entry: created,
        contradiction: null,
        superseded: null
      };
    }

    const previous = existing[0];
    const lifeChange = Boolean(claimItem.change) && !claimItem.continuity;
    if (lifeChange || claimItem.kind === "inference") {
      const closed = {
        ...previous,
        estado: "superseded",
        validTo: stamp,
        historial: [
          ...previous.historial,
          {
            version: previous.version + 1,
            valor: previous.value,
            fecha: stamp,
            cambio: `vigencia_cerrada:${stamp}`
          }
        ]
      };
      return {
        state: {
          ...next,
          entries: [...next.entries.map((item) => (item.id === previous.id ? closed : item)), created]
        },
        entry: created,
        contradiction: null,
        superseded: {
          subject: previous.subject,
          previousValue: previous.value,
          previousValidFrom: previous.validFrom,
          previousValidTo: stamp,
          currentValue: created.value,
          currentValidFrom: stamp
        }
      };
    }

    const conflictedNew = { ...created, estado: "en_conflicto" };
    const contradiction = {
      id: nextId(),
      subject: claimItem.subject,
      previousId: previous.id,
      incomingId: conflictedNew.id,
      previousValue: previous.value,
      incomingValue: conflictedNew.value,
      detectedAt: stamp,
      excerpt: sourceText,
      resolved: false
    };
    return {
      state: {
        ...next,
        entries: [...next.entries, conflictedNew],
        contradictions: [...next.contradictions, contradiction]
      },
      entry: conflictedNew,
      contradiction,
      superseded: null
    };
  }

  function maybeEvent(next, claimItem, stamp, provenance, entryId) {
    if (!claimItem.eventType) return next;
    const event = {
      id: nextId(),
      type: claimItem.eventType,
      at: stamp,
      summary: `${claimItem.subject}=${claimItem.value}`,
      relatedEntryIds: [entryId],
      provenance
    };
    return { ...next, events: [...next.events, event] };
  }

  return {
    file,
    async close() {
      await claim.release();
    },
    exportAll() {
      return clone(state);
    },
    listConversations() {
      return clone(state.conversations);
    },
    currentProfile(atIso = now()) {
      return clone(currentEntries(state, atIso));
    },
    history(subject) {
      return clone(
        state.entries
          .filter((item) => item.subject === subject)
          .sort((a, b) => a.observedAt.localeCompare(b.observedAt))
      );
    },
    contradictions() {
      return clone(state.contradictions.filter((item) => !item.resolved));
    },
    events() {
      return clone(state.events);
    },
    relations() {
      return clone(state.relations);
    },
    startConversation(meta = {}) {
      return guarded(async () => {
        const stamp = meta.at ?? now();
        const conversation = {
          id: meta.id ?? nextId(),
          startedAt: stamp,
          title: meta.title ?? "conversacion",
          messages: []
        };
        await commit({ ...state, conversations: [...state.conversations, conversation] });
        return clone(conversation);
      });
    },
    ingestTurn(input) {
      return guarded(async () => {
        const conversationId = input.conversationId;
        const conversation = findConversation(conversationId);
        const pending = receipt("ingerir", "solicitada", conversationId, input.content ?? "");
        if (!conversation) {
          return {
            receipt: transitionReceipt(pending, "fallida", { detalle: "No existe esa conversación" }),
            extracted: [],
            contradictions: [],
            updates: []
          };
        }
        const stamp = input.at ?? now();
        const message = {
          id: input.messageId ?? nextId(),
          role: input.role === "assistant" ? "assistant" : "user",
          content: String(input.content ?? ""),
          at: stamp
        };
        const provenance = {
          conversationId,
          messageId: message.id,
          at: stamp,
          excerpt: message.content
        };
        let next = {
          ...state,
          conversations: state.conversations.map((item) =>
            item.id === conversationId ? { ...item, messages: [...item.messages, message] } : item
          )
        };
        const extracted = [];
        const contradictions = [];
        const updates = [];
        if (message.role === "user") {
          const claims = extractClaims(message.content);
          for (const claimItem of claims) {
            if (!CLAIM_KINDS.includes(claimItem.kind)) continue;
            const applied = applyClaim(next, claimItem, stamp, provenance, message.content);
            next = applied.state;
            extracted.push(applied.entry);
            if (applied.contradiction) contradictions.push(applied.contradiction);
            if (applied.superseded) updates.push(applied.superseded);
            next = maybeEvent(next, claimItem, stamp, provenance, applied.entry.id);
          }
          next = await persistInferences(next, stamp, provenance);
          next = rebuildRelations(next);
        }
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: message.id });
        await commit({ ...next, receipts: [...next.receipts, confirmed].slice(-200) });
        return {
          receipt: confirmed,
          message: clone(message),
          extracted: clone(extracted),
          contradictions: clone(contradictions),
          updates: clone(updates)
        };
      });
    },
    retrieve(query, budget = {}) {
      const atIso = budget.at ?? now();
      const pool = currentEntries(state, atIso);
      return retrieveWithBudget(pool, query, {
        maxChars: budget.maxChars ?? DEFAULT_RETRIEVAL_BUDGET.maxChars,
        maxItems: budget.maxItems ?? DEFAULT_RETRIEVAL_BUDGET.maxItems
      });
    },
    consult(query = {}) {
      const atIso = query.at ?? now();
      if (query.id) {
        const resolved = resolveEntry(query.id, { allowForgotten: true });
        if (!resolved.id) return insufficient(query.id);
        const entry = state.entries.find((item) => item.id === resolved.id);
        if (!entry || entry.estado === "borrado" || entry.estado === "purga_aplicacion") {
          return insufficient(query.id);
        }
        return {
          sufficient: true,
          invented: false,
          text: `${entry.kind}: ${entry.subject} = ${entry.value}`,
          entries: [clone(entry)],
          provenance: [provenanceText(entry)]
        };
      }
      if (query.topic) {
        const entries = currentEntries(state, atIso).filter((item) => item.topic === query.topic);
        if (entries.length === 0) return insufficient(query.topic);
        return {
          sufficient: true,
          invented: false,
          text: entries.map((item) => `${item.subject}=${item.value}`).join("; "),
          entries: clone(entries),
          provenance: entries.map(provenanceText)
        };
      }
      const text = String(query.text ?? query.q ?? "").trim();
      if (!text) {
        const entries = currentEntries(state, atIso);
        if (entries.length === 0) return insufficient("el perfil");
        return {
          sufficient: true,
          invented: false,
          text: entries.map((item) => `${item.subject}=${item.value}`).join("; "),
          entries: clone(entries),
          provenance: entries.map(provenanceText)
        };
      }
      const tokens = new Set(tokenizeQuery(text));
      const entries = currentEntries(state, atIso).filter((item) => {
        const hay = tokenizeQuery(`${item.topic} ${item.subject} ${item.value} ${item.kind}`);
        return hay.some((word) => tokens.has(word));
      });
      const conflicts = state.contradictions.filter((item) => !item.resolved);
      if (entries.length === 0) return insufficient(text);
      return {
        sufficient: true,
        invented: false,
        text: entries.map((item) => `${item.kind} ${item.subject}=${item.value}`).join("; "),
        entries: clone(entries),
        provenance: entries.map(provenanceText),
        contradictions: clone(conflicts)
      };
    },
    explain(ref) {
      const resolved = resolveEntry(ref, { allowForgotten: true });
      if (!resolved.id) {
        return { sufficient: false, text: `${INSUFFICIENT_PREFIX} para explicar esa entrada.` };
      }
      const entry = state.entries.find((item) => item.id === resolved.id);
      if (!entry || entry.estado === "purga_aplicacion") {
        return { sufficient: false, text: "La entrada fue purgada; no queda procedencia exportable." };
      }
      return {
        sufficient: true,
        entryId: entry.id,
        kind: entry.kind,
        conversationId: entry.provenance.conversationId,
        messageId: entry.provenance.messageId,
        at: entry.provenance.at,
        excerpt: entry.provenance.excerpt,
        text: provenanceText(entry)
      };
    },
    validity(subject) {
      const rows = state.entries
        .filter((item) => item.subject === subject && item.estado !== "purga_aplicacion")
        .sort((a, b) => a.validFrom.localeCompare(b.validFrom));
      if (rows.length === 0) {
        return { sufficient: false, text: `${INSUFFICIENT_PREFIX} sobre la vigencia de ${subject}.` };
      }
      return {
        sufficient: true,
        subject,
        timeline: rows.map((item) => ({
          id: item.id,
          value: item.value,
          kind: item.kind,
          validFrom: item.validFrom,
          validTo: item.validTo,
          estado: item.estado,
          before: item.historial[0]?.valor ?? item.value
        })),
        text: rows
          .map((item) => {
            if (item.validTo) {
              return `Antes: ${item.value} desde ${item.validFrom} hasta ${item.validTo}.`;
            }
            return `Ahora: ${item.value} desde ${item.validFrom}.`;
          })
          .join(" ")
      };
    },
    correct(ref, value) {
      return guarded(async () => {
        const text = String(value ?? "").trim();
        const resolved = resolveEntry(ref);
        const current = resolved.id
          ? state.entries.find((item) => item.id === resolved.id && (item.estado === "activo" || item.estado === "en_conflicto"))
          : null;
        const pending = receipt("corregir", "solicitada", current ? current.id : null, text);
        if (!current || !text) {
          return {
            entry: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: current ? "Falta el texto" : resolved.detalle ?? "No existe esa entrada activa"
            })
          };
        }
        const stamp = pending.fecha;
        const updated = {
          ...current,
          value: text,
          kind: current.kind === "inference" ? "fact" : current.kind,
          confidence: 0.95,
          estado: "activo",
          observedAt: stamp,
          version: current.version + 1,
          provenance: {
            conversationId: current.provenance.conversationId,
            messageId: current.provenance.messageId,
            at: stamp,
            excerpt: `corrección del usuario: ${text}`
          },
          historial: [
            ...current.historial,
            { version: current.version + 1, valor: text, fecha: stamp, cambio: "corregido" }
          ]
        };
        const contradictions = state.contradictions.map((item) => {
          if (item.previousId === current.id || item.incomingId === current.id) {
            return { ...item, resolved: true, resolvedAt: stamp };
          }
          return item;
        });
        const entries = state.entries.map((item) => {
          if (item.id === current.id) return updated;
          if (
            item.subject === current.subject &&
            item.estado === "en_conflicto" &&
            item.id !== current.id
          ) {
            return {
              ...item,
              estado: "superseded",
              validTo: stamp,
              historial: [
                ...item.historial,
                { version: item.version + 1, valor: item.value, fecha: stamp, cambio: "conflicto_resuelto" }
              ]
            };
          }
          return item;
        });
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: text });
        await commit({
          ...state,
          entries,
          contradictions,
          receipts: [...state.receipts, confirmed].slice(-200)
        });
        return { entry: clone(updated), receipt: confirmed };
      });
    },
    forget(ref) {
      return guarded(async () => {
        const resolved = resolveEntry(ref);
        const current = resolved.id
          ? state.entries.find((item) => item.id === resolved.id && item.estado !== "borrado" && item.estado !== "purga_aplicacion")
          : null;
        const pending = receipt("borrar", "solicitada", current ? current.id : null, current?.value ?? "");
        if (!current) {
          return {
            entry: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: resolved.detalle ?? "No existe esa entrada"
            })
          };
        }
        const stamp = pending.fecha;
        const updated = {
          ...current,
          estado: "borrado",
          validTo: current.validTo ?? stamp,
          version: current.version + 1,
          historial: [
            ...current.historial,
            { version: current.version + 1, valor: current.value, fecha: stamp, cambio: "borrado_logico" }
          ]
        };
        const confirmed = transitionReceipt(pending, "confirmada", {
          detalle: "borrado_logico: tombstone; el valor permanece en historial hasta purga"
        });
        await commit({
          ...state,
          entries: state.entries.map((item) => (item.id === current.id ? updated : item)),
          receipts: [...state.receipts, confirmed].slice(-200)
        });
        return { entry: clone(updated), receipt: confirmed };
      });
    },
    forgetTopic(topic) {
      return guarded(async () => {
        const stamp = now();
        const targets = state.entries.filter(
          (item) => item.topic === topic && item.estado !== "borrado" && item.estado !== "purga_aplicacion"
        );
        const pending = receipt("borrar_tema", "solicitada", null, topic);
        if (targets.length === 0) {
          return {
            entries: [],
            receipt: transitionReceipt(pending, "fallida", { detalle: "No hay entradas de ese tema" })
          };
        }
        const ids = new Set(targets.map((item) => item.id));
        const entries = state.entries.map((item) => {
          if (!ids.has(item.id)) return item;
          return {
            ...item,
            estado: "borrado",
            validTo: item.validTo ?? stamp,
            version: item.version + 1,
            historial: [
              ...item.historial,
              { version: item.version + 1, valor: item.value, fecha: stamp, cambio: "borrado_logico" }
            ]
          };
        });
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: `${targets.length}` });
        await commit({ ...state, entries, receipts: [...state.receipts, confirmed].slice(-200) });
        return { entries: clone(entries.filter((item) => ids.has(item.id))), receipt: confirmed };
      });
    },
    purgeData(ref) {
      return guarded(async () => {
        const resolved = resolveEntry(ref, { allowForgotten: true });
        const current = resolved.id ? state.entries.find((item) => item.id === resolved.id) : null;
        const pending = receipt("purga_datos_aplicacion", "solicitada", current ? current.id : null, LONGITUDINAL_PURGE_REDACTED);
        if (!current || current.estado === "purga_aplicacion") {
          return {
            entry: null,
            receipt: transitionReceipt(pending, "fallida", {
              detalle: current ? "Esa entrada ya está purgada" : resolved.detalle ?? "No existe esa entrada"
            })
          };
        }
        const original = current.value;
        const excerpt = current.provenance?.excerpt ?? "";
        const stamp = pending.fecha;
        const cascaded = cascadePurge(state, [current.id], [original, excerpt, current.id], stamp);
        const entries = cascaded.entries;
        const conversations = cascaded.conversations;
        const events = cascaded.events;
        const contradictions = cascaded.contradictions;
        const receipts = cascaded.receipts;
        const purged = entries.find((item) => item.id === current.id);
        const confirmed = transitionReceipt(pending, "confirmada", {
          detalle: "purga_datos_aplicacion: contenido eliminado en almacén local; no destrucción forense SSD/OS"
        });
        await commit({
          ...state,
          entries,
          conversations,
          events,
          contradictions,
          receipts: [...receipts, confirmed].slice(-200)
        });
        return { entry: clone(purged), receipt: confirmed, purgedContent: original, purgedId: current.id };
      });
    },
    purgeTopic(topic) {
      return guarded(async () => {
        const targets = state.entries.filter(
          (item) => item.topic === topic && item.estado !== "purga_aplicacion"
        );
        const pending = receipt("purga_tema", "solicitada", null, LONGITUDINAL_PURGE_REDACTED);
        if (targets.length === 0) {
          return {
            entries: [],
            receipt: transitionReceipt(pending, "fallida", { detalle: "No hay entradas de ese tema" })
          };
        }
        const stamp = pending.fecha;
        const ids = targets.map((item) => item.id);
        const needles = targets.flatMap((item) => [item.value, item.provenance?.excerpt, item.id]);
        const cascaded = cascadePurge(state, ids, needles, stamp);
        const entries = cascaded.entries;
        const conversations = cascaded.conversations;
        const events = cascaded.events;
        const receipts = cascaded.receipts;
        const purgedIds = new Set(entries.filter((item) => item.estado === "purga_aplicacion").map((item) => item.id));
        const confirmed = transitionReceipt(pending, "confirmada", { detalle: LONGITUDINAL_PURGE_REDACTED });
        await commit({
          ...state,
          entries,
          conversations,
          events,
          contradictions: cascaded.contradictions,
          receipts: [...receipts, confirmed].slice(-200)
        });
        return { entries: clone(entries.filter((item) => purgedIds.has(item.id))), receipt: confirmed };
      });
    }
  };
}

function redactEntry(entry, stamp) {
  return {
    ...entry,
    value: LONGITUDINAL_PURGE_REDACTED,
    estado: "purga_aplicacion",
    validTo: entry.validTo ?? stamp,
    version: entry.version + 1,
    provenance: {
      conversationId: entry.provenance?.conversationId ?? null,
      messageId: entry.provenance?.messageId ?? null,
      at: stamp,
      excerpt: LONGITUDINAL_PURGE_REDACTED
    },
    historial: (entry.historial ?? []).map((row) => ({
      ...row,
      valor: LONGITUDINAL_PURGE_REDACTED,
      cambio: row.cambio === "purga_aplicacion" ? row.cambio : `purga_aplicacion:${row.cambio}`
    }))
  };
}

function cascadePurge(state, seedIds, needles, stamp) {
  const ids = new Set(seedIds);
  const cleanNeedles = needles
    .map((item) => String(item ?? "").trim())
    .filter((item) => item.length >= 4 && item !== LONGITUDINAL_PURGE_REDACTED);
  let grew = true;
  while (grew) {
    grew = false;
    for (const entry of state.entries) {
      if (ids.has(entry.id) || entry.estado === "purga_aplicacion") continue;
      const depends = (entry.basedOn ?? []).some((id) => ids.has(id));
      const mentions = cleanNeedles.some(
        (needle) =>
          String(entry.value ?? "").includes(needle) ||
          String(entry.provenance?.excerpt ?? "").includes(needle)
      );
      if (depends || mentions) {
        ids.add(entry.id);
        cleanNeedles.push(entry.value, entry.id);
        grew = true;
      }
    }
  }
  const entries = state.entries.map((item) => (ids.has(item.id) ? redactEntry(item, stamp) : item));
  const conversations = redactConversations(state.conversations, cleanNeedles);
  const events = state.events.map((event) => {
    const related = event.relatedEntryIds?.some((id) => ids.has(id));
    const excerpt = String(event.provenance?.excerpt ?? "");
    const summary = String(event.summary ?? "");
    const mentions = cleanNeedles.some((needle) => excerpt.includes(needle) || summary.includes(needle));
    if (!related && !mentions) return event;
    return {
      ...event,
      summary: LONGITUDINAL_PURGE_REDACTED,
      provenance: event.provenance
        ? { ...event.provenance, excerpt: LONGITUDINAL_PURGE_REDACTED }
        : event.provenance
    };
  });
  const contradictions = state.contradictions.map((item) => {
    if (!ids.has(item.previousId) && !ids.has(item.incomingId)) return item;
    return {
      ...item,
      previousValue: LONGITUDINAL_PURGE_REDACTED,
      incomingValue: LONGITUDINAL_PURGE_REDACTED,
      excerpt: LONGITUDINAL_PURGE_REDACTED
    };
  });
  const receipts = state.receipts.map((item) => {
    if (ids.has(item.recuerdoId)) return { ...item, detalle: LONGITUDINAL_PURGE_REDACTED };
    const detalle = String(item.detalle ?? "");
    if (cleanNeedles.some((needle) => detalle.includes(needle))) {
      return { ...item, detalle: LONGITUDINAL_PURGE_REDACTED };
    }
    return item;
  });
  return { entries, conversations, events, contradictions, receipts };
}

function redactConversations(conversations, needles) {
  const cleanNeedles = needles
    .map((item) => String(item ?? "").trim())
    .filter((item) => item.length >= 4 && item !== LONGITUDINAL_PURGE_REDACTED);
  return conversations.map((conversation) => ({
    ...conversation,
    messages: conversation.messages.map((message) => {
      let content = message.content;
      for (const needle of cleanNeedles) {
        if (content.includes(needle)) {
          content = content.split(needle).join(LONGITUDINAL_PURGE_REDACTED);
        }
      }
      return { ...message, content };
    })
  }));
}
