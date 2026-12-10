// SPDX-License-Identifier: AGPL-3.0-only
// 本物の動画（ffmpeg で作る）で、整えたあとに位置・日時のタグが無く、映像と音が壊れていないことを確かめる。
// ffmpeg が無い環境では飛ばす。
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { inspectFile, tidyFile } from "../../../src/app/app.ts";

const hasFfmpeg = (() => {
  try {
    execFileSync("ffmpeg", ["-version"], { stdio: "ignore" });
    execFileSync("ffprobe", ["-version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
})();

const dir = mkdtempSync(join(tmpdir(), "kc-mp4-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const LOC = "+35.6812+139.7671+010.000/";
const run = (args: string[]) => execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { stdio: ["ignore", "ignore", "pipe"] });
const tags = (file: string) =>
  execFileSync("ffprobe", ["-v", "error", "-show_entries", "format_tags:stream_tags", "-of", "default=nw=1", file], { encoding: "utf8" });

const CASES: Array<{ name: string; args: string[] }> = [
  { name: "udta.mp4", args: ["-metadata", `location=${LOC}`, "-metadata", "creation_time=2026-01-02T03:04:05Z"] },
  {
    name: "keys.mov",
    args: ["-metadata", `com.apple.quicktime.location.ISO6709=${LOC}`, "-metadata", "com.apple.quicktime.model=Kakuu-1",
      "-metadata", "creation_time=2026-01-02T03:04:05Z", "-movflags", "use_metadata_tags"],
  },
];

describe.skipIf(!hasFfmpeg)("ffmpeg で作った動画", () => {
  for (const c of CASES) {
    it(`${c.name}：整えると位置・機種・日時のタグが無く、ffmpeg でエラー無しに最後まで読める`, async () => {
      const src = join(dir, c.name);
      run(["-f", "lavfi", "-i", "color=c=gray:s=64x64:d=1", "-f", "lavfi", "-i", "sine=d=1", "-shortest", "-c:v", "libx264", "-c:a", "aac", ...c.args, src]);
      expect(tags(src)).toContain("139.7671");
      const s = await inspectFile(c.name, new Blob([readFileSync(src)]));
      expect(s.error).toBeUndefined();
      expect(s.findings.some((f) => f.typeId === "V1")).toBe(true);
      const t = await tidyFile(s, true);
      expect(t.tidyError).toBeUndefined();
      expect(t.result!.ok).toBe(true);
      const out = join(dir, `out-${c.name}`);
      writeFileSync(out, new Uint8Array(await t.result!.blob!.arrayBuffer()));
      const after = tags(out);
      expect(after).not.toContain("139.7671");
      expect(after).not.toContain("Kakuu");
      expect(after).not.toContain("2026-01-02");
      const err = execFileSync("ffmpeg", ["-v", "error", "-i", out, "-f", "null", "-"], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
      expect(err).toBe("");
    });
  }
});
