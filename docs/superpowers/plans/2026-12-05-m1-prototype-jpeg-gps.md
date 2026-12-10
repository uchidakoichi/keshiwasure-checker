# 第1段 試作（起動役＋画面の骨組み＋JPEG の位置情報）実装計画

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [x]`) syntax for tracking.

**Goal:** JPEG の位置情報（型 J1）1つで「見つける → 整える → 別の読み方で読み直す（前 N件 → 後 0件）」が、庁内PCと同じ形（`.bat` → 手元サーバー → Edge）で通る試作を作る。

**Architecture:** Vite＋TypeScript の静的なページを `dist/` に作り、PowerShell 5.1 の HttpListener（`localhost` のみ）が配る。ファイルの処理はすべてブラウザの中。形式ごとの処理は `src/formats/<形式>/` に置き、共通の結果の形（`Finding`）で画面とつなぐ。読み直しは、整える処理とは別に書いたバイト列の走査（`scan.ts`）で行う。

**Tech Stack:** TypeScript 7.0.2・Vite 8.3.5・Vitest 5.0.5（お守りPDFと同じ版にそろえる）、Node 22.23.5（開発のみ）、Windows PowerShell 5.1、Python 3＋Pillow（テスト用の画像の合成のみ）。

**Spec:** `docs/superpowers/specs/2026-12-05-keshiwasure-checker-design.md`（§4.2・§4.3・§4.4・§5.3・§6・§9・§10 の 1）

## Global Constraints

- ライセンスは AGPL-3.0-only。`package.json` の `license` も同じ。各ソースの先頭に `// SPDX-License-Identifier: AGPL-3.0-only`（`.ps1`・`.bat` は `#`・`REM`）。
- ファイルの中身・ファイル名・見つけた字を、`/api/*` を含めどこにも送らない。`fetch` を使ってよいのは `src/common/api.ts` だけ。
- 元のファイルは書き換えない。保存の名前の初期値は `<元の名前>_整え済み.<拡張子>`。
- 画面の文言は `src/strings/ja.ts` だけに書く。
- `.ps1` は ASCII だけで書く（日本語の文言は出さない）。`.bat` から `-NoProfile -ExecutionPolicy Bypass` で起動する。
- ポートは 48080〜48089 を順に試す。ログは `%LOCALAPPDATA%\KeshiwasureChecker\logs\YYYY-MM-DD.log`、30日より古いものは起動時に消す。設定は `%LOCALAPPDATA%\KeshiwasureChecker\settings.json`（1つ前を `settings.json.bak`）。どれも自分で決めた値。
- 画面に常に出す文：「『見つかりませんでした』は、このアプリが調べた項目についての結果です。ファイルが安全だという保証ではありません。」「写っている人の顔・車のナンバー・表札などは、このアプリでは見つけません。写っている中身は、自分の目で確かめてください。」
- テスト用のファイルは架空の内容で合成したものだけ。位置情報は架空の値（緯度 35.0・経度 135.0）を使う。
- コミットメッセージは日本語。作業は `feature/m1-prototype` ブランチで行い、最後に PR → マージ。

## Review Focus

1. **壊れた・途中で切れた JPEG**（長さの欄が大きすぎる、EOI が無い）→ 例外で画面が止まらず「このファイルは読めませんでした」と出る。→ Task 2 のテスト `parseJpeg: 長さが範囲外なら JpegError`。
2. **拡張子だけ .jpg で中身が違うファイル**（PNG の名前を変えたもの）→ 「JPEG ではありません」と出て処理しない。→ Task 2 のテスト `parseJpeg: SOI でなければ JpegError("not_jpeg")`。
3. **ビッグエンディアン（MM）の Exif** → リトルエンディアン（II）と同じく位置情報が見つかる。→ Task 3 のテスト `readExif: MM でも GPS を見つける`。
4. **向きが 6（右に 90°）の写真** → 整えたあとも向きの値 6 が残り、画像が横倒しにならない。→ Task 4 のテスト `sanitizeJpeg: 向き 6 を残す`。
5. **XMP の APP1 が Exif の APP1 より前にある**、または **Exif の APP1 が 2 つある** → どちらの Exif の位置情報も見つけ、XMP の APP1 は Exif と取り違えない。→ Task 3 のテスト `detectJpeg: 2つ目の Exif の GPS も数える`・Task 2 のテスト `parseJpeg: XMP の APP1 を exif と呼ばない`。

---

### Task 1: 土台（package・設定・共通の型・文言）

**Files:**
- Create: `package.json`, `tsconfig.json`, `vite.config.ts`, `index.html`, `src/main.ts`
- Create: `src/common/types.ts`, `src/strings/ja.ts`, `src/version.ts`
- Test: `test/common/types.test.ts`

**Interfaces:**
- Produces:
  ```ts
  // src/common/types.ts
  export type Format = "jpeg"; // 段が進むごとに足す
  export type Severity = "high" | "check" | "info";
  export type Action = "remove" | "review" | "warn";
  export type Finding = { format: Format; typeId: string; severity: Severity; action: Action; where: string; preview?: string };
  export type TypeCount = { typeId: string; before: number; after: number; action: Action; kept: boolean };
  export type FileResult = { name: string; format: Format; findings: Finding[] };
  export function countByType(findings: Finding[]): Map<string, number>;
  // src/version.ts
  export const APP_VERSION: string; // package.json の version を Vite の define で入れる
  ```

- [x] **Step 1: ブランチを作る** — `git checkout -b feature/m1-prototype`
- [x] **Step 2: `package.json` を作る** — name `keshiwasure-checker`、version `0.1.0`、private、license `AGPL-3.0-only`、type `module`、scripts：`dev`=`vite`、`build`=`tsc --noEmit && vite build`、`test`=`vitest run`、`typecheck`=`tsc --noEmit`。devDependencies を上の版で固定（`^` を付けない）。`npm install` で `package-lock.json` を作る。
- [x] **Step 3: 失敗するテストを書く**
  ```ts
  test("countByType: 型ごとに数える", () => {
    const f = (typeId: string): Finding => ({ format: "jpeg", typeId, severity: "high", action: "remove", where: "x" });
    expect([...countByType([f("J1"), f("J1"), f("J3")])]).toEqual([["J1", 2], ["J3", 1]]);
  });
  ```
- [x] **Step 4: `npm test` で失敗を確かめる**（`countByType` が無い）
- [x] **Step 5: `types.ts`・`version.ts`・`strings/ja.ts`（Global Constraints の2つの常時表示の文と、J1 の名前「写真の位置情報」・説明「撮影した場所（緯度・経度）が入っています。公開すると場所が分かります。」を入れる）を書く。`vite.config.ts` は `base: "./"`、`define: { __APP_VERSION__: JSON.stringify(version) }`、`build.outDir: "dist"`。`index.html` に CSP の meta：`default-src 'self'; connect-src 'self'; img-src 'self' blob: data:; script-src 'self'; style-src 'self'; worker-src 'self' blob:; object-src 'none'; base-uri 'none'; form-action 'none'`
- [x] **Step 6: `npm test` と `npm run typecheck` が通る**
- [x] **Step 7: コミット** — `土台を置く：Vite・TypeScript・Vitest、共通の結果の形、画面の文言`

### Task 2: JPEG のセグメントを読む（と公式資料の確認）

**Files:**
- Create: `docs/types-jpeg.md`
- Create: `src/formats/jpeg/segments.ts`
- Create: `tools/fixtures/make_base_jpeg.py`, `test/fixtures/jpeg/base-16x16.jpg`
- Create: `test/helpers/jpeg-builder.ts`
- Test: `test/formats/jpeg/segments.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export type JpegSegmentKind = "soi" | "app0_jfif" | "app1_exif" | "app1_xmp" | "app2_icc" | "app2_mpf" | "app13_iptc" | "app14_adobe" | "app_other" | "com" | "image" | "eoi" | "trailing";
  export type JpegSegment = { marker: number; kind: JpegSegmentKind; start: number; end: number; payloadStart: number };
  // "image" は DQT/SOF/DHT/DRI/SOS と圧縮データ（EOI の直前まで）をまとめた1つ以上の区間
  export class JpegError extends Error { code: "not_jpeg" | "truncated" | "bad_length" }
  export function parseJpeg(bytes: Uint8Array): JpegSegment[];
  // test/helpers/jpeg-builder.ts（テスト専用）
  export function buildJpeg(opts: { exif?: Uint8Array[]; xmpBeforeExif?: boolean; trailing?: Uint8Array }): Uint8Array;
  export function buildExifPayload(opts: { endian: "II" | "MM"; gps?: boolean; orientation?: number }): Uint8Array; // "Exif\0\0" から始まる APP1 の中身
  ```

- [x] **Step 1: 公式資料を確かめて `docs/types-jpeg.md` に書く** — ISO/IEC 10918-1（ITU-T T.81）のマーカーと長さの欄、JFIF 1.02、CIPA DC-008（Exif 3.0。APP1 の `Exif\0\0`、TIFF の見出し、IFD の 12 バイトの項目、GPS IFD の指し先タグ 0x8825、向き 0x0112）、XMP Part 3（APP1 の `http://ns.adobe.com/xap/1.0/\0`）。各項目に URL・版・確認日を付ける。公式で確かめられなかったものは「公式では確認できなかった」と書く。
- [x] **Step 2: `make_base_jpeg.py` で 16×16 の単色（RGB 200,120,40）の JPEG を Pillow で作り、Exif なしで `test/fixtures/jpeg/base-16x16.jpg` に保存する**
- [x] **Step 3: `jpeg-builder.ts` を書く** — 元画像の SOI の直後に APP1 を差し込む。`xmpBeforeExif` のときは XMP の APP1（中身は架空の `<x:xmpmeta/>`）を先に入れる。`buildExifPayload` は IFD0 に向き（与えたとき）と GPS の指し先を置き、GPS IFD に GPSLatitude 35/1,0/1,0/1・GPSLongitude 135/1,0/1,0/1 を入れる。
- [x] **Step 4: 失敗するテストを書く**
  - `parseJpeg: 区切りを順に読む` — `buildJpeg({ exif: [buildExifPayload({ endian: "II", gps: true })] })` の kind の並びが `["soi","app0_jfif","app1_exif","image","eoi"]`（Pillow が JFIF を付けるので APP0 の位置は実物に合わせて確かめ、期待値を直す）
  - `parseJpeg: 末尾のデータを trailing にする` — `trailing: new Uint8Array([1,2,3])` で最後が `trailing`、`end - start === 3`
  - `parseJpeg: SOI でなければ JpegError("not_jpeg")` — PNG の先頭 8 バイト
  - `parseJpeg: 長さが範囲外なら JpegError` — APP1 の長さの欄を 0xFFFF に書き換えたもの → `bad_length`、EOI を切り落としたもの → `truncated`
  - `parseJpeg: XMP の APP1 を exif と呼ばない` — `xmpBeforeExif: true` で `app1_xmp` と `app1_exif` が両方ある
- [x] **Step 5: `npm test -- segments` で失敗を確かめる**
- [x] **Step 6: `parseJpeg` を書く** — SOI を確かめ、マーカーと長さで進む。SOS のあとは、`FF00`・`FFD0`〜`FFD7` を飛ばして次のマーカーまでを圧縮データとして読む。EOI のあとに 1 バイトでもあれば `trailing`。長さがファイルの外に出たら `bad_length`。
- [x] **Step 7: テストが通る**
- [x] **Step 8: コミット** — `JPEG の区切りを読む処理と、テスト用の JPEG の合成を足す（型の置き場所は docs/types-jpeg.md に出典つき）`

### Task 3: Exif を読み、位置情報（J1）を見つける

**Files:**
- Create: `src/formats/jpeg/exif.ts`, `src/formats/jpeg/detect.ts`
- Test: `test/formats/jpeg/exif.test.ts`, `test/formats/jpeg/detect.test.ts`

**Interfaces:**
- Consumes: `parseJpeg`, `JpegSegment`（Task 2）、`Finding`（Task 1）
- Produces:
  ```ts
  export type ExifSummary = { endian: "II" | "MM"; hasGps: boolean; orientation: number | null };
  export function readExif(payload: Uint8Array): ExifSummary; // "Exif\0\0" から始まる APP1 の中身。壊れていれば JpegError("bad_length")
  export function detectJpeg(bytes: Uint8Array): Finding[];
  // J1 の Finding：{ format: "jpeg", typeId: "J1", severity: "high", action: "remove", where: "Exif（APP1 の n 番目）" }
  ```

- [x] **Step 1: 失敗するテストを書く**
  - `readExif: II で GPS と向きを読む` — `{ endian: "II", gps: true, orientation: 6 }` → `{ endian: "II", hasGps: true, orientation: 6 }`
  - `readExif: MM でも GPS を見つける` — `endian: "MM"` → `hasGps: true`
  - `readExif: GPS が無ければ false` — `gps: false` → `hasGps: false`、`orientation: null`
  - `readExif: IFD の指し先が外なら JpegError` — IFD0 の位置を 0xFFFFFF00 に書き換え
  - `detectJpeg: GPS 入りで J1 が1件` / `detectJpeg: GPS なしで0件`
  - `detectJpeg: 2つ目の Exif の GPS も数える` — `exif: [GPSなし, GPSあり]` → J1 が1件、`where` に「2」を含む
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: `readExif`・`detectJpeg` を書く** — `DataView` でエンディアンに合わせて読む。IFD0 の項目を数え、0x8825 があれば `hasGps`、0x0112（SHORT）があれば向き。項目の数・指し先がペイロードの外なら `bad_length`。
- [x] **Step 4: テストが通る**
- [x] **Step 5: コミット** — `JPEG の Exif から位置情報（J1）を見つける`

### Task 4: 整える（Exif を作り直し、向きだけ残す）

**Files:**
- Create: `src/formats/jpeg/sanitize.ts`
- Test: `test/formats/jpeg/sanitize.test.ts`

**Interfaces:**
- Consumes: `parseJpeg`, `readExif`（Task 2・3）
- Produces:
  ```ts
  export type JpegSanitizeOptions = { remove: Set<string>; keepOrientation: boolean }; // remove に "J1" があれば Exif を作り直す
  export function sanitizeJpeg(bytes: Uint8Array, opts: JpegSanitizeOptions): Uint8Array; // 元の bytes は書き換えない（新しい配列を返す）
  export function buildMinimalExif(orientation: number): Uint8Array; // APP1 のマーカーと長さを含む区切り全体
  ```

- [x] **Step 1: 失敗するテストを書く**
  - `sanitizeJpeg: J1 を外すと GPS が消える` — 整えたものに `detectJpeg` をかけて J1 が0件
  - `sanitizeJpeg: 画像の部分は1バイトも変わらない` — 整える前と後で、`kind === "image"` の区切りと `eoi` のバイト列が同じ
  - `sanitizeJpeg: 向き 6 を残す` — 整えたものの `readExif(...).orientation === 6`、`hasGps === false`
  - `sanitizeJpeg: 向きが 1 か無ければ Exif ごと外す` — `app1_exif` が0個
  - `sanitizeJpeg: keepOrientation=false なら向きも消す`
  - `sanitizeJpeg: remove が空なら元と同じバイト列`
  - `sanitizeJpeg: 元の配列を書き換えない` — 呼ぶ前の写しと呼んだあとの `bytes` が同じ
  - `buildMinimalExif: 決まった形` — `buildMinimalExif(6)` が次と同じ（MM、IFD0 に向き1項目）：
    ```
    FF E1 00 22  45 78 69 66 00 00  4D 4D 00 2A 00 00 00 08
    00 01  01 12 00 03 00 00 00 01 00 06 00 00  00 00 00 00
    ```
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: 書く** — `app1_exif` の区切りをすべて外す。残す向きがあれば（2〜8）、最初の Exif があった位置に `buildMinimalExif` を1つ入れる。`trailing` はこの段では触らない（J9 は第3段）。
- [x] **Step 4: テストが通る**
- [x] **Step 5: コミット** — `JPEG の位置情報を整える（Exif を作り直して向きだけ残し、画像の部分には触らない）`

### Task 5: 別の読み方で読み直す（verify）と SHA-256

**Files:**
- Create: `src/formats/jpeg/scan.ts`, `src/common/hash.ts`, `src/formats/jpeg/index.ts`
- Test: `test/formats/jpeg/scan.test.ts`, `test/common/hash.test.ts`

**Interfaces:**
- Consumes: `detectJpeg`, `sanitizeJpeg`（Task 3・4）、`TypeCount`（Task 1）
- Produces:
  ```ts
  // scan.ts は segments.ts・exif.ts を import しない（別の読み方にするため。テストで import の無いことも確かめる）
  export function scanGpsMarks(bytes: Uint8Array): number; // ファイル中の "Exif\0\0" の後ろの TIFF を自前で読み、GPS IFD の指し先（0x8825）の数を返す
  export function verifyJpeg(before: Uint8Array, after: Uint8Array, removed: Set<string>): TypeCount[];
  // src/common/hash.ts
  export async function sha256Hex(bytes: Uint8Array): Promise<string>; // crypto.subtle
  // src/formats/jpeg/index.ts
  export const jpegHandler: { format: "jpeg"; accepts(name: string, head: Uint8Array): boolean; detect: typeof detectJpeg; sanitize: typeof sanitizeJpeg; verify: typeof verifyJpeg };
  ```

- [x] **Step 1: 失敗するテストを書く**
  - `scanGpsMarks: GPS 入りで1、整えたあとで0`
  - `scanGpsMarks: Exif が2つで両方に GPS なら2`
  - `verifyJpeg: J1 の前1→後0` — `[{ typeId: "J1", before: 1, after: 0, action: "remove", kept: false }]`
  - `verifyJpeg: 印を外した型は kept: true で after は before と同じ`
  - `scan.ts は segments・exif を import しない` — ファイルの字を読み、`from "./segments"`・`from "./exif"` を含まない
  - `sha256Hex: "abc"` → `ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad`
  - `jpegHandler.accepts: 拡張子が .jpg でも中身が PNG なら false`、`.JPEG の大文字でも中身が JPEG なら true`
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: 書く** — `scanGpsMarks` は、`FF E1 ?? ?? 45 78 69 66 00 00` の並びを先頭から探し、見つかるたびにその TIFF の IFD0 を自前の小さな読み取りで数える。
- [x] **Step 4: テストが通る**
- [x] **Step 5: コミット** — `整えた JPEG を別の読み方で読み直し、前→後の件数を出す。SHA-256 を足す`

### Task 6: 起動役（PowerShell のサーバーと .bat）

**Files:**
- Create: `launcher/KeshiwasureChecker.bat`, `launcher/server.ps1`
- Test: `test/launcher/test-server.ps1`（VM で動かす）

**Interfaces:**
- Produces（HTTP。どれも `localhost:<port>` のみ）：
  - `GET /api/ping` → `200 {"app":"KeshiwasureChecker","version":"<版>"}`
  - `GET /api/settings` → `200`（ファイルが無ければ `{"schemaVersion":1}`）／`PUT /api/settings`（本文は JSON、1MB まで）→ `204`
  - `POST /api/log`（本文 `{"level":"info|warn|error","message":"..."}`、message は 2000 字で切る）→ `204`
  - `POST /api/shutdown` → `204` のあと止まる
  - `/api/*` は、ヘッダー `X-KWC: 1` が無い、`Host` が `localhost:<port>` でない、`Origin` があって `http://localhost:<port>` でない、のどれかなら `403`
  - それ以外は `dist/` の静的ファイル（`/` は `index.html`）。`..` を含む・`dist` の外を指す道は `404`。`Content-Security-Policy`（index.html の meta と同じ値に `frame-ancestors 'none'` を足す）と `X-Content-Type-Options: nosniff` を付ける。`.mjs`・`.js` は `text/javascript; charset=utf-8`
- 起動の引数：`server.ps1 -Root <dist の場所> [-NoBrowser] [-DataDir <設定の場所。既定 %LOCALAPPDATA%\KeshiwasureChecker>]`

- [x] **Step 1: 失敗するテストを書く（`test-server.ps1`）** — 一時フォルダを `-DataDir` にし、`-NoBrowser` でサーバーを別プロセスで起動して、`Invoke-WebRequest` で確かめる：ping が 200、`X-KWC` なしの settings が 403、別の Origin が 403、PUT した設定を GET で読み戻せる、2回目の PUT で `.bak` ができる、`/../server.ps1` が 404、`index.html` の応答に CSP、log がその日のファイルに1行増える、31日前の日付のログファイルが起動時に消える、2つ目の起動が新しいサーバーを立てずに終わる（終了コード 0、ポートは1つ）、shutdown で止まる。結果を `PASS`/`FAIL` で出し、1つでも FAIL なら終了コード 1。
- [x] **Step 2: VM で失敗を確かめる** — `ssh win11vm 'powershell -NoProfile -ExecutionPolicy Bypass -File \\Mac\Home\Developer\KeshiwasureChecker\test\launcher\test-server.ps1'`
- [x] **Step 3: `server.ps1` を書く** — `System.Net.HttpListener` に `http://localhost:<port>/` を足す（48080〜48089）。二重起動は名前付きミューテックス `Local\KeshiwasureChecker` で見分け、取れなければ既存のサーバーの ping でポートを見つけて、その URL をブラウザで開いて終わる。設定の保存は `.tmp` に書いてから `[IO.File]::Replace`（無ければ `Move`）。ログの書き込みと 30日の掃除。予期しない例外は1件ずつログに書き、待ち受けは止めない。
- [x] **Step 4: `.bat` を書く** — 自分のフォルダの `app\`（`dist` を置く場所）を `-Root` に渡して起動する。失敗したら `pause` で窓を残す。
- [x] **Step 5: VM でテストが通る**（全部 PASS）
- [x] **Step 6: コミット** — `起動役を足す：localhost だけで配るサーバー、設定とログの保存、二重起動の防止`

### Task 7: 画面（置く → 見つける → 整える → 結果 → 保存）

**Files:**
- Create: `src/app/app.ts`, `src/app/view.ts`, `src/app/save.ts`, `src/common/api.ts`, `src/app/style.css`, `tools/fixtures/write-sample-jpegs.ts`（`test/helpers/jpeg-builder.ts` を使い、GPS 入り・向き 6・GPS なしの3枚を `local/samples/` に書く）
- Modify: `src/main.ts`, `index.html`
- Test: `test/app/flow.test.ts`, `test/common/no-network.test.ts`

**Interfaces:**
- Consumes: `jpegHandler`（Task 5）、`sha256Hex`、`APP_VERSION`、`ja`（文言）
- Produces:
  ```ts
  // src/app/app.ts（画面から切り離した流れ。テストできるようにする）
  export type FileState = { name: string; bytes: Uint8Array; sha256: string; findings: Finding[]; removeTypes: Set<string>;
    result?: { bytes: Uint8Array; sha256: string; counts: TypeCount[]; ok: boolean } ; error?: string };
  export async function inspectFile(name: string, bytes: Uint8Array): Promise<FileState>;   // 対応しない形式・読めないときは error に文言の鍵を入れる
  export async function tidyFile(s: FileState, keepOrientation: boolean): Promise<FileState>; // ok は「remove の型がすべて after=0」
  export function outputName(name: string): string; // "写真.jpg" → "写真_整え済み.jpg"
  // src/app/save.ts
  export async function saveFile(name: string, bytes: Uint8Array): Promise<void>; // showSaveFilePicker が使えればそれ、無ければ a[download]
  // src/common/api.ts（fetch を使ってよい唯一の所。送れるのは設定とログの文だけ）
  export async function logEvent(level: "info" | "warn" | "error", message: string): Promise<void>; // 送れなくても例外を投げない
  ```

- [x] **Step 1: 失敗するテストを書く**
  - `inspectFile: GPS 入り JPEG で J1 が1件`、`inspectFile: PNG の中身なら error`
  - `tidyFile: J1 が 1→0 で ok`、`tidyFile: J1 の印を外すと kept で ok（remove の型が無いため）`
  - `outputName: 拡張子の前に _整え済み`（`"a.b.JPG"` → `"a.b_整え済み.JPG"`、拡張子なし `"x"` → `"x_整え済み"`）
  - `no-network: fetch・XMLHttpRequest・WebSocket・sendBeacon・EventSource は src/common/api.ts にしか無い` — `src/` の全ファイルを読んで確かめる
  - `no-network: api.ts の fetch の行き先は "/api/" で始まる字だけ`
- [x] **Step 2: 失敗を確かめる**
- [x] **Step 3: 書く** — 画面は1ページ。ファイルを置く所（複数可。この段は JPEG だけ受け付け、ほかは「この形式はまだ調べられません」）、ファイルごとの一覧、見つけた内容（型の名前・重さ・件数・場所・なぜ危ないか1文）、整える内容（型ごとの印。初期値は入）、「整える」、結果（「整える前 N件 → 後 M件」、ok でなければ「残っています」と赤以外の形でも示す）、「保存」、常時表示の2つの文、画面の下に版。見つけた字・ファイル名は `textContent` で入れ、`innerHTML` は使わない。予期しないエラーは `window.onerror`・`unhandledrejection` で受けて画面に出し、`logEvent("error", 種類と場所だけ)` を送る。
- [x] **Step 4: テストが通る**、`npm run typecheck` も通る
- [x] **Step 5: Brave で確かめる** — `npm run dev` で開き、`test/fixtures/jpeg/` から作った GPS 入りの JPEG（`node tools/fixtures/write-sample-jpegs.ts` で `local/` に書き出す。Node 22 の型の取り除きで動かす。`local/` は .gitignore 済み）を置いて、J1 1件 → 整える → 「1件 → 0件」→ 保存、を通す。開発者ツールのネットワークで、ファイルを置いてから外への要求が0件であることを見る。
- [x] **Step 6: コミット** — `画面を足す：ファイルを置いて、見つけて、整えて、前→後を見て、別名で保存する`

### Task 8: 庁内PCと同じ形で通す（ビルド・VM の Edge）

**Files:**
- Create: `tools/stage.mjs`（`dist/` と `launcher/` を `local/stage/KeshiwasureChecker/`（`app\` に dist）にまとめる）
- Create: `docs/manual.md`（起動のしかた・終了のしかた・設定とログの場所・「見つかりませんでした」の意味）
- Modify: `package.json`（script `stage`）、`README.md`（使い方の節）、`CHANGELOG.md`（新規。0.1.0 の項）

- [x] **Step 1: `npm run build && npm run stage`** — `local/stage/KeshiwasureChecker/` に `KeshiwasureChecker.bat`・`server.ps1`・`app/index.html` ができる
- [x] **Step 2: VM で起動して画面を撮る** — ステージしたフォルダを Mac のホームの下に写し、`~/Developer/RPA/vm-setup/vmrun.sh` で `.bat` を起動するスクリプトを動かし、`vmrun.sh --shot local/vm-start.png` で Edge に画面が出ていることを見る
- [x] **Step 3: VM の Edge で J1 の流れを通す** — GPS 入りの合成 JPEG を置き、1件 → 0件 → 保存までを `vmrun.sh` のスクリプト（SendKeys は使わず、ファイルの選択は画面で手動になるなら、そこだけユーザーに頼む）で確かめ、画面を撮る。`%LOCALAPPDATA%\KeshiwasureChecker\logs\` にその日のログがあり、ファイル名が書かれていないことを見る。
- [x] **Step 4: 公開前の確かめ** — `git diff main --stat` と `grep -rnE "(uchida|/Users/|C:\\\\Users\\\\[A-Za-z0-9]|\\\\\\\\[a-z0-9-]+\\\\|password|apikey|sk-)" --include=* .`（node_modules・local を除く）で、実在の名前・手元のパス・秘密情報が無いことを見る
- [x] **Step 5: コミット・push・PR・マージ** — `試作を庁内PCと同じ形で動かす：まとめる道具・説明書・更新履歴`。PR の本文に、テストの結果・VM で撮った画面のこと・まだできていないこと（PDF・ほかの型・記録・配布）を書く。テストと VM の確認が通ったら `gh pr merge --merge`、`main` を最新にする。

> 2026-12-06 に整理：チェックの欄は、マージ済みの PR #2（VM の test-server.ps1 ALL PASS、Edge 158 で E2E PASS、Brave で外への要求 0 件） の記録をもとに付けた（48 件）。
