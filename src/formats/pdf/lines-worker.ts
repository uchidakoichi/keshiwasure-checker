// SPDX-License-Identifier: AGPL-3.0-only
// PDF の字を取り出す Worker。重い PDF で画面を止めないため、ファイルごとに作り、終わったら止める。
// 受け取るもの：ArrayBuffer だけ＝ページの字（lines-text.ts）。{ job, buffer }＝見つけた中身（found-contents.ts）
import { pdfPageTexts } from "./lines-text.ts";
import { altTexts, oldVersions } from "./found-contents.ts";

type Req = ArrayBuffer | { job: "old" | "alt"; buffer: ArrayBuffer };

self.onmessage = async (e: MessageEvent<Req>) => {
  try {
    const d = e.data;
    if (d instanceof ArrayBuffer) postMessage({ kind: "done", result: await pdfPageTexts(new Uint8Array(d)) });
    else if (d.job === "old") postMessage({ kind: "done", result: await oldVersions(new Uint8Array(d.buffer)) });
    else postMessage({ kind: "done", result: await altTexts(new Uint8Array(d.buffer)) });
  } catch {
    postMessage({ kind: "error" });
  }
};
