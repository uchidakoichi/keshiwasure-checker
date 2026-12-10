// SPDX-License-Identifier: AGPL-3.0-only
// PDF.js の部品（画像を解く部品と cMap）を、pdfjs-dist から手を加えずに dist/pdfjs/<版の印>/ へ写す。
// 置き場所と中身は、お守りPDF（vendor/omamori）の vite.config.ts の pdfjsParts と同じにする
// （お守りPDF の src/render/pdfjs-parts.ts がこの場所を読むため）。写すファイルの決まりは、お守りPDF のものを使う。
import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import type { Plugin } from "vite";
import { isBundledCmap, PDFJS_PARTS } from "../vendor/omamori/src/render/pdfjs-parts.ts";

function partFiles(dist: string): Array<{ rel: string; abs: string }> {
  return PDFJS_PARTS.flatMap(({ dir, include }) =>
    readdirSync(path.join(dist, dir)).filter(include).sort().map((name) => ({ rel: `${dir}/${name}`, abs: path.join(dist, dir, name) })),
  );
}

/** cmaps/*.bcmap を、名前ごとに base64 にしてまとめたモジュールの中身（名前の順） */
export function cmapBundleSource(dist: string): string {
  const dir = path.join(dist, "cmaps");
  const entries = readdirSync(dir).filter(isBundledCmap).sort().map((n) => [n, readFileSync(path.join(dir, n)).toString("base64")]);
  return [
    "// SPDX-License-Identifier: BSD-3-Clause",
    "// pdfjs-dist の cmaps/*.bcmap（Adobe の cMap）を、名前ごとに base64 にしてまとめたもの。ライセンスは同じフォルダの cmaps/LICENSE。",
    `export default ${JSON.stringify(Object.fromEntries(entries))};`,
    "",
  ].join("\n");
}

export function pdfjsPartsPlugin(dist: string): { plugin: Plugin; hash: string } {
  const bundle = cmapBundleSource(dist);
  const h = createHash("sha256");
  for (const f of partFiles(dist)) h.update(f.rel).update(readFileSync(f.abs));
  h.update(bundle);
  const hash = h.digest("hex").slice(0, 10);
  const dir = `pdfjs/${hash}/`;
  const plugin: Plugin = {
    name: "kwc-pdfjs-parts",
    generateBundle() {
      if (this.environment?.name && this.environment.name !== "client") return;
      for (const f of partFiles(dist)) this.emitFile({ type: "asset", fileName: `${dir}${f.rel}`, source: readFileSync(f.abs) });
      this.emitFile({ type: "asset", fileName: `${dir}cmaps.mjs`, source: bundle });
    },
    configureServer(server) {
      const files = new Map(partFiles(dist).map((f) => [`/${dir}${f.rel}`, f.abs]));
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? "").split("?")[0] ?? "";
        if (url === `/${dir}cmaps.mjs`) { res.setHeader("Content-Type", "text/javascript"); res.end(bundle); return; }
        const abs = files.get(url);
        if (!abs) return next();
        res.setHeader("Content-Type", abs.endsWith(".js") ? "text/javascript" : "application/octet-stream");
        res.end(readFileSync(abs));
      });
    },
  };
  return { plugin, hash };
}
