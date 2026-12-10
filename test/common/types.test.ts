// SPDX-License-Identifier: AGPL-3.0-only
import { expect, test } from "vitest";
import { countByType, type Finding } from "../../src/common/types.ts";

test("countByType: 型ごとに数える", () => {
  const f = (typeId: string): Finding => ({ format: "jpeg", typeId, severity: "high", action: "remove", where: "x" });
  expect([...countByType([f("J1"), f("J1"), f("J3")])]).toEqual([["J1", 2], ["J3", 1]]);
});
