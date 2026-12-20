#!/usr/bin/env node
/**
 * Candidata Windows instalable en modo sintético.
 * 0 € extra: electron-builder local, sin firma Authenticode, sin datos reales.
 */
process.env.KORT_DATA_MODE = "synthetic";
process.env.KORT_PERSONAL_DEMO_FIXTURES = process.env.KORT_PERSONAL_DEMO_FIXTURES ?? "0";
await import("./build-windows.mjs");
