// SPDX-License-Identifier: AGPL-3.0-only
// CSV・TXT の文字コードを見分けて読む（設計 §5.8）：BOM 付き UTF-8 → UTF-8 → Shift_JIS の順。
export type Decoded = { text: string; encoding: "utf-8-bom" | "utf-8" | "utf-16le" | "utf-16be" | "shift_jis" };

export function decodeText(b: Uint8Array): Decoded {
  // メモ帳の「Unicode」・Excel の「Unicode テキスト」は BOM 付きの UTF-16
  if (b[0] === 0xff && b[1] === 0xfe) return { text: new TextDecoder("utf-16le").decode(b.subarray(2)), encoding: "utf-16le" };
  if (b[0] === 0xfe && b[1] === 0xff) return { text: new TextDecoder("utf-16be").decode(b.subarray(2)), encoding: "utf-16be" };
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) return { text: new TextDecoder("utf-8").decode(b.subarray(3)), encoding: "utf-8-bom" };
  try {
    return { text: new TextDecoder("utf-8", { fatal: true }).decode(b), encoding: "utf-8" };
  } catch {
    // UTF-8 として正しくない並びがあれば、Excel の既定の Shift_JIS として読む
    return { text: new TextDecoder("shift_jis").decode(b), encoding: "shift_jis" };
  }
}

/** 置き換えの字（U+FFFD）か NUL が 1% を超えるなら、文字コードを読み分けられていない（値は自分で決めた） */
export function looksGarbled(text: string): boolean {
  if (!text) return false;
  let bad = 0;
  for (let i = 0; i < text.length; i++) { const c = text.charCodeAt(i); if (c === 0xfffd || c === 0) bad++; }
  return bad > Math.max(2, text.length / 100);
}
