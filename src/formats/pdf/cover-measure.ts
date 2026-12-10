// SPDX-License-Identifier: AGPL-3.0-only
// 画面で、黒い四角の所を絵にして測る（cover-darkness.ts）。PDF.js は、お守りPDF のページの絵と同じもの（pdfjs-dist を手を加えずに配る）を使う。
// 通信はしない。時間の上限を超えたら、測れなかった（高のまま）とする。
import { pdfjs } from "../../../vendor/omamori/src/render/pdf-view.ts";
import type { Item } from "../../../vendor/omamori/src/inspect/report.ts";
import { measureCovers, type CoverShare, type PdfjsRender } from "./cover-darkness.ts";

/** 時間の上限（自分で決めた値） */
const TIMEOUT_MS = 30_000;

export async function measureCoversInPage(bytes: Uint8Array, covers: Item[]): Promise<Array<CoverShare | null>> {
  const none = covers.map(() => null);
  const lib = (await pdfjs()) as unknown as PdfjsRender;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<Array<CoverShare | null>>((resolve) => { timer = setTimeout(() => resolve(none), TIMEOUT_MS); });
  try {
    return await Promise.race([measureCovers(lib, bytes, covers, 1.5), timeout]);
  } finally {
    clearTimeout(timer);
  }
}
