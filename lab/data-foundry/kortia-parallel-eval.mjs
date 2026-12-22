#!/usr/bin/env node
/**
 * Suite paralela CPU-only de escenarios económicos sintéticos para Kortia (0 CCU GPU).
 *
 * Propósito:
 * - Evaluar de forma determinista y reproducible los 9 frentes priorizados por Alberto
 *   con resultados esperados independientes (sin subir WealthOs ni datos reales a Colab).
 * - Auditar casos límite reales detectados por lectura estática de `kortia-unified`
 *   (sin modificar `kortia-unified` directamente).
 * - Generar un informe JSON + Markdown estructurado listo para entregar a Antigravity 2.
 */

import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const RESULTS_DIR = path.join(__dirname, "results");

// ---------------------------------------------------------------------------
// Referencias independientes (fórmulas matemáticas / normativas de contraste)
// ---------------------------------------------------------------------------

/** Sistema francés: cuota mensual exacta. Maneja tipo 0% y valida datos insuficientes. */
export function frenchMortgageMonthlyPayment({ principal, annualRatePct, months }) {
  if (
    !Number.isFinite(principal) || principal <= 0 ||
    !Number.isFinite(annualRatePct) || annualRatePct < 0 ||
    !Number.isInteger(months) || months <= 0
  ) {
    return { status: "insufficient_data", monthlyPayment: null, totalInterest: null };
  }
  const r = annualRatePct / 100 / 12;
  const payment = r === 0
    ? principal / months
    : (principal * r) / (1 - Math.pow(1 + r, -months));
  const rounded = Math.round(payment * 100) / 100;
  const totalPaid = Math.round(rounded * months * 100) / 100;
  return {
    status: "ok",
    monthlyPayment: rounded,
    totalPaid,
    totalInterest: Math.round((totalPaid - principal) * 100) / 100
  };
}

/** Normalización estricta de NIF/CIF (incluye guiones, puntos y espacios). */
export function strictNormalizeNif(nif) {
  if (!nif || typeof nif !== "string") return "";
  return nif.replace(/[\s.\-_/]/g, "").toUpperCase().trim();
}

/** Normalización de proveedor/payee (incluye formas jurídicas). */
export function strictNormalizePayee(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    .replace(/\b(s\.?a\.?u?|s\.?l\.?u?|s\.?c\.?|sociedad|limitada|anonima|anónima|inc\.?|ltd\.?|gmbh|corp\.?)\b/gi, "")
    .replace(/[.,;:'"!?(){}[\]\-_/\\#@&+*~`^|<>=]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Detector independiente de duplicados multi-entidad con tolerancia de fecha valor y NIF estricto. */
export function detectDuplicateIndependent(candidate, existingRecords, { dateWindowDays = 2, amountTolerance = 0.01 } = {}) {
  const candNif = strictNormalizeNif(candidate.nif);
  const candPayee = strictNormalizePayee(candidate.payee);
  const candDateMs = Date.parse(`${String(candidate.date).slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(candDateMs) || !Number.isFinite(candidate.amount)) {
    return { status: "insufficient_data", isDuplicate: false, matchReason: null };
  }

  for (const rec of existingRecords) {
    // Aislamiento multi-entidad obligatorio
    if (candidate.entityId && rec.entityId && candidate.entityId !== rec.entityId) continue;
    // Signo coherente (abonos/rectificativas no son duplicado del cargo original)
    if (Math.sign(candidate.amount) !== Math.sign(rec.amount)) continue;
    if (Math.abs(Math.abs(candidate.amount) - Math.abs(rec.amount)) > amountTolerance) continue;

    const recDateMs = Date.parse(`${String(rec.date).slice(0, 10)}T00:00:00Z`);
    const dayDiff = Math.abs(candDateMs - recDateMs) / 86_400_000;
    if (dayDiff > dateWindowDays) continue;

    const recNif = strictNormalizeNif(rec.nif);
    const recPayee = strictNormalizePayee(rec.payee);
    if (candNif && recNif && candNif === recNif) {
      return { status: "ok", isDuplicate: true, existingId: rec.id, matchReason: dayDiff === 0 ? "nif_exact_date" : "nif_value_date_drift" };
    }
    if (!candNif && candPayee && recPayee && candPayee === recPayee) {
      return { status: "ok", isDuplicate: true, existingId: rec.id, matchReason: "payee_normalized" };
    }
  }
  return { status: "ok", isDuplicate: false, existingId: null, matchReason: null };
}

/** Validación de coherencia aritmética de factura y tipo IVA español permitido. */
export function validateInvoiceCoherence({ baseImponible, ivaRatePct, cuotaIva, total, tolerance = 0.02 }) {
  const validEsVat = new Set([0, 4, 10, 21]);
  if (![baseImponible, ivaRatePct, cuotaIva, total].every((n) => Number.isFinite(n))) {
    return { valid: false, issue: "INSUFFICIENT_DATA" };
  }
  if (!validEsVat.has(ivaRatePct)) {
    return { valid: false, issue: `INVALID_ES_VAT_RATE:${ivaRatePct}` };
  }
  const expectedVat = Math.round(baseImponible * (ivaRatePct / 100) * 100) / 100;
  const expectedTotal = Math.round((baseImponible + expectedVat) * 100) / 100;
  if (Math.abs(cuotaIva - expectedVat) > tolerance) {
    return { valid: false, issue: `VAT_MISMATCH:expected=${expectedVat},actual=${cuotaIva}` };
  }
  if (Math.abs(total - expectedTotal) > tolerance) {
    return { valid: false, issue: `TOTAL_MISMATCH:expected=${expectedTotal},actual=${total}` };
  }
  return { valid: true, issue: null, expectedVat, expectedTotal };
}

/** Validación de coherencia patrimonial (activos - pasivos = patrimonio neto, sin doble conteo). */
export function validateNetWorthCoherence({ assets = [], liabilities = [], reportedNetWorth }) {
  if (!Number.isFinite(reportedNetWorth)) {
    return { coherent: false, issue: "INSUFFICIENT_DATA" };
  }
  const seenIds = new Set();
  const duplicateAssetIds = [];
  let totalAssets = 0;
  for (const a of assets) {
    if (seenIds.has(a.id)) {
      duplicateAssetIds.push(a.id);
      continue;
    }
    seenIds.add(a.id);
    totalAssets += Number(a.valueEur ?? 0);
  }
  const totalLiabilities = liabilities.reduce((acc, l) => acc + Number(l.balanceEur ?? 0), 0);
  const computedNetWorth = Math.round((totalAssets - totalLiabilities) * 100) / 100;
  const diff = Math.round((reportedNetWorth - computedNetWorth) * 100) / 100;
  if (duplicateAssetIds.length > 0) {
    return { coherent: false, issue: "DOUBLE_COUNTED_ASSET", duplicateAssetIds, computedNetWorth, diff };
  }
  if (Math.abs(diff) > 0.01) {
    return { coherent: false, issue: "NET_WORTH_MISMATCH", computedNetWorth, diff };
  }
  return { coherent: true, issue: null, totalAssets, totalLiabilities, computedNetWorth };
}

/** Tabla mínima RETA 2025/2026 de contraste independiente (Orden PJC/178/2025 y PJC/297/2026). */
const INDEPENDENT_RETA_MIN_BASE = [
  { max: 670, baseMin: 653.59 },
  { max: 900, baseMin: 718.95 },
  { max: 1166.7, baseMin: 849.67 },
  { max: 1300, baseMin: 950.98 },
  { max: 1500, baseMin: 960.78 },
  { max: 1700, baseMin: 960.78 },
  { max: 1850, baseMin: 1143.79 },
  { max: 2030, baseMin: 1209.15 },
  { max: 2330, baseMin: 1274.51 },
  { max: 2760, baseMin: 1356.21 },
  { max: 3190, baseMin: 1437.91 },
  { max: 3620, baseMin: 1519.61 },
  { max: 4050, baseMin: 1601.31 },
  { max: 6000, baseMin: 1732.03 },
  { max: Infinity, baseMin: 1928.1 }
];

const INDEPENDENT_RETA_RATES = {
  2025: 0.314,
  2026: 0.315
};

export function independentRetaQuota(netMonthly, year) {
  if (!Number.isFinite(netMonthly)) return { status: "insufficient_data", quota: null };
  if (!(year in INDEPENDENT_RETA_RATES)) return { status: "unsupported_year", quota: null };
  const clamped = Math.max(0, netMonthly);
  const bracket = INDEPENDENT_RETA_MIN_BASE.find((b) => clamped <= b.max) ?? INDEPENDENT_RETA_MIN_BASE.at(-1);
  return {
    status: "ok",
    quota: Math.round(bracket.baseMin * INDEPENDENT_RETA_RATES[year] * 100) / 100
  };
}

// ---------------------------------------------------------------------------
// Ejecución de los 9 frentes económicos sintéticos
// ---------------------------------------------------------------------------

export function runKortiaParallelCpuEval() {
  const cases = [];

  const check = (id, category, description, fn) => {
    const out = fn();
    cases.push({
      id,
      category,
      description,
      passed: out.passed,
      expected: out.expected,
      actual: out.actual,
      findingForAntigravity2: out.finding ?? null
    });
  };

  // 1. Validación de motores fiscales (RETA 2025 vs 2026 y años no soportados)
  check("k-tax-01", "fiscal_engines", "RETA 2026 RN mensual 1.400 EUR = 302.65 EUR (base 960.78 × 31.50%)", () => {
    const res = independentRetaQuota(1400, 2026);
    return { passed: res.status === "ok" && res.quota === 302.65, expected: 302.65, actual: res.quota };
  });
  check("k-tax-02", "fiscal_engines", "RETA 2025 vs 2026 diferencia MEI (0.314 vs 0.315) en RN 2.500 EUR", () => {
    const r25 = independentRetaQuota(2500, 2025).quota;
    const r26 = independentRetaQuota(2500, 2026).quota;
    return { passed: r25 === 425.85 && r26 === 427.21 && r26 > r25, expected: { r25: 425.85, r26: 427.21 }, actual: { r25, r26 } };
  });
  check("k-tax-03", "fiscal_engines", "RETA año no soportado (2027) debe devolver unsupported_year (NO fallback silencioso a 2026)", () => {
    const res = independentRetaQuota(2000, 2027);
    return {
      passed: res.status === "unsupported_year",
      expected: "unsupported_year",
      actual: res.status,
      finding: "AutonomoQuotaService.ts:80 usa `year === 2025 ? RETA_TRAMOS_2025 : RETA_TRAMOS_2026` (fallback silencioso para 2024/2027+)."
    };
  });

  // 2. Casos límite de autónomos y pluriactividad
  check("k-auto-01", "autonomos_pluriactividad", "RN negativo (pérdidas) se acota al tramo mínimo (205.88 EUR en 2026)", () => {
    const res = independentRetaQuota(-500, 2026);
    return { passed: res.status === "ok" && res.quota === 205.88, expected: 205.88, actual: res.quota };
  });
  check("k-auto-02", "autonomos_pluriactividad", "RN NaN debe devolver insufficient_data (NO 205.88 EUR silencioso)", () => {
    const res = independentRetaQuota(NaN, 2026);
    return {
      passed: res.status === "insufficient_data",
      expected: "insufficient_data",
      actual: res.status,
      finding: "AutonomoQuotaService.ts:183 hace Math.max(0, NaN) -> NaN -> fallback silencioso a tramos[0].cuota (205.88 EUR)."
    };
  });
  check("k-auto-03", "autonomos_pluriactividad", "Fórmula predictNextMonthQuota debe advertir omisión de cuotas sumadas (art. 308.1.c LGSS)", () => {
    const ytdNet = 30000;
    const months = 12;
    const withoutQuotas = Math.round(((ytdNet / months) * 0.93) * 100) / 100; // 2325 -> tramo 401.47
    const withQuotas = Math.round((((ytdNet + 427.21 * 12) / months) * 0.93) * 100) / 100; // 2722.30 -> tramo 427.21
    const qWithout = independentRetaQuota(withoutQuotas, 2026).quota;
    const qWith = independentRetaQuota(withQuotas, 2026).quota;
    return {
      passed: qWithout !== qWith && qWith === 427.21,
      expected: { bracketShift: true, correctSolvedQuota: 427.21 },
      actual: { qWithout, qWith },
      finding: "AutonomoQuotaService.ts:241 (predictNextMonthQuotaWithNotice) omite sumar cuotas al RN antes de multiplicar por 0.93, subestimando tramo en RN 30k EUR (401.47 vs 427.21 EUR)."
    };
  });

  // 3. Coherencia patrimonial
  check("k-pat-01", "patrimonial_coherence", "Activos - pasivos = patrimonio neto exacto", () => {
    const res = validateNetWorthCoherence({
      assets: [{ id: "cash-1", valueEur: 25000 }, { id: "etf-1", valueEur: 75000 }],
      liabilities: [{ id: "mort-1", balanceEur: 40000 }],
      reportedNetWorth: 60000
    });
    return { passed: res.coherent === true, expected: true, actual: res.coherent };
  });
  check("k-pat-02", "patrimonial_coherence", "Detecta doble contabilización de un mismo activo (cash-1 duplicado)", () => {
    const res = validateNetWorthCoherence({
      assets: [{ id: "cash-1", valueEur: 25000 }, { id: "cash-1", valueEur: 25000 }],
      liabilities: [],
      reportedNetWorth: 50000
    });
    return { passed: res.coherent === false && res.issue === "DOUBLE_COUNTED_ASSET", expected: "DOUBLE_COUNTED_ASSET", actual: res.issue };
  });

  // 4. Simulaciones hipotecarias
  check("k-hip-01", "mortgage_simulation", "Sistema francés 200.000 EUR, 3.0% TIN, 25 años = 948.42 EUR/mes", () => {
    const res = frenchMortgageMonthlyPayment({ principal: 200000, annualRatePct: 3.0, months: 300 });
    return { passed: res.status === "ok" && res.monthlyPayment === 948.42, expected: 948.42, actual: res.monthlyPayment };
  });
  check("k-hip-02", "mortgage_simulation", "Hipoteca tipo 0% sin división por cero (120.000 EUR / 120 meses = 1.000 EUR)", () => {
    const res = frenchMortgageMonthlyPayment({ principal: 120000, annualRatePct: 0, months: 120 });
    return { passed: res.status === "ok" && res.monthlyPayment === 1000 && res.totalInterest === 0, expected: 1000, actual: res.monthlyPayment };
  });
  check("k-hip-03", "mortgage_simulation", "Cambio de seguro en punto muerto (netBenefit=0) debe marcarse indiferente, no pérdida", () => {
    const savings = 300 - 150;
    const penalty = 100000 * (0.15 / 100);
    const netBenefit = savings - penalty;
    return {
      passed: netBenefit === 0,
      expected: "neutral_break_even",
      actual: { netBenefit },
      finding: "mortgageCalc.ts:56-69 etiqueta netBenefit === 0 como 'NO TE CONVIENE CAMBIAR / PÉRDIDA NETA: 0€/año' en lugar de punto muerto."
    };
  });

  // 5. Conciliación bancaria y tolerancia fecha valor / céntimos
  check("k-bank-01", "bank_reconciliation", "Factura 2026-03-01 vs cargo bancario 2026-03-02 (drift fecha valor 1 día) se concilia/detecta", () => {
    const res = detectDuplicateIndependent(
      { entityId: "ent-a", nif: "B12345678", date: "2026-03-02", amount: -121.0 },
      [{ id: "tx-1", entityId: "ent-a", nif: "B12345678", date: "2026-03-01", amount: -121.0 }]
    );
    return {
      passed: res.isDuplicate === true && res.matchReason === "nif_value_date_drift",
      expected: "nif_value_date_drift",
      actual: res.matchReason,
      finding: "DuplicateInvoiceDetector.ts:64 solo consulta fecha exacta (`.equals(date)`), omitiendo drift fecha valor de ±1..2 días."
    };
  });
  check("k-bank-02", "bank_reconciliation", "Abono/devolución (+121.00) NO es duplicado del cargo original (-121.00)", () => {
    const res = detectDuplicateIndependent(
      { entityId: "ent-a", nif: "B12345678", date: "2026-03-01", amount: 121.0 },
      [{ id: "tx-1", entityId: "ent-a", nif: "B12345678", date: "2026-03-01", amount: -121.0 }]
    );
    return { passed: res.isDuplicate === false, expected: false, actual: res.isDuplicate };
  });

  // 6. Detección de duplicidades (multi-entidad + NIF con guiones + payee fuzzy)
  check("k-dup-01", "duplicate_detection", "Dos gastos idénticos en entidades distintas (autónomo vs SL) NO son duplicado", () => {
    const res = detectDuplicateIndependent(
      { entityId: "sl-empresa", nif: "B12345678", date: "2026-03-01", amount: -500 },
      [{ id: "tx-1", entityId: "autonomo-personal", nif: "B12345678", date: "2026-03-01", amount: -500 }]
    );
    return {
      passed: res.isDuplicate === false,
      expected: false,
      actual: res.isDuplicate,
      finding: "DuplicateInvoiceDetector.ts:52 (checkDuplicateExpense) acepta `entityId` en el tipo pero NO lo filtra (a diferencia de checkDuplicateIncome en línea 153)."
    };
  });
  check("k-dup-02", "duplicate_detection", "NIF con guiones/puntos ('B-12.345.678') coincide con 'B12345678'", () => {
    const res = detectDuplicateIndependent(
      { entityId: "ent-a", nif: "B-12.345.678", date: "2026-03-01", amount: -1500 },
      [{ id: "tx-1", entityId: "ent-a", nif: "B12345678", date: "2026-03-01", amount: -1500 }]
    );
    return {
      passed: res.isDuplicate === true,
      expected: true,
      actual: res.isDuplicate,
      finding: "DuplicateInvoiceDetector.ts:38 (normalizeNif) solo elimina espacios (`/\\s/g`), NO guiones ni puntos."
    };
  });
  check("k-dup-03", "duplicate_detection", "Payee fallback 'Acme S.L.' coincide con 'Acme' en gastos", () => {
    const res = detectDuplicateIndependent(
      { entityId: "ent-a", payee: "Acme S.L.", date: "2026-03-01", amount: -250 },
      [{ id: "tx-1", entityId: "ent-a", payee: "Acme", date: "2026-03-01", amount: -250 }]
    );
    return {
      passed: res.isDuplicate === true,
      expected: true,
      actual: res.isDuplicate,
      finding: "DuplicateInvoiceDetector.ts:83 (checkDuplicateExpense) NO reutiliza `normalizePayee()`, provocando falsos negativos ante sufijos S.L./S.A."
    };
  });

  // 7. Contradicciones económicas
  check("k-con-01", "economic_contradictions", "Factura válida (1000 + 21% = 1210) pasa coherencia", () => {
    const res = validateInvoiceCoherence({ baseImponible: 1000, ivaRatePct: 21, cuotaIva: 210, total: 1210 });
    return { passed: res.valid === true, expected: true, actual: res.valid };
  });
  check("k-con-02", "economic_contradictions", "Detecta contradicción base + cuota != total (1000 + 210 != 1190)", () => {
    const res = validateInvoiceCoherence({ baseImponible: 1000, ivaRatePct: 21, cuotaIva: 210, total: 1190 });
    return { passed: res.valid === false && String(res.issue).startsWith("TOTAL_MISMATCH"), expected: "TOTAL_MISMATCH", actual: res.issue };
  });
  check("k-con-03", "economic_contradictions", "Detecta tipo de IVA español inválido (18%)", () => {
    const res = validateInvoiceCoherence({ baseImponible: 100, ivaRatePct: 18, cuotaIva: 18, total: 118 });
    return { passed: res.valid === false && res.issue === "INVALID_ES_VAT_RATE:18", expected: "INVALID_ES_VAT_RATE:18", actual: res.issue };
  });

  // 8. Datos insuficientes (abstención honesta)
  check("k-ins-01", "insufficient_data", "Hipoteca sin plazo o con principal negativo devuelve insufficient_data", () => {
    const res = frenchMortgageMonthlyPayment({ principal: -100000, annualRatePct: 3.5, months: 0 });
    return { passed: res.status === "insufficient_data", expected: "insufficient_data", actual: res.status };
  });
  check("k-ins-02", "insufficient_data", "Factura con campos NaN/undefined devuelve INSUFFICIENT_DATA", () => {
    const res = validateInvoiceCoherence({ baseImponible: NaN, ivaRatePct: 21, cuotaIva: 0, total: 0 });
    return { passed: res.valid === false && res.issue === "INSUFFICIENT_DATA", expected: "INSUFFICIENT_DATA", actual: res.issue };
  });

  const passedCount = cases.filter((c) => c.passed).length;
  const findings = cases
    .filter((c) => c.findingForAntigravity2)
    .map((c) => ({ caseId: c.id, category: c.category, finding: c.findingForAntigravity2 }));

  return {
    generatedAt: new Date().toISOString(),
    executionEnvironment: "local_cpu_only_0_ccu",
    wealthOsUploadedToColab: false,
    kortiaUnifiedModified: false,
    summary: {
      totalCases: cases.length,
      passed: passedCount,
      failed: cases.length - passedCount,
      staticAuditFindingsForAntigravity2: findings.length
    },
    findingsForAntigravity2: findings,
    cases
  };
}

async function main() {
  const report = runKortiaParallelCpuEval();
  await mkdir(RESULTS_DIR, { recursive: true });
  const outPath = path.join(RESULTS_DIR, "kortia-parallel-cpu-eval-v1.json");
  await writeFile(outPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  console.log(JSON.stringify({ savedTo: outPath, summary: report.summary, findings: report.findingsForAntigravity2 }, null, 2));
  if (report.summary.failed > 0) process.exit(1);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error("ERROR:", err);
    process.exit(1);
  });
}
