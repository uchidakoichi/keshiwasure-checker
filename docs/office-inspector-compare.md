# Office の「ドキュメント検査」との比べ

出典：Microsoft サポート「Remove hidden data and personal information by inspecting documents, presentations, or workbooks」（https://support.microsoft.com/en-us/office/collab-files/remove-hidden-data-and-personal-information-by-inspecting-documents-presentations-or-workbooks 、更新日の表示なし、対象：Microsoft 365・Office 2016〜2024、2026-12-05 に確認）。

| 項目 | Office の検査 | このアプリ |
|---|---|---|
| 文書のプロパティ・個人情報 | 消す | 整える（O1） |
| コメント | 消す | 整える（O2） |
| インクの注釈 | 消す | 確認だけ（O2。置き場所を公式で確かめられなかったため） |
| Word の変更履歴 | 消す | 整える（すべて承認した状態にする。W1） |
| Word の隠し文字 | 消す（フォントの「隠し文字」だけ。白い字などは見つけない） | 整える（W2）。白い字は Excel だけ候補にする（X6） |
| ヘッダー・フッター・透かし | 消す | 確認だけ（W4） |
| カスタム XML | 消す | 整える（O6） |
| Excel の非表示の行・列・シート | 消す | 確認だけ（X1・X2。消すと計算が変わるため） |
| Excel の外部参照・埋め込み・マクロ・ピボットの記録 | 見つけるが消さない | 外部参照・埋め込みは確認、マクロは警告、ピボットの記録は整える（X4） |
| PowerPoint のノート | 消す（ノートの画像は消せない） | 整える（P1。ノートの画像も外れる） |
| スライドの外のもの | 消す（アニメーション付きは見つけない） | 確認だけ（P3） |
| 編集の識別子（rsid）・文書変数 | 対象外 | 整える（W3） |
| 画像の撮影情報 | 対象外 | 整える（O4） |
| テンプレートの場所 | 一部 | 整える（O5） |
| 個人情報らしい字・禁止語 | 対象外 | 確認（C1・C2） |
| 整えたあとの読み直し | 「再検査」を手で | 自動で、古い値の残りまで探す |

→ 重ねて使う前提です。Office の検査を先にかけ、このアプリで残りと読み直しを確かめる順を勧めます。
