/**
 * Persistencia de preferencias del compañero (ancla casita, flags UI).
 * En producción usa disco del usuario; en pruebas se inyecta almacén en memoria.
 */
export function createSettingsStore(storage = null) {
  let memory = {};
  const backend = storage ?? {
    read: async () => memory,
    write: async (data) => {
      memory = { ...data };
    },
  };

  return {
    async load() {
      const data = await backend.read();
      return data && typeof data === "object" ? data : {};
    },
    async save(partial) {
      const current = await this.load();
      const next = { ...current, ...partial, updatedAt: Date.now() };
      await backend.write(next);
      return next;
    },
    async getHomeAnchor(defaults) {
      const data = await this.load();
      return data.homeAnchor ? { ...defaults, ...data.homeAnchor } : { ...defaults };
    },
    async setHomeAnchor(homeAnchor) {
      return this.save({ homeAnchor });
    },
    async getLanguage(fallback = "es") {
      const data = await this.load();
      const lang = data.language;
      return typeof lang === "string" && lang ? lang : fallback;
    },
    async setLanguage(language) {
      return this.save({ language });
    },
  };
}