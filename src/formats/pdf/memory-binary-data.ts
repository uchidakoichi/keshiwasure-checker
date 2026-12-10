// SPDX-License-Identifier: AGPL-3.0-only
// PDF.js が CMap（字の対応表）を頼んできたときに、メモリから答える（PDF.js の BinaryDataFactory の形）。通信はしない。
// PDF.js が呼ぶメソッドの名前は決まっているため、その名前をプロパティとして入れる（test/common/no-network.test.ts が見張る）。

export type CmapLookup = (name: string) => Promise<Uint8Array | undefined>;

/** BinaryDataFactory として PDF.js に渡すクラスを作る */
export function memoryBinaryDataFactory(cmaps: CmapLookup): new (options: unknown) => object {
  const answer = async ({ kind, filename }: { kind: string; filename: string }): Promise<Uint8Array> => {
    const data = kind === "cMapUrl" ? await cmaps(filename.replace(/\.bcmap$/, "")) : undefined;
    if (!data) throw new Error("この部品は、手元にありません");
    return data;
  };
  return class MemoryBinaryData {
    constructor(_options: unknown) {
      Object.defineProperty(this, "fetch", { value: answer });
    }
  };
}
