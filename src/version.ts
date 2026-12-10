// SPDX-License-Identifier: AGPL-3.0-only
declare const __APP_VERSION__: string;
/** 版の書き場所は package.json の 1 か所。ビルド時に Vite の define で入る */
export const APP_VERSION: string = typeof __APP_VERSION__ === "string" ? __APP_VERSION__ : "dev";
