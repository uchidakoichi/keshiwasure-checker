// SPDX-License-Identifier: AGPL-3.0-only
// Node（Vitest）で、お守りPDF の検査・整えるを Worker なしで呼ぶ engine。画面の Worker と同じく、
// 整える前の検査で覚えた「塗った下の字」を、読み直しに渡す（vendor/omamori/src/worker/inspect.worker.ts と同じ流れ）。
import type { PdfEngine } from "../../src/formats/pdf/engine.ts";
import { inspectAll } from "../../vendor/omamori/src/inspect/inspect.ts";
import type { InspectSummary } from "../../vendor/omamori/src/inspect/report.ts";
import type { UnderProbe } from "../../vendor/omamori/rules/redacted-text-elsewhere/index.ts";
import { sanitizePdf } from "../../vendor/omamori/sanitize/index.ts";

export function nodePdfEngine(): PdfEngine {
  let probes: UnderProbe[] = [];
  return {
    startFile() { probes = []; },
    async inspect(bytes, after) {
      // 画面の Worker と同じく、見つけた字の中身も返す（withContents）
      const ctx = { withContents: true, ...(after ? { underProbes: probes } : { onUnderProbes: (p: UnderProbe[]) => { probes = p; } }) };
      return { kind: "done", summary: await inspectAll(bytes.slice(), undefined, undefined, ctx) };
    },
    async sanitize(bytes, keep) {
      const z = await sanitizePdf(bytes.slice(), { keep });
      return z.status === "ok" ? { kind: "done", bytes: z.bytes, notDone: z.notDone.map((n) => (n.page ? `${n.page} ページ：${n.label}` : n.label)) } : { kind: "refused", message: z.message };
    },
  };
}

/** 検査 → 整える → 読み直しを続けて呼ぶ（adapter のテスト用） */
export async function runPdfNode(bytes: Uint8Array, keep: string[]): Promise<{ before: InspectSummary; after: InspectSummary; bytes: Uint8Array }> {
  const e = nodePdfEngine();
  const b = await e.inspect(bytes, false);
  const z = await e.sanitize(bytes, keep);
  if (b.kind !== "done" || z.kind !== "done") throw new Error("engine");
  const a = await e.inspect(z.bytes, true);
  if (a.kind !== "done") throw new Error("engine");
  return { before: b.summary, after: a.summary, bytes: z.bytes };
}
