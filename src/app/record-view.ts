// SPDX-License-Identifier: AGPL-3.0-only
// 確認の記録の画面（設計 §7）。同じ中身をファイルごとの表にし、A4 縦で印刷できる形にする。
// ファイル名などは textContent で入れ、innerHTML は使わない。
import { ja } from "../strings/ja.ts";
import type { FileState } from "./app.ts";
import { formatTime, recordRows, type RecordMeta } from "./record.ts";
import { RECORD_FIELDS, type RecordField, type RecordPrefs } from "./settings.ts";
import { el } from "./view.ts";

export type RecordActions = {
  onBack(): void;
  /** 返した文は、画面の知らせの欄に出す */
  onSaveCsv(meta: RecordMeta, now: number): Promise<string>;
  onPrint(meta: RecordMeta): Promise<string>;
};

const LABEL: Record<RecordField, string> = { dept: ja.record.dept, checker: ja.record.checker, destination: ja.record.destination };

export function renderRecord(files: FileState[], prefs: RecordPrefs, version: string, act: RecordActions): HTMLElement {
  const now = Date.now();
  const sec = el("section", { class: "record" }, el("h2", {}, ja.record.title));
  const back = el("button", { type: "button" }, ja.record.back);
  back.addEventListener("click", () => act.onBack());
  sec.append(el("p", { class: "no-print" }, back));
  sec.append(el("p", { class: "record-lead" }, el("strong", {}, ja.record.lead)));
  sec.append(el("p", { class: "msg msg-warn no-print", role: "note" }, `！ ${ja.record.nameNotice}`));
  sec.append(el("p", { class: "small no-print" }, ja.record.noAutoSave));

  if (files.length === 0) {
    sec.append(el("p", { class: "msg" }, ja.record.empty));
    return sec;
  }

  // 所属・確認者・公開先：入力欄（画面）と、その値を写した表（印刷）
  const inputs = {} as Record<RecordField, HTMLInputElement>;
  const shown = {} as Record<RecordField, HTMLElement>;
  const form = el("div", { class: "record-meta-form no-print" });
  const metaTable = el("table", { class: "record-meta" });
  metaTable.append(el("tr", {}, el("th", { scope: "row" }, ja.record.madeAt), el("td", {}, formatTime(now))));
  for (const k of RECORD_FIELDS) {
    const id = `rec-${k}`;
    const list = el("datalist", { id: `${id}-list` });
    for (const v of prefs.history[k]) list.append(el("option", { value: v }));
    const input = el("input", { type: "text", id, list: `${id}-list`, maxlength: "100", autocomplete: "off" });
    input.value = prefs.last[k];
    inputs[k] = input;
    form.append(el("p", {}, el("label", { for: id }, LABEL[k]), input, list));
    shown[k] = el("td", {}, prefs.last[k]);
    metaTable.append(el("tr", {}, el("th", { scope: "row" }, LABEL[k]), shown[k]));
    input.addEventListener("input", () => { shown[k].textContent = input.value; });
  }
  const meta = (): RecordMeta => ({ dept: inputs.dept.value.trim(), checker: inputs.checker.value.trim(), destination: inputs.destination.value.trim() });

  const status = el("p", { class: "small no-print", role: "status", "aria-live": "polite" });
  const csv = el("button", { type: "button", class: "primary" }, ja.record.saveCsv);
  const print = el("button", { type: "button" }, ja.record.print);
  csv.addEventListener("click", async () => {
    csv.disabled = true;
    try { status.textContent = await act.onSaveCsv(meta(), now); } finally { csv.disabled = false; }
  });
  print.addEventListener("click", async () => {
    print.disabled = true;
    try { status.textContent = await act.onPrint(meta()); } finally { print.disabled = false; }
  });
  sec.append(form, el("p", { class: "no-print" }, csv, " ", print), status, metaTable);

  // ファイルごとの表（記録の CSV と同じ行。所属などはファイルごとには繰り返さない）
  const empty: RecordMeta = { dept: "", checker: "", destination: "" };
  files.forEach((s, i) => {
    const rows = recordRows(s, empty, version, now);
    const first = rows[0]!;
    const box = el("div", { class: "record-file" }, el("h3", {}, ja.record.fileHead(i + 1, s.name)));
    const facts = el("table", { class: "record-facts" });
    const c = ja.record.columns;
    const fact = (h: string, v: string, cls = "") => facts.append(el("tr", {}, el("th", { scope: "row" }, h), el("td", cls ? { class: cls } : {}, v || "—")));
    fact(c.format, first.format);
    fact(c.checkedAt, first.checkedAt);
    fact(c.sha256Before, first.sha256Before, "hash");
    fact(c.sha256After, first.sha256After, "hash");
    fact(c.saveName, first.saveName);
    const t = el("table", { class: "record-types" });
    t.append(el("thead", {}, el("tr", {}, ...ja.record.typeTableHead.map((h) => el("th", { scope: "col" }, h)))));
    const body = el("tbody", {});
    for (const r of rows) body.append(el("tr", {}, el("td", {}, r.typeId || "—"), el("td", {}, r.typeName), el("td", { class: "num" }, r.before || "—"), el("td", { class: "num" }, r.after || "—"), el("td", {}, r.handling)));
    t.append(body);
    box.append(facts, t);
    sec.append(box);
  });
  sec.append(el("p", { class: "small" }, ja.footer(version)));
  return sec;
}
