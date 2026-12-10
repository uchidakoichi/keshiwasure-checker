// SPDX-License-Identifier: AGPL-3.0-only
// 画面と VM（Edge）での確かめ用に、架空の動画を local/vm/ に書く（local/ は .gitignore 済み）。
// - mp4.mp4：ffmpeg で作った 1 秒の再生できる動画（位置 loci・日時・題名）＋最後に XMP の uuid
// - mov.mov：ffmpeg で作った MOV（Apple の meta の位置・機種・日時）＋最後に XMP の uuid
// - v5.mp4：箱の組み立てで V1〜V5 を全部入れたもの（映像の中身は無く、再生はできない）
// - big.mp4（--big のときだけ）：mdat を 4.5GB にしたもの（大きさ 1 の mdat、中身は 0。moov は後ろ）。流しながら書く
// 使い方：node tools/fixtures/make-mp4.ts [--big]
import { execFileSync } from "node:child_process";
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync, writeSync } from "node:fs";
import { box, buildMp4, cat, fourcc, ftyp, header, qtMeta, trak, u32, u64, udtaText, xmpPacket, xmpUuid } from "../../test/helpers/mp4-builder.ts";

const out = new URL("../../local/vm/", import.meta.url);
mkdirSync(out, { recursive: true });
const p = (name: string) => new URL(name, out).pathname;
const LOC = "+35.6812+139.7671+010.000/";
const xmp = xmpUuid(xmpPacket('<rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description xmlns:xmp="http://ns.adobe.com/xap/1.0/" xmp:CreatorTool="架空の編集ソフト"/></rdf:RDF>'));

const ffmpeg = (name: string, args: string[]) => {
  execFileSync("ffmpeg", ["-v", "error", "-y", "-f", "lavfi", "-i", "color=c=gray:s=320x240:d=1", "-f", "lavfi", "-i", "sine=d=1", "-shortest",
    "-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac", "-metadata", "creation_time=2026-01-02T03:04:05Z", ...args, p(name)]);
  writeFileSync(p(name), cat([readFileSync(p(name)), xmp]));
};
ffmpeg("mp4.mp4", ["-metadata", `location=${LOC}`, "-metadata", "title=部外秘 架空の記録"]);
ffmpeg("mov.mov", ["-metadata", `com.apple.quicktime.location.ISO6709=${LOC}`, "-metadata", "com.apple.quicktime.model=Kakuu-1", "-movflags", "use_metadata_tags"]);

writeFileSync(p("v5.mp4"), buildMp4({
  created: 3_850_000_000,
  moovUdta: [udtaText("©xyz", LOC), udtaText("©mak", "架空カメラ社"), udtaText("©day", "2026-01-02")],
  meta: [["com.apple.quicktime.location.ISO6709", LOC], ["com.apple.quicktime.model", "架空機種"]],
  traks: [trak({ created: 3_850_000_000 }), trak({ handler: "meta", entry: "mebx" })],
  top: [xmp],
}));

if (process.argv.includes("--big")) {
  const SIZE = 4.5 * 1024 ** 3;
  const CHUNK = new Uint8Array(64 * 1024 * 1024);
  const file = p("big.mp4");
  rmSync(file, { force: true });
  const fd = openSync(file, "w");
  writeSync(fd, ftyp());
  writeSync(fd, cat([u32(1), fourcc("mdat"), u64(16 + SIZE)]));
  for (let left = SIZE; left > 0; left -= CHUNK.length) writeSync(fd, CHUNK, 0, Math.min(left, CHUNK.length));
  const co64 = box("co64", u32(0), u32(1), u64(ftyp().length + 16));
  const moov = box("moov", header("mvhd", 0, 3_850_000_000, 3_850_000_000),
    box("trak", header("tkhd", 0, 3_850_000_000, 3_850_000_000), box("mdia", header("mdhd", 0, 0, 0), box("minf", box("stbl", co64)))),
    box("udta", udtaText("©xyz", LOC)), qtMeta([["com.apple.quicktime.location.ISO6709", LOC]]));
  writeSync(fd, moov);
  closeSync(fd);
}
console.log(`wrote ${out.pathname}`);
