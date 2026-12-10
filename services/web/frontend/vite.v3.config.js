import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The v3 app. Built next to v2: output in thermostart/static/v3, served by
// /ui/v3 (thermostart/ui/v3.py reads the manifest for the entry file).
// While developing: `npm run build:v3 -- --watch` and run Flask.
export default defineConfig({
  plugins: [react()],
  base: "/static/v3/",
  build: {
    outDir: "../thermostart/static/v3",
    emptyOutDir: true,
    manifest: true,
    rollupOptions: {
      input: "src-v3/main.jsx",
    },
  },
});
