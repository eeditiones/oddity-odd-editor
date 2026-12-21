import * as esbuild from "esbuild";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ensureIndex } from "./scripts/tei-index.mjs";

const serve = process.argv.includes("--serve");
// what the schema view knows about TEI: dist/tei-index.json, beside the scripts
await ensureIndex();
const common = {
  bundle: true,
  format: "esm",
  target: "es2022",
  outdir: "dist",
  loader: { ".css": "text" },
  minify: !serve,
  sourcemap: true,
  logLevel: "info",
};

/** The library: dependencies stay imports, so an app bundling it shares one CodeMirror and Lit. */
const library = { ...common, entryPoints: { index: "src/index.ts", model: "src/model/index.ts" }, packages: "external" };
/** For TEI Publisher apps: everything in one file. */
const app = { ...common, entryPoints: { "tei-publisher": "src/tei-publisher.ts" } };

if (serve) {
  await esbuild.build(library);
  const ctx = await esbuild.context({ ...app, entryPoints: { ...app.entryPoints, demo: "demo/demo.ts" } });
  await ctx.watch();
  // cors: a TEI Publisher app on another port may load dist/tei-publisher.js from here
  const { port } = await ctx.serve({ servedir: ".", port: 8020, cors: { origin: "*" } });
  console.log(`demo: http://localhost:${port}/demo/`);
  console.log(`for a TEI Publisher app: http://localhost:${port}/dist/tei-publisher.js`);
} else {
  await Promise.all([esbuild.build(library), esbuild.build(app)]);
  emitTypes();
}

/** Write .d.ts files to dist/types, with relative imports pointing at .js as published packages expect. */
function emitTypes() {
  execFileSync("npx", ["tsc", "-p", "tsconfig.build.json"], { stdio: "inherit" });
  for (const file of readdirSync("dist/types", { recursive: true })) {
    if (!file.endsWith(".d.ts")) continue;
    const path = join("dist/types", file);
    const text = readFileSync(path, "utf8");
    writeFileSync(path, text.replace(/(from\s+|import\s*\(?)(["'])(\.{1,2}\/[^"']+)\.ts\2/g, "$1$2$3.js$2"));
  }
}
