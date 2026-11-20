// Stub CommonJS de meilisearch (ESM-only) para los tests unitarios.
class Meilisearch {
  constructor(config) {
    this.config = config;
  }
  index() {
    return {
      search: async () => ({ hits: [], estimatedTotalHits: 0 }),
      addDocuments: async () => ({}),
      deleteDocument: async () => ({}),
      deleteAllDocuments: async () => ({}),
    };
  }
}
module.exports = { Meilisearch, MeiliSearch: Meilisearch };
