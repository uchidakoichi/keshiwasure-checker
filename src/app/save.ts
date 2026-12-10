// SPDX-License-Identifier: AGPL-3.0-only
type SavePicker = (o: { suggestedName: string }) => Promise<{ name?: string; createWritable(): Promise<{ write(d: Uint8Array | Blob): Promise<void>; close(): Promise<void> }> }>;

/** 保存先を選べるときは選ばせ、選べないときはダウンロードにする。元のファイルは書き換えない */
/** data が Blob（動画）のときは、書き込みに Blob を渡して流しながら書く。保存した名前（保存の窓で変えられる）を返し、取り消したときは false */
export async function saveFile(name: string, data: Uint8Array | Blob): Promise<string | false> {
  const picker = (window as unknown as { showSaveFilePicker?: SavePicker }).showSaveFilePicker;
  if (picker) {
    try {
      const h = await picker({ suggestedName: name });
      const w = await h.createWritable();
      await w.write(data);
      await w.close();
      return h.name || name;
    } catch (e) {
      if (e instanceof DOMException && e.name === "AbortError") return false; // 取り消した
      throw e;
    }
  }
  const url = URL.createObjectURL(data instanceof Blob ? data : new Blob([data as Uint8Array<ArrayBuffer>]));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  return name; // ダウンロードは、同じ名前があればブラウザが名前を変えることがある
}
