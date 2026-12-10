// SPDX-License-Identifier: AGPL-3.0-only
// 画面で使う形式ごとの処理の一覧。PDF の Worker の engine は、PDF を初めて扱うときに読み込む。
import type { FormatHandler } from "./handler.ts";
import { jpegHandler } from "./jpeg/index.ts";
import { createPdfHandler } from "./pdf/index.ts";
import { pngHandler } from "./png/index.ts";
import { tiffHandler } from "./tiff/index.ts";
import { csvHandler, txtHandler } from "./text/index.ts";
import { docxHandler, pptxHandler, xlsxHandler } from "./office/index.ts";
import { createZipHandler } from "./zip/index.ts";
import { mp4Handler } from "./mp4/index.ts";

const FILE_HANDLERS: FormatHandler[] = [
  jpegHandler,
  pngHandler,
  tiffHandler,
  csvHandler,
  txtHandler,
  docxHandler,
  xlsxHandler,
  pptxHandler,
  mp4Handler,
  createPdfHandler(
    async () => (await import("./pdf/worker-engine.ts")).workerPdfEngine,
    async () => (await import("./pdf/lines-client.ts")).pdfPageTextsInWorker,
    async () => (await import("./pdf/cover-measure.ts")).measureCoversInPage,
    async () => { const m = await import("./pdf/lines-client.ts"); return { old: m.oldVersionsInWorker, alt: m.altTextsInWorker }; },
  ),
];

/** ZIP の中の ZIP は 1 段まで（設計 §5.7）：2 段目の ZIP の処理は、ZIP を受け付けない一覧を使う */
const innerZip = createZipHandler(() => FILE_HANDLERS, 1);
export const HANDLERS: FormatHandler[] = [...FILE_HANDLERS, createZipHandler(() => [...FILE_HANDLERS, innerZip])];
