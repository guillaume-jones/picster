import { cloudflare } from "@cloudflare/vite-plugin";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  base: "/picster/",
  plugins: [
    react(),
    cloudflare(),
    {
      name: "lan-origin",
      transformIndexHtml(_html, { server }) {
        const lanUrl = server?.resolvedUrls?.network[0];
        return lanUrl ? [{ tag: "meta", attrs: { name: "lan-origin", content: new URL(lanUrl).origin } }] : [];
      },
    },
  ],
});
