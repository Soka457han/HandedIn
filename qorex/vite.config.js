import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

// Built into the main site's web/ folder and committed, so Vercel serves it as plain files at /qorex/.
export default defineConfig({
  plugins: [react()],
  base: "/qorex/",
  build: { outDir: "../web/qorex", emptyOutDir: true },
});
