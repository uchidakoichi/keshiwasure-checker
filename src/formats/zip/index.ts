// SPDX-License-Identifier: AGPL-3.0-only
// ZIP の処理（設計 §5.7。型の置き場所は docs/types-zip.md）。
// 中のファイルには、それぞれの形式の処理を inspect-core でそのままかける（Z1）。中の型の番号はそのまま使い、
// 項目に inner（中のパス）を付ける。中のファイルは 1 つずつ解き、整えたものから ZipWriter に渡す。
import { ja } from "../../strings/ja.ts";
import type { Finding, NotChecked, TypeCount } from "../../common/types.ts";
import { checkText, DEFAULT_RULES, type TextRules } from "../../common/textcheck.ts";
import { HandlerError, type FormatHandler, type Inspected, type Tidied } from "../handler.ts";
import { inspectBytes, tidyBytes, type InspectError } from "../inspect-core.ts";
import { openArchive, ZipError, ZipWriter, type Archive } from "./archive.ts";

const isZipHead = (h: Uint8Array) => h.length >= 4 && h[0] === 0x50 && h[1] === 0x4b && ((h[2] === 3 && h[3] === 4) || (h[2] === 5 && h[3] === 6));

/** Z2 の余計なファイル（名前の最後。大文字と小文字を区別しない）と、__MACOSX/ の下 */
const JUNK = new Set(["thumbs.db", "desktop.ini", ".ds_store"]);
const underMac = (name: string) => name.split("/")[0] === "__MACOSX";
const isJunk = (name: string) => underMac(name) || JUNK.has(name.slice(name.lastIndexOf("/") + 1).toLowerCase());

function open(bytes: Uint8Array): Archive {
  try {
    return openArchive(bytes);
  } catch (e) {
    if (e instanceof ZipError) throw new HandlerError("unreadable", e.code === "tooBig" ? ja.errors.zip.tooBig : undefined);
    throw e;
  }
}
function read(a: Archive, e: Archive["entries"][number]): Uint8Array {
  try {
    return a.read(e);
  } catch (err) {
    if (err instanceof ZipError) throw new HandlerError("unreadable");
    throw err;
  }
}

const Z5_REASON: Record<InspectError | "encrypted" | "nested", string> = {
  encrypted: "暗号化されていて調べられません",
  nested: "ZIP の中の ZIP の、さらに中の ZIP は調べません",
  unsupported: "このアプリでは調べられない形式です",
  unreadable: "読めませんでした",
  timeout: "時間内に調べ終わりませんでした",
  ambiguous: "2 つ以上の形式として開ける作りのため調べられません",
};

type Scan = { findings: Finding[]; notChecked: NotChecked[] };

const z = (typeId: string, action: Finding["action"], where: string, preview?: string): Finding =>
  ({ format: "zip", typeId, severity: "check", action, where, ...(preview ? { preview } : {}) });

/** 中のファイルの項目に、中のパスを付ける（ZIP の中の ZIP の項目は「外/中」にする） */
function lift(f: Finding, path: string, keepable: (f: Finding) => boolean): Finding {
  if (f.inner) return { ...f, where: `${path}/${f.where}`, inner: { path: `${path}/${f.inner.path}`, keepable: f.inner.keepable } };
  if (f.format === "zip") return { ...f, where: `${path}/${f.where}`, inner: { path, keepable: keepable(f) } };
  return { ...f, where: `${path}・${f.where}`, inner: { path, keepable: keepable(f) } };
}

export function createZipHandler(inner: () => FormatHandler[], depth = 0): FormatHandler {
  async function scan(bytes: Uint8Array, rules: TextRules): Promise<Scan> {
    const a = open(bytes);
    const findings: Finding[] = [];
    const notChecked: NotChecked[] = [];
    if (a.comment.length > 0) findings.push(z("Z3", "remove", "ZIP 全体のコメント"));
    const withExtra = a.entries.filter((e) => e.extraIds.length > 0 || e.commentLength > 0).length;
    if (withExtra > 0) findings.push(z("Z3", "remove", `付加の情報のあるファイル（${withExtra} 個）`));
    // 目録から指されていないデータ（後ろの付け足しなど）は、書き出すときに写らないので Z3 として外す
    if (a.strayBytes > 0) findings.push(z("Z3", "remove", `目録に無いデータ（${a.strayBytes} バイト）`));
    if (a.localMismatch > 0) findings.push(z("Z3", "remove", `名前が目録と食い違うファイル（${a.localMismatch} 個）`));
    let encrypted = false;
    for (const e of a.entries) {
      for (const h of checkText(e.name.replace(/\/$/, ""), rules).hits) findings.push(z("Z4", "review", e.name, h.preview));
      if (e.dir) continue;
      if (isJunk(e.name)) { findings.push(z("Z2", "remove", e.name)); continue; }
      if (e.encrypted) { encrypted = true; findings.push(z("Z5", "review", `${e.name}・${Z5_REASON.encrypted}`)); continue; }
      const r = await inspectBytes(e.name, read(a, e), inner(), rules);
      if (r.error) {
        const nested = r.error === "unsupported" && depth >= 1 && /\.zip$/i.test(e.name);
        findings.push(z("Z5", "review", `${e.name}・${nested ? Z5_REASON.nested : r.error === "unreadable" && r.errorMessage ? r.errorMessage : Z5_REASON[r.error]}`));
        continue;
      }
      const keepable = (f: Finding) => f.action !== "remove" || (r.keepableTypes.has(f.typeId) && !(f.format === "jpeg" && f.group));
      // 中のファイルの名前は Z4 で調べるので、中の F1 は出さない
      for (const f of r.findings) if (f.typeId !== "F1") findings.push(lift(f, e.name, keepable));
      for (const n of r.notChecked) notChecked.push({ ...n, reason: `${e.name}：${n.reason}` });
    }
    if (encrypted) notChecked.push({ typeId: "Z5", label: ja.types.Z5!.name, reason: ja.errors.zip.encryptedNotChecked });
    return { findings, notChecked };
  }

  return {
    format: "zip",
    accepts: (name, head) => /\.zip$/i.test(name) && isZipHead(head),
    // Z3 は書き出すときに必ず外れる（付加の欄を残して書けない）ので、印を外させない
    keepable: (f) => (f.inner ? f.inner.keepable : f.typeId === "Z2"),
    async inspect(bytes, ctx): Promise<Inspected> {
      return scan(bytes, ctx?.rules ?? DEFAULT_RULES);
    },
    async tidy(bytes, removeTypes, opts): Promise<Tidied> {
      const rules = opts.rules ?? DEFAULT_RULES;
      const before = await scan(bytes, rules);
      const a = open(bytes);
      if (a.entries.some((e) => e.encrypted)) throw new HandlerError("unreadable", ja.errors.zip.encrypted);
      const dropJunk = removeTypes.has("Z2");
      const w = new ZipWriter();
      const notDone: string[] = [];
      const notChecked: NotChecked[] = [];
      /** 整えた中のファイル（読み直しで読めなければ「0 件」と言えない） */
      const tidied = new Set<string>();
      for (const e of a.entries) {
        if (dropJunk && (isJunk(e.name) || (e.dir && underMac(e.name)))) continue;
        if (e.dir) { w.add({ name: e.name, dir: true, dosTime: e.dosTime, dosDate: e.dosDate }); continue; }
        let data = read(a, e);
        const mine = before.findings.some((f) => f.action === "remove" && f.inner && (f.inner.path === e.name || f.inner.path.startsWith(`${e.name}/`)));
        if (mine) {
          const r = await inspectBytes(e.name, data, inner(), rules);
          // 1 回目に見つけたものを整えられないまま写すと、読み直しで「0 件」に見えることがあるので止める
          if (!r.format || r.error) throw new HandlerError("unreadable", ja.errors.zip.innerFailed(e.name, r.errorMessage));
          tidied.add(e.name);
          try {
            const t = await tidyBytes({ name: e.name, format: r.format, bytes: data, findings: r.findings, removeTypes: new Set([...r.removeTypes].filter((id) => removeTypes.has(id))), keepableTypes: r.keepableTypes, rules }, opts.keepOrientation, inner());
            data = t.bytes;
            for (const d of t.notDone) notDone.push(`${e.name}：${d}`);
            for (const n of t.notChecked) notChecked.push({ ...n, reason: `${e.name}：${n.reason}` });
          } catch (err) {
            if (err instanceof HandlerError) throw new HandlerError("unreadable", ja.errors.zip.innerFailed(e.name, err.userMessage));
            throw err;
          }
        }
        w.add({ name: e.name, dir: false, data, dosTime: e.dosTime, dosDate: e.dosDate });
      }
      let out: Uint8Array;
      try {
        out = w.finish();
      } catch (e) {
        if (e instanceof ZipError) throw new HandlerError("unreadable", ja.errors.zip.tooBig);
        throw e;
      }
      // 読み直し：書き出した ZIP を最初から開き、中の全部に各形式の検査をかけ直す
      const after = await scan(out, rules);
      const lost = after.findings.find((f) => f.typeId === "Z5" && [...tidied].some((n) => f.where.startsWith(`${n}・`) || f.where.startsWith(`${n}/`)));
      if (lost) throw new HandlerError("unreadable", ja.errors.zip.innerFailed(lost.where.split("・")[0]!, ja.errors.zip.rereadFailed));
      return { bytes: out, counts: countTypes(before.findings, after.findings, removeTypes), notChecked: [...notChecked, ...after.notChecked], notDone };
    },
  };
}

/** 型ごとの前→後（中の複数のファイルの同じ型は足し合わせる。計画の Ruling 2） */
export function countTypes(before: Finding[], after: Finding[], removeTypes: Set<string>): TypeCount[] {
  const ids = [...new Set([...before, ...after].map((f) => f.typeId))];
  return ids.map((id) => {
    const b = before.filter((f) => f.typeId === id);
    const a = after.filter((f) => f.typeId === id);
    if (b.some((f) => f.action === "remove")) {
      const reviewAfter = a.filter((f) => f.action !== "remove").length;
      return { typeId: id, before: b.filter((f) => f.action === "remove").length, after: a.filter((f) => f.action === "remove").length, action: "remove", kept: !removeTypes.has(id), ...(reviewAfter ? { reviewAfter } : {}) };
    }
    return { typeId: id, before: b.length, after: a.length, action: (b[0] ?? a[0])!.action, kept: false };
  });
}
