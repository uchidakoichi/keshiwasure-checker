# Office（.docx・.xlsx・.pptx）の型と置き場所（0.5.0）

## 出典

| 資料 | 版・日付 | 確かめたこと |
|---|---|---|
| ECMA-376（https://ecma-international.org/publications-and-standards/standards/ecma-376/） | Part 1 第 5 版（2016-12）、Part 2〈OPC〉第 5 版（2021-12） | 版と日付だけ確かめた（2026-12-05）。本文（PDF）の節は読んでいない。下の表で「ECMA-376」とある置き場所は、Open XML SDK の文書と既存の部品の形からの判断で、**公式の本文では確認できなかった** |
| Open XML SDK「Structure of a WordprocessingML document」（https://learn.microsoft.com/en-us/office/open-xml/word/structure-of-a-wordprocessingml-document） | 2025-01-21 更新 | Word の主な部品の根の要素（document・comments・settings・hdr・ftr・styles など） |
| 同「Structure of a SpreadsheetML document」（https://learn.microsoft.com/en-us/office/open-xml/spreadsheet/structure-of-a-spreadsheetml-document） | 2025-01-21 更新 | workbook・worksheet・pivotCacheDefinition・pivotCacheRecords・sst |
| 同「Structure of a PresentationML document」（https://learn.microsoft.com/en-us/office/open-xml/presentation/structure-of-a-presentationml-document） | 2025-03-26 更新 | sld・notes（notesSlides/）・cmLst（comments/）・cmAuthorLst（commentAuthors.xml） |
| 同「Working with comments」（https://learn.microsoft.com/en-us/office/open-xml/presentation/working-with-comments） | 2025-05-31 更新 | PowerPoint の古いコメント（cmAuthorLst・cmLst） |
| [MS-DOCX] commentsExtended（https://learn.microsoft.com/en-us/openspecs/office_standards/ms-docx/31f689cd-4192-4c2d-8d2f-202b1f8f20e9）・commentsIds（…/02925842-a9e7-431b-8516-795e1407cff5）・people（…/ff1a8aac-95ca-4082-a30b-62e5b90801d8） | 2024-04-16 更新 | コメントの追加の部品と、コメント・変更の書き手の連絡先（people）。**Content type と関係の種類の字は公式では確認できなかった** |
| [MS-XLSX] Threaded Comments 2.1.17（https://learn.microsoft.com/en-us/openspecs/office_standards/ms-xlsx/66e1875d-c60a-48eb-bf88-41066d45fea8）・Persons（…/bdadd4b1-1532-41c1-89f1-51ac5c717fb7） | 2025-04-04・2026-10-16 更新 | threadedComments：`application/vnd.ms-excel.threadedcomments+xml`、関係 `http://schemas.microsoft.com/office/2017/10/relationships/threadedComment`（シートから）。person の部品の Content type は**公式では確認できなかった** |
| [MS-PPTX] Comment Part（https://learn.microsoft.com/en-us/openspecs/office_standards/ms-pptx/b85a9293-bdca-4c6b-a554-8f3918db9791）・Author Part（…/4071f53f-9509-405f-a76b-594b865e177a） | 2024-04-16 更新 | 新しいコメント：`application/vnd.ms-powerpoint.comments+xml`、関係 `http://schemas.microsoft.com/office/2018/10/relationships/comments`（スライドから）、根 `cmLst`。作者：`application/vnd.ms-powerpoint.authors+xml`、関係 `…/2018/10/relationships/authors`（プレゼンテーションから。1 つだけ） |
| Microsoft サポート「Remove hidden data and personal information by inspecting documents, presentations, or workbooks」 | 更新日の表示なし。対象：Microsoft 365・2016〜2024 | Office の検査の範囲（`docs/office-inspector-compare.md`） |

## 見分け方

確かめられなかった Content type・関係の種類の字に頼らないよう、部品は**部品の名前の形と根の要素の名前**で見分ける（例：根が `comments`・`commentsEx`・`commentsIds`・`commentsExtensible`・`people` の部品は O2）。関係の種類は、末尾（`/comments`・`/threadedComment`・`/person`・`/authors`・`/commentAuthors`・`/notesSlide`・`/customXml`・`/attachedTemplate` など）で見る。

## 型の一覧

| 型 | 置き場所 | 扱い |
|---|---|---|
| O1 文書のプロパティ | `docProps/core.xml` の値、`docProps/app.xml` の Company・Manager・Template・TotalTime・HyperlinkBase、`docProps/custom.xml` | 整える（core の値を外す。app の要素を外す。custom は部品ごと外す） |
| O2 コメントと書き手 | Word：`comments.xml`・`commentsExtended.xml`・`commentsIds.xml`・`commentsExtensible.xml`・`people.xml`、本文の `w:commentRangeStart`・`w:commentRangeEnd`・`w:commentReference`。Excel：`comments*.xml`・`threadedComments*.xml`・`persons/person.xml`、メモの VML とシートの `legacyDrawing`。PowerPoint：`comments/*.xml`（古い cmLst と新しい cmLst）・`commentAuthors.xml`・`authors.xml`。インクの注釈：Word・Excel・PowerPoint の `ink/` の部品（`contentPart` から指される）—— 置き場所は**公式では確認できなかった**ので、確認だけにする | 整える（インクは確認） |
| O3 埋め込み | `embeddings/` | 確認 |
| O4 画像の撮影情報 | `media/` の JPEG・PNG | 整える（第3段の処理） |
| O5 保存先のパス | Word の `settings.xml` の `w:attachedTemplate` と、それが指す外の関係。外を指すハイパーリンク（`file:`・UNC・`X:\`） | テンプレートは整える。リンクは確認 |
| O6 カスタム XML | `customXml/` | 整える |
| O7 マクロ | `vbaProject.bin` | 警告 |
| W1 変更履歴 | `w:ins`・`w:del`・`w:moveFrom`・`w:moveTo`・`w:*PrChange` | 整える＝すべて承認 |
| W2 隠し文字 | `w:rPr` の `w:vanish`（`w:val` が false・0・off でないもの） | 整える。スタイルで隠した字は確認 |
| W3 編集の識別子・文書変数 | 属性 `w:rsid*`、`settings.xml` の `w:rsids`・`w:docVars` | 整える |
| W4 ヘッダー・フッター | `header*.xml`・`footer*.xml` | 確認 |
| X1 非表示のシート | `workbook.xml` の `sheet@state`＝hidden・veryHidden | 確認 |
| X2 非表示の行・列 | `row@hidden`・`col@hidden` | 確認 |
| X3 外部参照 | `externalLinks/` | 確認 |
| X4 ピボットの記録 | `pivotCacheRecords*.xml`（定義から指される） | 整える（部品を外し、定義に `refreshOnLoad="1"`） |
| X5 名前の定義・データ接続 | `definedName@hidden`・外部を指す名前（`[1]` など）、`connections.xml` | 確認 |
| X6 見えない書式 | 表示形式 `;;;`、字の色と塗りの色が同じ | 確認 |

Excel の判断（実装 Task 5。公式の本文では確認していない）：
- X6 の色は、`rgb` は末尾 6 桁で比べる。塗りが無い（`patternType` が none）セルは背景を白とみなす。`theme="0"`（濃淡なし）は白、`theme="1"` は黒、`indexed` の 8 は黒・9 は白とみなし、ほかのテーマの色・濃淡のある色は、同じ指定どうしのときだけ同じとする。条件付き書式による色は見ていない。
- X5 の名前の定義のうち、`_xlnm.` で始まる決まった名前（印刷範囲など）は出さない。
- O2 のメモの図（VML）は、図形がすべて `ObjectType="Note"` のときだけ、部品とシートの `legacyDrawing` と関係を外す。ほかの図形（ボタンなど）が混ざっていれば外さず、その旨を知らせる。
| P1 ノート | `notesSlides/` | 整える（部品ごと外す。ノートの画像も外れる） |
| P2 非表示のスライド | `p:sld@show="0"` | 確認 |
| P3 スライドの外 | 図形の `a:off`・`a:ext` が `p:sldSz` の外 | 確認 |

PowerPoint の判断（実装 Task 6。公式の本文では確認していない）：
- P1 は、字（スライド番号などのフィールドの字を除く）か画像のあるノートだけを出し、外す。ノートが指していた部品のうち、ほかのどこからも指されなくなったもの（ノートだけが使っていた画像など）も外す。ノートのマスターは残す。
- P3 は、`p:spTree` の直下の図形だけを見る（グループの中の図形はグループの座標で書かれているため）。スライドからすっかり外に出たものだけを出し、はみ出しは出さない。
| C1・C2 | 本文・セル・スライド・ノート・コメント・プロパティ・ヘッダー・フッターの字 | 確認（`docs/types-text.md`） |

## 断るもの

- パスワード付き（中身が OLE の複合ファイル。頭が `D0 CF 11 E0`）：「パスワード付きの Office は調べられません」。
- Strict 形式（名前空間が `http://purl.oclc.org/ooxml/`）：「Strict 形式は調べられません」。
- DOCTYPE のある XML：「読めませんでした」（自前の XML の読み書きで扱わないため）。
- 展開後の合計が 200MB、部品の数が 10,000 を超えるもの（どちらも自分で決めた値）。
