import { mkdir, readFile } from "node:fs/promises";
import path from "node:path";
import { writeAtomic } from "../durable-file.mjs";

/**
 * Registro y optimizador de suscripciones de IA y servicios (Fase 3 · Misión 5).
 * Regla inmutable: NUNCA cancela, contrata ni genera gastos automáticamente.
 */
export async function openSubscriptionRegistry({ dir, filename = "subscriptions-registry.json", now = () => Date.now() } = {}) {
  if (!dir) throw new Error("Se requiere dir para subscriptions-registry");
  const filePath = path.join(dir, filename);

  let state = {
    version: 1,
    autoCancelAllowed: false,
    autoPurchaseAllowed: false,
    services: [],
    usageLog: []
  };

  async function load() {
    try {
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw);
      if (parsed && parsed.version === 1 && Array.isArray(parsed.services)) {
        state = {
          ...parsed,
          autoCancelAllowed: false,
          autoPurchaseAllowed: false
        };
      }
    } catch (error) {
      if (error?.code !== "ENOENT") throw error;
    }
  }

  async function save() {
    await mkdir(path.dirname(filePath), { recursive: true });
    await writeAtomic(filePath, `${JSON.stringify(state, null, 2)}\n`);
  }

  await load();

  return {
    filePath,
    autoCancelAllowed: false,
    autoPurchaseAllowed: false,

    async upsertService({
      id,
      name,
      provider,
      monthlyCostEur,
      capabilities = [],
      knownLimits = "",
      localReplacementFeasible = false
    }) {
      if (!id || !name) throw new Error("Servicio requiere id y name");
      const idx = state.services.findIndex((s) => s.id === id);
      const entry = {
        id,
        name,
        provider: provider ?? name,
        monthlyCostEur: Number(monthlyCostEur ?? 0),
        capabilities: [...capabilities],
        knownLimits: String(knownLimits ?? ""),
        localReplacementFeasible: Boolean(localReplacementFeasible),
        updatedAt: new Date(now()).toISOString()
      };
      if (idx >= 0) state.services[idx] = entry;
      else state.services.push(entry);
      await save();
      return structuredClone(entry);
    },

    async logUsage({
      serviceId,
      taskType,
      qualityScore = 0.8,
      replaceableByLocalKort = false,
      notes = ""
    }) {
      const entry = {
        serviceId,
        taskType,
        qualityScore: Number(qualityScore),
        replaceableByLocalKort: Boolean(replaceableByLocalKort),
        notes: String(notes ?? ""),
        at: new Date(now()).toISOString()
      };
      state.usageLog.push(entry);
      await save();
      return structuredClone(entry);
    },

    /**
     * Analiza utilización, coste por tarea útil, solapamiento y sustituibilidad local.
     * Devuelve recomendaciones auditables sin ejecutar cambios financieros.
     */
    analyze() {
      const totalMonthlyEur = Number(
        state.services.reduce((acc, s) => acc + (s.monthlyCostEur || 0), 0).toFixed(2)
      );
      const recommendations = [];
      let potentialMonthlySavingsEur = 0;

      for (const svc of state.services) {
        const logs = state.usageLog.filter((u) => u.serviceId === svc.id);
        const taskCount = logs.length;
        const avgQuality = taskCount
          ? Number((logs.reduce((a, l) => a + l.qualityScore, 0) / taskCount).toFixed(2))
          : null;
        const replaceableCount = logs.filter((l) => l.replaceableByLocalKort).length;
        const replaceablePct = taskCount ? Number(((replaceableCount / taskCount) * 100).toFixed(1)) : 0;
        const costPerTaskEur = taskCount > 0 ? Number((svc.monthlyCostEur / taskCount).toFixed(2)) : null;

        let action = "KEEP";
        let rationale = "Uso activo en tareas que aportan valor diferencial sobre el modelo local.";
        let estMonthlySaving = 0;

        if (svc.monthlyCostEur === 0) {
          action = "KEEP";
          rationale = "Coste 0 EUR (infraestructura local o incluida).";
        } else if (taskCount === 0) {
          action = "CANDIDATE_TO_CANCEL";
          rationale = "0 tareas registradas en el periodo observado; revisar si sigue siendo necesaria.";
          estMonthlySaving = svc.monthlyCostEur;
        } else if (replaceablePct >= 80 && svc.localReplacementFeasible) {
          action = "CANDIDATE_TO_CANCEL";
          rationale = `${replaceablePct}% de las tareas registradas pueden resolverse localmente con Kort (0 EUR marginal).`;
          estMonthlySaving = svc.monthlyCostEur;
        } else if (replaceablePct >= 50 || (costPerTaskEur !== null && costPerTaskEur > 8)) {
          action = "OPTIMIZE_TIER";
          rationale = `${replaceablePct}% de uso sustituible por Kort local o coste/tarea elevado (${costPerTaskEur ?? "n/a"} EUR); valorar plan inferior o consolidar uso.`;
          estMonthlySaving = Number((svc.monthlyCostEur * 0.4).toFixed(2));
        }

        potentialMonthlySavingsEur += estMonthlySaving;
        recommendations.push({
          serviceId: svc.id,
          name: svc.name,
          monthlyCostEur: svc.monthlyCostEur,
          taskCount,
          avgQuality,
          costPerTaskEur,
          replaceableByLocalPct: replaceablePct,
          recommendation: action,
          estimatedMonthlySavingEur: estMonthlySaving,
          rationale,
          requiresHumanDecision: true
        });
      }

      return {
        totalMonthlyEur,
        totalAnnualEur: Number((totalMonthlyEur * 12).toFixed(2)),
        potentialMonthlySavingsEur: Number(potentialMonthlySavingsEur.toFixed(2)),
        potentialAnnualSavingsEur: Number((potentialMonthlySavingsEur * 12).toFixed(2)),
        autoActionExecuted: false,
        recommendations
      };
    }
  };
}
