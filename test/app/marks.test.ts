// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { applyMarkDefaults, inspectFile, tidyFile, type FileState } from "../../src/app/app.ts";
import { buildExifPayload, buildJpeg } from "../helpers/jpeg-builder.ts";

const gps = () => buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true, orientation: 6 })] });

function fake(over: Partial<FileState>): FileState {
  return { name: "a", format: "docx", sha256: "", findings: [], notChecked: [], removeTypes: new Set(), keepableTypes: new Set(), rules: { words: [], paths: [] }, ...over } as FileState;
}

test("初めから印を外す種類は、印を外せる型だけ外す", () => {
  const s = fake({ removeTypes: new Set(["O1", "W1", "O2"]), keepableTypes: new Set(["O1", "W1"]) });
  applyMarkDefaults(s, ["O1", "O2"]);
  expect([...s.removeTypes].sort()).toEqual(["O2", "W1"]); // O2 は必ず整える型なので残す
});

test("JPEG：まとまりの型が全部選ばれていれば、まとめて外す。一部だけなら整えるほうに倒す", () => {
  const f = (typeId: string) => ({ format: "jpeg" as const, typeId, severity: "high" as const, action: "remove" as const, where: "", group: "exif" });
  const mk = () => fake({ format: "jpeg", findings: [f("J1"), f("J2")], removeTypes: new Set(["J1", "J2"]), keepableTypes: new Set(["J1", "J2"]) });
  const a = mk();
  applyMarkDefaults(a, ["J1"]);
  expect([...a.removeTypes].sort()).toEqual(["J1", "J2"]);
  const b = mk();
  applyMarkDefaults(b, ["J1", "J2"]);
  expect([...b.removeTypes]).toEqual([]);
});

test("本物の JPEG で、外した型は「印を外して残した」になる", async () => {
  const s = await inspectFile("写真.jpg", gps());
  applyMarkDefaults(s, ["J1"]);
  expect(s.removeTypes.has("J1")).toBe(false);
  const t = await tidyFile(s, true);
  expect(t.result?.counts[0]).toMatchObject({ typeId: "J1", kept: true });
});

test("整えたあとのファイルには当てない", () => {
  const s = fake({ removeTypes: new Set(["O1"]), keepableTypes: new Set(["O1"]), result: {} as FileState["result"] });
  applyMarkDefaults(s, ["O1"]);
  expect(s.removeTypes.has("O1")).toBe(true);
});
