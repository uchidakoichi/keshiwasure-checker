// SPDX-License-Identifier: AGPL-3.0-only
// 形式ごとの処理と画面をつなぐ、共通の結果の形（設計 §4.4）。

export type Format = "jpeg" | "pdf" | "png" | "tiff" | "csv" | "txt" | "docx" | "xlsx" | "pptx" | "zip" | "mp4"; // 段が進むごとに足す
export type Severity = "high" | "check" | "info";
/** remove＝整える対象、review＝確認だけ（消さない）、warn＝警告だけ */
export type Action = "remove" | "review" | "warn";

/** 画面に出す画像。jpeg はそのまま、rgba は画素（幅×高さ×4） */
export type FoundPicture = { caption: string; width: number; height: number; jpeg?: Uint8Array; rgba?: Uint8ClampedArray };

export type Finding = {
  format: Format;
  typeId: string;
  severity: Severity;
  action: Action;
  /** 場所（中身は入れない） */
  where: string;
  /** 見つけた字（伏せずに出す。2026-12-10 から）。画面だけで使い、記録とログには入れない */
  preview?: string;
  /** 見つけた画像（前の版にだけある画像など）。画面だけで使い、記録とログには入れない */
  images?: FoundPicture[];
  /** 見出しと、なぜ危ないか（決まった文。ファイルの中身は入れない。PDF はお守りPDF の文） */
  title?: string;
  why?: string;
  /** 型の名前（PDF はルールの名前） */
  label?: string;
  /** 型のまとまり（PDF は P1〜P13。外せる型かの判定に使う） */
  group?: string;
  /** ZIP の中のファイルの項目：中のパス（ZIP の中の ZIP は「外/中」）と、印を外して残せるか */
  inner?: { path: string; keepable: boolean };
};

/** 調べられなかった型（ルールの失敗・ページを省いた・時間切れ）。「0 件」と言わないために使う */
export type NotChecked = { typeId: string; label: string; reason: string };

/**
 * 型ごとの「前→後」。remove の型の before・after は、整える対象（action が remove）の項目だけを数える。
 * reviewAfter＝その型に混ざった確認だけの項目が、読み直しで残っている数
 */
export type TypeCount = { typeId: string; before: number; after: number; action: Action; kept: boolean; reviewAfter?: number };

export type FileResult = { name: string; format: Format; findings: Finding[] };

export function countByType(findings: Finding[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const f of findings) m.set(f.typeId, (m.get(f.typeId) ?? 0) + 1);
  return m;
}
