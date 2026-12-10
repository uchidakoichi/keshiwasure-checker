// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { inspectBytes, tidyBytes } from "../../src/formats/inspect-core.ts";
import { HANDLERS } from "../../src/formats/handlers.ts";
import { DEFAULT_RULES } from "../../src/common/textcheck.ts";
import { ascii, buildExifPayload, buildJpeg, concat } from "../helpers/jpeg-builder.ts";
import { buildTiff, GPS_IFD } from "../helpers/tiff-builder.ts";

test("inspectBytes：JPEG の J1・ファイル名の F1・メタデータの C1 が付き、外せる型が決まる", async () => {
  const e = concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 315, value: "架空 太郎" }, { tag: 34853, value: GPS_IFD }] })]);
  const r = await inspectBytes("部外秘_写真.jpg", buildJpeg({ exif: [e] }), HANDLERS, DEFAULT_RULES);
  expect(r.format).toBe("jpeg");
  const ids = new Set(r.findings.map((f) => f.typeId));
  expect(ids.has("J1")).toBe(true);
  expect(ids.has("F1")).toBe(true);
  expect(r.removeTypes.has("J1")).toBe(true);
});

test("inspectBytes：受け付けない形式は unsupported、2 つに当てはまれば ambiguous", async () => {
  expect((await inspectBytes("a.gif", ascii("GIF89a\0\0"), HANDLERS, DEFAULT_RULES)).error).toBe("unsupported");
  const { createPdfHandler } = await import("../../src/formats/pdf/index.ts");
  const { jpegHandler } = await import("../../src/formats/jpeg/index.ts");
  const { nodePdfEngine } = await import("../helpers/pdf-node-engine.ts");
  const j = buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] });
  const poly = new Uint8Array([...j.subarray(0, 2), 0xff, 0xfe, 0x00, 0x0a, ...ascii("%PDF-1.7"), ...j.subarray(2)]);
  const r = await inspectBytes("a.jpg", poly, [jpegHandler, createPdfHandler(async () => nodePdfEngine())], DEFAULT_RULES);
  expect(r.error).toBe("ambiguous");
});

test("tidyBytes：JPEG の J1 の印だけでも、同じ Exif の型（J2）がまとめて整い、F1 の後の数が出る", async () => {
  const e = concat([ascii("Exif\0\0"), buildTiff("II", { entries: [{ tag: 271, value: "架空社" }, { tag: 34853, value: GPS_IFD }] })]);
  const bytes = buildJpeg({ exif: [e] });
  const r = await inspectBytes("部外秘.jpg", bytes, HANDLERS, DEFAULT_RULES);
  const t = await tidyBytes({ name: "部外秘.jpg", format: r.format!, bytes, findings: r.findings, removeTypes: new Set(["J1"]), keepableTypes: r.keepableTypes, rules: DEFAULT_RULES }, true, HANDLERS);
  expect(t.removeTypes.has("J2")).toBe(true);
  expect(t.counts.find((c) => c.typeId === "J2")).toMatchObject({ after: 0 });
  expect(t.counts.find((c) => c.typeId === "F1")).toMatchObject({ before: 1, after: 1 });
});
