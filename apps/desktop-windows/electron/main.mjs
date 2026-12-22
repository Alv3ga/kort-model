import { app } from "electron";
import { initKortRuntimeForElectron } from "../lib/kort-runtime-resolver.mjs";

initKortRuntimeForElectron(app);
await import("./main-app.mjs");