// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { extractPdfText, memoryCmapSource } from "../../../src/formats/pdf/text.ts";
import { cmapBundleSource } from "../../../tools/vite-pdfjs-parts.ts";

const ROOT = path.resolve(import.meta.dirname, "../../..");
const fixture = () => new Uint8Array(readFileSync(path.join(ROOT, "test/fixtures/pdf/cid-nonembedded.pdf")));
async function bundle(): Promise<Record<string, string>> {
  const src = cmapBundleSource(path.join(ROOT, "node_modules/pdfjs-dist"));
  return (await import(`data:text/javascript;base64,${Buffer.from(src).toString("base64")}`)).default;
}

test("extractPdfText: 埋め込みのない CID の書体の字を CMap で読む", async () => {
  const pages = await extractPdfText(fixture(), memoryCmapSource(await bundle()));
  expect(pages[0]).toContain("庁内限り");
});

test("extractPdfText: CMap が無いと読めない", async () => {
  const pages = await extractPdfText(fixture(), async () => undefined);
  expect(pages[0] ?? "").not.toContain("庁内限り");
});
