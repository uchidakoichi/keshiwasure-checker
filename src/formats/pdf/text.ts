// SPDX-License-Identifier: AGPL-3.0-only
// PDF のページごとの字を、PDF.js で取り出す。CMap（字の対応表）はメモリから渡し、通信はしない。
// 第4段（禁止語・パスの検査）が使う。
import { memoryBinaryDataFactory } from "./memory-binary-data.ts";

/** CMap の名前（例 "UniJIS-UCS2-H"）から、bcmap のバイト列を返す。無ければ undefined */
export type CmapSource = (name: string) => Promise<Uint8Array | undefined>;

type PdfjsText = {
  getDocument(src: Record<string, unknown>): {
    promise: Promise<{ numPages: number; getPage(n: number): Promise<{ getTextContent(): Promise<{ items: Array<{ str?: string; hasEOL?: boolean }> }> }> }>;
    destroy(): Promise<void>;
  };
};

/** cmaps.mjs の default（名前.bcmap → base64）から CmapSource を作る */
export function memoryCmapSource(bundle: Record<string, string>): CmapSource {
  return async (name) => {
    const b64 = bundle[name] ?? bundle[`${name}.bcmap`];
    if (!b64) return undefined;
    const bin = atob(b64);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  };
}

/** ページごとの字（1 ページ目が [0]）。lib を省くと pdfjs-dist の legacy 版（Node 用）を読む */
export async function extractPdfText(bytes: Uint8Array, cmaps: CmapSource, lib?: PdfjsText): Promise<string[]> {
  const pdfjs = lib ?? ((await import("pdfjs-dist/legacy/build/pdf.mjs")) as unknown as PdfjsText);
  const task = pdfjs.getDocument({
    data: bytes.slice(), isEvalSupported: false, useWorkerFetch: false, useWasm: false, enableXfa: false,
    cMapPacked: true, cMapUrl: "/pdfjs-cmaps-in-memory/", BinaryDataFactory: memoryBinaryDataFactory(cmaps),
    disableFontFace: true, disableRange: true, disableStream: true, disableAutoFetch: true, stopAtErrors: false, verbosity: 0,
  });
  try {
    const doc = await task.promise;
    const pages: string[] = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      pages.push(tc.items.map((i) => (i.str ?? "") + (i.hasEOL ? "\n" : "")).join(""));
    }
    return pages;
  } finally {
    await task.destroy().catch(() => undefined);
  }
}
