// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { inspectFile, tidyFile } from "../../src/app/app.ts";
import { sha256Hex } from "../../src/common/hash.ts";
import type { FormatHandler } from "../../src/formats/handler.ts";
import { HANDLERS } from "../../src/formats/handlers.ts";

const enc = (s: string) => new TextEncoder().encode(s);
const CONTENT = enc("FAKE____SECRET__tail");

/** 全体を読もうとすると失敗する Blob（slice した切れ端は普通に読める） */
function guarded(b: Uint8Array): Blob {
  const blob = new Blob([b as Uint8Array<ArrayBuffer>]);
  const fail = () => { throw new Error("全体を読もうとしました"); };
  Object.assign(blob, { arrayBuffer: fail, bytes: fail, text: fail, stream: fail });
  return blob;
}

const has = async (b: Blob, s: string) => new TextDecoder().decode(await b.slice(0, 64).arrayBuffer()).includes(s);

/** 大きなファイルの入口だけを持つ、テスト用の形式 */
const fake: FormatHandler = {
  format: "mp4",
  accepts: (name, head) => name.endsWith(".mp4") && head[0] === 0x46,
  keepable: () => true,
  inspect: async () => { throw new Error("バイトの入口は使わない"); },
  tidy: async () => { throw new Error("バイトの入口は使わない"); },
  big: {
    inspect: async (b) => ({ findings: (await has(b, "SECRET")) ? [{ format: "mp4", typeId: "V1", severity: "high", action: "remove", where: "moov" }] : [], notChecked: [] }),
    tidy: async (b) => {
      const blob = new Blob([b.slice(0, 8), enc("______"), b.slice(14)]);
      return { blob, counts: [{ typeId: "V1", before: 1, after: (await has(blob, "SECRET")) ? 1 : 0, action: "remove", kept: false }], notChecked: [], notDone: [] };
    },
    texts: async () => ({ items: [{ where: "タイトル", text: "部外秘の動画" }], pii: true }),
  },
};

test("大きなファイルの入口：全体を読まずに調べ、整えた結果は Blob で、SHA-256 が合う", async () => {
  const s = await inspectFile("動画.mp4", guarded(CONTENT), [fake, ...HANDLERS]);
  expect(s.error).toBeUndefined();
  expect(s.bytes).toBeUndefined();
  expect(s.blob).toBeDefined();
  expect(s.sha256).toBe(await sha256Hex(CONTENT));
  expect(s.findings.map((f) => f.typeId).sort()).toEqual(["C2", "V1"]);
  const t = await tidyFile(s, true, [fake, ...HANDLERS]);
  expect(t.tidyError).toBeUndefined();
  const out = new Uint8Array(await t.result!.blob!.arrayBuffer());
  expect(new TextDecoder().decode(out)).toBe("FAKE____" + "______" + "__tail");
  expect(t.result!.sha256).toBe(await sha256Hex(out));
  expect(t.result!.counts.find((c) => c.typeId === "V1")).toMatchObject({ after: 0 });
  expect(t.result!.counts.find((c) => c.typeId === "C2")).toMatchObject({ before: 1, after: 1 });
  expect(t.result!.ok).toBe(true);
});

test("大きなファイルの入口の無い形式は、Blob を渡しても今までどおり（全体を読む）", async () => {
  const { buildExifPayload, buildJpeg } = await import("../helpers/jpeg-builder.ts");
  const j = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
  const s = await inspectFile("写真.jpg", new Blob([j as Uint8Array<ArrayBuffer>]));
  expect(s.bytes).toBeDefined();
  expect(s.findings.some((f) => f.typeId === "J1")).toBe(true);
  const t = await tidyFile(s, true);
  expect(t.result!.bytes).toBeDefined();
  expect(t.result!.ok).toBe(true);
});

test("どの形式にも当たらない・2 つ以上に当たるファイルは、全体を読まずに断る", async () => {
  const s = await inspectFile("動画.mkv", guarded(enc("\x1aE\xdf\xa3 not a supported file")));
  expect(s.error).toBe("unsupported");
  const both: FormatHandler = { ...fake, big: undefined, accepts: () => true };
  const a = await inspectFile("x.mp4", guarded(CONTENT), [both, { ...both, format: "zip" }]);
  expect(a.error).toBe("ambiguous");
});
