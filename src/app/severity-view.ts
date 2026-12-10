// SPDX-License-Identifier: AGPL-3.0-only
// 重さの印：3 つの目盛り（塗った数が重さ）と名前。色だけで伝えない（目盛りの数と字でも分かる）。
import type { Severity } from "../common/types.ts";
import { ja } from "../strings/ja.ts";
import { el } from "./view.ts";

export function sevBadge(sev: Severity): HTMLElement {
  const { level } = ja.severityScale[sev];
  const meter = el("span", { class: "sev-meter", "aria-hidden": "true" });
  for (let i = 1; i <= 3; i++) meter.append(el("i", { class: i <= level ? "on" : "" }));
  return el("span", { class: `sev sev-${sev}`, role: "img", "aria-label": ja.severityScale.aria(ja.severity[sev], level) }, meter, el("span", { "aria-hidden": "true" }, ja.severity[sev]));
}

/** 一覧の上に出す目盛りの見本（重い順に、印と短い説明を並べる） */
export function sevLegend(): HTMLElement {
  const box = el("div", { class: "sev-legend" }, el("span", { class: "sev-legend-title" }, `${ja.severityScale.title}：`));
  for (const k of ["high", "check", "info"] as const) box.append(el("span", { class: "sev-legend-item" }, sevBadge(k), el("span", { class: "small" }, ja.severityScale[k].desc)));
  return box;
}
