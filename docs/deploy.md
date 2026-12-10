# 配る・庁内PCで試す・更新する

## 配る形を作る（開発の Mac）

```sh
git submodule update --init
npm ci
npm test
npm run pack      # ビルド → local/stage/ にまとめる → 架空の見本を足す → pc/ に配る形を書く
```

`pc/` にできるもの（git に入れて GitHub に push します）：

| ファイル | 中身 |
|---|---|
| `KeshiwasureChecker.b64.txt` | アプリの ZIP（架空の見本・試し方を含む）を base64 の文字にしたもの。90MB を超えると `KeshiwasureChecker.b64.1.txt`・`.2.txt`… に分かれる |
| `restore.bat` | 文字を ZIP に戻し、SHA-256 を照らして、`restore.bat` のあるフォルダに上書きで入れる（アプリのフォルダに置けば更新になる） |
| `README.md` | 庁内PC での写し方・戻し方と、ZIP の SHA-256 |

- ZIP の中には、アプリのほかに `見本`（架空の見本 14 件。`tools/fixtures/make-pc-samples.ts` が作る）と `試し方.txt`（[pc-test.md](pc-test.md) と同じ）が入ります。
- 文字にしてあるのは、ZIP や .exe を通さない受け渡しの仕組みでも運べるようにするためです。
- push する前に、`pc/` に実在の人名・業務のファイル・庁内の名前が入っていないかを確かめます（見本はどれも架空です）。

## 庁内PCへ持ち込む・戻す

[pc/README.md](../pc/README.md) の手順のとおりです。

1. はじめては、ドキュメントの下に新しいフォルダを作ります（デスクトップには作れません）。2 回目からは、アプリのフォルダ（`KeshiwasureChecker.bat` のあるフォルダ）を使います。
2. GitHub の `pc/KeshiwasureChecker.b64.txt` を開き、**Raw** → Ctrl+A → Ctrl+C → メモ帳に貼り付け → 1 のフォルダに `KeshiwasureChecker.b64.txt` で保存します。
3. `pc/restore.bat` も同じように写し、「ファイルの種類」を「すべてのファイル (*.*)」にして `restore.bat` で保存します。
4. `restore.bat` をダブルクリックします。`OK: updated.` と出て、そのフォルダが開けば成功です（フォルダの中に版の名前のフォルダは作りません）。
   - ほかのファイルがあるフォルダ（アプリのフォルダでないもの）では、何も書かずに `ERROR: this folder has other files.` で止まります。
   - メモ帳が名前に `.txt` を足した（`.b64.txt.txt`）・`.txt` を付けなかった・BOM 付きで保存した・改行が欠けた、の場合も戻せます（VM で確かめた）。
   - `ERROR: SHA-256 does not match` などのときは、写す途中で欠けています。Raw の画面からもう一度写します。
5. そのフォルダの `KeshiwasureChecker.bat` をダブルクリックします（使い方は [manual.md](manual.md)）。

## 庁内PCで試すこと

[pc-test.md](pc-test.md)（ZIP の中の `試し方.txt` と同じ）の No.01〜No.30 を、上から順に試します。見本はアプリのフォルダの `見本` にあります。
結果は「全部可」か、「No.19 不可：…」のように、うまくいかなかった番号だけをテキストで返します。

## 更新する

1. 黒い窓を閉じます（アプリを終了します）。
2. 新しい `KeshiwasureChecker.b64.txt` と `restore.bat` を、上の 2〜3 と同じように、**アプリのフォルダ**（`KeshiwasureChecker.bat` のあるフォルダ）に上書き保存します。
3. `restore.bat` をダブルクリックします。`Now installed: <新しい版> (was <前の版>)` と出れば終わりです。
   - `app`・`見本` などのフォルダは丸ごと新しいものに入れ替わり、前の版の部品は残りません。アプリのフォルダに自分で置いたほかのファイルは、そのまま残ります。
   - 設定（禁止語・パスの形・所属などの候補・文字の大きさ）は `%LOCALAPPDATA%\KeshiwasureChecker\settings.json` にあるので、上書きしても残ります。
4. 「このアプリについて」で、アプリの版と起動役の版が新しい版になっていることを確かめます。

0.9.6 までの形（`KeshiwasureChecker-<版>\KeshiwasureChecker` に展開した形）から移るとき：前に `restore.bat` を置いたフォルダで、新しい 2 つを上書き保存して `restore.bat` をダブルクリックすると、そのフォルダがアプリのフォルダになります。古い `KeshiwasureChecker-<版>` のフォルダは消してかまいません。
