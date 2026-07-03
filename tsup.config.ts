import { defineConfig } from "tsup";

// The published artifact has ZERO runtime dependencies: AxioRank's own detection
// engine (@axiorank/detectors) and receipt-canonicalization core
// (@axiorank/audit-verify) are BUNDLED into dist rather than shipped as external
// deps. That keeps the install a single self-contained package and lets the built
// gateway run identically inside the monorepo and from npm. Everything else is a
// Node built-in.
export default defineConfig({
  entry: ["src/cli.ts"],
  format: ["esm"],
  clean: true,
  target: "node20",
  noExternal: [/^@axiorank\//],
  // Make the built file directly executable as the `bin`.
  banner: { js: "#!/usr/bin/env node" },
});
