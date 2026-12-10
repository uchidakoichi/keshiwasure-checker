// SPDX-License-Identifier: AGPL-3.0-only
// 画面と VM（Edge）での確かめ用に、全部の型を入れた架空の docx・xlsx・pptx（とマクロ付きの docm）を local/vm/ に書く（local/ は .gitignore 済み）。
// 使い方：node tools/fixtures/make-office.ts
import { mkdirSync, writeFileSync } from "node:fs";
import { sampleDocm, sampleDocx, samplePptx, sampleXlsx } from "../../test/helpers/office-samples.ts";

const dir = new URL("../../local/vm/", import.meta.url);
mkdirSync(dir, { recursive: true });
const samples: Record<string, Uint8Array> = {
  "見本_全部の型.docx": sampleDocx(),
  "見本_全部の型.xlsx": sampleXlsx(),
  "見本_全部の型.pptx": samplePptx(),
  "見本_マクロ付き.docm": sampleDocm(),
};
for (const [name, bytes] of Object.entries(samples)) writeFileSync(new URL(name, dir), bytes);
console.log(`wrote ${Object.keys(samples).length} files to local/vm/`);
