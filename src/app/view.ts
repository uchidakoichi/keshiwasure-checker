// SPDX-License-Identifier: AGPL-3.0-only
// 画面を組み立てる。ファイル名や見つけた字は textContent で入れ、innerHTML は使わない。
import { ja } from "../strings/ja.ts";
import { countByType } from "../common/types.ts";
import { nameHits, outputName, renameResult, tidyFile, type FileState } from "./app.ts";
import { saveFile } from "./save.ts";
import { typeName } from "./record.ts";
import { notFoundTypes } from "./checked.ts";
import { sevBadge, sevLegend } from "./severity-view.ts";

type Attrs = Record<string, string>;
export function el<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Attrs = {}, ...kids: Array<Node | string>): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  for (const k of kids) e.append(k);
  return e;
}


function notCheckedBox(title: string, items: FileState["notChecked"]): HTMLElement {
  const ul = el("ul", {});
  for (const n of items) ul.append(el("li", {}, el("strong", {}, n.label), n.reason ? `：${n.reason}` : ""));
  return el("div", { class: "msg msg-warn", role: "status" }, el("p", {}, `！ ${title}`), ul);
}

/** 縮小画像を本体と並べて見せる（縮小画像だけに元の写真が残っていることがあるため。設計 §5.3 J3） */
function thumbnailsView(s: FileState): HTMLElement {
  const url = (b: Uint8Array) => URL.createObjectURL(new Blob([b.slice()], { type: "image/jpeg" }));
  const fig = (b: Uint8Array, cap: string) => {
    const img = el("img", { src: url(b), alt: cap, class: "thumb" });
    img.addEventListener("load", () => URL.revokeObjectURL(img.src), { once: true });
    img.addEventListener("error", () => URL.revokeObjectURL(img.src), { once: true });
    return el("figure", {}, img, el("figcaption", {}, cap));
  };
  return el("div", { class: "thumbs" },
    el("p", {}, ja.file.thumbCompare),
    el("div", { class: "thumbs-row" }, fig(s.bytes!, ja.file.thumbMain), ...s.thumbnails!.map((t, i) => fig(t, ja.file.thumbN(i + 1)))));
}

const SHOW_WHERE = 50;

/** 見つけた画像（前の版にだけある画像など）を出す。rgba は canvas に描く */
function pictureView(p: NonNullable<FileState["findings"][number]["images"]>[number]): HTMLElement {
  let node: HTMLElement;
  if (p.jpeg) {
    const img = el("img", { src: URL.createObjectURL(new Blob([p.jpeg.slice()], { type: "image/jpeg" })), alt: p.caption, class: "thumb" });
    img.addEventListener("load", () => URL.revokeObjectURL(img.src), { once: true });
    img.addEventListener("error", () => URL.revokeObjectURL(img.src), { once: true });
    node = img;
  } else {
    const c = el("canvas", { width: String(p.width), height: String(p.height), class: "thumb", "aria-label": p.caption });
    const g = c.getContext("2d");
    if (g && p.rgba) g.putImageData(new ImageData(new Uint8ClampedArray(p.rgba), p.width, p.height), 0, 0);
    node = c;
  }
  return el("figure", {}, node, el("figcaption", {}, p.caption));
}

/** 1 か所の行：場所と見出し、その下に見つけた字・画像 */
function whereItem(x: FileState["findings"][number]): HTMLElement {
  const li = el("li", {}, x.title ? `${x.where}：${x.title}` : x.where);
  if (x.preview) li.append(el("div", { class: "found-text" }, el("span", { class: "found-label" }, ja.file.foundText), x.preview));
  if (x.images?.length) li.append(el("div", { class: "thumbs-row" }, ...x.images.map(pictureView)));
  return li;
}

export function renderFile(s: FileState, onChange: () => void): HTMLElement {
  const card = el("section", { class: "file" }, el("h2", {}, s.name));
  if (s.error) {
    card.append(el("p", { class: "msg msg-error", role: "alert" }, s.errorMessage ?? ja.errors[s.error]));
    return card;
  }
  if (s.format === "tiff") card.append(el("p", { class: "msg msg-warn" }, ja.file.tiffNotice(s.pages ?? 1)));
  if (s.format === "csv") card.append(el("p", { class: "msg" }, ja.file.csvNotice));
  if (s.format === "zip") card.append(el("p", { class: "msg" }, ja.file.zipNotice));
  if (s.format === "mp4") card.append(el("p", { class: "msg" }, ja.file.mp4Notice));
  if (s.notChecked.length > 0) card.append(notCheckedBox(ja.file.notCheckedTitle, s.notChecked));
  const counts = countByType(s.findings);
  // 調べて見つからなかった種類も出す（何を調べたかが分かると安心できる）
  const nf = notFoundTypes(s);
  const notFound = nf.length ? el("p", { class: "msg not-found" }, ja.file.notFound(nf.length), nf.map((t) => t.label).join("・")) : null;
  if (counts.size === 0) {
    if (s.notChecked.length === 0) card.append(el("p", { class: "msg" }, ja.file.none));
    if (notFound) card.append(notFound);
    return card;
  }
  card.append(el("p", {}, ja.file.found(s.findings.length)), sevLegend());

  const list = el("ul", { class: "findings" });
  for (const [id, n] of counts) {
    const items = s.findings.filter((x) => x.typeId === id);
    // 型に remove の項目が 1 つでもあれば整える型。重さはいちばん重いものを出す
    const isRemove = items.some((x) => x.action === "remove");
    const sev = (["high", "check", "info"] as const).find((v) => items.some((x) => x.severity === v)) ?? "info";
    // 説明は、いちばん重い項目のものを出す（前の版の「高」と「情報」が混ざるときなど）
    const f = items.find((x) => x.why && x.severity === sev) ?? items.find((x) => x.why) ?? items[0]!;
    const head = el("label", {});
    if (isRemove) {
      const box = el("input", { type: "checkbox", "aria-label": `${typeName(s, id)}を${ja.file.checkLabel}` });
      box.checked = s.removeTypes.has(id);
      box.disabled = !!s.result || !s.keepableTypes.has(id);
      box.addEventListener("change", () => {
        // JPEG の Exif の中の型のように別々には外せない型（group が同じ）は、まとめて付け外しする
        const g = s.format === "jpeg" ? f.group : undefined;
        const ids = g ? [...new Set(s.findings.filter((x) => x.group === g && x.action === "remove").map((x) => x.typeId))] : [id];
        for (const x of ids) if (box.checked) s.removeTypes.add(x); else s.removeTypes.delete(x);
        if (g) onChange();
      });
      head.append(box, " ");
    }
    head.append(sevBadge(sev), " ", el("strong", {}, typeName(s, id)), ` ${n} 件`);
    const note = !isRemove ? ja.file.reviewOnly : s.keepableTypes.has(id) ? "" : ja.file.mustTidy;
    if (note) head.append(el("span", { class: "small" }, `（${note}）`));
    const details = el("ul", { class: "where" });
    // 場所は 50 件まで出し、残りは数だけ（巨大な CSV で画面を重くしないため）
    for (const x of items.slice(0, SHOW_WHERE)) details.append(whereItem(x));
    if (items.length > SHOW_WHERE) details.append(el("li", { class: "small" }, ja.file.moreWhere(items.length - SHOW_WHERE)));
    const li = el("li", {}, head, el("p", { class: "why" }, ja.types[id]?.why ?? f.why ?? ""));
    // 変更履歴を整えると文書の中身が変わるので、整える前に必ず知らせる
    if (id === "W1" && isRemove) li.append(el("p", { class: "msg msg-warn" }, `！ ${ja.file.w1Notice}`));
    if (id === "p5-revisions") li.append(el("p", { class: "msg" }, ja.file.p5Notice));
    li.append(details);
    list.append(li);
  }
  card.append(list);
  if (notFound) card.append(notFound);
  if (s.thumbnails?.length) card.append(thumbnailsView(s));

  if (s.tidyError) card.append(el("p", { class: "msg msg-error", role: "alert" }, `✖ ${ja.file.tidyFailed} ${s.tidyErrorMessage ?? ja.errors[s.tidyError]}`));
  if (!s.result && !s.findings.some((x) => x.action === "remove")) {
    // 確認だけの型しか無いファイルは、整えるものが無い（「0 件になりました」とも言わない）
    card.append(el("p", { class: "msg msg-warn", role: "status" }, `！ ${ja.file.reviewOnlyFile}`));
    return card;
  }
  if (!s.result) {
    const btn = el("button", { type: "button", class: "primary" }, ja.file.tidy);
    const keep = el("input", { type: "checkbox" });
    keep.checked = true;
    btn.addEventListener("click", async () => {
      btn.disabled = true;
      btn.textContent = ja.file.tidying;
      Object.assign(s, await tidyFile(s, keep.checked));
      onChange();
    });
    if (s.format === "jpeg" || s.format === "png") card.append(el("p", {}, el("label", {}, keep, " ", ja.file.keepOrientation)));
    card.append(btn);
    return card;
  }

  const r = s.result;
  const res = el("div", { class: "result" }, el("h3", {}, ja.file.resultTitle));
  for (const c of r.counts) {
    const unchecked = c.action === "remove" && r.notChecked.some((n) => n.typeId === c.typeId);
    const tail = unchecked ? `（${ja.file.afterUnchecked}）` : c.kept ? `（${ja.file.kept}）` : c.action !== "remove" ? `（${ja.file.reviewOnly}）` : c.reviewAfter ? `（${ja.file.reviewAfter(c.reviewAfter)}）` : "";
    res.append(el("p", {}, el("strong", {}, typeName(s, c.typeId)), "：", unchecked ? ja.file.beforeOnly(c.before) : ja.file.beforeAfter(c.before, c.after), tail));
  }
  if (r.notChecked.length > 0) res.append(notCheckedBox(ja.file.notCheckedAfterTitle, r.notChecked));
  if (r.notDone.length > 0) {
    const ul = el("ul", {});
    for (const n of r.notDone) ul.append(el("li", {}, n));
    res.append(el("div", { class: "msg msg-warn", role: "status" }, el("p", {}, `！ ${ja.file.notDoneTitle}`), ul));
  }
  if (!r.ok) res.append(el("p", { class: "msg msg-error", role: "status" }, `✖ ${ja.file.left}`));
  else {
    if (r.keptLeft) res.append(el("p", { class: "msg msg-warn", role: "status" }, `！ ${ja.file.keptLeft}`));
    if (r.reviewLeft) res.append(el("p", { class: "msg msg-warn", role: "status" }, `！ ${ja.file.reviewLeft}`));
    if (!r.keptLeft && !r.reviewLeft && r.notChecked.length === 0 && r.notDone.length === 0) res.append(el("p", { class: "msg msg-ok", role: "status" }, `✔ ${ja.file.allClear}`));
  }
  if (r.ok) {
    // 保存の名前は直せる。名前に候補があれば知らせる（設計 §5.9）
    const name = el("input", { type: "text", class: "save-name", "aria-label": ja.file.saveNameLabel });
    name.value = s.saveName ?? outputName(s.name);
    const warn = el("p", { class: "msg msg-warn", role: "status" });
    const recheck = () => { warn.textContent = nameHits(name.value, s.rules) > 0 ? `！ ${ja.file.nameWarn}` : ""; warn.hidden = !warn.textContent; };
    name.addEventListener("input", () => { s.saveName = name.value; recheck(); });
    // 名前を決めたら（入力欄を離れたら）、F1 の前→後と「確認だけの所が残っています」を数え直して描き直す
    name.addEventListener("change", () => { renameResult(s, name.value); onChange(); });
    recheck();
    const save = el("button", { type: "button", class: "primary" }, ja.file.save);
    save.addEventListener("click", () => void saveFile(name.value.trim() || outputName(s.name), r.blob ?? r.bytes!).then((saved) => { if (saved) { s.savedAt = Date.now(); s.savedAs = saved; } }));
    res.append(el("p", {}, el("label", {}, `${ja.file.saveNameLabel} `, name)), warn, save);
  }
  card.append(res);
  return card;
}
