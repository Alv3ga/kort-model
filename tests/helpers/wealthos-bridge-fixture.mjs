import { createKortiaFinanceBridge } from "../../src/mission/kortia-finance-bridge.mjs";
import { startWealthOsStubServer } from "../../src/mission/wealthos-stub-server.mjs";

/** Crea stub WealthOs loopback + puente Kortia configurado para pruebas. */
export async function createKortiaBridgeWithWealthOsStub(options = {}) {
  const stub = await startWealthOsStubServer({
    marginalIrpfBps: options.marginalIrpfBps ?? 3700
  });
  const bridge = await createKortiaFinanceBridge({
    dataDir: options.dataDir,
    wealthOsUrl: stub.baseUrl,
    fetchImpl: options.fetchImpl
  });
  return { bridge, stub };
}