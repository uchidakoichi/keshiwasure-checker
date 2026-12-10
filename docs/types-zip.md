# ZIP の型（Z1〜Z5）と置き場所

設計 §5.7。確認日はどれも 2026-12-06。

## 出典

| 資料 | 版・日付 | URL |
|---|---|---|
| PKWARE APPNOTE.TXT（.ZIP File Format Specification） | 6.3.10（Revised: Nov 01, 2022。FINAL） | https://pkware.cachefly.net/webdocs/casestudies/APPNOTE.TXT |
| How to Customize Folders with Desktop.ini（Microsoft Learn） | ms.date 2022-01-04・更新 2025-03-11 | https://learn.microsoft.com/en-us/windows/win32/shell/how-to-customize-folders-with-desktop-ini |
| Adjust SMB browsing behavior in macOS（Apple Support） | 公開 2024-02-29 | https://support.apple.com/en-us/102064 |

## ZIP の決まり（APPNOTE 6.3.10）

| 項目 | 値 | 節 |
|---|---|---|
| 汎用フラグ ビット 0 | ファイルが暗号化されている | 4.4.4 |
| 汎用フラグ ビット 3 | ローカルヘッダーの CRC・大きさは 0 で、データの後ろのデータ記述子に入る | 4.4.4・4.3.9.1 |
| 汎用フラグ ビット 11 | 名前とコメントが UTF-8（EFS） | 4.4.4・付録 D |
| ビット 11 が無い名前 | 元の ZIP の文字（IBM Code Page 437）に従うとされる。このアプリは、ASCII でなければまず UTF-8 で読み（印を付けない道具がある）、読めなければ Shift_JIS で読み（日本の Windows で作った ZIP）、どちらでも読めなければ「読めませんでした」とする（**どちらも公式では確認できなかった**。設計 §5.7 の決めに、最終の見直しで UTF-8 を足した） | 付録 D.1・D.2 |
| 中央の目録の各項目のコメント | file comment（項目ごと） | 4.3.12 |
| ZIP 全体のコメント | 終わりの目録の .ZIP file comment | 4.3.16 |
| ZIP64 | 終わりの目録の値が 0xFFFF・0xFFFFFFFF のとき ZIP64 の記録がある。ZIP64 の終わりの目録の位置の印 0x07064b50 | 4.4.1.4・4.3.15 |
| 付加の欄（extra field）の形 | Header ID 2 バイト＋Data Size 2 バイト＋中身、の繰り返し（リトルエンディアン） | 4.5.1 |
| 0x0001 | ZIP64 の大きさ | 4.5.2・4.5.3 |
| 0x000a | NTFS（更新・参照・作成の時刻） | 4.5.2・4.5.5 |
| 0x5455 | extended timestamp | 4.6.1 |
| 0x7875 | Info-ZIP UNIX（新しい UID/GID＝利用者の番号） | 4.6.1 |
| 0x7075 | Info-ZIP Unicode Path：Version（1 バイト、1）・NameCRC32（ヘッダーの名前のバイトの CRC32）・UTF-8 の名前。CRC が合わなければ使わない | 4.6.1・4.6.9 |

## 余計なファイル（Z2）

| 名前 | 何か | 出典 |
|---|---|---|
| `desktop.ini` | フォルダの見た目（アイコン・説明）を決める隠しファイル | Microsoft Learn（上の表） |
| `Thumbs.db` | 縮小画像の束（Windows のエクスプローラーが作る）。**公式では確認できなかった**（Microsoft Learn の Policy CSP〈ADMX_Explorer・ADMX_WindowsExplorer、更新 2026-10-23〉にも記載が見つからなかった） | — |
| `.DS_Store` | macOS の Finder が作るフォルダの情報。Apple の資料は「ネットワークの共有に作らない設定」として名前を挙げるだけで、中身の説明は無い | Apple Support（上の表） |
| `__MACOSX/`（中の `._` で始まるファイル） | macOS で作った ZIP に入る付加の情報。**公式では確認できなかった** | — |

## 型

| 型 | 置き場所 | 扱い |
|---|---|---|
| Z1 中のファイルの痕跡 | 中の PDF・Office・画像・CSV・TXT | 各形式の型として数え、整える（場所は「中のファイル名・場所」） |
| Z2 余計なファイル | 上の表の名前（大文字と小文字を区別しない） | 整える（外す） |
| Z3 コメント・付加の欄・隠れたデータ | ZIP 全体のコメント（4.3.16）・項目ごとのコメント（4.3.12）・付加の欄（4.5.1。0x000a・0x5455・0x7875・0x7075 など全部）・目録から指されていないバイト（前後の付け足し・項目の間）・ローカルヘッダーの名前が中央の目録と違う項目 | 整える（書き出す ZIP にはコメントも付加の欄も書かない。名前は UTF-8 の印〈ビット 11〉で書く） |
| Z4 中のファイル名・フォルダ名 | 中央の目録の名前 | 確認（C1・C2） |
| Z5 調べられないファイル | 暗号化（ビット 0）・対応しない形式・中の処理が読めない・2 段目の ZIP | 確認（名前付き） |

## 上限（自分で決めた値。設計 §12）

展開後の合計 2GB・ファイルの数 1 万・圧縮率 100 倍超（ファイルごとは展開後 1MB 以上のものだけ。ZIP 全体でも、展開後の合計が 1MB 以上で ZIP の大きさの 100 倍を超えれば止める）。ZIP64 は扱わない（「大きすぎる」）。
