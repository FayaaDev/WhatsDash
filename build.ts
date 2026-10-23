import { cp, mkdir } from "node:fs/promises";
await mkdir("dist", { recursive: true });
const result = await Bun.build({ entrypoints: ["public/app.ts"], outdir: "dist", minify: true, target: "browser" });
if (!result.success) throw new AggregateError(result.logs, "Build failed");
await Promise.all([
  Bun.write("dist/index.html", Bun.file("public/index.html")),
  Bun.write("dist/styles.css", Bun.file("public/styles.css")),
  Bun.write("dist/agent.css", Bun.file("public/agent.css")),
  Bun.write("dist/shoelace.css", Bun.file("node_modules/@shoelace-style/shoelace/dist/themes/light.css")),
  cp("public/assets", "dist/assets", { recursive: true }),
]);
console.log("Built WhatsDash → dist");
