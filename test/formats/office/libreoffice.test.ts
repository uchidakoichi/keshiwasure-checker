// SPDX-License-Identifier: AGPL-3.0-only
// 全部の型を入れた見本を、app の流れで整え、LibreOffice（headless）で PDF に書き出せることを確かめる（計画 第5段 Task 7）。
// soffice が無ければ、書き出しのテストだけ飛ばす。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";
import { sampleDocm, sampleDocx, samplePptx, sampleXlsx } from "../../helpers/office-samples.ts";

const SAMPLES = [
  { name: "見本_全部の型.docx", build: sampleDocx, types: ["O1", "O2", "O3", "O4", "O5", "O6", "W1", "W2", "W3", "W4", "C1", "C2"] },
  { name: "見本_全部の型.xlsx", build: sampleXlsx, types: ["O1", "O2", "O6", "X1", "X2", "X3", "X4", "X5", "X6", "C2"] },
  { name: "見本_全部の型.pptx", build: samplePptx, types: ["O1", "O2", "O4", "P1", "P2", "P3", "C2"] },
];

for (const s of SAMPLES) {
  test(`見本に全部の型が入っていて、整えると ok：${s.name}`, async () => {
    const st = await inspectFile(s.name, s.build());
    expect(st.error).toBeUndefined();
    const found = new Set(st.findings.map((f) => f.typeId));
    for (const t of s.types) expect(found, t).toContain(t);
    const t = await tidyFile(st, true);
    expect(t.tidyError).toBeUndefined();
    expect(t.result?.ok).toBe(true);
    expect(t.result!.counts.filter((c) => c.action === "remove" && !c.kept && c.after > 0)).toEqual([]);
  });
}

test("マクロ付き（.docm）は警告し、整えても消さない", async () => {
  const st = await inspectFile("見本_マクロ付き.docm", sampleDocm());
  expect(st.findings.filter((f) => f.typeId === "O7").map((f) => f.action)).toEqual(["warn"]);
});

const soffice = (() => { try { execFileSync("soffice", ["--version"], { stdio: "ignore", timeout: 60000 }); return true; } catch { return false; } })();

test.skipIf(!soffice)("整えた docx・xlsx・pptx を LibreOffice で PDF に書き出せる", async () => {
  const dir = mkdtempSync(join(tmpdir(), "kc-lo-"));
  try {
    for (const [i, s] of SAMPLES.entries()) {
      const t = await tidyFile(await inspectFile(s.name, s.build()), true);
      const ext = s.name.slice(s.name.lastIndexOf("."));
      const file = join(dir, `sample${i}${ext}`);
      writeFileSync(file, t.result!.bytes!);
      execFileSync("soffice", ["--headless", "--convert-to", "pdf", "--outdir", dir, file], { stdio: "ignore", timeout: 120000 });
      expect(readFileSync(join(dir, `sample${i}.pdf`)).subarray(0, 5).toString(), s.name).toBe("%PDF-");
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}, 300000);
