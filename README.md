# 消し忘れチェッカー（KeshiwasureChecker・仮称）

PDF・Office ファイル・画像・動画・ZIP・CSV/TXT を、Web サイトで公開したりメールに添付したりする前に、**見た目では分からない情報**（黒塗りの下の文字・作成者名・保存先のパス・撮影場所など）を見つけて整え、消えたことを確かめるための庁内向けの道具です。

- 処理はすべて PC のブラウザの中で行い、ファイルを外へ送りません。
- インターネットにつながらない PC（Windows 11・Edge）で動かすことを前提にしています。
- 「見つかりませんでした」は、この道具が調べた項目についての結果です。ファイルが安全だという保証ではありません。

## いまできること（0.9.0）

- JPEG の位置情報・撮影の情報・縮小画像・XMP・コメント・終わりの後ろのデータなど（J1〜J10）を見つけて整え、読み直して「前 N 件 → 後 0 件」を確かめる。画像の部分が変わっていないことも確かめる。
- PNG の終わりの後ろのデータ・Exif・文字の欄・更新日時・独自の塊（G1〜G5）、TIFF の位置情報・撮影の情報・保存先や文書名・XMP など（T1〜T4）を同じように整える。TIFF の 2 ページ目以降と縮小画像（T5・T6）は数を示して確認を促す。型と出典は [docs/types-text.md](docs/types-text.md)・[docs/types-jpeg.md](docs/types-jpeg.md)・[docs/types-png.md](docs/types-png.md)・[docs/types-tiff.md](docs/types-tiff.md)。
- PDF の見えない情報（見せかけの黒塗り・旧版の残り・文書情報・添付ファイル・注釈など）を、お守りPDF（AGPL-3.0-only）のエンジンで見つけて整え、読み直す。外部の部品は [docs/licenses.md](docs/licenses.md)。
- CSV・TXT・ファイル名・画像の文字の欄・PDF の本文に、個人情報らしい字（お守りPDF の判定）・禁止語・庁内のパスの形の検査をかける（確認だけ。F1・S1〜S3・C1・C2）。禁止語とパスの形は画面の設定で直せる。
- Word・Excel・PowerPoint（.docx・.xlsx・.pptx と、マクロ付きの .docm・.xlsm・.pptm）の文書のプロパティ・コメントと書き手・テンプレートの場所・カスタム XML・画像の撮影情報（O1〜O6）、Word の変更履歴・隠し文字・編集の識別子（W1〜W3）、Excel のピボットの記録（X4）、PowerPoint のノート（P1）を整え、読み直す。埋め込み・ヘッダー・非表示のシートや行・外部参照・見えない書式・非表示のスライドなどは確認を促し、マクロは警告する。本文・セル・ノートなどの字にも共通の検査をかける。型と出典は [docs/types-office.md](docs/types-office.md)。
- ZIP の中のファイルに各形式の検査をかけ（Z1）、余計なファイル（Z2）とコメント・付加の情報（Z3）を整える。中の名前（Z4）と調べられないファイル（Z5）は確認を促す。型と出典は [docs/types-zip.md](docs/types-zip.md)。
- MP4・MOV の位置情報（V1）・撮影の情報（V2）・XMP（V3）・作成更新の日時（V4）を整え、映像と音は変えずに読み直す。位置などを記録するトラック（V5）は確認を促す。全体を読み込まずに調べるので、数 GB の動画も扱える。型と出典は [docs/types-mp4.md](docs/types-mp4.md)。
- 置いたファイルをまとめて整え、読み直しで 0 件になったものを選んだフォルダにまとめて保存する（同じ名前は上書きせず番号を付ける）。
- 確認の記録（1 行＝1 ファイル×1 型）を CSV（BOM 付き UTF-8）で保存し、A4 縦で印刷する。所属・確認者・公開先は前回の値と候補を覚える。
- 画面の「終了」（保存していないファイルがあれば確かめる）、「このアプリについて」（環境チェック・説明書・更新履歴・ライセンス）、設定の文字の大きさと「初めから印を外す種類」。
- 配る形（架空の見本と試し方を入れた ZIP を base64 のテキストにし、`restore.bat` で戻して SHA-256 を照らし、置いたフォルダに上書きで入れる）。GitHub の [pc/](pc/README.md) からメモ帳に写して持ち込む。手順は [docs/deploy.md](docs/deploy.md)、庁内PC での試し方は [docs/pc-test.md](docs/pc-test.md)。
- 使い方は [docs/manual.md](docs/manual.md)、変更は [CHANGELOG.md](CHANGELOG.md)。

## 開発

```sh
git submodule update --init   # お守りPDF（vendor/omamori）を取り込む
npm ci            # 依存を入れる（.npmrc で legacy-peer-deps）
npm test          # テスト
npm run dev       # 手元で画面を開く（CSP のため見た目は当たらない。確かめはビルドした版で）
npm run build     # 型の確かめとビルド（dist/）
npm run stage     # 庁内PCに置く形（local/stage/KeshiwasureChecker/）にまとめる
npm run pack      # ビルド・まとめ・見本のあと、配る形（pc/：base64 のテキスト・restore.bat・README.md）を作る。pc/ は git に入れる
node tools/fixtures/make-office.ts  # 確かめ用の架空の Office の見本を local/vm/ に書く
node tools/fixtures/make-zip.ts     # 確かめ用の架空の ZIP の見本を local/vm/ に書く
node tools/fixtures/make-mp4.ts [--big]  # 確かめ用の架空の動画を local/vm/ に書く（ffmpeg が要る。--big で 4.5GB の見本も）
```

- 起動役のテスト（Windows）：`test/launcher/test-server.ps1`
- Edge での通しの確かめ（Windows）：`test/vm/e2e-edge.ps1 -Stage <まとめたフォルダ> -Sample <JPEG・PNG・TIFF・PDF・CSV・TXT・DOCX・XLSX・PPTX・ZIP・MP4・MOV> [-Expect <結果の文の正規表現>] [-Name <置くときの名前>] [-AddWord <設定に足す禁止語>] [-ZipNames <整えた ZIP の中の名前を ~ でつないだもの>] [-WaitSeconds <待つ秒数>] [-SaveSize]`（`vmrun.sh` は引数を空白でつなぐので、`-Expect` に空白を入れず `\s` を使う）
- 配る形の確かめ（Windows）：`npm run pack` のあとに `node test/vm/make-restore-cases.ts` で場合（1 つ・2 つ・改行の欠け・LF・BOM・名前の .txt の重なりと抜け・1 字の差し替え・base64 に無い字・欠け・アプリのフォルダへの上書き・前の形からの移り・ほかのファイルがあるフォルダ）を `local/vm-restore/` に作り、`ssh win11vm` で `test/vm/restore-check.ps1 -Cases <local\vm-restore>` を動かす（`RESTORE PASS`）
- 起動役ごとの通しの確かめ（Windows の画面で）：`vmrun.sh test/vm/e2e-flow.ps1 -Package <まとめたフォルダ> -Samples <見本のフォルダ> -Files <名前を ~ でつないだもの。元>新しい名前 で名前を変える> -Out <結果の置き場所>`。起動・二重起動・環境チェック・文字の大きさ・まとめて整える／保存（2 回目は (2)）・記録の CSV（Excel）・印刷の PDF・設定が残る・終了で黒い窓が閉じる、を確かめ、画面と結果（`flow.json`）を `-Out` に書く（`FLOW PASS`） `-Scale 1.25`／`1.5` で、Windows の表示倍率と同じ倍率で Edge を起動する。Excel が動かない VM では `-NoExcel`（Excel で開くことは庁内PC で確かめる）
- 人が見る窓の確かめ（Windows の画面で）：`vmrun.sh test/vm/e2e-dialogs.ps1 -Stage <まとめたフォルダ> -Samples <見本のフォルダ> -Files <名前を ~ でつないだもの> -Out <結果の置き場所> [-SaveRoot <保存先のフォルダを作る場所>]`。本物のフォルダを選ぶ窓・Edge の許可・印刷のプレビューを開いて閉じ、画面を撮る（`DIALOGS PASS`）。Edge は `AppData` の下と VM の共有フォルダを選ばせないので、`-SaveRoot C:\Users\Public\Documents` などを使う

設計：[docs/superpowers/specs/2026-12-05-keshiwasure-checker-design.md](docs/superpowers/specs/2026-12-05-keshiwasure-checker-design.md)

## ライセンス

AGPL-3.0-only（[LICENSE](LICENSE)）。PDF の検査と整える処理に、お守りPDF（https://github.com/kazunari-kamide/pdf-prepublish-check 、AGPL-3.0-only）のコードを使っています。「お守りPDF」の名前とロゴは使っていません。
