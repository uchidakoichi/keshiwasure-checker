// SPDX-License-Identifier: AGPL-3.0-only
// 手元のサーバー（起動役）との通信。fetch を使ってよいのはこのファイルだけ。
// 送れるのは設定とログの文だけで、ファイルの中身・ファイル名・見つけた字は送らない。

const HEADERS = { "X-KWC": "1", "Content-Type": "application/json" };

/** message には種類と場所だけを入れる。送れなくても例外を投げない */
export async function logEvent(level: "info" | "warn" | "error", message: string): Promise<void> {
  try {
    await fetch("/api/log", { method: "POST", headers: HEADERS, body: JSON.stringify({ level, message: message.slice(0, 2000) }) });
  } catch {
    // 開発サーバーなど、起動役が無いときは何もしない
  }
}

/** 設定を読む。起動役が無い・読めないときは null */
export async function loadSettings(): Promise<unknown> {
  try {
    const r = await fetch("/api/settings", { headers: HEADERS });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

/** 設定を書く。送るのは設定の値だけ（ファイルの中身・名前は入れない）。書けたら true */
export async function saveSettings(settings: Record<string, unknown>): Promise<boolean> {
  try {
    const r = await fetch("/api/settings", { method: "PUT", headers: HEADERS, body: JSON.stringify(settings) });
    return r.ok;
  } catch {
    return false;
  }
}

/** 起動役の名前と版を読む。起動役が無い・読めないときは null */
export async function ping(): Promise<{ app: string; version: string } | null> {
  try {
    const r = await fetch("/api/ping", { headers: HEADERS });
    if (!r.ok) return null;
    const o = (await r.json()) as Record<string, unknown>;
    return typeof o.app === "string" && typeof o.version === "string" ? { app: o.app, version: o.version } : null;
  } catch {
    return null;
  }
}

/** 起動役を止める（黒い窓が閉じる）。止められたら true */
export async function shutdown(): Promise<boolean> {
  try {
    const r = await fetch("/api/shutdown", { method: "POST", headers: HEADERS, body: "{}" });
    return r.ok;
  } catch {
    return false;
  }
}
