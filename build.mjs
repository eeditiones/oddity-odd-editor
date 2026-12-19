import * as esbuild from "esbuild";

const serve = process.argv.includes("--serve");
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
  const { port } = await ctx.serve({ servedir: ".", port: 8020 });
  console.log(`demo: http://localhost:${port}/demo/`);
} else {
  await Promise.all([esbuild.build(library), esbuild.build(app)]);
}
