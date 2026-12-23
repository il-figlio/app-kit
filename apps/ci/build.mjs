import { build } from "esbuild";
import { mkdir, writeFile } from "node:fs/promises";
await mkdir("dist", { recursive: true });
for (const [name, title] of [
  ["ci", "CI"],
  ["releases", "Releases"],
]) {
  const { outputFiles } = await build({
    entryPoints: [`apps/${name}/main.tsx`],
    bundle: true,
    minify: true,
    write: false,
    outdir: "dist",
    legalComments: "inline",
  });
  const source = (ext) => outputFiles.find((f) => f.path.endsWith(ext)).text;
  await writeFile(
    `dist/${name}.html`,
    `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>App Kit ${title}</title><style>body{margin:0;background:light-dark(#fafaf8,#131414);color-scheme:${name === "ci" ? "light dark" : "light"}}${source(".css")}</style><main id="root"></main><script>${source(".js")}</script></html>`,
  );
}
