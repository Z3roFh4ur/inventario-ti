/* Configuracao do Vite: servidor de desenvolvimento e divisao do bundle de producao. */

import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  server: {
    host: "0.0.0.0",
    port: 5173,
  },
  build: {
    rollupOptions: {
      output: {
        // Bibliotecas grandes em chunks proprios: melhor cache no browser entre deploys.
        manualChunks: {
          react: ["react", "react-dom"],
          mui: ["@mui/material", "@emotion/react", "@emotion/styled"],
          xlsx: ["xlsx"],
        },
      },
    },
  },
});
