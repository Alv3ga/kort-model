import { AVAILABILITY, PRIVACY_CLASS } from "./provider-inventory.mjs";

export const SENSITIVITY = Object.freeze({
  PUBLIC_AUTHORIZED: "public_authorized",
  PRIVATE_LOCAL: "private_local",
  PERSONAL: "personal",
  SECRETS: "secrets",
  FINANCIAL_REAL: "financial_real"
});

const LOCAL_ONLY_SENSITIVITIES = new Set([
  SENSITIVITY.PRIVATE_LOCAL,
  SENSITIVITY.PERSONAL,
  SENSITIVITY.SECRETS,
  SENSITIVITY.FINANCIAL_REAL
]);

/**
 * Explainable, privacy-first provider selection.
 * Priority order:
 *  1. Mandatory privacy (local_only for personal/private/secrets/real financial)
 *  2. Strict incremental budget cap (default 0 EUR; unknown paid cost rejected)
 *  3. Verified availability & non-exhausted quota (unknown/unavailable/exhausted rejected)
 *  4. Required capability match
 *  5. Quality/specialization & reliability, then cost & latency
 *
 * Abstains honestly if no eligible provider exists.
 */
export function selectMissionProvider(inventory, request = {}) {
  const providers = Array.isArray(inventory?.providers) ? inventory.providers : [];
  const sensitivity = request.sensitivity ?? SENSITIVITY.PRIVATE_LOCAL;
  const maxIncrementalCostEur =
    typeof request.maxIncrementalCostEur === "number" ? request.maxIncrementalCostEur : 0;
  const requiredCapabilities = Array.isArray(request.requiredCapabilities)
    ? request.requiredCapabilities
    : [];
  const preferredCapabilities = Array.isArray(request.preferredCapabilities)
    ? request.preferredCapabilities
    : [];
  const preferredProviderId = request.preferredProviderId ?? null;
  const requireLocalOnly = LOCAL_ONLY_SENSITIVITIES.has(sensitivity) || request.localOnly === true;

  const evaluated = [];
  const eligible = [];

  for (const provider of providers) {
    const rejections = [];

    // 1. Privacy first (mandatory fail-closed)
    if (requireLocalOnly && provider.privacyClass !== PRIVACY_CLASS.LOCAL_ONLY) {
      rejections.push("privacy_local_only_required");
    }
    if (!requireLocalOnly && sensitivity !== SENSITIVITY.PUBLIC_AUTHORIZED) {
      rejections.push("unrecognized_sensitivity_fail_closed");
    }
    if (
      provider.privacyClass === PRIVACY_CLASS.EXTERNAL_AUTHORIZED &&
      request.externalAuthorized !== true
    ) {
      rejections.push("external_dispatch_not_authorized");
    }

    // 2. Strict budget cap (0 EUR extra)
    if (provider.incrementalCostEur === null || provider.incrementalCostEur === undefined) {
      rejections.push("unknown_incremental_cost_rejected");
    } else if (
      typeof provider.incrementalCostEur !== "number" ||
      !Number.isFinite(provider.incrementalCostEur) ||
      provider.incrementalCostEur > maxIncrementalCostEur
    ) {
      rejections.push(`incremental_cost_exceeds_cap(${provider.incrementalCostEur}>${maxIncrementalCostEur})`);
    }

    // 3. Verified availability & quota (never fabricate availability)
    if (provider.availability === AVAILABILITY.EXHAUSTED || provider.quotaStatus === "exhausted") {
      rejections.push("quota_exhausted");
    } else if (provider.availability !== AVAILABILITY.AVAILABLE) {
      rejections.push(`availability_${provider.availability ?? "unknown"}`);
    }

    // 4. Required capabilities
    const caps = new Set(Array.isArray(provider.capabilities) ? provider.capabilities : []);
    const missingCaps = requiredCapabilities.filter((cap) => !caps.has(cap));
    if (missingCaps.length > 0) {
      rejections.push(`missing_capabilities:${missingCaps.join(",")}`);
    }

    // 5. Optional explicit allowlist of providers
    if (Array.isArray(request.allowedProviderIds) && request.allowedProviderIds.length > 0) {
      if (!request.allowedProviderIds.includes(provider.id)) {
        rejections.push("not_in_mission_provider_allowlist");
      }
    }

    const record = {
      id: provider.id,
      privacyClass: provider.privacyClass,
      availability: provider.availability,
      incrementalCostEur: provider.incrementalCostEur,
      eligible: rejections.length === 0,
      rejections
    };
    evaluated.push(record);
    if (record.eligible) {
      eligible.push(provider);
    }
  }

  if (eligible.length === 0) {
    return {
      decision: "abstain",
      selected: null,
      reason: "no_eligible_provider",
      explanation:
        "Abstención honesta: ningún proveedor cumple privacidad, presupuesto (<= " +
        `${maxIncrementalCostEur} EUR), disponibilidad verificada y capacidades requeridas.`,
      policy: { sensitivity, requireLocalOnly, maxIncrementalCostEur, requiredCapabilities },
      evaluated
    };
  }

  function specializationScore(provider) {
    if (!preferredCapabilities.length) return 0;
    const caps = new Set(Array.isArray(provider.capabilities) ? provider.capabilities : []);
    return preferredCapabilities.filter((c) => caps.has(c)).length;
  }

  eligible.sort((a, b) => {
    // Explicit preference only among already-eligible providers
    if (preferredProviderId) {
      if (a.id === preferredProviderId && b.id !== preferredProviderId) return -1;
      if (b.id === preferredProviderId && a.id !== preferredProviderId) return 1;
    }
    // Need-based specialization match first among eligible providers
    const specDiff = specializationScore(b) - specializationScore(a);
    if (specDiff !== 0) return specDiff;
    // Quality & reliability next, then lower cost, then latency
    if ((b.qualityScore ?? 0) !== (a.qualityScore ?? 0)) {
      return (b.qualityScore ?? 0) - (a.qualityScore ?? 0);
    }
    if ((b.reliabilityScore ?? 0) !== (a.reliabilityScore ?? 0)) {
      return (b.reliabilityScore ?? 0) - (a.reliabilityScore ?? 0);
    }
    if ((a.incrementalCostEur ?? 0) !== (b.incrementalCostEur ?? 0)) {
      return (a.incrementalCostEur ?? 0) - (b.incrementalCostEur ?? 0);
    }
    return (b.latencyScore ?? 0) - (a.latencyScore ?? 0);
  });

  const winner = eligible[0];
  const matchedSpec = preferredCapabilities.filter((c) =>
    (winner.capabilities ?? []).includes(c)
  );
  const specNote = matchedSpec.length ? `, especialidad=${matchedSpec.join("+")}` : "";
  return {
    decision: "select",
    selected: winner,
    reason: matchedSpec.length
      ? "need_specialized_eligible_provider"
      : "highest_ranked_eligible_provider",
    explanation:
      `Seleccionado '${winner.id}' (${winner.privacyClass}, coste incremental ${winner.incrementalCostEur} EUR` +
      `${specNote}, calidad=${winner.qualityScore}, fiabilidad=${winner.reliabilityScore}) entre ${eligible.length} elegible(s) ` +
      `de ${providers.length} evaluados.`,
    policy: {
      sensitivity,
      requireLocalOnly,
      maxIncrementalCostEur,
      requiredCapabilities,
      preferredCapabilities
    },
    evaluated
  };
}
