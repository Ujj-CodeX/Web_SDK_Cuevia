import { defineConfig } from "tsup";

export default defineConfig({
  entry: { cuevia: "src/index.ts" },
  format: ["esm", "cjs", "iife"],
  globalName: "Cuevia",
  dts: true,
  sourcemap: true,
  clean: true,
  minify: true,
  target: "es2020",
  platform: "neutral",
  treeshake: true,
  splitting: false,
  outDir: "dist",
  outExtension({ format }) {
    if (format === "iife") {
      return { js: ".iife.min.js" };
    }
    if (format === "cjs") {
      return { js: ".cjs" };
    }
    return { js: ".js" };
  },
});
