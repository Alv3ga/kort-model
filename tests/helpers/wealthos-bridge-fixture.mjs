import { createKortiaFinanceBridge } from "../../src/mission/kortia-finance-bridge.mjs";
import { startWealthOsStubServer } from "../../src/mission/wealthos-stub-server.mjs";

/** Crea doble de contrato WealthOs loopback + puente Kortia configurado para pruebas. */
export async function createKortiaBridgeWithWealthOsStub(options = {}) {
  const stub = await startWealthOsStubServer({
    token: options.token,
    appConnected: options.appConnected
  });
  const bridge = await createKortiaFinanceBridge({
    dataDir: options.dataDir,
    wealthOsUrl: stub.baseUrl,
    wealthOsCredential: stub.token,
    fetchImpl: options.fetchImpl
  });
  return { bridge, stub };
}
