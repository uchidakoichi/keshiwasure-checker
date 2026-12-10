// SPDX-License-Identifier: AGPL-3.0-only
import { sha256 } from "@noble/hashes/sha2.js";

const hex = (d: Uint8Array) => [...d].map((x) => x.toString(16).padStart(2, "0")).join("");

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest("SHA-256", bytes as Uint8Array<ArrayBuffer>)));
}

/** 大きなファイルを読むときの 1 回の大きさ */
export const HASH_CHUNK = 8 * 1024 * 1024;

/**
 * SHA-256。Blob は HASH_CHUNK ずつ読んで @noble/hashes に渡す（WebCrypto は全体を一度に渡す必要があり、
 * 数 GB の動画では使えないため。設計 §5.6）
 */
export async function sha256Of(x: Uint8Array | Blob): Promise<string> {
  if (x instanceof Uint8Array) return sha256Hex(x);
  const h = sha256.create();
  for (let at = 0; at < x.size; at += HASH_CHUNK) h.update(new Uint8Array(await x.slice(at, at + HASH_CHUNK).arrayBuffer()));
  return hex(h.digest());
}
