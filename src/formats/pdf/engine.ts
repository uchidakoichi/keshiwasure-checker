// SPDX-License-Identifier: AGPL-3.0-only
// PDF の検査・整えるを動かすもの。画面では Worker（worker-engine.ts）、テストでは Node で直接呼ぶ。
import type { InspectSummary } from "../../../vendor/omamori/src/inspect/report.ts";

export type PdfEngine = {
  /** 新しいファイルを始める（前のファイルの Worker と、覚えた字を捨てる） */
  startFile(): void;
  /** after＝整えたあとの読み直し（整える前に覚えた、塗った下の字でも探す） */
  inspect(bytes: Uint8Array, after: boolean): Promise<{ kind: "done"; summary: InspectSummary } | { kind: "timeout" } | { kind: "error"; message: string }>;
  /** keep＝整えない P の番号（P8〜P12 のうち印を外したもの）。notDone＝片付けられなかった所（場所つきの決まった文） */
  sanitize(bytes: Uint8Array, keep: string[]): Promise<{ kind: "done"; bytes: Uint8Array; notDone: string[] } | { kind: "refused" | "error"; message: string } | { kind: "timeout" }>;
};
