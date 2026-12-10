# 第2段 PDF（お守りPDFのエンジンをつなぐ）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** PDF を置くと、お守りPDFのエンジンで P1〜P13 を見つけ、整え、整えた PDF を検出ルールで読み直して「型ごとに前 N件 → 後 0件」を出す。PDF.js の CMap はメモリから渡し、オフラインで日本語（埋め込みのない CID の書体）の字を取り出せる。

**Architecture:** お守りPDF を `vendor/omamori`（git submodule、`18ae6cb` に固定）として取り込み、その `src/inspect/run.ts`（検査の Worker）と `src/sanitize/run.ts`（整える Worker）を手を加えずに呼ぶ。結果（`InspectSummary`）は `src/formats/pdf/adapter.ts` で共通の形（`Finding`・`TypeCount`）に変える。形式ごとの処理を `FormatHandler`（非同期）にそろえ、`app.ts` は形式を問わず同じ流れで動かす。PDF.js の部品（cmaps.mjs・画像を解く部品）は、お守りPDFと同じ置き場所（`/pdfjs/<版の印>/`）に、Vite の自前のプラグインで書き出す。

**Tech Stack:** 第1段と同じ＋ pdfjs-dist 6.4.299（Apache-2.0）・pdf-lib 1.17.1（MIT）（お守りPDFと同じ版）。

**Spec:** `docs/superpowers/specs/2026-12-05-keshiwasure-checker-design.md`（§3・§4.3・§5.1・§6）

## Global Constraints

- 第1段の Global Constraints はすべてそのまま（AGPL-3.0-only、`fetch` は `src/common/api.ts` だけ、元のファイルを書き換えない、文言は `src/strings/ja.ts`、テスト用ファイルは架空の合成のみ、日本語のコミット）。
- `vendor/omamori` の中身は書き換えない。手を入れる必要が出たら `patches/` に差分を置き、理由を ledger と `patches/README.md` に書く。
- 「お守りPDF」の名前とロゴを画面・配る物に出さない。出どころは `docs/licenses.md` とライセンスのページにだけ書く（「PDF の検査は、お守りPDF（AGPL-3.0-only）のコードを使っています」）。
- PDF は URL からは読まない（バイト列だけ）。PDF.js には `isEvalSupported: false`・`useWorkerFetch: false`、CMap はメモリから渡す。ファイルを置いたあとの外への要求は 0 件。
- 外せる（印を外して残せる）PDF の型は、お守りPDFの `KEEPABLE_PATTERNS`（P8・P9・P10・P11・P12）だけ。ほかの型は必ず整え、画面に「この種類は必ず整えます」と出す。P13（個人情報らしい字）は確認だけ（`action: "review"`）で、整えても数は 0 にしない。
- 作業ブランチは `feature/m2-pdf`。

## Review Focus

1. **パスワードの要る PDF・壊れた PDF** → 検査も整えるも止まらず、お守りPDFの文（`refused` の `message`）を出し、保存させない。→ Task 4 のテスト `pdfHandler: パスワードの要る PDF は error`。
2. **検査の Worker が時間切れ・止まった** → 「調べ終わりませんでした」と出し、「見つかりませんでした」とは出さない（件数 0 として扱わない）。→ Task 3 のテスト `summaryToFindings: status error のルールは notChecked に入る`。
3. **一部のルールが `status: "error"` やページを省いた（`notices` の `skipped_pages`）** → その型は「調べられませんでした」と出し、「0 件」と言わない。→ Task 3 の同じテストと `summaryToFindings: skipped_pages を notChecked に入れる`。
4. **整えたあとの読み直しで P13 が残る** → P13 は確認だけなので「残っています（保存しないで）」にしない。→ Task 3 のテスト `countsBeforeAfter: P13 は review で ok の判定に入らない`。
5. **JPEG と PDF を混ぜて複数置く** → それぞれの形式の処理で動き、片方の失敗がもう片方を止めない。→ Task 4 のテスト `inspectFile: PDF と JPEG を続けて調べられる`。

---

### Task 1: お守りPDFを取り込み、ビルドに PDF.js の部品を入れる

**Files:**
- Create: `vendor/omamori`（submodule）、`patches/README.md`、`docs/licenses.md`
- Modify: `package.json`（依存）、`vite.config.ts`、`tsconfig.json`、`.gitattributes`
- Create: `tools/vite-pdfjs-parts.ts`
- Test: `test/build/pdfjs-parts.test.ts`

**Interfaces:**
- Produces: ビルドした `dist/pdfjs/<10字の印>/cmaps.mjs`（`export default { "<名前>.bcmap": "<base64>", … }`）と `dist/pdfjs/<印>/wasm/{jbig2,openjpeg}_nowasm_fallback.js`。`__PDFJS_PARTS_HASH__` を define する（お守りPDFの `src/render/pdfjs-parts.ts` が読む）。
  ```ts
  // tools/vite-pdfjs-parts.ts
  export function pdfjsPartsPlugin(pdfjsDistDir: string): { plugin: import("vite").Plugin; hash: string };
  export function cmapBundleSource(pdfjsDistDir: string): string;
  ```

- [x] **Step 1: ブランチを作り、submodule を足す** — `git submodule add https://github.com/kazunari-kamide/pdf-prepublish-check vendor/omamori && git -C vendor/omamori checkout 18ae6cb`
- [x] **Step 2: 依存を足す** — `npm install -D --save-exact pdfjs-dist@6.4.299 pdf-lib@1.17.1`（ライセンスを `npm view` で確かめ、`docs/licenses.md` に版・ライセンス・用途・出典を書く。お守りPDF・Adobe の CMap（BSD-3-Clause）・JBIG2/OpenJPEG の部品も書く）
- [x] **Step 3: 失敗するテストを書く**
  - `cmapBundleSource: bcmap をすべて base64 で入れる` — `node_modules/pdfjs-dist/cmaps/*.bcmap` の数と、出力を `data:` で import した default の鍵の数が同じ。`UniJIS-UCS2-H.bcmap` の値を base64 で解くと元のファイルと同じバイト列
  - `pdfjsPartsPlugin: hash は 10 字の 16 進` 
  - `build: dist に cmaps.mjs と画像を解く部品がある`（`npm run build` を先に流しておき、`dist/pdfjs/*/cmaps.mjs` と `wasm/jbig2_nowasm_fallback.js` があり、後者が pdfjs-dist のものと SHA-256 で同じ）
- [x] **Step 4: 失敗を確かめる**
- [x] **Step 5: `tools/vite-pdfjs-parts.ts` を書く** — お守りPDFの `vite.config.ts` の `pdfjsParts`（同じ AGPL-3.0-only）と同じ置き場所・同じ中身にする。写すファイルは `vendor/omamori/src/render/pdfjs-parts.ts` の `PDFJS_PARTS`・`isBundledCmap` を import して決める（同じ決まりを二重に持たない）。`vite.config.ts` で `plugins` に足し、`define` に `__PDFJS_PARTS_HASH__` を足す。`tsconfig.json` は vendor のファイルを型の確かめから外し（`exclude: ["vendor/omamori/**/*.test.ts", …]`）、vendor が使う `?url` の型のために `vite/client` を入れる
- [x] **Step 6: テストが通り、`npm run build` が通る**
- [x] **Step 7: コミット** — `お守りPDF を submodule で取り込み、PDF.js の部品（CMap・画像を解く部品）をビルドに入れる`

### Task 2: 埋め込みのない日本語の書体の PDF を作り、PDF.js で字を取り出す

**Files:**
- Create: `tools/fixtures/make-cid-pdf.ts`、`test/fixtures/pdf/cid-nonembedded.pdf`
- Create: `src/formats/pdf/text.ts`
- Test: `test/formats/pdf/text.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/formats/pdf/text.ts（第4段の禁止語・パスの検査が使う）
  export type CmapSource = (name: string) => Promise<Uint8Array | undefined>;
  export async function extractPdfText(bytes: Uint8Array, cmaps: CmapSource): Promise<string[]>; // ページごとの字
  export function memoryCmapSource(bundle: Record<string, string>): CmapSource; // cmaps.mjs の default から
  ```

- [x] **Step 1: `make-cid-pdf.ts` を書く** — pdf-lib の低い層で、Type0 の書体（`/Encoding /UniJIS-UCS2-H`、子の CIDFontType0 は `/CIDSystemInfo` が Adobe-Japan1、`/FontDescriptor` に書体のファイルを入れない）を作り、架空の文「庁内限り　架空市総務課」を描いた 1 ページの PDF を書く（UCS-2 の 2 バイトずつで字を書く）
- [x] **Step 2: 失敗するテストを書く**
  - `extractPdfText: 埋め込みのない CID の書体の字を CMap で読む` — `extractPdfText(fixture, memoryCmapSource(bundle))` の 1 ページ目に「庁内限り」を含む（`bundle` は Task 1 の `cmapBundleSource` を評価したもの）
  - `extractPdfText: CMap が無いと読めない` — `cmaps` が常に `undefined` を返すとき「庁内限り」を含まない（CMap が効いていることの裏付け）
- [x] **Step 3: 失敗を確かめる**
- [x] **Step 4: `text.ts` を書く** — `pdfjs-dist` の `getDocument({ data, isEvalSupported: false, useWorkerFetch: false, CMapReaderFactory })`。CMap はお守りPDFの `src/render/pdf-view.ts` と同じく、名前でメモリから返す形（`{ cMapData, isCompressed: true }` か、pdfjs-dist 6.4 の `BinaryDataFactory` の形。どちらかは pdfjs-dist 6.4.299 の型定義で確かめる）。Node のテストでは `pdfjs-dist/legacy/build/pdf.mjs` を使う
- [x] **Step 5: テストが通る**
- [x] **Step 6: コミット** — `埋め込みのない日本語の書体の PDF を合成し、PDF.js でメモリの CMap から字を取り出す`

### Task 3: お守りPDFの結果を共通の形に変える

**Files:**
- Create: `src/formats/pdf/adapter.ts`
- Modify: `src/common/types.ts`（`Format` に `"pdf"`、`Finding` に `title?`・`why?`、`FileReport` を足す）
- Test: `test/formats/pdf/adapter.test.ts`

**Interfaces:**
- Consumes: `InspectSummary`・`Item`・`RuleResult`（`vendor/omamori/src/inspect/report.ts`）
- Produces:
  ```ts
  // src/common/types.ts に足す
  export type Format = "jpeg" | "pdf";
  // Finding に足す：title?: string; why?: string;（お守りPDFの決まった文。中身ではない）
  /** 調べられなかった型（ルールの失敗・ページを省いた・時間切れ）。「0 件」と言わないために使う */
  export type NotChecked = { typeId: string; reason: string };
  // src/formats/pdf/adapter.ts
  export const PDF_KEEPABLE: ReadonlySet<string>; // P8〜P12（vendor の KEEPABLE_PATTERNS から作る）
  export function summaryToFindings(s: InspectSummary): { findings: Finding[]; notChecked: NotChecked[] };
  export function countsBeforeAfter(before: Finding[], after: Finding[], removeTypes: Set<string>): TypeCount[];
  ```
  - 重さ：`high`→`high`、`medium`→`check`、`low`→`info`。`confidence: "check"` は `check`。
  - action：P13 は `review`、ほかは `remove`。`where` は `page` があれば「n ページ」、無ければ「文書全体」。`preview` は入れない（`content` を頼まない）。

- [x] **Step 1: 失敗するテストを書く**（`InspectSummary` は手で組んだ小さな値を使う）
  - `summaryToFindings: Item を Finding に変える` — P6・high・page 2 → `{ format: "pdf", typeId: "P6", severity: "high", action: "remove", where: "2 ページ" }`
  - `summaryToFindings: P13 は review`
  - `summaryToFindings: status error のルールは notChecked に入る`
  - `summaryToFindings: skipped_pages を notChecked に入れる`（`notices` に `skipped_pages`・pages [3]）
  - `countsBeforeAfter: 前 2・後 0 で kept false`
  - `countsBeforeAfter: P13 は review で ok の判定に入らない` — `action: "review"` で返り、`judgeOk(new Set(["P6"]), counts)` が true
  - `countsBeforeAfter: 印を外した P9 は kept true`
  - `実物の流れ：subtle-sample.pdf を inspectAll → sanitizePdf → inspectAll(after) で、P13 以外の remove の型が 0`（vendor の `inspectAll`・`sanitizePdf` を Node で直接呼ぶ。`demo/subtle-sample/subtle-sample.pdf` は架空の合成）
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: 書く**
- [x] **Step 4: テストが通る**
- [x] **Step 5: コミット** — `お守りPDF の検査結果を、共通の結果の形（型ごとの前→後・調べられなかった型）に変える`

### Task 4: 形式ごとの処理を非同期の FormatHandler にそろえ、PDF をつなぐ

**Files:**
- Create: `src/formats/handler.ts`、`src/formats/pdf/index.ts`
- Modify: `src/formats/jpeg/index.ts`、`src/app/app.ts`、`src/app/view.ts`、`src/main.ts`、`src/strings/ja.ts`
- Test: `test/app/flow.test.ts`（足す）、`test/formats/pdf/handler.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/formats/handler.ts
  export type Inspected = { findings: Finding[]; notChecked: NotChecked[] };
  export type Tidied = { bytes: Uint8Array; counts: TypeCount[]; notChecked: NotChecked[] };
  export interface FormatHandler {
    format: Format;
    accepts(name: string, head: Uint8Array): boolean;
    /** 外せる型（印を外して残せる型）。ほかの remove の型は必ず整える */
    keepable(typeId: string): boolean;
    inspect(bytes: Uint8Array): Promise<Inspected>;            // 読めないときは HandlerError
    tidy(bytes: Uint8Array, removeTypes: Set<string>, opts: { keepOrientation: boolean }): Promise<Tidied>;
  }
  export class HandlerError extends Error { constructor(public code: "unreadable" | "encrypted" | "timeout", public userMessage?: string) }
  export const HANDLERS: FormatHandler[]; // [jpegHandler, pdfHandler]
  // app.ts の FileState に notChecked: NotChecked[] と format を足す。FileError に "encrypted" | "timeout" を足す
  ```
  - PDF の inspect は `vendor/omamori/src/inspect/run.ts` の `inspectInWorker`、tidy は `vendor/omamori/src/sanitize/run.ts` の整える関数（`keep` に外した P8〜P12 を渡す）を呼び、そのあと `inspectInWorker(…, after = true)` で読み直す。**ファイルごとに Worker を作り直す**（vendor の `resetInspectWorker` などを、新しいファイルを調べる前に呼ぶ）。
  - Vitest（Node）では Worker が無いので、`pdfHandler` は `createPdfHandler(engine)` で作り、テストでは vendor の `inspectAll`・`sanitizePdf` を直接呼ぶ engine を渡す。画面では Worker の engine を渡す。

- [x] **Step 1: 失敗するテストを書く**
  - `pdfHandler: subtle-sample で見つけ、整えると remove の型が 0`（Node の engine）
  - `pdfHandler: パスワードの要る PDF は error` — vendor の `fixtures` か `pdf-lib` では暗号化を作れないため、vendor のテスト用の暗号化 PDF（`fixtures/` か `tests/` にあるもの）を探して使う。無ければ、sanitize が `encrypted` を返す最小のバイト列（`/Encrypt` を持つ trailer）を手で組む → `HandlerError("encrypted")`
  - `inspectFile: PDF と JPEG を続けて調べられる`
  - `tidyFile: PDF で P8 の印を外すと kept`（P8 を含む合成 PDF。vendor の fixtures から選ぶ）
  - 第1段の JPEG のテストは、非同期の FormatHandler に変えても全部通る
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: 書く** — 画面：形式の受け付けを `.pdf` にも広げる（`accept` と案内の文）。型ごとの一覧で、`keepable` でない remove の型は印の代わりに「必ず整えます」を出す。`notChecked` があれば「次の種類は調べられませんでした：…」を結果の上に出し、そのファイルには「見つかりませんでした」を出さない。PDF の型の名前・理由は `Finding.title`・`why`（お守りPDFの決まった文）を使う。
- [x] **Step 4: テストが通る（第1段のものも含めて全部）**
- [x] **Step 5: コミット** — `形式ごとの処理を非同期にそろえ、PDF（お守りPDF のエンジン）をつなぐ`

### Task 5: ブラウザと VM の Edge で通す

**Files:**
- Modify: `test/vm/e2e-edge.ps1`（PDF も入れられるように `-Expect` を足す）、`tools/fixtures/write-sample-jpegs.ts` → `write-samples.ts`（PDF の見本も書く）
- Modify: `CHANGELOG.md`（0.2.0）、`docs/manual.md`、`README.md`、`package.json`（version 0.2.0）

- [x] **Step 1: Brave で確かめる** — ビルドした版（`vite preview`）で、`subtle-sample.pdf` と `cid-nonembedded.pdf` を置き、見つける → 整える → 型ごとの前→後を見る。ファイルを置く前に部品を読み終え、置いたあとの要求が 0 件であることを見る（部品を読み終える前に置いたときは、お守りPDFと同じく待ってから始まる）。
- [x] **Step 2: VM の Edge で通す** — `e2e-edge.ps1 -Sample subtle-sample.pdf -Expect '<P6 の名前>.*0'` で PASS。コンソールに CSP の違反が無いこと（`Runtime.evaluate` で `window.__cspViolations`。`securitypolicyviolation` を数える小さな仕掛けを `main.ts` に入れ、数だけを持つ）。
- [x] **Step 3: 公開前の確かめ**（第1段と同じ grep。`vendor/` は submodule なので対象外）
- [x] **Step 4: コミット・push・PR・マージ** — `PDF をブラウザと Edge で通す：見本・通しの確かめ・説明書・更新履歴（0.2.0）`

> 2026-12-06 に整理：チェックの欄は、マージ済みの PR #5（Brave で見本の PDF が 0 件まで、VM の Edge 158 で PDF・JPEG が E2E PASS・CSP 違反 0） の記録をもとに付けた（28 件）。
