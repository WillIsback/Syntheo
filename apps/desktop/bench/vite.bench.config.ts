// Banc du mode Dessin (lot 1) : sert `bench/dessin.html` en développement,
// sans Tauri. Hors du build de l'application.
import { resolve } from "node:path";
import { defineConfig } from "vite";

export default defineConfig({
  root: __dirname,
  resolve: { tsconfigPaths: true },
  server: {
    port: 5199,
    strictPort: true,
    host: "127.0.0.1",
    // Résultats du banc réel, hors du dépôt (page restitution.html).
    fs: {
      allow: [
        resolve(__dirname, "../../.."),
        ...(process.env.SYNTHEO_BENCH_FS ? [process.env.SYNTHEO_BENCH_FS] : []),
      ],
    },
  },
});
