# 庁内PC への持ち込み（版 0.9.13）

GitHub から **2 つのテキスト** をメモ帳に写すだけで、庁内PC にアプリと架空の見本を持ち込めます。

## 写すファイル

| # | ファイル | 大きさ | 保存する名前 |
|---|---|---|---|
| 1 | [KeshiwasureChecker.b64.txt](KeshiwasureChecker.b64.txt) | 4.2 MB | `KeshiwasureChecker.b64.txt` |
| 2 | [restore.bat](restore.bat) | 4 KB | `restore.bat` |

## 手順

1. **フォルダを決める**：はじめては、ドキュメントの中に新しいフォルダを作ります（例：`消し忘れチェッカー`）。デスクトップには作れません。
   **更新のとき**は、黒い窓を閉じてから、アプリのフォルダ（`KeshiwasureChecker.bat` のあるフォルダ）を使います。
2. **1 つ目を写す**：上の表の 1 を開き、右上の **Raw** を押します。Ctrl+A → Ctrl+C で全部をコピーし、メモ帳に Ctrl+V で貼り付けます。
   「名前を付けて保存」で、1 のフォルダに `KeshiwasureChecker.b64.txt` という名前で保存します（前のものがあれば上書きします）。
3. **2 つ目を写す**：同じように restore.bat を写します。保存のとき **「ファイルの種類」を「すべてのファイル (*.*)」** にして、`restore.bat` という名前で保存します。
4. **戻す**：`restore.bat` をダブルクリックします。黒い窓に `OK: updated.` と出て、そのフォルダが開けば成功です。
   アプリはそのフォルダに**上書き**で入ります（版の名前のフォルダは作りません）。設定はそのまま残ります。
5. **起動する**：そのフォルダの `KeshiwasureChecker.bat` をダブルクリックします。黒い窓と Edge の画面が開きます（黒い窓は閉じないでください）。
6. **試す**：同じフォルダの `試し方.txt` に沿って試します（[docs/pc-test.md](../docs/pc-test.md) と同じ内容です）。見本のファイルは `見本` フォルダにあります。

0.9.6 までの形（`KeshiwasureChecker-<版>\KeshiwasureChecker` に展開した形）から移るときは、前に `restore.bat` を置いたフォルダで上の 2〜4 をすると、そのフォルダがアプリのフォルダになります。古い `KeshiwasureChecker-<版>` のフォルダは消してかまいません。

## うまくいかないとき

| 黒い窓に出た文 | すること |
|---|---|
| `ERROR: a .b64 text file is missing.` | 1 つ目のファイルが同じフォルダに無いか、名前が違います。名前を `KeshiwasureChecker.b64.txt` にします |
| `ERROR: SHA-256 does not match.` `ERROR: could not restore the zip.` | 写す途中で欠けました。Raw の画面で Ctrl+A からやり直し、上書き保存します |
| `ERROR: this folder has other files.` | アプリのフォルダでも空のフォルダでもありません。アプリのフォルダか、空のフォルダに置き直します |
| `ERROR: could not copy the new files.` | アプリが動いています。黒い窓を閉じてから、もう一度ダブルクリックします |
| `ERROR: could not extract the zip.` | できた ZIP を右クリック →「すべて展開」で展開します |
| 黒い窓がすぐ閉じる・文字化けする | restore.bat を「すべてのファイル」で保存したかを確かめます |

## 確かめの値

- 版：0.9.13
- ZIP の SHA-256：`57459d43f5a01e0b4765caf445167fd120f02ddb33d94f72f0d59f2d8632da44`（黒い窓に出る値と同じです）

この README・base64 のテキスト・restore.bat は `npm run pack` が作ります（手で直さないでください）。
