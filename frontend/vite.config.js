import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import tailwindcss from "@tailwindcss/vite";
import path from "node:path";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      "@": path.resolve(import.meta.dirname, "./src"),
    },
  },
  build: {
    rollupOptions: {
      output: {
        // Split heavy vendors into long-cached chunks for faster reloads
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("firebase")) return "firebase-vendor";
          if (id.includes("lucide-react") || id.includes("react-icons")) {
            return "icons-vendor";
          }
          if (
            id.includes("react-dom") ||
            id.includes("react-router") ||
            id.includes("@reduxjs") ||
            id.includes("react-redux")
          ) {
            return "react-vendor";
          }
          return undefined;
        },
      },
    },
  },
});
