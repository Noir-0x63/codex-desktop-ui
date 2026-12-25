import { defineConfig } from "vite";
import { svelte } from "@sveltejs/vite-plugin-svelte";

export default defineConfig({
  plugins: [svelte()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    watch: {
      ignored: ["**/src-tauri/**"],
    },
  },
  build: {
    target: ["es2023", "chrome115", "safari16"],
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes("markdown-it") || id.includes("dompurify")) {
            return "markdown";
          }
          if (id.includes("@tanstack/")) {
            return "virtual";
          }
          if (id.includes("@tauri-apps/")) {
            return "tauri";
          }
          return undefined;
        },
      },
    },
  },
});
