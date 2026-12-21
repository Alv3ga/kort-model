import { wrapUntrustedData } from "../../security/untrusted-data.mjs";

/**
 * Adaptador local y de solo lectura de meteorología.
 * Nunca presenta datos sintéticos como previsión en vivo.
 */
export function createWeatherAdapter(options = {}) {
  const mode = options.mode === "live" ? "live" : "synthetic";
  const forecastProvider = typeof options.forecastProvider === "function" ? options.forecastProvider : null;
  const fixtureItems = Array.isArray(options.items) ? options.items : [];

  function normalizeItem(raw, index) {
    const precipitationProb = Number(raw?.precipitationProb ?? 0);
    const windKmh = Number(raw?.windKmh ?? 0);
    const condition = String(raw?.condition ?? "despejado");
    const outdoorRisk =
      raw?.outdoorRisk ??
      (precipitationProb >= 60 || /tormenta|lluvia fuerte|granizo/i.test(condition)
        ? "high"
        : precipitationProb >= 30 || windKmh >= 35
          ? "moderate"
          : "low");
    return {
      id: String(raw?.id ?? `weather-${index + 1}`),
      location: String(raw?.location ?? "local"),
      windowStart: String(raw?.windowStart ?? ""),
      windowEnd: String(raw?.windowEnd ?? ""),
      condition,
      precipitationProb,
      windKmh,
      outdoorRisk,
      context: raw?.context === "professional" ? "professional" : "personal",
      summary: wrapUntrustedData("weather", String(raw?.summary ?? `${condition} (${precipitationProb}% lluvia)`)),
      dataMode: mode === "live" ? "live_readonly" : "synthetic_fixture",
      provenance: mode === "live" ? "weather_live_readonly" : "weather_synthetic_fixture"
    };
  }

  let cached = [];

  return {
    kind: "weather",
    mode,
    async readSnapshot() {
      if (mode === "live" && !forecastProvider) {
        return {
          kind: "weather",
          connected: false,
          dataMode: "unavailable",
          items: [],
          reason: "Proveedor meteorológico en vivo no configurado (fail-closed)."
        };
      }
      const rawItems = forecastProvider ? await forecastProvider() : fixtureItems;
      cached = (Array.isArray(rawItems) ? rawItems : []).map(normalizeItem);
      return {
        kind: "weather",
        connected: true,
        dataMode: mode === "live" ? "live_readonly" : "synthetic_fixture",
        items: cached
      };
    },
    filterByContext(context = "all") {
      if (context === "all") return cached.slice();
      return cached.filter((item) => item.context === context);
    }
  };
}
