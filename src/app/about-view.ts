// SPDX-License-Identifier: AGPL-3.0-only
// 「このアプリについて」：環境チェック（設計 §9）と、説明書・更新履歴・ライセンス。字は textContent で入れる。
import { ja } from "../strings/ja.ts";
import { el } from "./view.ts";

export type EnvFacts = {
  appVersion: string;
  /** 起動役の版（つながらなければ null） */
  serverVersion: string | null;
  userAgent: string;
  /** 設定を書けたか（undefined＝設定を読めなかったので調べていない） */
  settingsWritable?: boolean;
  /** PDF の部品（undefined＝読み込み中） */
  pdfParts?: boolean;
  folderPicker: boolean;
  savePicker: boolean;
};

export type EnvRow = { item: string; ok: boolean; text: string };

/** 149：庁内PC の Edge の版（設計 §8） */
export const MIN_EDGE = 149;

export function edgeVersion(ua: string): number | null {
  const m = /\bEdg\/(\d+)/.exec(ua);
  return m ? Number(m[1]) : null;
}

export function envRows(f: EnvFacts): EnvRow[] {
  const a = ja.about;
  const edge = edgeVersion(f.userAgent);
  return [
    { item: a.appVersion, ok: true, text: f.appVersion },
    f.serverVersion === null ? { item: a.server, ok: false, text: a.serverNone }
      : f.serverVersion === f.appVersion ? { item: a.server, ok: true, text: a.serverOk(f.serverVersion) }
      : { item: a.server, ok: false, text: a.serverOld(f.serverVersion) },
    edge === null ? { item: a.edge, ok: false, text: a.edgeOther } : edge >= MIN_EDGE ? { item: a.edge, ok: true, text: a.edgeOk(edge) } : { item: a.edge, ok: false, text: a.edgeOld(edge) },
    f.settingsWritable === undefined ? { item: a.settings, ok: false, text: a.settingsUnread } : { item: a.settings, ok: f.settingsWritable, text: f.settingsWritable ? a.settingsOk : a.settingsNg },
    f.pdfParts === undefined ? { item: a.parts, ok: false, text: a.partsWait } : { item: a.parts, ok: f.pdfParts, text: f.pdfParts ? a.partsOk : a.partsNg },
    { item: a.folder, ok: f.folderPicker, text: f.folderPicker ? a.canUse : a.cannotUse },
    { item: a.saveOne, ok: f.savePicker, text: f.savePicker ? a.canUse : a.cannotUse },
  ];
}

function textBox(title: string, load: () => Promise<string>, onLoaded?: (d: HTMLElement) => void): HTMLElement {
  const pre = el("pre", { class: "doc-text" }, ja.about.loading);
  const d = el("details", { class: "doc" }, el("summary", {}, title), pre);
  // 開いたときに読み込む（説明書・ライセンスの文は大きいため）
  d.addEventListener("toggle", () => { if (d.open && pre.dataset.loaded !== "1") void load().then((t) => { pre.textContent = t; pre.dataset.loaded = "1"; onLoaded?.(d); }); });
  return d;
}

/** openManual：説明書を開いた状態で出す（「はじめての方へ」の「くわしい説明書を開く」から） */
export function renderAbout(facts: Promise<EnvFacts>, onBack: () => void, openManual = false): HTMLElement {
  const a = ja.about;
  const back = el("button", { type: "button" }, a.back);
  back.addEventListener("click", onBack);
  const table = el("table", { class: "env" });
  const status = el("p", { class: "small", role: "status", "aria-live": "polite" }, a.loading);
  void facts.then((f) => {
    table.replaceChildren(el("thead", {}, el("tr", {}, el("th", { scope: "col" }, a.item), el("th", { scope: "col" }, a.result))));
    const body = el("tbody", {});
    // 良し悪しを色だけで示さない（✔ と ！ を付ける）
    for (const r of envRows(f)) body.append(el("tr", {}, el("th", { scope: "row" }, r.item), el("td", { class: r.ok ? "env-ok" : "env-ng" }, `${r.ok ? "✔" : "！"} ${r.text}`)));
    table.append(body);
    status.textContent = "";
  });
  const docs = () => import("./docs-text.ts").then((m) => m.docs);
  // 説明書を開いて出すときは、文を読み込んで画面が伸びてから、説明書の頭へ移る
  const manual = textBox(a.manual, async () => (await docs()).manual, openManual ? (d) => d.scrollIntoView() : undefined);
  if (openManual) manual.setAttribute("open", "");
  return el("section", { class: "about" },
    el("h2", {}, a.title),
    el("p", {}, back),
    el("h3", {}, a.envTitle), el("p", { class: "small" }, a.envLead), status, table,
    manual,
    textBox(a.changelog, async () => (await docs()).changelog),
    textBox(a.licenseParts, async () => {
      const d = await docs();
      return [d.thirdParty, ...d.partLicenses.map(([n, t]) => `\n――― ${n} ―――\n\n${t}`)].join("\n");
    }),
    textBox(a.licenseApp, async () => (await docs()).license),
  );
}
