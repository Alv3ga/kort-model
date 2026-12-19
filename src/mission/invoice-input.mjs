import { scanSensitiveData } from "./mission-contract.mjs";

function assertIntCents(name, value) {
  if (!Number.isInteger(value)) {
    throw new Error(`${name} debe ser un entero en céntimos (fail-closed)`);
  }
}

function assertBps(name, value) {
  if (!Number.isInteger(value) || value < 0 || value > 10000) {
    throw new Error(`${name} debe ser basis points entre 0 y 10000`);
  }
}

export function validateInvoiceInput(input) {
  if (!input || typeof input !== "object") {
    throw new Error("Factura inválida: se esperaba objeto estructurado");
  }
  const baseImposableCents = input.baseImposableCents;
  assertIntCents("baseImposableCents", baseImposableCents);
  if (baseImposableCents < 0) throw new Error("baseImposableCents no puede ser negativa");

  const vatRateBps =
    typeof input.vatRateBps === "number" ? input.vatRateBps : 2100;
  assertBps("vatRateBps", vatRateBps);

  const irpfRetentionBps =
    typeof input.irpfRetentionBps === "number" ? input.irpfRetentionBps : 0;
  assertBps("irpfRetentionBps", irpfRetentionBps);

  const category = String(input.category ?? "gasto_general").trim();
  if (!category) throw new Error("La categoría de factura es obligatoria");

  const deductible = input.deductible !== false;
  const date = String(input.date ?? "").trim();
  if (!date || !Number.isFinite(Date.parse(date))) {
    throw new Error("La factura requiere fecha ISO válida (date)");
  }
  const currency = String(input.currency ?? "EUR").trim().toUpperCase();
  if (currency !== "EUR") {
    throw new Error("Solo EUR soportado en el puente determinista v1 (fail-closed)");
  }
  const documentSourceId = String(input.documentSourceId ?? input.sourceId ?? "").trim();
  if (!documentSourceId) {
    throw new Error("documentSourceId / sourceId obligatorio para trazabilidad");
  }

  const findings = scanSensitiveData(JSON.stringify(input));
  if (findings.length > 0) {
    const err = new Error(
      `BLOQUEO_PRIVACIDAD: datos sensibles en factura (${findings.join(", ")})`
    );
    err.code = "SENSITIVE_DATA_LEAK_BLOCKED";
    err.findings = findings;
    throw err;
  }

  const normalized = {
    baseImposableCents,
    vatRateBps,
    irpfRetentionBps,
    category,
    deductible,
    date,
    currency,
    documentSourceId,
    documentOrigin: String(input.documentOrigin ?? "usuario_estructurado").trim()
  };
  if (typeof input.invoiceId === "string" && input.invoiceId.trim()) {
    normalized.invoiceId = input.invoiceId.trim();
  }
  if (input.direction === "issued" || input.direction === "received") {
    normalized.direction = input.direction;
  }
  if (typeof input.grossAmount === "number") {
    normalized.grossAmount = input.grossAmount;
  }
  if (typeof input.vatRate === "number") {
    normalized.vatRate = input.vatRate;
  }
  if (typeof input.deductibleIrpfPercent === "number") {
    normalized.deductibleIrpfPercent = input.deductibleIrpfPercent;
  }
  if (input.isSyntheticFixture === true || input.isSyntheticFixture === false) {
    normalized.isSyntheticFixture = input.isSyntheticFixture;
  }
  if (typeof input.label === "string" && input.label.trim()) {
    normalized.label = input.label.trim();
  }
  if (typeof input.profileId === "string" && input.profileId.trim()) {
    normalized.profileId = input.profileId.trim();
  }
  return normalized;
}