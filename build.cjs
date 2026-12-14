const fs = require("node:fs");
fs.mkdirSync("dist", { recursive: true });
fs.cpSync("static", "dist", { recursive: true });
require("esbuild").buildSync({
  entryPoints: ["src/content.ts", "src/panel.ts", "src/worker.ts"],
  outdir: "dist",
  bundle: true,
  charset: "utf8",
  target: "chrome138",
  legalComments: "none",
});
