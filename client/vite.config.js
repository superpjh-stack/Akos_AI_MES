import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  plugins: [react()],
  server: {
    host: "127.0.0.1",
    port: 8511,
    strictPort: true,
    proxy: {
      "/api": {
        target: process.env.ACOS_API_ORIGIN || "http://127.0.0.1:8011",
        changeOrigin: true,
      },
    },
  },
  test: { environment: "jsdom", restoreMocks: true },
});
