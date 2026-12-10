// SPDX-License-Identifier: AGPL-3.0-only
import "./app/style.css";
import { loadSettings, logEvent, ping, saveSettings, shutdown } from "./common/api.ts";
import { DEFAULT_RULES, type TextRules } from "./common/textcheck.ts";
import { FONT_SCALES, MARKABLE_TYPES, listToLines, linesToList, recordPrefsFromSettings, rulesFromSettings, settingsWithMeta, uiPrefsFromSettings, withRules, withUiPrefs, type FontScale, type UiPrefs } from "./app/settings.ts";
import { applyMarkDefaults, inspectFile, outputName, type FileState } from "./app/app.ts";
import { el, renderFile } from "./app/view.ts";
import { saveAll, savable, tidyAll, type DirLike } from "./app/batch.ts";
import { renderBatch, type BatchReport } from "./app/batch-view.ts";
import { allRecordRows, recordFileName, toCsv, type RecordMeta } from "./app/record.ts";
import { renderRecord } from "./app/record-view.ts";
import { saveFile } from "./app/save.ts";
import { renderAbout, type EnvFacts } from "./app/about-view.ts";
import { introOpenAfterAdd, renderIntro } from "./app/intro-view.ts";
import { ja } from "./strings/ja.ts";
import { APP_VERSION } from "./version.ts";

const files: FileState[] = [];
/** 禁止語とパスの形（設定から読む。読めなければ初期値） */
let rules: TextRules = DEFAULT_RULES;
let settings: unknown = null;
/** 設定を読めたか（読めなかった設定は、書いて消さないために「書けるか」を調べない） */
let settingsLoaded = false;
let ui: UiPrefs = uiPrefsFromSettings(null);
/** PDF の部品を読み込めたか（undefined＝読み込み中） */
let pdfParts: boolean | undefined;
const root = document.getElementById("app")!;
const list = el("div", { class: "files" });
const errorBox = el("p", { class: "msg msg-error", role: "alert", hidden: "" });

const busy = el("p", { class: "small", role: "status", "aria-live": "polite" });
const batchBox = el("div", {});
const mainView = el("div", {});
const recordView = el("div", { hidden: "" });
const aboutView = el("div", { hidden: "" });
/** まとめて整える・保存している間は、まとめてのボタンを押せなくする */
let batchBusy = false;
let batchReport: BatchReport | undefined;

function render() {
  list.replaceChildren(...files.map((s) => renderFile(s, render)));
  batchBox.replaceChildren(...(files.length ? [renderBatch(files, batchBusy, batchReport, { onTidyAll: () => void tidyAllFiles(), onSaveAll: () => void saveAllFiles(), onRecord: openRecord })] : []));
}

async function tidyAllFiles() {
  batchBusy = true;
  batchReport = undefined;
  render();
  try {
    await tidyAll(files, (n, total) => { busy.textContent = ja.batch.tidying(n, total); render(); }, (e) => showUnexpected("tidyAll", e));
  } finally {
    batchBusy = false;
    busy.textContent = "";
    render();
  }
}

type DirPicker = (o: { mode: "readwrite"; id?: string }) => Promise<DirLike>;

async function saveAllFiles() {
  const picker = (window as unknown as { showDirectoryPicker?: DirPicker }).showDirectoryPicker;
  batchBusy = true;
  batchReport = undefined;
  render();
  try {
    if (!picker) {
      // フォルダを選べないときは、1 件ずつダウンロードする（設計 §6）
      const targets = files.filter(savable);
      for (const s of targets) {
        const saved = await saveFile(s.saveName?.trim() || outputName(s.name), s.result!.blob ?? s.result!.bytes!);
        if (saved) { s.savedAt = Date.now(); s.savedAs = saved; }
      }
      batchReport = { message: ja.batch.downloadNote };
      return;
    }
    let dir: DirLike;
    try {
      dir = await picker({ mode: "readwrite", id: "kwc-save" });
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return; // 取り消した
      batchReport = { message: ja.batch.pickFailed, error: true };
      void logEvent("warn", `pickDir: ${e instanceof Error ? e.name : typeof e}`);
      return;
    }
    batchReport = { outcomes: await saveAll(files, dir, (n, total) => { busy.textContent = ja.batch.saving(n, total); }) };
  } catch (e) {
    showUnexpected("saveAll", e);
  } finally {
    batchBusy = false;
    busy.textContent = "";
    render();
  }
}

/** 所属・確認者・公開先を次の回のために覚える（禁止語とパスの形も一緒に書く。読めなかった設定で消さないため） */
async function rememberMeta(meta: RecordMeta): Promise<boolean> {
  const next = settingsWithMeta(settings, settingsLoaded, rules, meta);
  if (!next) return false; // 読めなかった設定は書かない（記録の保存と印刷は続ける）
  settings = next;
  return saveSettings(settings as Record<string, unknown>);
}

function openRecord() {
  recordView.replaceChildren(renderRecord(files, recordPrefsFromSettings(settings), APP_VERSION, {
    onBack: () => { recordView.hidden = true; mainView.hidden = false; render(); },
    onSaveCsv: async (meta, now) => {
      const remembered = await rememberMeta(meta);
      const saved = await saveFile(recordFileName(now), toCsv(allRecordRows(files, meta, APP_VERSION, now)));
      return [saved ? ja.record.csvSaved : "", remembered ? "" : ja.record.metaNotSaved].filter(Boolean).join(" ");
    },
    onPrint: async (meta) => {
      const remembered = await rememberMeta(meta);
      window.print();
      return remembered ? "" : ja.record.metaNotSaved;
    },
  }));
  mainView.hidden = true;
  recordView.hidden = false;
  window.scrollTo(0, 0);
}

async function addFiles(fl: FileList | null) {
  if (!fl) return;
  const all = Array.from(fl);
  const before = files.length;
  try {
    for (const [i, f] of all.entries()) {
      busy.textContent = ja.drop.busy(i + 1, all.length);
      // 1 つのファイルの失敗で、ほかのファイルを止めない
      try {
        // File をそのまま渡す（動画は全体を読まずに調べる）
        const st = await inspectFile(f.name, f, undefined, rules);
        applyMarkDefaults(st, ui.unchecked);
        files.push(st);
      } catch (e) {
        showUnexpected("inspect", e);
      }
      render();
    }
  } finally {
    busy.textContent = "";
    intro.open = introOpenAfterAdd(intro.open, before, files.length);
  }
}

function showUnexpected(where: string, e: unknown) {
  errorBox.textContent = ja.errors.unexpected;
  errorBox.hidden = false;
  void logEvent("error", `${where}: ${e instanceof Error ? e.name : typeof e}`);
}
// CSP に止められた読み込みの数だけを持つ（中身は持たない。VM の通しの確かめが読む）
(window as unknown as { __cspViolations: number }).__cspViolations = 0;
document.addEventListener("securitypolicyviolation", () => { (window as unknown as { __cspViolations: number }).__cspViolations++; });
window.addEventListener("error", (ev) => showUnexpected("window", ev.error));
window.addEventListener("unhandledrejection", (ev) => showUnexpected("promise", ev.reason));

const input = el("input", { type: "file", multiple: "", accept: ".jpg,.jpeg,image/jpeg,.png,image/png,.tif,.tiff,image/tiff,.pdf,application/pdf,.csv,text/csv,.txt,text/plain,.docx,.docm,.xlsx,.xlsm,.pptx,.pptm,.zip,application/zip,.mp4,.m4v,video/mp4,.mov,video/quicktime", id: "pick", class: "visually-hidden" });
input.addEventListener("change", () => void addFiles(input.files).finally(() => { input.value = ""; }));
const drop = el("div", { class: "drop" },
  el("p", {}, ja.drop.label, el("label", { for: "pick", class: "button" }, ja.drop.pick)),
  el("p", { class: "small" }, ja.drop.supported), input);
drop.addEventListener("dragover", (e) => { e.preventDefault(); drop.classList.add("over"); });
drop.addEventListener("dragleave", () => drop.classList.remove("over"));
drop.addEventListener("drop", (e) => { e.preventDefault(); drop.classList.remove("over"); void addFiles(e.dataTransfer?.files ?? null); });

// 禁止語とパスの形の設定（1 行に 1 つ。保存すると、次に置いたファイルから使う）
const words = el("textarea", { rows: "6", id: "set-words" });
const paths = el("textarea", { rows: "4", id: "set-paths" });
const setMsg = el("p", { class: "small", role: "status", "aria-live": "polite" });
const setSave = el("button", { type: "button" }, ja.settings.save);
const setReset = el("button", { type: "button" }, ja.settings.reset);
// 文字の大きさ（選ぶとすぐ変わる。保存すると次の起動でも使う）
const fontRadios = FONT_SCALES.map((f) => {
  const r = el("input", { type: "radio", name: "set-font", value: f, id: `set-font-${f}` });
  r.addEventListener("change", () => { if (r.checked) applyFont(f); });
  return r;
});
function applyFont(f: FontScale) {
  for (const x of FONT_SCALES) document.documentElement.classList.toggle(`font-${x}`, x === f);
}
// 初めから印を外す種類
const markBoxes = MARKABLE_TYPES.map((id) => el("input", { type: "checkbox", value: id, id: `set-mark-${id}` }));
const formUi = (): UiPrefs => ({ fontScale: (fontRadios.find((r) => r.checked)?.value as FontScale) ?? "normal", unchecked: markBoxes.filter((b) => b.checked).map((b) => b.value) });
const fillForm = () => {
  words.value = listToLines(rules.words); paths.value = listToLines(rules.paths);
  for (const r of fontRadios) r.checked = r.value === ui.fontScale;
  for (const b of markBoxes) b.checked = ui.unchecked.includes(b.value);
  applyFont(ui.fontScale);
};
setSave.addEventListener("click", async () => {
  rules = { words: linesToList(words.value), paths: linesToList(paths.value) };
  ui = formUi();
  settings = withUiPrefs(withRules(settings, rules), ui);
  fillForm();
  setMsg.textContent = (await saveSettings(settings as Record<string, unknown>)) ? ja.settings.saved : ja.settings.notSaved;
});
setReset.addEventListener("click", () => {
  words.value = listToLines(DEFAULT_RULES.words); paths.value = listToLines(DEFAULT_RULES.paths);
  for (const r of fontRadios) r.checked = r.value === "normal";
  for (const b of markBoxes) b.checked = false;
  applyFont("normal");
  setMsg.textContent = ja.settings.resetNote;
});
const settingsBox = el("details", { class: "settings" },
  el("summary", {}, ja.settings.title),
  el("p", { class: "small" }, ja.settings.lead),
  el("p", {}, el("label", { for: "set-words" }, ja.settings.words)), words,
  el("p", {}, el("label", { for: "set-paths" }, ja.settings.paths)), el("p", { class: "small" }, ja.settings.pathsNote), paths,
  el("fieldset", {}, el("legend", {}, ja.settings.fontTitle),
    ...fontRadios.map((r) => el("label", { for: r.id, class: "inline" }, r, " ", ja.settings.font[r.value as FontScale]))),
  el("fieldset", {}, el("legend", {}, ja.settings.marksTitle), el("p", { class: "small" }, ja.settings.marksLead),
    el("div", { class: "marks" }, ...markBoxes.map((b) => el("label", { for: b.id }, b, " ", `${b.value} ${ja.types[b.value]?.name ?? ""}`)))),
  el("p", {}, setSave, " ", setReset), setMsg);
fillForm();
void loadSettings().then((s) => {
  settings = s; settingsLoaded = s !== null; rules = rulesFromSettings(s); ui = uiPrefsFromSettings(s); fillForm();
}).catch((e) => showUnexpected("settings", e));

// 終了（設計 §9）：整えて保存していないファイルがあれば確かめてから、起動役を止める
const unsavedCount = () => files.filter((s) => s.result?.ok && !s.savedAt).length;
const exitBox = el("div", { class: "msg msg-warn exit-confirm", role: "alert", hidden: "" });
async function doExit() {
  window.removeEventListener("beforeunload", onBeforeUnload);
  const ok = await shutdown();
  root.replaceChildren(el("p", { class: ok ? "msg" : "msg msg-error", role: "status" }, ok ? ja.exit.done : ja.exit.failed));
}
const exitBtn = el("button", { type: "button" }, ja.exit.button);
exitBtn.addEventListener("click", () => {
  const n = unsavedCount();
  if (n === 0) { void doExit(); return; }
  const yes = el("button", { type: "button", class: "danger" }, ja.exit.confirm);
  const no = el("button", { type: "button" }, ja.exit.cancel);
  yes.addEventListener("click", () => void doExit());
  no.addEventListener("click", () => { exitBox.hidden = true; exitBtn.focus(); });
  exitBox.replaceChildren(el("p", {}, `！ ${ja.exit.unsaved(n)}`), el("p", {}, yes, " ", no));
  exitBox.hidden = false;
  no.focus();
});
// タブを閉じるときも、整えて保存していないファイルがあればブラウザに確かめさせる
function onBeforeUnload(e: BeforeUnloadEvent) {
  if (unsavedCount() > 0) e.preventDefault();
}
window.addEventListener("beforeunload", onBeforeUnload);

// このアプリについて（環境チェック・説明書・更新履歴・ライセンス）
async function envFacts(): Promise<EnvFacts> {
  const server = await ping();
  return {
    appVersion: APP_VERSION,
    serverVersion: server?.app === "KeshiwasureChecker" ? server.version : null,
    userAgent: navigator.userAgent,
    // 読めた設定をそのまま書き戻して、書けるかを調べる（読めなかった設定は、書くと消えるので調べない）
    settingsWritable: settingsLoaded ? await saveSettings(settings as Record<string, unknown>) : undefined,
    pdfParts,
    folderPicker: "showDirectoryPicker" in window,
    savePicker: "showSaveFilePicker" in window,
  };
}
const aboutBtn = el("button", { type: "button" }, ja.about.button);
const openAbout = (openManual: boolean) => {
  aboutView.replaceChildren(renderAbout(envFacts(), () => { aboutView.hidden = true; mainView.hidden = false; aboutBtn.focus(); }, openManual));
  mainView.hidden = true;
  aboutView.hidden = false;
  const manual = openManual ? aboutView.querySelector("details.doc[open]") : null;
  if (manual) manual.scrollIntoView(); else window.scrollTo(0, 0);
};
aboutBtn.addEventListener("click", () => openAbout(false));

// 「くわしい説明書を開く」は、説明書を開いた所へ直に行く（「このアプリについて」と同じ所に出さない）
const intro = renderIntro(() => openAbout(true));
document.title = ja.appName;
mainView.append(
  el("header", {}, el("h1", {}, ja.appName), el("p", {}, ja.lead), el("p", { class: "header-buttons" }, aboutBtn, " ", exitBtn), exitBox),
  el("aside", { class: "notice" }, el("p", {}, ja.notice.scope), el("p", {}, ja.notice.pictureContent)),
  intro, drop, settingsBox, batchBox, busy, list,
  el("footer", {}, ja.footer(APP_VERSION)),
);
root.append(errorBox, mainView, recordView, aboutView);

// PDF を置く前に、PDF の Worker と部品を読み込んでおく（置いたあとに部品を読みに行かないため）
void import("./formats/pdf/worker-engine.ts").then((m) => m.warmPdfWorkers()).then((r) => { pdfParts = r.every(Boolean); }).catch((e) => { pdfParts = false; showUnexpected("warm", e); });
