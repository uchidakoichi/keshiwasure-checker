// SPDX-License-Identifier: AGPL-3.0-only
// 画面で使う PDF の engine：お守りPDF の検査・整える Worker を、手を加えずに呼ぶ。
// Worker はファイルごとに作り直す（細工された PDF の影響を次のファイルに残さないため。お守りPDF の src/worker-slot.ts）。
import { inspectInWorker, prepareInspectWorker } from "../../../vendor/omamori/src/inspect/run.ts";
import { prepareSanitizeWorker, sanitizeInWorker } from "../../../vendor/omamori/src/sanitize/run.ts";
import { startFile } from "../../../vendor/omamori/src/worker-slot.ts";
import type { PdfEngine } from "./engine.ts";

/** 片付けられなかった所を、場所つきの決まった文にする（お守りPDF の label。中身は入らない） */
export const notDoneLabels = (items: Array<{ label: string; page?: number }>): string[] => items.map((n) => (n.page ? `${n.page} ページ：${n.label}` : n.label));

/** ArrayBuffer は Worker へ渡し切るので、写しを渡す */
const copy = (b: Uint8Array): ArrayBuffer => b.slice().buffer as ArrayBuffer;

export const workerPdfEngine: PdfEngine = {
  startFile,
  async inspect(bytes, after) {
    const r = await inspectInWorker(copy(bytes), undefined, undefined, after);
    if (r.kind === "timeout") return { kind: "timeout" };
    if (r.kind === "error") return { kind: "error", message: r.message };
    if (!r.precheck.ok) return { kind: "error", message: r.precheck.message };
    if (!r.summary) return { kind: "error", message: "" };
    return { kind: "done", summary: r.summary };
  },
  async sanitize(bytes, keep) {
    const r = await sanitizeInWorker(copy(bytes), undefined, [], { keep });
    if (r.kind === "done") return { kind: "done", bytes: r.bytes, notDone: notDoneLabels(r.notDone) };
    if (r.kind === "timeout") return { kind: "timeout" };
    if (r.kind === "blocked") return { kind: "refused", message: "" };
    return { kind: r.kind, message: r.message };
  },
};

/** PDF を置く前に、PDF.js と画像を解く部品を読み込んでおく（置いたあとに部品を読みに行かないため） */
export function warmPdfWorkers(): Promise<boolean[]> {
  return Promise.all([prepareInspectWorker(), prepareSanitizeWorker()]);
}
