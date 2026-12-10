# 第9段 基本事項の残りと配布 実装計画

**Goal:** 設計 §9 の基本事項のうち残っていたもの（終了・環境チェック・説明書と更新履歴とライセンスを画面から・文字の大きさ・型ごとの印の初期値・配布）を作り、庁内PCでの試しの手順を書く（設計 §9・§10 の 9）。

**Spec:** `docs/superpowers/specs/2026-12-05-keshiwasure-checker-design.md`（§4.2・§9・§10）

## Global Constraints
- 第1〜8段の Global Constraints はそのまま。依存は足さない（配布の ZIP は fflate を使う）。
- 通信は `src/common/api.ts` の `/api/*` だけ（`/api/ping`・`/api/shutdown` を足す。起動役はもとから持っている）。
- 説明書・更新履歴・ライセンスの文は、ビルドのときに取り込み（Vite の `?raw`）、「このアプリについて」を開いたときだけ読み込む。
- restore.bat は ASCII だけ（cmd の文字化けを避ける）。名前と SHA-256 の形を確かめてから書く（.bat に字を差し込ませない）。

## Ruling（自分で決めたこと。確かめてください）
1. **終了**：整えて読み直しで 0 件になり、まだ保存していないファイル（`savedAt` が無い）を数え、あれば画面の中で「保存せずに終了／戻る」を出す（`confirm()` は使わない）。タブを閉じるときも、`beforeunload` でブラウザに確かめさせる。終了のあとは「この画面（タブ）を閉じてください」と出す（Edge は .bat が開いたタブをスクリプトから閉じられないため）。
2. **環境チェックの「設定の保存」**：読めた設定をそのまま書き戻して確かめる（開くたびに 1 回書く。`.bak` も入れ替わる）。設定を読めなかったときは、書くと消えるので調べない。
3. **Edge の版**：User-Agent の `Edg/<数>` で見る。149 以上を ✔ にする（庁内PC の版）。
4. **初めから印を外す種類**：選べるのは整える型になることのある種類（J・G・T・O・W・X4・P1・Z・V）だけ。PDF の型はお守りPDF のルールの名前なので入れない。印を外せない型には効かない。JPEG のまとまり（group）は、整える型が全部選ばれているときだけ外し、一部なら整えるほうに倒す。
5. **文字の大きさ**：標準 100%・大きい 112.5%・とても大きい 125%（html のクラスで切り替える。CSP で style 属性を使わないため）。
6. **配布**：`npm run pack` で `pack/<版>/` に、ZIP（中は `KeshiwasureChecker/`）を base64（1 行 64 字・CRLF。certutil -encode と同じ形）にして 90MB 以下で行の切れ目で分けたもの、restore.bat（`copy /b` でつなぎ `certutil -decode`、`certutil -hashfile` の結果を `findstr` で照らす）、SHA256SUMS.txt を書く。展開はエクスプローラーの「すべて展開」に任せる。
7. **Q&A**：説明書（manual.md）に「よくある質問」を足し、画面から開く説明書と同じものにする。

## Review Focus
1. 終了：保存していないファイルがあるときだけ確かめが出る。1 件ずつの保存・まとめて保存・ダウンロードのどれでも「保存した」になる。取り消したときはならない。
2. 環境チェックが、読めなかった設定を書いて消さない。
3. restore.bat：部分が欠けている・壊れているときに、壊れた ZIP を残さない。
4. 初めから印を外す種類が、必ず整える型と JPEG のまとまりを崩さない。

## Tasks
- [x] `api.ts` に `ping`・`shutdown`、`FileState.savedAt`、終了ボタン（`main.ts`）
- [x] `src/app/about-view.ts`（環境チェック・説明書・更新履歴・ライセンス）・`src/app/docs-text.ts` と `test/app/about.test.ts`
- [x] `settings.ts` に文字の大きさ・初めから印を外す種類、`app.ts` に `applyMarkDefaults` と、テスト
- [x] `tools/pack-lib.ts`・`tools/pack.ts`・`npm run pack` と `test/tools/pack.test.ts`
- [x] `docs/deploy.md`（配る・庁内PCで試す・更新する）・説明書・README・CHANGELOG・版 0.9.0
- [x] VM（Windows 11・Edge）で：restore.bat（1 つ・2 つに分けた場合、1 字壊した場合）・終了（黒い窓が閉じる）・環境チェックの表・文字の大きさ・`docs/deploy.md` の「庁内PCで試すこと」
  - 2026-12-06：restore.bat は 1 つ・2 つ ✔、1 字の差し替え →「SHA-256 does not match」・ZIP を残さない ✔、base64 に無い字 → certutil が負の終了コードを返し `if errorlevel 1` で拾えていなかったので直した（`if %errorlevel% neq 0`）、欠け ✔（`test/vm/restore-check.ps1`）。
  - 起動・二重起動・環境チェック 7 行すべて ✔（Edge 158）・文字の大きさ 16/18/20px・終了の確かめ・「保存せずに終了」で黒い窓が閉じる・設定が起動し直しても残る・要求はこのアプリだけ（`test/vm/e2e-flow.ps1`）。JPEG・PDF・Word・Excel・ZIP を 1 つずつ `e2e-edge.ps1` で ✔。
  - 8 は、Windows の表示倍率の代わりに Edge を `--force-device-scale-factor=1.25`・`1.5` で起動して確かめた（VM の倍率を変えるには再起動が要るため）。
  - **まだ**：「庁内PCで試すこと」の 5（Excel で開く）。VM の Office が動かないため、庁内PC で確かめる（`docs/trial-sheet.md` の 5a）。
