// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { detectJpeg } from "../../../src/formats/jpeg/detect.ts";
import { buildExifPayload, buildJpeg } from "../../helpers/jpeg-builder.ts";

const j1 = (b: Uint8Array) => detectJpeg(b).filter((f) => f.typeId === "J1");

test("detectJpeg: GPS 入りで J1 が1件", () => {
  const f = j1(buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] }));
  expect(f).toHaveLength(1);
  expect(f[0]).toMatchObject({ format: "jpeg", typeId: "J1", severity: "high", action: "remove" });
});

test("detectJpeg: GPS なしで0件", () => {
  expect(j1(buildJpeg({ exif: [buildExifPayload({ endian: "II" })] }))).toHaveLength(0);
});

test("detectJpeg: 2つ目の Exif の GPS も数える", () => {
  const f = j1(buildJpeg({ exif: [buildExifPayload({ endian: "II" }), buildExifPayload({ endian: "MM", gps: true })] }));
  expect(f).toHaveLength(1);
  expect(f[0].where).toContain("2");
});
