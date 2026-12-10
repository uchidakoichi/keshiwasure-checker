// SPDX-License-Identifier: AGPL-3.0-only
// まとめて整える・まとめて保存する（設計 §6）。元のファイルは書き換えず、同じ名前のファイルがあれば上書きしない。
import { outputName, tidyFile, type FileState } from "./app.ts";

/** まとめて整える対象：調べられた・まだ整えていない・整える型があるファイル */
export function tidyable(s: FileState): boolean {
  return !s.error && !s.result && !s.tidyError && s.findings.some((x) => x.action === "remove");
}

/** 保存してよいファイル：読み直しで整える型が 0 件になったもの（1 件ずつの保存と同じ条件） */
export function savable(s: FileState): boolean {
  return !!s.result?.ok;
}

/** 保存の前に目で確かめてほしい所が残っているか（印を外した型・確認だけの所・調べられなかった型・片付けられなかった所） */
export function needsLook(s: FileState): boolean {
  const r = s.result;
  return !!r && (r.keptLeft || r.reviewLeft || r.notChecked.length > 0 || r.notDone.length > 0);
}

/**
 * 整えていないファイルを、それぞれ今の印のまま整える。1 つの失敗で、ほかを止めない。
 * 写真の向きは残す（1 件ずつの画面の初期値と同じ）
 */
export async function tidyAll(files: FileState[], onEach?: (done: number, total: number) => void, onError?: (e: unknown) => void): Promise<number> {
  const targets = files.filter(tidyable);
  let done = 0;
  for (const s of targets) {
    try {
      Object.assign(s, await tidyFile(s, true));
    } catch (e) {
      onError?.(e);
    }
    onEach?.(++done, targets.length);
  }
  return targets.length;
}

type Writable = { write(d: Uint8Array | Blob): Promise<void>; close(): Promise<void>; abort?(): Promise<void> };
export type DirLike = {
  getFileHandle(name: string, o?: { create?: boolean }): Promise<{ createWritable(): Promise<Writable> }>;
  removeEntry(name: string): Promise<void>;
};

/** Windows のファイル名に使えない字を _ にする。末尾の点と空白も外す */
export function safeFileName(name: string): string {
  const s = name.replace(/[\\/:*?"<>|\u0000-\u001f]/g, "_").replace(/[. ]+$/, "").trim();
  return s || "_";
}

function withNumber(name: string, n: number): string {
  const i = name.lastIndexOf(".");
  return i > 0 ? `${name.slice(0, i)} (${n})${name.slice(i)}` : `${name} (${n})`;
}

async function exists(dir: DirLike, name: string): Promise<boolean> {
  try {
    await dir.getFileHandle(name);
    return true;
  } catch (e) {
    // 無い＝NotFoundError。同じ名前のフォルダ（TypeMismatchError）などは、あるものとして避ける
    return !(e instanceof DOMException && e.name === "NotFoundError");
  }
}

/** 保存先に無い名前を選ぶ。あれば「名前 (2).拡張子」のように番号を付ける（大文字と小文字は同じとみなす） */
export async function uniqueName(dir: DirLike, name: string, taken: Set<string>): Promise<string> {
  for (let n = 1; n <= 1000; n++) {
    const c = n === 1 ? name : withNumber(name, n);
    if (!taken.has(c.toLowerCase()) && !(await exists(dir, c))) {
      taken.add(c.toLowerCase());
      return c;
    }
  }
  throw new Error("no free name");
}

export type SaveOutcome = { name: string; savedAs?: string; skipped?: "notTidied" | "nothingToTidy" | "notOk" | "failed" };

/** 保存してよいファイルを、選んだフォルダに新しい名前で書く。保存しないファイルも、理由つきで返す */
export async function saveAll(files: FileState[], dir: DirLike, onEach?: (done: number, total: number) => void): Promise<SaveOutcome[]> {
  const out: SaveOutcome[] = [];
  const taken = new Set<string>();
  const targets = files.filter((s) => !s.error);
  let done = 0;
  for (const s of targets) {
    if (!savable(s)) {
      // 整える型が無いファイル（確認だけ・見つからない）は、整えるのを待っているのではない
      out.push({ name: s.name, skipped: s.result ? "notOk" : s.findings.some((x) => x.action === "remove") ? "notTidied" : "nothingToTidy" });
    } else {
      let w: Writable | undefined;
      let created: string | undefined;
      try {
        const name = await uniqueName(dir, safeFileName(s.saveName?.trim() || outputName(s.name)), taken);
        const h = await dir.getFileHandle(name, { create: true });
        created = name; // ここで空のファイルができる（uniqueName で無いことを確かめた名前なので、消してよいのはこの処理が作ったものだけ）
        w = await h.createWritable();
        await w.write(s.result!.blob ?? s.result!.bytes!);
        await w.close();
        s.savedAt = Date.now();
        s.savedAs = name;
        out.push({ name: s.name, savedAs: name });
      } catch {
        // 書きかけは残さない。abort で消えるのは書きかけの一時ファイルだけで、getFileHandle(create) が作った空のファイルは残るので消す
        try { await w?.abort?.(); } catch { /* 何もしない */ }
        if (created) try { await dir.removeEntry(created); } catch { /* 何もしない */ }
        out.push({ name: s.name, skipped: "failed" });
      }
    }
    onEach?.(++done, targets.length);
  }
  return out;
}
