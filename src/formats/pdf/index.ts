// SPDX-License-Identifier: AGPL-3.0-only
// PDF の処理（お守りPDF のエンジンを呼ぶ）。engine は画面とテストで差し替える。
import type { Finding } from "../../common/types.ts";
import { HandlerError, type FormatHandler } from "../handler.ts";
import { countsBeforeAfter, PDF_KEEPABLE, summaryToFindings } from "./adapter.ts";
import { blackCovers, coversToLower, type CoverShare } from "./cover-darkness.ts";
import { hiddenItems, hiddenToLower, needsShare, needsText } from "./hidden-text.ts";
import type { InspectSummary, Item } from "../../../vendor/omamori/src/inspect/report.ts";
import type { PdfEngine } from "./engine.ts";
import type { PageTexts } from "./lines-text.ts";
import type { NotChecked } from "../../common/types.ts";
import { shownKeepLines } from "../../common/shown.ts";
import type { AltTexts, OldVersions } from "./found-contents.ts";

const MARK = [0x25, 0x50, 0x44, 0x46, 0x2d]; // "%PDF-"

/** ページの字を取り出す関数（画面は Worker、テストは直接）。"timeout"・"error" は取り出せなかった */
export type PageTextsFn = (bytes: Uint8Array) => Promise<PageTexts | "timeout" | "error">;

/** 黒い四角の所を絵にして、真ん中の黒い点の割合を返す関数（測れなかったものは null）。cover-darkness.ts */
export type CoverMeasureFn = (bytes: Uint8Array, covers: Item[]) => Promise<Array<CoverShare | null>>;

/** 見つけた中身を取り出す関数（画面は Worker、テストは直接）。found-contents.ts */
export type FoundFns = {
  old: (bytes: Uint8Array) => Promise<OldVersions | "timeout" | "error">;
  alt: (bytes: Uint8Array) => Promise<AltTexts | "timeout" | "error">;
};
const directFound = async (): Promise<FoundFns> => {
  const m = await import("./found-contents.ts");
  return { old: (b) => m.oldVersions(b).catch(() => "error" as const), alt: (b) => m.altTexts(b).catch(() => "error" as const) };
};

/** 前の版の字・画像と、読み上げ用の説明の中身を、見つけた所に付ける（画面に出すため） */
async function attachFound(bytes: Uint8Array, findings: Finding[], loadFound: () => Promise<FoundFns>): Promise<void> {
  const p5 = findings.find((f) => f.typeId === "p5-revisions" && f.severity === "high");
  const alts = findings.filter((f) => f.typeId === "alt-text");
  if (!p5 && !alts.length) return;
  let fns: FoundFns;
  try { fns = await loadFound(); } catch { return; }
  if (p5) {
    const r = await fns.old(bytes);
    if (r === "timeout" || r === "error") p5.preview = "（前の版の中身を取り出せませんでした）";
    else {
      const lines = r.lines.map((l) => `［${l.version} 番目の版・${l.where}］${l.text}`);
      const notes = [
        r.lines.length === 0 ? "前の版にだけある字は見つかりませんでした（画像や、字のない部品だけが違います）。" : "",
        r.imagesNotShown ? `ほかに、ここでは表示できない画像が ${r.imagesNotShown} 個あります。` : "",
        r.unreadable ? `前の版のうち ${r.unreadable} 個は読めませんでした。` : "",
      ].filter(Boolean);
      p5.preview = shownKeepLines([...lines, ...notes].join("\n"));
      if (r.images.length) p5.images = r.images.map((i) => ({ caption: `${i.version} 番目の版・${i.page} ページの画像`, width: i.width, height: i.height, ...(i.jpeg ? { jpeg: i.jpeg } : {}), ...(i.rgba ? { rgba: i.rgba } : {}) }));
    }
  }
  if (alts.length) {
    const r = await fns.alt(bytes);
    if (r === "timeout" || r === "error") return;
    const kindOf = (f: Finding) => (f.title?.startsWith("しおり") ? "outline" : f.title?.startsWith("描かれた字と違う") ? "actual" : "alt");
    const done = new Set<string>();
    for (const f of alts) {
      const k = kindOf(f);
      if (done.has(k)) continue;
      done.add(k);
      const t = r.filter((x) => (k === "alt" ? x.kind !== "outline" : x.kind === k)).map((x) => `［${x.where}］${x.text}`);
      if (t.length) f.preview = shownKeepLines(t.join("\n"));
    }
  }
}

export function createPdfHandler(loadEngine: () => Promise<PdfEngine>, loadTexts?: () => Promise<PageTextsFn>, loadMeasure?: () => Promise<CoverMeasureFn>, loadFound: () => Promise<FoundFns> = directFound): FormatHandler {
  let engine: Promise<PdfEngine> | null = null;
  const get = () => (engine ??= loadEngine());
  // engine（Worker）への頼みは 1 本の列に並べる。Worker はファイルごとに作り直すので、あるファイルの
  // 「検査 → 整える → 読み直し」の途中に、ほかのファイルの検査（startFile）を挟まない
  let queue: Promise<unknown> = Promise.resolve();
  const inLine = <T>(job: () => Promise<T>): Promise<T> => {
    const run = queue.then(job, job);
    queue = run.catch(() => undefined);
    return run;
  };
  /** 文書の字（隠れた字がほかの所にも出ているかを見るため）。取り出せなければ null */
  const docText = async (bytes: Uint8Array): Promise<string | null> => {
    if (!loadTexts) return null;
    try {
      const r = await (await loadTexts())(bytes);
      if (r === "timeout" || r === "error" || r.error || r.skipped.length) return null;
      return r.pages.map((p) => p.text).join("\n");
    } catch { return null; }
  };
  /** 黒い四角・隠れたテキストのうち、絵や字から見て消し忘れらしくないものを、確認に下げて変える */
  const toFindings = async (bytes: Uint8Array, summary: InspectSummary) => {
    const covers = blackCovers(summary);
    const hidden = hiddenItems(summary);
    const sameColor = hidden.filter(needsShare);
    const measured = [...covers, ...sameColor];
    let shares: Array<CoverShare | null> = measured.map(() => null);
    if (measured.length && loadMeasure) {
      try { shares = await (await loadMeasure())(bytes, measured); } catch { /* 測れなかった（高のまま） */ }
    }
    const lower = coversToLower(covers, shares.slice(0, covers.length));
    const text = hidden.some(needsText) ? await docText(bytes) : null;
    const sameShares = new Map(sameColor.map((i, k) => [i, shares[covers.length + k] ?? null]));
    for (const i of hiddenToLower(hidden, sameShares, text)) lower.add(i);
    const r = summaryToFindings(summary, lower);
    await attachFound(bytes, r.findings, loadFound);
    return r;
  };
  const inspectNow = async (bytes: Uint8Array) => {
    const e = await get();
    e.startFile();
    const r = await e.inspect(bytes, false);
    if (r.kind === "timeout") throw new HandlerError("timeout");
    if (r.kind === "error") throw new HandlerError("unreadable", r.message);
    const rules = r.summary.rules;
    // すべてのルールが調べられなかった（パスワードが要る・壊れている）ときは、読めなかったとして扱う
    if (rules.length > 0 && rules.every((x) => x.status === "error")) throw new HandlerError("unreadable", rules[0]!.message);
    return toFindings(bytes, r.summary);
  };
  const keepable = (f: Finding) => !!f.group && PDF_KEEPABLE.has(f.group);
  return {
    format: "pdf",
    accepts(_name, head) {
      // お守りPDF の precheck と同じく、頭の 1024 バイトの中に %PDF- があれば PDF とみなす
      for (let i = 0; i + MARK.length <= Math.min(head.length, 1024 + MARK.length); i++) {
        if (MARK.every((m, j) => head[i + j] === m)) return true;
      }
      return false;
    },
    keepable,
    inspect: (bytes) => inLine(() => inspectNow(bytes)),
    tidy: (bytes, removeTypes) => inLine(async () => {
      const e = await get();
      // 整える前の検査を、このファイルでもう一度行い、塗った下の字を覚え直してから整える
      const base = await inspectNow(bytes);
      const keep = [...new Set(base.findings.filter((f) => f.action === "remove" && !removeTypes.has(f.typeId) && keepable(f)).map((f) => f.group!))];
      const z = await e.sanitize(bytes, keep);
      if (z.kind === "timeout") throw new HandlerError("timeout");
      if (z.kind !== "done") throw new HandlerError("unreadable", z.message);
      const a = await e.inspect(z.bytes, true);
      if (a.kind === "timeout") throw new HandlerError("timeout");
      if (a.kind === "error") throw new HandlerError("unreadable", a.message);
      const after = await toFindings(z.bytes, a.summary);
      return { bytes: z.bytes, counts: countsBeforeAfter(base.findings, after.findings, removeTypes), notChecked: after.notChecked, notDone: z.notDone };
    }),
    ...(loadTexts ? {
      async texts(bytes: Uint8Array) {
        const r = await (await loadTexts())(bytes);
        const label = "禁止語・庁内パスの形";
        if (r === "timeout" || r === "error") {
          return { items: [], pii: false, notChecked: [{ typeId: "C2", label, reason: r === "timeout" ? "時間がかかりすぎたため、本文を調べていません。" : "本文の字を取り出せなかったため、調べていません。" }] };
        }
        const notChecked: NotChecked[] = [];
        if (r.error) notChecked.push({ typeId: "C2", label, reason: "PDF を読めなかったため、本文を調べていません。" });
        if (r.skipped.length) notChecked.push({ typeId: "C2", label, reason: `${r.skipped.join("・")} ページは、重いか読めないため本文を調べていません。` });
        // 個人情報らしい字（C1）は、お守りPDF の P13 が調べるので、ここでは禁止語・パスの形だけ
        return { items: [...r.extra, ...r.pages.map((p) => ({ where: `${p.page} ページ`, text: p.text }))], pii: false, notChecked };
      },
    } : {}),
  };
}
