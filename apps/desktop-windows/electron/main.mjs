import { app, protocol } from "electron";
import { initKortRuntimeForElectron } from "../lib/kort-runtime-resolver.mjs";
import { KORT_ASSET_SCHEME } from "../lib/kort-asset-protocol.mjs";

protocol.registerSchemesAsPrivileged([
  {
    scheme: KORT_ASSET_SCHEME,
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: false,
      stream: true,
    },
  },
]);

initKortRuntimeForElectron(app);
await import("./main-app.mjs");