// SPDX-License-Identifier: AGPL-3.0-only
// 形式ごとの処理の形。画面の流れ（src/app/app.ts）は、形式を問わずこの形で呼ぶ。
import type { Finding, Format, NotChecked, TypeCount } from "../common/types.ts";
import type { TextRules } from "../common/textcheck.ts";
import type { TextsResult } from "./meta-text.ts";

/** thumbnails：ファイルの中の縮小画像（画面で本体と並べて見せる。JPEG） */
/** pages：ページの数（TIFF。Edge では表示できないので画面に出す） */
/** checked：調べた型の名前（PDF。お守りPDF のルールごと。ほかの形式は src/app/checked.ts の表） */
export type Inspected = { findings: Finding[]; notChecked: NotChecked[]; thumbnails?: Uint8Array[]; pages?: number; checked?: CheckedType[] };
export type CheckedType = { typeId: string; label: string };
/** notChecked は、読み直しで調べられなかった型。notDone は、整える処理が片付けられなかった所（決まった文） */
export type Tidied = { bytes: Uint8Array; counts: TypeCount[]; notChecked: NotChecked[]; notDone: string[] };

/** 大きなファイルの入口で整えた結果（元の Blob の切れ端と直した部分をつないだもの） */
export type TidiedBlob = Omit<Tidied, "bytes"> & { blob: Blob };

/**
 * 大きなファイル（動画）の入口。ファイル全体をメモリに読まず、Blob.slice で要る所だけを読む。
 * これを持つ形式は、画面の流れがバイトの入口の代わりに使う（ZIP の中などはバイトの入口のまま）
 */
export interface BigHandler {
  inspect(b: Blob, ctx?: { rules: TextRules }): Promise<Inspected>;
  tidy(b: Blob, removeTypes: Set<string>, opts: { keepOrientation: boolean; rules?: TextRules }): Promise<TidiedBlob>;
  texts?(b: Blob): Promise<TextsResult>;
}

export interface FormatHandler {
  big?: BigHandler;
  format: Format;
  /** 拡張子ではなく中身の頭で見分ける */
  accepts(name: string, head: Uint8Array): boolean;
  /** 印を外して残せる型か。ほかの remove の型は必ず整える */
  keepable(f: Finding): boolean;
  /** 読めないときは HandlerError */
  inspect(bytes: Uint8Array, ctx?: { rules: TextRules }): Promise<Inspected>;
  /** 整えて、別の読み方で読み直す。整えられないときは HandlerError（保存させない） */
  tidy(bytes: Uint8Array, removeTypes: Set<string>, opts: { keepOrientation: boolean; rules?: TextRules }): Promise<Tidied>;
  /**
   * 共通の検査（C1・C2）にかける字（メタデータ・本文）。app が調べ、確認だけの型にする。
   * 整えたあとのファイルにも呼び、後の数を出す。pii が false なら C2 だけ（PDF は C1 をお守りPDF の P13 で調べる）
   */
  texts?(bytes: Uint8Array): Promise<TextsResult>;
}

export class HandlerError extends Error {
  /** userMessage：画面にそのまま出せる文（ファイルの中身は入らない） */
  constructor(public code: "unreadable" | "timeout", public userMessage?: string) {
    super(`handler: ${code}`);
  }
}
