// SPDX-License-Identifier: AGPL-3.0-only
// 画面から、PDF のページの字・見つけた中身を Worker で取り出す。時間の上限を超えたら Worker を止める。
import type { PageTexts } from "./lines-text.ts";
import type { AltTexts, OldVersions } from "./found-contents.ts";

/** 時間の上限（自分で決めた値） */
const TIMEOUT_MS = 60_000;

function run<T>(msg: (buf: ArrayBuffer) => unknown, bytes: Uint8Array): Promise<T | "timeout" | "error"> {
  return new Promise((resolve) => {
    const w = new Worker(new URL("./lines-worker.ts", import.meta.url), { type: "module" });
    const done = (r: T | "timeout" | "error") => { clearTimeout(timer); w.terminate(); resolve(r); };
    const timer = setTimeout(() => done("timeout"), TIMEOUT_MS);
    w.onmessage = (e: MessageEvent<{ kind: "done"; result: T } | { kind: "error" }>) => done(e.data.kind === "done" ? e.data.result : "error");
    w.onerror = () => done("error");
    const copy = bytes.slice();
    w.postMessage(msg(copy.buffer), [copy.buffer]);
  });
}

export const pdfPageTextsInWorker = (bytes: Uint8Array) => run<PageTexts>((b) => b, bytes);
export const oldVersionsInWorker = (bytes: Uint8Array) => run<OldVersions>((b) => ({ job: "old", buffer: b }), bytes);
export const altTextsInWorker = (bytes: Uint8Array) => run<AltTexts>((b) => ({ job: "alt", buffer: b }), bytes);
