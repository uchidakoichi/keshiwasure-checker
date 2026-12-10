// SPDX-License-Identifier: AGPL-3.0-only
// 画面から開く説明書・更新履歴・ライセンスの文。ビルドのときに中へ取り込む（庁内PCで外を見に行かないため）。
// 大きいので、「このアプリについて」を開いたときだけ読み込む。
import manual from "../../docs/manual.md?raw";
import changelog from "../../CHANGELOG.md?raw";
import license from "../../LICENSE?raw";
import thirdParty from "../../docs/licenses.md?raw";
import pdfLib from "../../node_modules/pdf-lib/LICENSE.md?raw";
import fflate from "../../node_modules/fflate/LICENSE?raw";
import nobleHashes from "../../node_modules/@noble/hashes/LICENSE?raw";
import pdfjs from "../../node_modules/pdfjs-dist/LICENSE?raw";
import cmaps from "../../node_modules/pdfjs-dist/cmaps/LICENSE?raw";

export const docs = {
  manual,
  changelog,
  license,
  thirdParty,
  partLicenses: [
    ["pdf-lib（MIT）", pdfLib],
    ["fflate（MIT）", fflate],
    ["@noble/hashes（MIT）", nobleHashes],
    ["pdfjs-dist（Apache-2.0）", pdfjs],
    ["Adobe の CMap（BSD-3-Clause）", cmaps],
  ] as Array<[string, string]>,
};
