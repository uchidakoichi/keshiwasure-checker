// SPDX-License-Identifier: AGPL-3.0-only
// 見つけた字を画面に出す形にする。ファイルを開かなくても、直すかどうかを決められるように、伏せずに出す
// （2026-12-10 本人が決定。それまでは頭の 1 字だけを出して伏せていた）。記録・ログには入れない（src/app/record.ts）。

/** 1 か所あたりの上限（字）。画面を重くしないための自分で決めた値 */
export const SHOWN_MAX = 2_000;

/** 空白をまとめ、長すぎる字は切って「…（ほか n 字）」を付ける */
export function shown(s: string, max = SHOWN_MAX): string {
  const t = [...s.replace(/\s+/g, " ").trim()];
  return t.length <= max ? t.join("") : `${t.slice(0, max).join("")}…（ほか ${(t.length - max).toLocaleString("ja-JP")} 字）`;
}

/** 見つけた所の前後を少し付ける（個人情報らしい字・禁止語が、どんな文の中にあったかを見せる） */
export function around(line: string, start: number, end: number, pad = 30): string {
  const a = Math.max(0, start - pad), b = Math.min(line.length, end + pad);
  return shown(`${a > 0 ? "…" : ""}${line.slice(a, b)}${b < line.length ? "…" : ""}`, 400);
}

/** 行の区切りを残したまま、長すぎる字を切る（前の版の字など、行ごとに読むもの） */
export function shownKeepLines(s: string, max = SHOWN_MAX * 4): string {
  const t = [...s.replace(/[ \t\u3000]+/g, " ").replace(/\n{3,}/g, "\n\n").trim()];
  return t.length <= max ? t.join("") : `${t.slice(0, max).join("")}…（ほか ${(t.length - max).toLocaleString("ja-JP")} 字）`;
}
