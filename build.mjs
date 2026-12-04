import { context, build } from "esbuild";

const options = {
    entryPoints: ["src/index.ts"],
    outfile: "dist/index.js",
    bundle: true,
    format: "esm",
    target: "es2022",
    sourcemap: true,
    logLevel: "info",
};

if (process.argv.includes("--watch")) {
    const ctx = await context(options);
    await ctx.watch();
    await ctx.serve({ servedir: ".", port: 3000, host: "localhost" });
} else {
    await build(options);
}
