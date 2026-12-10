# 動画（MP4・MOV）の型（V1〜V5）と置き場所

設計 §5.6。確認日はどれも 2026-12-06。

## 出典

| 資料 | 版・日付 | URL |
|---|---|---|
| Apple QuickTime File Format（Atoms・User data atoms・Metadata・Extensibility・QuickTime metadata keys・Location metadata・Movie/Track/Media header atoms・Timed metadata sample descriptions） | ページに版の記載なし（Copyright 2026。改訂履歴の最後は 2016-09-13） | https://developer.apple.com/documentation/quicktime-file-format |
| Google Camera Motion Metadata Spec（camm） | 更新日の記載を取得できなかった | https://developers.google.com/streetview/publish/camm-spec |
| GoPro GPMF parser（README） | 版の記載なし | https://github.com/gopro/gpmf-parser |
| @noble/hashes | 2.4.0（2026-08-27 公開。MIT。Node 20.19 以上） | https://registry.npmjs.org/@noble/hashes |
| 3GPP TS 26.244（`loci` などの 3GPP の箱） | **公式では確認できなかった**（本文は取得していない。ffmpeg 9.1 が MP4 の位置を `udta` の `loci` に書くことを実物で確かめた） | https://www.3gpp.org/ |
| ISO/IEC 14496-12（ISO base media file format） | **公式では確認できなかった**（ISO の無料公開の場所は閉じられ、iso.org の頁は取得できなかった） | — |
| Adobe XMP Specification Part 3 | 公式リポジトリに PDF はあるが、中の字を読めず**公式では確認できなかった** | https://github.com/adobe/XMP-Toolkit-SDK/tree/main/docs |

## 箱（atom）の決まり

| 項目 | 内容 | 出典 |
|---|---|---|
| 見出し | 大きさ 4 バイト＋種類 4 バイト。大きさ 1 なら後ろに 64 ビットの大きさ。大きさ 0 は最上位の最後の箱だけで、ファイルの終わりまで。大きさは 8 未満にならない | Apple「Atoms」 |
| 知らない箱 | 大きさを使って中ごと飛ばす | Apple「Atoms」 |
| `free`・`skip` | 予約の空き。`meta` の中では箱と箱の間に置けるが、**`ilst` の中の項目の間・項目の中には置けない** | Apple「Atoms」「Extensibility」 |
| `udta` | `moov`・`trak`（と `mdia`）の下に 1 つまで。© で始まる字の項目は「大きさ 2 バイト＋言語 2 バイト＋字」 | Apple「User data atoms」 |
| `meta` | `hdlr`（種類 `mdta`）・`keys`・`ilst`。`keys` は数＋（大きさ・名前空間 `mdta`・名前）の並び（番号は 1 から）。`ilst` の項目の種類は `keys` の番号で、中の `data` は型 4 バイト＋ロケール 4 バイト＋値 | Apple「Metadata」 |
| `mvhd`・`tkhd`・`mdhd` | 版 1 バイト・フラグ 3 バイトの後に、作成の時刻・更新の時刻（Apple の資料では 4 バイトずつ）。版 1 の 8 バイトずつの形は **ISO で確かめられなかった**（一般に知られた形として扱う） | Apple「Movie/Track/Media header atoms」 |

## 型

| 型 | 置き場所 | 扱い | 出典 |
|---|---|---|---|
| V1 位置情報 | `meta` の `com.apple.quicktime.location.ISO6709`（ISO 6709:2008 の形）・`location.name`・`location.note` など `location`・`direction` で始まる鍵、接頭辞の無い `location`、名前空間 `udta` の鍵 `©xyz`、`udta` の `loci`（3GPP。ffmpeg 9.1 が MP4 に書く）、`udta` の `©xyz`（`moov`・`trak` の下）。**`©xyz` は Apple の udta の表に無く、公式では確認できなかった**（ffmpeg などが書く） | 整える（高） | Apple「QuickTime metadata keys」「Location metadata」 |
| V2 機種・ソフト・撮影日・作者 | `udta` の `©mak`・`©swr`・`©day`・`©aut`・`©ART`・`auth`（3GPP）（`©mod` は Apple の表に無く**公式では確認できなかった**）、`meta` の `com.apple.quicktime.software`・`creationdate` と、ffmpeg が `use_metadata_tags` で書く接頭辞の無い `creation_time`・`encoder`、`meta` の `author`・`artist`、ISO の `meta`（`mdir`）の `ilst` の `©too`（`make`・`model` の鍵は Apple の鍵の表に無く**公式では確認できなかった**。iPhone などが書く） | 整える（確認） | Apple「User data atoms」「QuickTime metadata keys」 |
| V3 XMP | `uuid` と ISO の `meta` の `xml ` で中身が XMP のもの、`XMP_`。XMP の UUID（BE7ACFCB-97A9-42E8-9C71-999491E3AFAC）は**公式では確認できなかった**ので、UUID ではなく中身（`<x:xmpmeta` などの印）で見分ける | 整える（確認） | — |
| V4 作成・更新の日時 | `mvhd`・`tkhd`・`mdhd` の作成・更新の時刻 | 整える（0 にする。情報） | Apple「Movie/Track/Media header atoms」 |
| V5 位置の記録のトラック | `hdlr` の種類が `meta` のトラック（項目の種類を問わない。DJI・Sony なども含めるため）と、`stsd` の項目が `mebx`（Apple の時間つきメタデータ）・`camm`（Google。GPS を含められる）・`gpmd`（GoPro の GPMF。GPS を含む） | 確認（高。外すには作り直しが要る） | Apple「Timed metadata sample descriptions」、Google camm、GoPro README |

## 整え方（計画の Ruling 2 の結果）

- `udta` の項目（`©xyz` など）と `uuid`・`XMP_` は、同じ大きさの `free` に変え、中身を 0 で埋める。
- `meta` の `ilst` の項目は、Apple の資料が `ilst` の中に `free` を置くことを禁じているので、**`free` にせず、`data` の値の部分を 0 で埋める**（箱の作りと鍵は残る）。
- 日時は、その場で 0 にする。
- どれもファイルの大きさと `mdat` の位置を変えない。

## 上限（自分で決めた値）

一度にメモリに読む箱（`mdat` と 16MB を超える最上位の `free`・`skip`・`wide` 以外）の合計 64MB、箱の入れ子 16 段、箱の数 10 万。ファイル全体の大きさには上限を設けない。

## 読み直し（自分で決めた確かめ方）

- 整えた結果を最上位の箱から読み直して数え直す。ファイルの大きさと、`mdat` の位置・大きさが元と同じであること。
- 外した値（4 バイト以上のもの）が、`mdat` と大きな空き以外の箱に残っていないこと（見本表 `stbl` の中は、数の並びと偶然一致するので除く）。見つかれば保存させない。
- 網：検出の外に、ISO 6709 の形（`+35.68+139.76` など）の字や XMP の印が残っていないかを探す。調べるときに見つかれば「調べられなかった」に出し、整えたあとに残っていれば保存させない。
- 字の項目（`udta` の `©` の項目、3GPP の `titl`・`dscp`・`cprt`・`perf`・`auth`・`gnre`・`albm`、`ilst` の字の値）は、共通の検査（個人情報らしい字・禁止語・庁内のパスの形）にかける。
