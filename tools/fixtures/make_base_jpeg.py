# SPDX-License-Identifier: AGPL-3.0-only
# テスト用の土台の JPEG（16x16 の単色、Exif なし）を作る。架空の内容だけ。
# 標準ライブラリで BMP を書き、macOS の sips で JPEG にする（Pillow を使わない）。
import os, struct, subprocess, sys, tempfile

out = sys.argv[1] if len(sys.argv) > 1 else "test/fixtures/jpeg/base-16x16.jpg"
w = h = 16
row = bytes([40, 120, 200]) * w  # BMP は B, G, R の順（RGB 200,120,40）
pixels = row * h
header = b"BM" + struct.pack("<IHHI", 54 + len(pixels), 0, 0, 54)
info = struct.pack("<IiiHHIIiiII", 40, w, h, 1, 24, 0, len(pixels), 2835, 2835, 0, 0)
with tempfile.TemporaryDirectory() as d:
    bmp = os.path.join(d, "base.bmp")
    with open(bmp, "wb") as f:
        f.write(header + info + pixels)
    jpg = os.path.join(d, "base.jpg")
    subprocess.run(["sips", "-s", "format", "jpeg", "-s", "formatOptions", "90", bmp, "--out", jpg], check=True, capture_output=True)
    with open(jpg, "rb") as f:
        b = f.read()

# sips が付ける APP1（Exif）・APP13（Photoshop）を外し、APP0（JFIF）と画素の部分だけにする
res, i = b[:2], 2
while i < len(b):
    m = b[i + 1]
    if m == 0xDA:
        res += b[i:]
        break
    seg_len = int.from_bytes(b[i + 2:i + 4], "big")
    if m not in (0xE1, 0xED):
        res += b[i:i + 2 + seg_len]
    i += 2 + seg_len
with open(out, "wb") as f:
    f.write(res)
