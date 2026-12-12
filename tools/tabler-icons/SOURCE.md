Tabler Icons — 图标来源与许可
==============================

本目录是 Asoar 图标几何的上游缓存，供 tools/gen-icons.mjs 生成
src/ui/icons.ts 使用。

来源
----
  项目：Tabler Icons（https://tabler.io/icons）
  版本：v3.49.0（npm 包 @tabler/icons）
  取用：outline 集（本项目只用 outline，未使用 filled）
  原始地址：https://unpkg.com/@tabler/icons@3.49.0/icons/outline/<name>.svg
  许可全文：本目录 LICENSE

许可
----
  MIT License — Copyright (c) 2020-2026 Paweł Kuna

  按 MIT 条款使用：版权与许可声明已收入仓库根 NOTICE，并随安装包分发。
  图标由 Tabler 社区设计，非本项目原创资产；本目录仅为构建期缓存，
  不参与打包分发（dist/ 中只含编译后的几何）。

使用约定
----
  1. 本目录文件由 `node tools/gen-icons.mjs --add <tabler-name>` 自动写入，
     不要手工编辑或删除。
  2. 换版本升级：整体替换 outline 目录 + 更新 gen-icons.mjs 里的
     TABLER_VERSION + 重跑 `npm run gen:icons`。
  3. 每个 SVG 首个 `d="M0 0h24v24H0z"` 是无操作背景占位，生成器会跳过。
  4. 业务图标名与 Tabler 名的映射写在 gen-icons.mjs 的 MAP 里，
     改映射后必须重跑生成脚本，并在 `npm run typecheck` 通过后再提交。
