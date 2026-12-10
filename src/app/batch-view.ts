// SPDX-License-Identifier: AGPL-3.0-only
// 一覧の上の「まとめて」の欄：まとめて整える・まとめて保存・確認の記録を作る。
import { ja } from "../strings/ja.ts";
import type { FileState } from "./app.ts";
import { needsLook, savable, tidyable, type SaveOutcome } from "./batch.ts";
import { el } from "./view.ts";

export type BatchReport = { outcomes?: SaveOutcome[]; message?: string; error?: boolean };
export type BatchActions = { onTidyAll(): void; onSaveAll(): void; onRecord(): void };

export function renderBatch(files: FileState[], busy: boolean, report: BatchReport | undefined, act: BatchActions): HTMLElement {
  const sec = el("section", { class: "batch", "aria-labelledby": "batch-title" }, el("h2", { id: "batch-title" }, ja.batch.title));
  const toTidy = files.filter(tidyable);
  const toSave = files.filter(savable);
  const look = toSave.filter(needsLook).length;

  const tidy = el("button", { type: "button" }, ja.batch.tidy);
  tidy.disabled = busy || toTidy.length === 0;
  tidy.addEventListener("click", () => act.onTidyAll());
  const save = el("button", { type: "button", class: "primary" }, ja.batch.save);
  save.disabled = busy || toSave.length === 0;
  save.addEventListener("click", () => act.onSaveAll());
  const rec = el("button", { type: "button" }, ja.record.open);
  rec.disabled = busy;
  rec.addEventListener("click", () => act.onRecord());
  sec.append(el("p", { class: "batch-buttons" }, tidy, " ", save, " ", rec));

  sec.append(el("p", { class: "small" }, toTidy.length ? ja.batch.tidyNote : ja.batch.tidyNone));
  // 変更履歴を整えると文書の中身が変わるので、まとめて整える前にも知らせる
  if (toTidy.some((s) => s.removeTypes.has("W1"))) sec.append(el("p", { class: "msg msg-warn" }, `！ ${ja.batch.tidyW1}`));
  sec.append(el("p", { class: "small" }, toSave.length ? ja.batch.saveNote(toSave.length) : ja.batch.saveNone));
  if (look > 0) sec.append(el("p", { class: "msg msg-warn" }, `！ ${ja.batch.saveLook(look)}`));

  if (report?.message) sec.append(el("p", { class: report.error ? "msg msg-error" : "msg", role: "status" }, report.message));
  if (report?.outcomes) {
    const saved = report.outcomes.filter((o) => o.savedAs);
    const skipped = report.outcomes.filter((o) => o.skipped);
    if (saved.length > 0) {
      const ul = el("ul", { class: "small" });
      for (const o of saved) ul.append(el("li", {}, ja.batch.savedAs(o.name, o.savedAs!)));
      sec.append(el("p", { class: "msg msg-ok", role: "status" }, `✔ ${ja.batch.saved(saved.length)}`), ul);
    }
    if (skipped.length > 0) {
      const ul = el("ul", {});
      for (const o of skipped) ul.append(el("li", {}, `${o.name}：${ja.batch.skipped[o.skipped!]}`));
      sec.append(el("div", { class: "msg msg-warn", role: "status" }, el("p", {}, `！ ${ja.batch.skippedTitle}`), ul));
    }
  }
  return sec;
}
