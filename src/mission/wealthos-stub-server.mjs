/**
 * Stub loopback del contrato WealthOs PR #131 (`POST /__kortia/invoice-impact`).
 * Devuelve la forma canónica (sourceId, explanation, deltas, trace[]) sin motor fiscal de Kort.
 * En Acer: KORT_WEALTHOS_URL apunta al sidecar Tauri vivo.
 */
import { createServer } from "node:http";
import { DEFAULT_WEALTHOS_INVOICE_PATH } from "./wealthos-invoice-contract.mjs";

export const STUB_ENGINE_VERSION = "wealthos-stub-contract-v1";

/**
 * Respuesta con la forma de `computeKortInvoiceImpact`, cifras = eco del bruto declarado
 * (no se calcula IVA ni IRPF aquí).
 */
export function stubCanonicalInvoiceImpact(invoice) {
  const invoiceId = String(invoice?.invoiceId ?? "").trim();
  const grossAmount = Number(invoice?.grossAmount);
  if (!invoiceId || !Number.isFinite(grossAmount) || grossAmount <= 0) {
    throw new Error("invalid_invoice");
  }
  if (invoice.direction !== "issued" && invoice.direction !== "received") {
    throw new Error("invalid_invoice");
  }
  const liquidityMonthly = invoice.direction === "issued" ? grossAmount : -grossAmount;
  return {
    sourceId: `kort-invoice-impact:${invoiceId}`,
    invoiceId,
    explanation: `Factura ${invoiceId} (${invoice.direction}): bruto ${grossAmount.toFixed(2)} €. Cifras de stub de contrato WealthOs; no LLM.`,
    deltas: {
      liquidityMonthly,
      expensesRecognizedMonthly: invoice.direction === "received" ? grossAmount : 0,
      vatNetMonthly: 0,
      irpfReserveMonthly: 0,
      retaReserveMonthly: 0
    },
    trace: [
      {
        sourceId: "engine:MonthlyFinancialTruth",
        engine: "wealthos-stub",
        detail: `fixture contrato PR #131 · ${invoiceId}`
      }
    ],
    engineVersion: STUB_ENGINE_VERSION,
    isSyntheticFixture: invoice.isSyntheticFixture !== false
  };
}

export async function startWealthOsStubServer(options = {}) {
  const host = options.host ?? "127.0.0.1";
  const invoicePath = options.invoicePath ?? DEFAULT_WEALTHOS_INVOICE_PATH;

  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", `http://${host}`);
    if (req.method === "POST" && url.pathname === invoicePath) {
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
      if (payload?.profile && payload.profile.isSyntheticFixture === false) {
        res.writeHead(403, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "synthetic_fixture_only_phase1" }));
        return;
      }
      try {
        const result = stubCanonicalInvoiceImpact(payload?.invoice);
        res.writeHead(200, { "content-type": "application/json" });
        res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: error.message || "invalid_invoice" }));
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
    endpoint: `${baseUrl}${invoicePath}`,
    close: () =>
      new Promise((resolve, reject) => {
        server.close((err) => (err ? reject(err) : resolve()));
      })
  };
}
