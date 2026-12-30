/**
 * 应用版本号的唯一来源（第二十八轮）：package.json 的 `version` 字段。
 *
 * 以前版本号硬编码在 5 个地方（CLI `--version` / MCP SERVER_INFO / `asr://schema/op` /
 * CLI 新建文档的 meta.appVersion / 空白文档模板的 meta.appVersion），发版时得人肉逐个同步。
 * 现在统一从这里读（`APP_VERSION`），改版本只需 `npm run bump -- <patch|minor|major|x.y.z>`。
 * 构建时 esbuild / vite 会把 package.json 内联进产物，运行时不读文件。
 */
import pkg from '../../package.json';

export const APP_VERSION: string = (pkg as { version?: string }).version || '0.0.0';