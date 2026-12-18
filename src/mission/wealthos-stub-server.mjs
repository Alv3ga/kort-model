/**
 * Stub loopback que simula el endpoint determinista de WealthOs Tauri (solo pruebas / VM).
 * En Acer: apuntar KORT_WEALTHOS_URL al puerto HTTP del bridge WealthOs vivo.
 */
import { createServer } from "node:http";
import {
  KORT_LEDGER_IMPACT_SCHEMA,
  WEALTHOS_INVOICE_PATH,
  WEALTHOS_RESPONSE_SCHEMA
} from "./wealthos-invoice-contract.mjs";
import { validateInvoiceInput } from "./invoice-input.mjs";

function assertBps(name, value) {
  if (!Number.isInteger(value) || value < 0 || value > 10000) {
    throw new Error(`${name} debe ser basis points entre 0 y 10000`);
  }
}

/** Motor fiscal del stub (equivale a TaxCoreEngine en VM; no vive en kortia-finance-bridge). */
export function stubComputeInvoiceImpact(invoice, config = {}) {
  const baseImposableCents = invoice.baseImposableCents;
  const vatRateBps = invoice.vatRateBps ?? 2100;
  const irpfRetentionBps = invoice.irpfRetentionBps ?? 0;
  const marginalIrpfBps =
    typeof config.marginalIrpfBps === "number" ? config.marginalIrpfBps : 3700;
  assertBps("marginalIrpfBps", marginalIrpfBps);

  const vatAmountCents = Math.round((baseImposableCents * vatRateBps) / 10000);
  const grossCents = baseImposableCents + vatAmountCents;
  const irpfRetentionCents = Math.round((baseImposableCents * irpfRetentionBps) / 10000);
  const netPaidCents = grossCents - irpfRetentionCents;
  const deductible = invoice.deductible !== false;
  const deductibleExpenseCents = deductible ? baseImposableCents : 0;
  const nonDeductibleExpenseCents = deductible ? 0 : baseImposableCents;
  const estimatedIrpfImpactCents = Math.round((deductibleExpenseCents * marginalIrpfBps) / 10000);
  const monthKey = String(invoice.date).slice(0, 7);

  return {
    schema: KORT_LEDGER_IMPACT_SCHEMA,
    engine: "wealthos-stub-tax-core-v1",
    monthKey,
    expenses: {
      deductibleExpenseCents,
      nonDeductibleExpenseCents,
      monthlyDeltaCents: deductibleExpenseCents + nonDeductibleExpenseCents
    },
    taxes: {
      vatSupportedCents: vatAmountCents,
      vatRateBps,
      irpfRetentionCents,
      estimatedIrpfImpactCents,
      marginalIrpfBps
    },
    liquidity: {
      immediateNetCashDeltaCents: -netPaidCents,
      netPaidCents,
      grossCents
    },
    invoice
  };
}

export async function startWealthOsStubServer(options = {}) {
  const host = options.host ?? "127.0.0.1";
  const marginalIrpfBps = options.marginalIrpfBps ?? 3700;
  const engineVersion = options.engineVersion ?? "wealthos-stub-tax-core-v1";

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "POST" && url.pathname === WEALTHOS_INVOICE_PATH) {
      const chunks = [];
      for await (const chunk of req) chunks.push(chunk);
      let payload;
      try {
        payload = JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}");
      } catch {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "invalid_json" }));
        return;
      }
      const rawInvoice = payload?.invoice ?? payload;
      try {
        const invoice = validateInvoiceInput(rawInvoice);
        const impact = stubComputeInvoiceImpact(invoice, { marginalIrpfBps });
        const sourceId = String(invoice.documentSourceId ?? "").trim();
        res.writeHead(200, { "content-type": "application/json" });
        res.end(
          JSON.stringify({
            schema: WEALTHOS_RESPONSE_SCHEMA,
            engineVersion,
            sourceId,
            impact
          })
        );
      } catch (error) {
        res.writeHead(422, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: error.message }));
      }
      return;
    }
    res.writeHead(404, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "not_found" }));
  });

  await new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, host, resolve);
  });
  const { port } = server.address();
  const baseUrl = `http://${host}:${port}`;

  return {
    baseUrl,
    endpoint: `${baseUrl}${WEALTHOS_INVOICE_PATH}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}