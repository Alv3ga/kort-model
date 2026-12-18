/**
 * Pesos y reglas aprendidas de correcciones del usuario (auditables, locales).
 */
export function createPreferenceStore(initial = {}) {
  const state = {
    boostProfessionalLabels: { importante: 2, urgente: 3, ...(initial.boostProfessionalLabels ?? {}) },
    suppressCategories: new Set(initial.suppressCategories ?? []),
    contextOverrides: { ...(initial.contextOverrides ?? {}) }
  };

  function snapshot() {
    return {
      boostProfessionalLabels: { ...state.boostProfessionalLabels },
      suppressCategories: [...state.suppressCategories],
      contextOverrides: { ...state.contextOverrides }
    };
  }

  return {
    export: snapshot,
    applyCorrection(correction) {
      if (correction.type === "priority") {
        const key = correction.label ?? correction.category;
        if (key) state.boostProfessionalLabels[key] = (state.boostProfessionalLabels[key] ?? 1) + (correction.delta ?? 1);
      }
      if (correction.type === "suppress") {
        state.suppressCategories.add(correction.category);
      }
      if (correction.type === "context" && correction.threadId) {
        state.contextOverrides[correction.threadId] = correction.context;
      }
      return snapshot();
    },
    scorePriority(basePriority, labels = []) {
      const order = { low: 0, normal: 1, high: 2, urgent: 3 };
      let score = order[basePriority] ?? 1;
      for (const label of labels) {
        if (state.boostProfessionalLabels[label]) {
          score += state.boostProfessionalLabels[label] * 0.25;
        }
      }
      if (score >= 3.5) return "urgent";
      if (score >= 2.5) return "high";
      if (score >= 1.5) return "normal";
      return "low";
    },
    isSuppressed(category) {
      return state.suppressCategories.has(category);
    },
    contextFor(threadId, fallback) {
      return state.contextOverrides[threadId] ?? fallback;
    }
  };
}