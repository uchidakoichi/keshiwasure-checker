# 使っている外部の部品とライセンス

このアプリ（消し忘れチェッカー）は AGPL-3.0-only です（`LICENSE`）。

| 部品 | 版 | ライセンス | 用途 | 出典 |
|---|---|---|---|---|
| お守りPDF（pdf-prepublish-check） | コミット `18ae6cb`（`vendor/omamori`、git submodule） | AGPL-3.0-only | PDF の検査・整える・読み直しのエンジン。名前とロゴは使っていません | https://github.com/kazunari-kamide/pdf-prepublish-check |
| pdfjs-dist（PDF.js） | 6.4.299 | Apache-2.0 | PDF を読む・字を取り出す・画像を解く | https://github.com/mozilla/pdf.js |
| Adobe の CMap（pdfjs-dist の `cmaps/`） | pdfjs-dist 6.4.299 に同梱 | BSD-3-Clause（`cmaps/LICENSE`） | 埋め込みのない日本語の書体の字を読む | pdfjs-dist に同梱 |
| JBIG2・OpenJPEG の部品（pdfjs-dist の `wasm/`） | pdfjs-dist 6.4.299 に同梱 | 同じフォルダの `LICENSE_*` | PDF の中の画像を解く | pdfjs-dist に同梱 |
| pdf-lib | 1.17.1 | MIT | PDF を整える（お守りPDF が使う） | https://github.com/Hopding/pdf-lib |
| fflate | 0.8.3 | MIT | Office と ZIP の中身を解く・圧縮する | https://github.com/101arrowz/fflate |
| @noble/hashes | 2.4.0 | MIT | 大きなファイル（動画）の SHA-256 を、少しずつ読みながら出す | https://github.com/paulmillr/noble-hashes |

ライセンスの文は、配る物の `LICENSE.txt`、`licenses/` のフォルダ（pdf-lib・fflate・@noble/hashes）と、PDF.js の部品のフォルダ（`app/pdfjs/<版の印>/`）に入っています。

PDF の検査は、お守りPDF（AGPL-3.0-only）のコードを使っています。
