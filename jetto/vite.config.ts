import path from "node:path";
import { defineConfig } from "vite";

// Jetto is a static site: no server, no API. `npm run build` -> dist/, served by Cloudflare (see wrangler.jsonc).
export default defineConfig({
  base: "/",
  build: {
    target: "es2022",
    rollupOptions: { input: { main: path.resolve(__dirname, "index.html"), privacy: path.resolve(__dirname, "privacy.html"), admin: path.resolve(__dirname, "admin.html") } },
  },
  server: { host: "127.0.0.1", port: 5180 },
});
