import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import {
  DEFAULT_WEALTHOS_INVOICE_PATH,
  DEFAULT_WEALTHOS_REGISTER_PATH,
  DEFAULT_WEALTHOS_URL,
  LUCIA_SYNTHETIC_PROFILE_ID,
  WEALTHOS_FORBIDDEN,
  WEALTHOS_HEALTH_PATH,
  WEALTHOS_INVOICE_CONFLICT,
  WEALTHOS_UNAUTHORIZED,
  WEALTHOS_UNAVAILABLE,
  toWealthOsInvoiceRequest
} from "../src/mission/wealthos-invoice-contract.mjs";
import { createKortiaFinanceBridge } from "../src/mission/kortia-finance-bridge.mjs";
import { validateInvoiceInput } from "../src/mission/invoice-input.mjs";
import { startWealthOsStubServer } from "../src/mission/wealthos-stub-server.mjs";

const invoice = {
  baseImposableCents: 100_000,
  vatRateBps: 2100,
  date: "2026-12-10",
  documentSourceId: "SYNTH-2026-0042",
  documentOrigin: "test_fixture"
};

function captureFetch(calls) {
  return async (url, init = {}) => {
    calls.push({
      url: String(url),
      method: init.method ?? "GET",
      headers: { ...(init.headers ?? {}) },
      body: init.body ? JSON.parse(init.body) : null
    });
    return fetch(url, init);
  };
}

test("contrato PR #131: rutas, token Bearer, payload cerrado y sin Origin", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-wo-contract-"));
  const stub = await startWealthOsStubServer();
  const calls = [];
  const bridge = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token,
    fetchImpl: captureFetch(calls)
  });

  assert.equal(DEFAULT_WEALTHOS_URL, "http://127.0.0.1:4319");
  assert.equal(DEFAULT_WEALTHOS_INVOICE_PATH, "/api/kort/invoice-impact");
  assert.equal(DEFAULT_WEALTHOS_REGISTER_PATH, "/api/kort/invoice-register");
  assert.equal(WEALTHOS_HEALTH_PATH, "/api/kort/health");

  const health = await bridge.health();
  assert.equal(health.ok, true);
  assert.equal(health.contract, "kort-invoice-impact/v1");

  const preview = await bridge.previewInvoice(invoice);
  assert.equal(preview.operation, "compute");
  assert.equal(preview.persisted, null);
  assert.equal((await bridge.listEntries()).length, 0);

  const created = await bridge.incorporateInvoice(invoice);
  assert.equal(created.registration, "created");
  assert.equal((await bridge.listEntries()).length, 1);

  const previewCall = calls.find((c) => c.url.endsWith("/api/kort/invoice-impact"));
  const registerCall = calls.find((c) => c.url.endsWith("/api/kort/invoice-register"));
  assert.ok(previewCall);
  assert.ok(registerCall);
  for (const call of [previewCall, registerCall]) {
    assert.equal(call.method, "POST");
    assert.equal(call.headers.authorization, `Bearer ${stub.token}`);
    assert.equal(call.headers.origin, undefined);
    assert.equal(call.headers.Origin, undefined);
    assert.equal(call.body.profile, undefined);
    assert.equal(call.body.profileId, LUCIA_SYNTHETIC_PROFILE_ID);
    assert.deepEqual(Object.keys(call.body).sort(), ["invoice", "profileId"]);
    assert.equal(call.body.invoice.invoiceId, "SYNTH-2026-0042");
    assert.equal(call.body.invoice.grossAmount, 1210);
    assert.equal(call.body.invoice.isSyntheticFixture, true);
  }

  await stub.close();
});

test("401 sin token, 403 con Origin, 409 conflicto, 503 app no conectada", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-wo-codes-"));
  const stub = await startWealthOsStubServer();
  try {

  const noToken = await createKortiaFinanceBridge({
    dataDir: path.join(dir, "no-token"),
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: "",
    discoveryPath: path.join(dir, "missing-discovery.json")
  });
  await assert.rejects(() => noToken.previewInvoice(invoice), (err) => {
    assert.equal(err.code, WEALTHOS_UNAUTHORIZED);
    assert.equal(err.httpStatus, 401);
    return true;
  });

  const originRes = await fetch(`${stub.baseUrl}/api/kort/invoice-register`, {
    method: "POST",
    headers: {
      authorization: `Bearer ${stub.token}`,
      "content-type": "application/json",
      origin: "http://127.0.0.1:5178"
    },
    body: JSON.stringify(toWealthOsInvoiceRequest(validateInvoiceInput(invoice)))
  });
  assert.equal(originRes.status, 403);
  assert.equal((await originRes.json()).error, "browser_origin_rejected");

  const bridge = await createKortiaFinanceBridge({
    dataDir: path.join(dir, "ok"),
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  await bridge.incorporateInvoice(invoice);
  await assert.rejects(
    () =>
      bridge.incorporateInvoice({
        ...invoice,
        baseImposableCents: 110_000
      }),
    (err) => {
      assert.equal(err.code, WEALTHOS_INVOICE_CONFLICT);
      assert.equal(err.httpStatus, 409);
      return true;
    }
  );
  assert.equal((await bridge.listEntries()).length, 1);

  stub.setAppConnected(false);
  await assert.rejects(() => bridge.previewInvoice({ ...invoice, documentSourceId: "SYNTH-ORPHAN" }), (err) => {
    assert.equal(err.code, WEALTHOS_UNAVAILABLE);
    assert.equal(err.httpStatus, 503);
    assert.equal(err.remoteError, "wealthos_app_not_connected");
    return true;
  });
  assert.equal((await bridge.listEntries()).length, 1);
  stub.setAppConnected(true);

  const forbidden = await createKortiaFinanceBridge({
    dataDir: path.join(dir, "profile"),
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token,
    profileId: "perfil-real-no-admitido"
  });
  await assert.rejects(() => forbidden.previewInvoice(invoice), (err) => {
    assert.equal(err.code, WEALTHOS_FORBIDDEN);
    assert.equal(err.httpStatus, 403);
    return true;
  });
  } finally {
    await stub.close();
  }
});

test("descubrimiento wealthos-kortia-bridge.json aporta URL y token", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-wo-disco-"));
  const stub = await startWealthOsStubServer();
  const discoveryPath = path.join(dir, "wealthos-kortia-bridge.json");
  const port = Number(new URL(stub.baseUrl).port);
  await writeFile(
    discoveryPath,
    JSON.stringify({ host: "127.0.0.1", port, token: stub.token, pid: process.pid }),
    "utf8"
  );
  const bridge = await createKortiaFinanceBridge({
    dataDir: path.join(dir, "ledger"),
    discoveryPath,
    env: {}
  });
  assert.equal(bridge.wealthOsConfigured, true);
  assert.match(bridge.wealthOsPreviewEndpoint, /\/api\/kort\/invoice-impact$/);
  try {
    const preview = await bridge.previewInvoice(invoice);
    assert.equal(preview.operation, "compute");
  } finally {
    await stub.close();
  }
});

test("recibo local sobrevive al reinicio tras registro autorizado", async () => {
  const dir = await mkdtemp(path.join(tmpdir(), "kort-wo-restart-"));
  const stub = await startWealthOsStubServer();
  const bridge1 = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token
  });
  const created = await bridge1.incorporateInvoice(invoice);
  await stub.close();

  const bridge2 = await createKortiaFinanceBridge({
    dataDir: dir,
    wealthOsUrl: ""
  });
  const entries = await bridge2.listEntries();
  assert.equal(entries.length, 1);
  assert.equal(entries[0].receiptSha256, created.receipt.receiptSha256);
  assert.equal(entries[0].receipt.registration, "created");
});
