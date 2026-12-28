import { bindings, defineConfig, exports, triggers } from "cf/config";

export default defineConfig({
  worker: {
    name: "picster",
    compatibilityDate: "2026-12-01",
    entrypoint: "./src/worker/index.ts",
    observability: { enabled: true },
    assets: {
      basePath: "/picster",
      notFoundHandling: "single-page-application",
      runWorkerFirst: ["/picster/api/*"],
    },
    triggers: [triggers.fetch({ pattern: "guillaumejones.com/picster*", zone: "guillaumejones.com" })],
    env: {
      API_LIMITER: bindings.rateLimit({ namespace: "1003", simple: { limit: 600, period: 60 } }),
      JOIN_LIMITER: bindings.rateLimit({ namespace: "1001", simple: { limit: 30, period: 60 } }),
      CREATE_LIMITER: bindings.rateLimit({ namespace: "1002", simple: { limit: 5, period: 60 } }),
    },
    exports: { Room: exports.durableObject({ storage: "sqlite" }) },
  },
});
