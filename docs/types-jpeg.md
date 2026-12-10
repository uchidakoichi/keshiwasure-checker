# JPEG の型と置き場所

設計 §5.3 の型が、JPEG のどこに入るかをまとめます。実装はこの表に従います。

## 出典の確認の状態（2026-12-05）

| 資料 | 確かめたこと | 状態 |
|---|---|---|
| ITU-T T.81（= ISO/IEC 10918-1）https://www.itu.int/rec/T-REC-T.81 | 現行は T.81 (09/92) と Corrigendum 1 (01/04)。ページの更新日は 2020-09-25 | **本文は有料のため、公式では確認できなかった**（マーカーの番号・長さの欄の決まり・0xFF の後ろの 0x00） |
| ITU-T T.871（JFIF）https://www.itu.int/rec/T-REC-T.871 | 現行は T.871 (05/11) と Erratum 1 (03/13) | **本文は取得できず、公式では確認できなかった**（APP0 の `JFIF\0`） |
| CIPA DC-008-2026（Exif 3.1、2026 年 1 月発行。JEITA CP-3451H と同等）日本語版。本人が CIPA の配布ページから取得（2026-12-05） | 下の「Exif（APP1）の中」の表すべてと、APP1・APP2・APP11 の並び | **確認済み（2026-12-05）**。節の番号は表の中に書く |
| XMP Specification Part 3（Adobe）https://github.com/adobe/XMP-Toolkit-SDK/blob/main/docs/XMPSpecificationPart3.pdf | 題名と Copyright 2013 | **本文の字を取り出せず、公式では確認できなかった**（APP1 の名前空間の字） |

- Exif（APP1）の中の値は、CIPA DC-008-2026 の本文で確かめました。
- マーカの番号・長さの欄・`JFIF\0`・XMP の名前空間の字は、ITU と Adobe の本文を読めていないため、**一般に知られている値（自分の知識）**のままです。

## 区切り（マーカー）

| マーカー | 名前 | 扱い |
|---|---|---|
| FFD8 | SOI（始まり） | 残す |
| FFE0 + `JFIF\0` | JFIF | 残す |
| FFE1 + `Exif\0\0` | Exif（J1〜J4 が入る） | 作り直す（向きだけ残す） |
| FFE1 + `http://ns.adobe.com/xap/1.0/\0` | XMP（J5） | 第3段で整える |
| FFE1 + `http://ns.adobe.com/xmp/extension/\0` | 拡張 XMP（J5） | 第3段で整える |
| FFE2 + `ICC_PROFILE\0` | 色の情報 | 残す |
| FFE2 + `MPF\0` | 複数画像（J8） | 第3段で整える |
| FFED + `Photoshop 3.0\0` | IPTC（J6） | 第3段で整える |
| FFEE + `Adobe` | Adobe（色の変換） | 残す |
| FFFE | コメント（J7） | 第3段で整える |
| FFDB・FFC0〜FFCF（FFC4・FFC8・FFCC を除く SOF）・FFC4・FFDD・FFDA | 画素の部分 | 触らない |
| FFD9 | EOI（終わり） | 残す。後ろのバイトは J9 |

- 区切りの長さの欄は 2 バイト（大きい桁が先）で、長さの欄そのものを含み、マーカーの 2 バイトは含まない。
- SOS のあとの圧縮データの中の `FF00` は、データの FF。`FFD0`〜`FFD7` は区切り直し（RST）で、区切りの終わりではない。

## Exif（APP1）の中（CIPA DC-008-2026 で確認）

| 項目 | 値 | 出典（節） |
|---|---|---|
| 頭 | `Exif` の 4 バイトのあとに 00.H を 2 バイト（6 バイト）、続いて TIFF の見出し | 4.7.2.3 |
| TIFF の見出し | `II`（4949.H）か `MM`（4D4D.H）、`002A.H`、0th IFD の位置（4 バイト。TIFF の見出しの頭から数える。直後なら 00000008.H） | 4.5.2 表 1 |
| IFD | 項目の数（2 バイト）、項目（1 つ 12 バイト：タグ 0-1・型 2-3・数 4-7・値か位置 8-11）、次の IFD の位置（4 バイト）。項目はタグの番号の小さい順 | 4.6.2 |
| 0th IFD の次の IFD | 1st IFD（縮小画像）の位置。1st IFD が無ければ 00000000.H | 4.5.2 |
| 向き | タグ 274（112.H）、SHORT、数 1。値は 1〜8 | 4.6.5（表）・4.6.5.1.6 |
| Exif IFD の位置 | タグ 34665（8769.H）、LONG、数 1 | 4.6.3.1.1 |
| GPS IFD の位置（J1） | タグ 34853（8825.H）、LONG、数 1 | 4.6.3.2.1 |
| 緯度・経度 | GPS IFD のタグ 2（GPSLatitude）・4（GPSLongitude）、RATIONAL × 3。目的地の緯度・経度（タグ 20・22）もある | 4.6.7 |
| 縮小画像（J3） | 1st IFD の 513（201.H。JPEGInterchangeFormat）・514（202.H。JPEGInterchangeFormatLength）。縮小画像は SOI〜EOI の JPEG で、APPn・COM は入れない | 4.6.5（表）・4.6.5.2.4〜5 |
| APP1 の大きさ | APP1 マーカ・識別コード・本体を含めて 64KByte を超えない | 4.5.4 |

### 並び（CIPA DC-008-2026 4.5.4・4.7.2.1）

- 規格では、APP1 は SOI の直後、APP2 は APP1 の直後、APP11 は APP1・APP2 の後ろ。
- ただし実物では、JFIF（APP0）が SOI の直後にあり、その後ろに Exif の APP1 が来るものも多い（このリポジトリの土台の JPEG もそう）。読むときは並びを前提にせず、識別コードで見分ける。整えるときは、元の Exif があった位置に入れ直す。

### 第3段で足す型の候補（規格で見つかったもの）

| 区切り | 中身 | 出典 |
|---|---|---|
| APP2 + `FPXR` | Flashpix の拡張データ（音声など）。64KByte を超えると複数の APP2 に分かれる | 4.7.3 |
| APP2 + MPF の識別コード | オリジナル保持用画像（MP フォーマット）。別の画像が後ろに付く | 4.7.4・附属書 K |
| APP11 | JPEG の Box 形式（アノテーションのデータ） | 4.7.5 |

## 型ごとの置き場所（第3段）

| 型 | 置き場所 | 出典 |
|---|---|---|
| J1 位置情報 | IFD0 の GPS IFD の位置（34853） | CIPA DC-008-2026 4.6.3.2.1 |
| J2 撮影の情報 | IFD0：ImageDescription 270・Make 271・Model 272・Software 305・DateTime 306・Artist 315・Copyright 33432（4.6.5 の表、PDF の 42 ページ）、HostComputer 316（TIFF 6.0 p.34）、Windows のプロパティ XPTitle〜XPSubject 40091〜40095（**公式では確認できなかった**）。Exif IFD：UserComment 37510・DateTimeOriginal 36867・DateTimeDigitized 36868・OffsetTime 36880〜36882・SubSecTime 37520〜37522・ImageUniqueID 42016・CameraOwnerName 42032・BodySerialNumber 42033・LensSpecification 42034・LensMake 42035・LensModel 42036・LensSerialNumber 42037（4.6.6、PDF の 57〜58 ページ） | CIPA DC-008-2026・TIFF 6.0 |
| J3 縮小画像 | IFD1 の 513・514（4.6.5.2.4〜5）。JFIF の縮小画像の寸法（APP0 の 13・14 バイト目）、JFIF 拡張 `JFXX\0` | Exif は CIPA。JFIF は**公式では確認できなかった**（ITU-T T.871 は有料） |
| J4 メーカー独自のデータ | Exif IFD の MakerNote 37500 | CIPA DC-008-2026 4.6.6 |
| J5 XMP | APP1 `http://ns.adobe.com/xap/1.0/\0`・`http://ns.adobe.com/xmp/extension/\0` | **公式では確認できなかった**（XMP Part 3 を読めていない） |
| J6 IPTC | APP13 `Photoshop 3.0\0` | **公式では確認できなかった** |
| J7 コメント | COM（FFFE） | **公式では確認できなかった**（ITU-T T.81 は有料） |
| J8 複数画像 | APP2 `MPF\0`（CIPA DC-008-2026 4.5.4・4.7.4） | CIPA DC-008-2026。MPF の中身（CIPA DC-007）は確認していない |
| J9 終わりの後ろ | EOI（FFD9）の後ろのバイト | — |
| J10 そのほかの APPn | JFIF・JFXX・Exif・XMP・ICC_PROFILE・MPF・Photoshop 3.0・Adobe 以外の APP0〜APP15 | このアプリで決めた分け方 |

- J1〜J4 は 1 つの Exif の中にあるため、別々には外せません（画面では印をまとめて付け外しします）。どれかを整えると Exif 全体を外し、向きだけの最小の Exif を入れ直します。
- J8 と J9 は、MPF があるときは後ろのデータが 2 枚目以降の画像なので、まとめて付け外しします。

## 一覧の外の欄（J2 に含める）
- Exif の中に、向き（SHORT 1 個）と画像の形の欄（`src/formats/exif-rules.ts`）のほかに何か入っていれば、型の一覧に無い欄でも J2 とします。欄の番号が一覧にあっても、型と数が普通の形でなければ（字を入れた解像度の欄・SHORT で書いた Exif IFD の位置・IFD0 の縮小画像の位置など）J2 です。判定は `entryOk`（`src/formats/exif-rules.ts`）。PNG の G2 も同じ考え方です。
