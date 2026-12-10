// SPDX-License-Identifier: AGPL-3.0-only
// はじめての方へ：このアプリでできること・使い方（一覧の画面の上に、畳める形で出す）
import { ja } from "../strings/ja.ts";
import { el } from "./view.ts";

/** ファイルを足したあとに開いておくか。初めてファイルが並んだら畳み、そのあとは使う人の開け閉めのままにする */
export function introOpenAfterAdd(open: boolean, before: number, after: number): boolean {
  return before === 0 && after > 0 ? false : open;
}

export function renderIntro(onManual: () => void): HTMLDetailsElement {
  const t = ja.intro;
  const manual = el("button", { type: "button" }, t.manual);
  manual.addEventListener("click", onManual);
  const examples = el("ul", {}, ...t.examples.map((e) => el("li", {}, e.what, el("span", { class: "small" }, `（${e.formats.join("・")}）`))));
  const steps = el("ol", { class: "intro-steps" }, ...t.steps.map((s) => el("li", {}, el("strong", {}, s.title), el("p", {}, s.body))));
  return el("details", { class: "intro", open: "" },
    el("summary", {}, t.summary),
    el("h2", {}, t.whyTitle), el("p", {}, t.why),
    el("h2", {}, t.examplesTitle), examples,
    el("h2", {}, t.stepsTitle), steps,
    el("h2", {}, t.prepareTitle), el("ul", {}, ...t.prepare.map((p) => el("li", {}, p))),
    el("h2", {}, t.promisesTitle), el("ul", {}, ...t.promises.map((p) => el("li", {}, p))),
    el("p", {}, manual),
  );
}
