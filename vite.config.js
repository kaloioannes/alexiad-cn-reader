import { defineConfig } from "vite";

export default defineConfig({
  base: "/alexiad-cn-reader/",
  build: {
    target: "es2020",
    sourcemap: true,
  },
});
