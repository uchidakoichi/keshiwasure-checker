// SPDX-License-Identifier: AGPL-3.0-only
import { readFileSync } from "node:fs";
import path from "node:path";
import { expect, test } from "vitest";
import { HandlerError } from "../../../src/formats/handler.ts";
import { createPdfHandler } from "../../../src/formats/pdf/index.ts";
import type { PdfEngine } from "../../../src/formats/pdf/engine.ts";
import { nodePdfEngine } from "../../helpers/pdf-node-engine.ts";

const V = path.resolve(import.meta.dirname, "../../../vendor/omamori");
const read = (rel: string) => new Uint8Array(readFileSync(path.join(V, rel)));
const SUBTLE = "demo/subtle-sample/subtle-sample.pdf";

test("pdfHandler: 中身の頭（%PDF-）で見分ける", () => {
  const h = createPdfHandler(async () => nodePdfEngine());
  expect(h.accepts("a.pdf", new TextEncoder().encode("%PDF-1.7"))).toBe(true);
  expect(h.accepts("a.pdf", new Uint8Array([0xff, 0xd8, 0xff]))).toBe(false);
});

test("pdfHandler: subtle-sample で見つけ、整えると remove の型が 0", async () => {
  const h = createPdfHandler(async () => nodePdfEngine());
  const bytes = read(SUBTLE);
  const ins = await h.inspect(bytes);
  const remove = new Set(ins.findings.filter((f) => f.action === "remove").map((f) => f.typeId));
  expect(remove.has("p6-text")).toBe(true);
  const t = await h.tidy(bytes, remove, { keepOrientation: true });
  expect(t.counts.filter((c) => c.action === "remove" && c.after > 0)).toEqual([]);
  expect(t.counts.find((c) => c.typeId === "p6-text")).toMatchObject({ before: 1, after: 0 });
}, 120_000);

test("pdfHandler: パスワードの要る PDF は error", async () => {
  const h = createPdfHandler(async () => nodePdfEngine());
  const err = await h.inspect(read("fixtures/p5/p5-25-encrypted-user-password.pdf")).catch((e) => e);
  expect(err).toBeInstanceOf(HandlerError);
  expect((err as HandlerError).userMessage).toContain("パスワード");
}, 120_000);

test("pdfHandler: 整える処理が断ったら HandlerError（保存させない）", async () => {
  const refuse: PdfEngine = { startFile() {}, inspect: nodePdfEngine().inspect, sanitize: async () => ({ kind: "refused", message: "整えられません。" }) };
  const h = createPdfHandler(async () => refuse);
  const err = await h.tidy(read(SUBTLE), new Set(["p6-text"]), { keepOrientation: true }).catch((e) => e);
  expect(err).toBeInstanceOf(HandlerError);
  expect((err as HandlerError).userMessage).toBe("整えられません。");
}, 120_000);

test("pdfHandler: 時間切れは timeout", async () => {
  const slow: PdfEngine = { startFile() {}, inspect: async () => ({ kind: "timeout" }), sanitize: async () => ({ kind: "timeout" }) };
  const err = await createPdfHandler(async () => slow).inspect(read(SUBTLE)).catch((e) => e);
  expect((err as HandlerError).code).toBe("timeout");
});

test("pdfHandler: P8〜P12 の型だけ外せる", () => {
  const h = createPdfHandler(async () => nodePdfEngine());
  expect(h.keepable({ format: "pdf", typeId: "p9-attach", group: "P9", severity: "high", action: "remove", where: "" })).toBe(true);
  expect(h.keepable({ format: "pdf", typeId: "p6-text", group: "P6", severity: "high", action: "remove", where: "" })).toBe(false);
});
