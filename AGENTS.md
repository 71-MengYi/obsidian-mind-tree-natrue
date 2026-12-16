# agent.md · Mind Tree Nature 仓库 Agent 规则

> 本文件是本仓库对 AI Agent（以及任何自动化协作者）的**唯一入口**：先在这里找到"该读什么、该改哪里、改完跑什么"，再动手。
>
> - 核对基线：2026-10-11（在 2026-10-09 `master` @ `768bfc9` 之上完成一轮「合并 / 简化」重构，落点与坑见 `docs/history/decisions.md` 的对应条目）；远端 `git@github.com:71-MengYi/obsidian-mind-tree-natrue.git`（`natrue` 是历史拼写，**不要顺手改正**，改名会破坏安装链接）。
> - 规则优先级：`docs/` 产品与技术基线 **>** 本文件 **>** 其他约定。冲突时以 `docs/` 为准，并把本文件改对。
> - 目录/命令/规则发生变化时，请同步更新本文件。

---

## 目录

1. [快速事实与命令](#1-快速事实与命令)
2. [仓库结构](#2-仓库结构)
3. [代码结构（模块与类）](#3-代码结构模块与类)
4. [docs 目录导览](#4-docs-目录导览)
5. [测试结构](#5-测试结构)
6. [构建、发布与 CI](#6-构建发布与-ci)
7. [硬性规则](#7-硬性规则)
8. [编码约定](#8-编码约定)
9. [每个任务的固定流程](#9-每个任务的固定流程)
10. [常见任务 → 落点速查](#10-常见任务--落点速查)
11. [红线（禁止事项）](#11-红线禁止事项)
12. [容易踩的坑](#12-容易踩的坑)

---

## 1. 快速事实与命令

| 项 | 值 |
| --- | --- |
| 项目 | **Mind Tree Nature** —— Obsidian「离线优先」思维导图插件，以 `.mtn.md` 为载体 |
| 技术栈 | TypeScript（strict）+ 无 UI 框架的命令式 DOM/SVG + esbuild 打包 + `node:test` 单测 |
| 运行环境 | Obsidian ≥ **1.8.7**，桌面端与移动端（`manifest.json` 的 `isDesktopOnly: false`） |
| 包管理 | **npm**（CI 用 `npm ci`，锁文件 `package-lock.json`）；仓库不再保留 pnpm 锁与 workspace 配置 |
| 版本号 | 发布版本看 `manifest.json`；`package.json` 的 `0.1.0` **不是**发布版本。改版本号一律走 `node scripts/bump-version.mjs`（见 §6） |
| 程序入口 | `src/main.ts`（`MindTreeNaturePlugin`）→ `npm run build` → 根目录 `main.js`（构建产物，已 gitignore） |
| 最低 Node | ≥ 20（`.github/workflows/release.yml` 硬校验） |

常用命令：

| 命令 | 作用 | 何时跑 |
| --- | --- | --- |
| `npm install` | 安装依赖 | 首次 / 依赖变化 |
| `npm run check` | `tsc --noEmit` 类型检查 | **每次改动后必跑** |
| `npm test` | 全部单元测试（`tsx --test --test-isolation=none test/*.test.ts`） | **每次改动后必跑** |
| `npm run lint` | 官方 `eslint-plugin-obsidianmd` 检查（先 `npm --prefix tools/lint install`） | 提交社区目录前 / 改规则相关代码后 |
| `npm run build` | 生产构建 `main.js` | 需要产物 / 发布前 |
| `npm run dev` | esbuild watch（调试用） | 本地调试 |
| `node .github/scripts/check-runs.mjs` | 查 GitHub Actions 运行状态与最新 Release（无需登录） | 排查 CI/发布 |
| `node .github/scripts/verify-release.mjs <tag>` | 自检线上 Release 资产（三文件齐全、大小与摘要） | 发布后 |
| `node scripts/bump-version.mjs <patch\|minor\|major\|X.Y.Z>` | 提升 `manifest.json` 版本并写入 `versions.json` | 决定发布时（见 §6） |

> 沙箱基线：全量 **1246 pass / 0 fail**（115 个测试文件），无“必然失败”文件；UI 隔离测试已改用 `test/helpers/module-loader.ts` 装载真实 TS 源码，不再依赖 esbuild `buildSync`。官方 `npm test`（`tsx`）仍需提权，因为 tsx/esbuild 要 spawn 子进程走管道；受限沙箱用装载器直接跑 `node:test` 即可。可复现命令与原因见 `docs/history/decisions.md` 的 D32–D37。

---

## 2. 仓库结构

```
mind-tree-nature/
├── AGENTS.md                   ← 本文件：Agent 规则与索引
├── src/                        源码（193 个 .ts，唯一的开发区域）
├── test/                       单元测试（115 个 *.test.ts + test/helpers/ 2 个）
├── docs/                       产品与技术基线（入口 docs/index.md；按 rules/product/interface/format/architecture/quality/history/archive 分层，见第 4 节）
├── assets/                     README 用图片（mind-tree-nature-header.png、main-view.png、themes-markers.png、mcp-review.png）
├── .github/
│   ├── workflows/ci.yml        每次 push/PR：check + build + 产物校验
│   ├── workflows/release.yml   推 X.Y.Z 标签：构建并发布 Release
│   └── scripts/                check-runs.mjs、verify-release.mjs（手工运维脚本）
├── tools/lint/                 社区目录官方 ESLint 工具链（独立 package.json：TS 5.9 + eslint 9 + eslint-plugin-obsidianmd）
├── styles.css                  ★ 全插件唯一样式表（90 KB，被 test/styles.test.ts 静态断言）
├── manifest.json               ★ 插件元数据与**发布版本号**
├── versions.json               版本 → Obsidian 最低版本映射（提交社区目录用）
├── package.json               脚本与依赖（scripts: build/dev/check/lint/test）
├── tsconfig.json               strict + noUncheckedIndexedAccess，include = src/**、test/**
├── esbuild.config.mjs          打包配置（entry=src/main.ts，cjs，external=obsidian/electron/codemirror…）
├── package-lock.json           npm 锁文件（CI 使用）
├── README.md / README.zh-CN.md 用户文档（英文为主 / 中文，改用户可见行为要同步两份）
├── LICENSE                     MIT
├── THIRD_PARTY_NOTICES.md      第三方声明（主题与部分布局改编自 Light Mindmap）
├── .gitignore                  忽略 node_modules/、main.js、*.map、coverage/、data.json、pending-conflicts、.mtn-test-build/
└── main.js                     ⚠ 构建产物，已 gitignore —— **不要提交、不要手工编辑**
```

`src/` 分层（`main.ts` 之外 12 个根文件）：

```
src/
├── main.ts                    插件入口：注册视图/命令/设置页/文件事件，编排各服务（1527 行）
├── types.ts                   ★ 领域模型类型（MindTreeDocument、MindTreeNode、ResourceRef、NodeMarker…）
├── settings-model.ts          全局设置模型与默认值（DEFAULT_SETTINGS）+ createParseOptions
├── settings.ts                设置页 MindTreeSettingTab（分区表驱动）
├── plugin-data.ts             data.json 读写与规范化（只含 settings）
├── document-settings.ts       单树 6 项 YAML 设置的键名、默认值与规范化
├── document-settings-state.ts 运行时 YAML 归属（WeakMap，绝不进入文档/JSON）
├── input-limits.ts            ★ 不可信输入硬上限 + asRecord/stringValue + exceedsNodeBudget/exceedsDepthBudget
├── view-routing.ts            视图类型常量；isMindTreePath 转发自 format/resource-id（唯一判定）
├── numeric.ts                 clamp（唯一实现）
├── lru-cache.ts               evictOldest（唯一淘汰实现）
├── host-timers.ts             宿主定时器适配：Obsidian 内走 window.*，Node 单测回退原生定时器（见 D54）
├── domain/      (13) 纯领域，零 Obsidian 依赖：tree.ts、tree-index.ts、markers.ts、runtime-node.ts、clipboard-payload.ts、custom-markers.ts、url.ts、node-link.ts（单向节点关联）、branch-reference.ts（跨文件分支引用）、backlink.ts（反向引用目标类型）、branch-reference-scan.ts（笔记内引用块扫描）、review.ts（MCP 审批差异/复合树/拒绝回滚）
├── format/      (9)  .mtn.md 格式：document.ts、outline.ts、mermaid.ts（分支 → Mermaid mindmap 代码块）、migrations.ts、document-identity.ts、resource-id.ts、node-title.ts、regions.ts（数据区/大纲区定位，内容索引、与行号无关）、yaml-patch.ts（只补丁插件拥有的 YAML 键，注释与键序逐字节保留）
├── i18n/        (2)  catalog.ts（EN 真源 + ZH）、index.ts（t()）
├── render/      (10) ★ 中性渲染层（零 ui、零 services、零 Obsidian）：layout、text-measurer(纯)、resource-badges(纯)、image-nodes(纯)、presentation、theme-presets、viewport、minimap(纯投影)、color、inline-math
├── services/   (24 根文件 + mcp/ + ai/)  会话/冲突/资源/模板/导出/设置持久化/分支引用解析/版本快照（`snapshot-store.ts`）/MCP 审批暂存（`pending-review-store.ts`）/反向引用索引（`backlink-index.ts`）/Canvas 导出（`canvas-export.ts`）/稳定读取（`stable-source-read.ts`）/保存计划（`save-plan.ts`）等；mcp/ 是 MCP 协议与宿主接线，ai/ 是模型提供商预设/校验/OAuth/连通性测试
└── ui/         (21)  视图与全部 DOM/SVG：
    ├── components/     (16) view-shell（含 StatusIndicator）、canvas-shell、工具栏、状态栏、审批底栏（review-bar）、预览、笔记内嵌分支视图、小地图、ui-object 基类
    ├── controllers/    (13) 画布交互、键盘、拖拽、触摸手势、剪贴板、搜索、图片缩放、键盘避让…
    ├── renderers/       (5) node-renderer、connection-renderer、node-render-model、backlink-render-model
    ├── menus/           (10) 节点右键菜单、树设置菜单、工具栏菜单、快捷键帮助、主题预览、复制/导出菜单描述、审批子树菜单、嵌套菜单能力探测
    ├── modals/         (14) 新建/删除/移动/导入/文件建议、版本历史等对话框（节点关联选择窗口已删除）
    ├── settings-pages/ (9) 基础设置、思维导图、主题笔记、管理标记
    ├── view-ops/        (4) 视图命令层：复制/导出/剪切（exchange-ops）、节点结构/删除（node-ops）、资源关联/移动/标题同步（resource-ops）、设置写入（settings-ops）
    └── search/          (3) 搜索核心（search-core）、右侧搜索面板、搜索载荷
```

---

## 3. 代码结构（模块与类）

### 3.1 依赖方向（只能向下，不可反向）

```
src/main.ts            插件编排：注册视图 / 命令 / 设置页 / 文件事件
    ↓
src/ui/                DOM 与 SVG；唯一可以碰 Obsidian View 的一层
    ↓
src/services/          会话、冲突、资源索引、模板、导出、持久化
    ↓
src/render/            ★ 中性渲染层：布局/测量/徽标/主题/色槽/视口/颜色/行内公式（零 ui、零 Obsidian）
    ↓
src/format/ + i18n/    .mtn.md 解析/序列化/迁移/大纲；文案
    ↓
src/domain/ + types.ts 纯数据与树操作（可脱离 Obsidian 独立测试）
```

**硬约束**：`ui/` 内的组件**不得**反向导入 `MindTreeView` 或插件主类（`docs/architecture/technical-design.md` §9.1）。界面事件先转成命名操作 → 领域命令产生新文档状态 → 视图重算并调用组件 `update()`。组件不得直接改文档模型。

`render/` 只放纯函数与纯数据（可脱离 DOM 测试）；需要 Canvas、`getComputedStyle`、Obsidian DOM 扩展的 `Browser*` 适配器留在 `ui/`（`ui/text-measurer.ts`、`ui/resource-badges.ts`、`ui/image-nodes.ts`），并反向依赖 `render/`。这样 `services/export.ts` 可以与画布共用同一套布局与测量，而不必反过来 import `ui/`。

### 3.2 关键类与职责（约 85 个导出类，下列为改动热点）

**入口与视图**

| 名称 | 文件 | 职责 |
| --- | --- | --- |
| `MindTreeNaturePlugin` | `src/main.ts` | 注册视图/命令/设置页/文件事件，持有各服务，编排冲突清理与后台任务 |
| `MindTreeView` | `src/ui/mind-tree-view.ts` | 视图中枢（3792 行）：把文档会话映射为界面状态、派发命名操作；复制/导出/剪切、节点结构/删除、资源关联、设置写入命令层已拆到 `ui/view-ops/{exchange,node,resource,settings}-ops.ts`，视图只留薄包装。**改动前先读它调用的组件/控制器，不要在它里面新增独立逻辑** |
| `MindTreeViewShell` / `CanvasShell` / `ViewMenuBar` / `TopToolbar` / `BottomStatusBar` / `StatusIndicator` | `src/ui/components/*` | 视图外壳、画布宿主、左上菜单栏、顶部工具栏、左下状态栏、状态提示层 |
| `DisposableUiObject` / `DisposerBag` | `src/ui/components/ui-object.ts` | 所有 UI 对象的幂等销毁基类；新增 UI 模块必须接入 |
| `MindTreeReferenceEmbed` / `MindTreeReferenceRenderChild` | `src/ui/components/mind-tree-reference-embed.ts` | 笔记内嵌只读分支视图（`mind-tree-ref` 代码块）：复用 `ReadOnlyTreePreview`，只增加分支起点、宽度适配与自适应高度、悬浮打开原树按钮与失效文案；只通过注入端口访问仓库，禁止反向导入视图或插件主类 |
| `VersionHistoryModal` | `src/ui/modals/version-history-modal.ts` | 版本历史弹窗：左侧时间/节点数/大小，右侧复用 `ReadOnlyTreePreview` 只读预览；恢复只把选中快照交给注入端口，身份校验、撤销步与 Notice 由视图/会话负责，弹窗自身不写文件 |

**控制器（`src/ui/controllers/`）**

| 名称 | 文件 | 职责 |
| --- | --- | --- |
| `CanvasInteractionController` | `canvas-interaction-controller.ts` | 框选、平移、缩放、多选 |
| `KeyboardController` | `keyboard-controller.ts` | 结构快捷键与编辑态分流 |
| `NodeDragController` | `node-drag-controller.ts` | 节点拖拽与落点提交 |
| `DragDropController` | `drag-drop-controller.ts` | 仓库/系统文件拖入，外部文件准入策略 |
| `ClipboardController` | `clipboard-controller.ts` | 结构化剪贴板 + 系统剪贴板兜底 |
| `TouchGestureController` / `TouchGestureMachine` | `touch-gesture-controller.ts` / `touch-gesture.ts` | 触摸手势识别与分流 |
| `ImageResizeController` / `KeyboardAvoidanceController` / `DeleteDetailsController` / `FileAssociationController` | 同名文件 | 图片缩放、移动端键盘避让、删除详情预览、Ctrl/Cmd+E 关联流程 |
| `SearchController` | `search-controller.ts` | 右侧搜索窗口：面板、候选与正文缓存、陈旧读取三重判据（`createSearchController`） |

**渲染与布局（中性层 `src/render/` + DOM 适配 `src/ui/`）**

| 名称 | 文件 | 职责 |
| --- | --- | --- |
| `NodeRenderer` | `ui/renderers/node-renderer.ts` | 节点 DOM 渲染 |
| `ConnectionRenderer` | `ui/renderers/connection-renderer.ts` | 连线 SVG 几何与主题样式 |
| `createNodeVisualState` | `ui/renderers/node-render-model.ts` | 纯函数：节点 → 视觉状态 |
| `layoutTree` / `connectionPath` / `getNodeSize` | `render/layout.ts` | 五种布局、节点尺寸与路径计算（中性层，导出复用） |
| `measureRichTitle` / `renderRichTitleSvg` / `escapeTitleXml` / `fallbackNodeTextMeasurer` | `render/text-measurer.ts` | 纯测量与富文本（markdown/行内公式）切行 |
| `BrowserNodeTextMeasurer` | `ui/text-measurer.ts` | Canvas 实测标题宽度（DOM 适配器，反向依赖 `render/`） |
| `getNodeMarkerGeometry` / `createResourceBadgePresentation` / `getNodeResourceControls` | `render/resource-badges.ts` | 扩展名/专用徽标/自定义标记的几何与派生 |
| `BrowserResourceBadgeMeasurer` | `ui/resource-badges.ts` | 隐藏 probe 实测徽标宽高（DOM 适配器） |
| `MindTreeThemePreset` / `getBranchColorSlots` | `render/theme-presets.ts` / `render/presentation.ts` | 十套主题、十二色分支色槽 |
| `ViewportState` 工具集 | `render/viewport.ts` | 缩放/平移（**会话状态，绝不写盘**） |
| `computeMinimapSize` / `visibleWorldRect` / `createMinimapProjection` / `minimapProjectionForScene` | `render/minimap.ts` | 小地图纯投影：分辨率比例尺寸、世界矩形并集、等比缩放与反投影（零 DOM） |
| `MindTreeMinimap` | `ui/components/mind-tree-minimap.ts` | 右下角小地图 SVG 覆盖层：缓存缩略内容、更新可见区域指示框、点击/拖动跳转（拖动期间冻结投影）；只读快照，不碰文档 |
| `BrowserImageNodePresentation` | `ui/image-nodes.ts` | 图片节点呈现（纯尺寸计算在 `render/image-nodes.ts`） |
| `applyMindTreeThemeDataset` | `ui/theme-dataset.ts` | 主题 dataset 的唯一赋值点（画布与只读预览共用） |
| `ReadOnlyTreePreview` | `ui/components/read-only-tree-preview.ts` | 只读树预览（版本对比双栏、主题悬浮预览、笔记内嵌分支视图共用）：平移/缩放/临时折叠；默认 `readOnly` 禁用资源打开与关联标志，分支视图通过选项开启资源打开、宽度适配与布局回调 |
| `clamp` / `evictOldest` / `readableTextColor` | `src/numeric.ts` / `src/lru-cache.ts` / `render/color.ts` | 数值夹紧、有界缓存淘汰、高亮底色可读色的单点实现 |

**服务（`src/services/`）**

| 名称 | 文件 | 职责 |
| --- | --- | --- |
| `MindTreeSessionRegistry` / `SharedMindTreeSession` | `mind-tree-session-registry.ts` | 按规范路径保证同一文件只有一份文档、历史、保存队列、冲突状态 |
| `DocumentSession` | `document-session.ts` | 串行保存、100 步历史、冻结与冲突锁定 |
| `planMindTreeSave` | `save-plan.ts` | 纯函数保存计划：`deferred`（外部版本，不写）/ `identical`（字节一致，回传入参让 `Vault.process` 跳过写入）/ `write` |
| `assessExternalVersion` / `decideExternalChange` | `document-conflict.ts` | 外部版本分类与处理决策：`merge`（仅设置）/ `adopt`（干净会话采用磁盘版本）/ `conflict`（有本地修改或身份/格式不安全） |
| `VersionConflictCoordinator` | `version-conflict-coordinator.ts` | 外部机器数据变化时的双栏版本选择 |
| `PendingConflictStore` | `pending-conflict-store.ts` | 未决版本暂存（`pending-conflicts/<本机标识>/`） |
| `ResourceIndexService` | `resource-index.ts` | 创建/关联/移动文件与标题同步的唯一入口 |
| `ResourceCatalog` | `resource-catalog.ts` | 从真实文件身份建立验证快照、分批原子重建 |
| `LocalResourceCache` | `local-resource-cache.ts` | 仓库隔离的本机缓存（不是归属证明） |
| `TemplateFileService` | `template-files.ts` | 「从模板添加文件」：复制任意文件、分配独立身份、回收未关联副本 |
| `DefaultAppOpener` | `default-app-opener.ts` | 桌面端用系统默认应用/浏览器打开（延迟加载 Electron） |
| `TaskNotesService` | `tasknotes.ts` | 可选 TaskNotes 集成：注册表查找、运行时 API v1 校验、创建任务笔记并返回真实路径（零 Obsidian 依赖，每次调用重新解析） |
| `renderBranchSvg` / `exportBranchPng` | `export.ts` | SVG/PNG 导出与安全图片嵌入 |
| `parseTextLine` / `parseTextImport` | `text-links.ts` / `text-import.ts` | 粘贴与导入共用的行级解析 |
| `SettingsPersistence` | `settings-persistence.ts` | 设置串行保存与外部更新接收 |
| `SerialTaskQueue` | `serial-lane.ts` | 文件级串行队列的尾指针管理（失败保留 / 归一化两族语义显式区分） |
| `PendingConflictMaintenance` | `pending-conflict-maintenance.ts` | 未决冲突日志与 vault/会话的对齐（800ms 防抖，ports 注入） |
| `MindTreeReferenceService` | `mind-tree-reference.ts` | 笔记内嵌分支引用的解析：按 `documentId` + 节点 id 定位唯一 `.mtn.md`，只接受解析身份一致的候选；身份重复/路径被占用/数据损坏时给具名失败态；按路径缓存并随仓库事件失效 |
| `TreeSnapshotStore` | `snapshot-store.ts` | 保存成功后的本地版本快照：只经注入的仓库适配器读写库根 `.mind-tree-nature-data/snapshots/`，按 `documentId`（无身份时按路径哈希）分目录；逐字节去重、每树 30 份、单份 8 MiB、损坏跳过；捕获串行且失败只记日志，绝不影响保存 |
| `BacklinkIndexService` / `createBacklinkRenderModel` | `backlink-index.ts` / `ui/renderers/backlink-render-model.ts` | 反向引用索引与投影：只读扫描普通 Markdown 笔记的 `mind-tree-ref` 块，按 `mtime + size` 缓存、每 tick 25 文件、单文件 2 MiB、≤64 块；纯函数把引用列表投影为 ≤5 个圆点 + `+N` + 胶囊行；不写回笔记、不发网络请求 |
| `buildCanvasFile` / `createCanvasPathCandidates` | `canvas-export.ts` | Canvas 导出纯函数：用与 PNG 相同的 `layoutTree` 几何生成 JSON Canvas `text` 节点与父子边（48 px 边距、展开折叠、按布局选连接边）；候选路径 `<标题>.canvas` / `-2` / `-3`，写盘由视图完成 |

**格式与领域（`src/format/`、`src/domain/`）**

| 名称 | 文件 | 职责 |
| --- | --- | --- |
| `parseMindTreeFile` / `serializeMindTreeFile` | `format/document.ts` | `.mtn.md` 解析与序列化（含 gzip+Base64 数据区） |
| `MindTreeMigrationFactory` / `mindTreeMigrationFactory` | `format/migrations.ts` | **唯一**版本迁移入口（v1→v2，逐级、失败不覆盖） |
| `renderOutline` | `format/outline.ts` | 由机器数据单向下发 Markdown 大纲 |
| `renderBranchMermaid` / `mindmapLabel` | `format/mermaid.ts` | 分支 → Mermaid `mindmap` 围栏代码块（只导出层级 + 标题纯文本，按 shape 分隔符转义；不写文件、不进剪贴板自定义 MIME） |
| `restoreDocumentIdentity` | `format/document-identity.ts` | 只改身份标量的比较写入 |
| `createShortResourceId` / `extractNonMarkdownResourceId` | `format/resource-id.ts` | 5 位资源 ID、`@`/`%` 分隔符、历史 `~mtn-` 兼容 |
| `isMindTreePath` / `isMarkdownPath` / `sanitizeFileTitle` | `format/resource-id.ts` | `.mtn.md` 判定与文件名清洗的唯一来源（`view-routing` 只转发） |
| `parseSafeHttpUrl` / `isSafeHttpUrl` | `domain/url.ts` | 唯一 URL 校验（http/https） |
| 树操作：`addNode` / `moveNodes` / `deleteBranches` / `extractBranches` / `insertBranches` … | `domain/tree.ts` | 纯函数树命令（配合撤销栈） |
| `getDocumentTreeIndex` | `domain/tree-index.ts` | 父节点/深度/文档序索引（WeakMap 失效） |
| `normalizeRuntimeNode` / `normalizeNodeMarkers` | `domain/runtime-node.ts` / `domain/markers.ts` | 不可信数据的运行时校验 |
| 节点关联：`createNodeLink` / `removeNodeLinks` / `collectNodeLinks` / `isNodeLinkParticipant` / `nodeTitlePath` / `NodeLinkError` | `domain/node-link.ts` | 同一文档内的**单向**节点引用：校验（自引用/已有资源/已有出边）、写入与清除目标 id；不复制节点、不改动 `childIds` |
| 引用修复：`pruneNodeLinksAfterRemoval` / `pruneDanglingNodeLinks` | `domain/tree.ts` | 删除节点与加载不可信数据时清理指向不存在节点的关联 |
| 分支引用：`createBranchReference` / `parseBranchReference` / `parseBranchReferenceBlock` / `serializeBranchReference` / `renderBranchReferenceBlock` | `domain/branch-reference.ts` | 跨文件节点引用的纯数据往返（`mind-tree-ref` 单行 JSON 代码块，含体积/字段上限与整段围栏识别）；不复制分支、不进入 `.mtn.md` |

### 3.3 docs 概念名 ↔ 代码落点

`docs/architecture/technical-design.md` §9.1 用的是**概念名**，代码里没有同名标识符。检索时按下表换算：

| 设计文档中的名字 | 代码落点 |
| --- | --- |
| `MindTreeView` | `src/ui/mind-tree-view.ts` |
| `TreeCanvas` | `src/ui/components/canvas-shell.ts` + `ui/renderers/*` + `ui/controllers/*` + `render/layout.ts` |
| `TreeCommandService` | `src/domain/tree.ts`（纯命令）+ `src/services/document-session.ts`（历史） |
| `DocumentRepository` | `src/format/document.ts`（+ `outline.ts`、`document-identity.ts`） |
| `MindTreeMigrationFactory` | `src/format/migrations.ts`（同名） |
| `OutlineRenderer` | `src/format/outline.ts` |
| `FileIndexRepository` | `src/services/resource-index.ts` + `resource-catalog.ts` + `local-resource-cache.ts` |
| `ResourceService` | `src/services/resource-index.ts` + `resource-identity.ts` + `linked-resource-sync.ts` |
| `TemplateFileService` | `src/services/template-files.ts`（同名） |
| `DefaultAppOpener` | `src/services/default-app-opener.ts`（同名） |
| `TaskNotesService` | `src/services/tasknotes.ts`（同名） |
| `ClipboardService` | `src/services/clipboard.ts` + `src/ui/controllers/clipboard-controller.ts` |
| `ExportService` | `src/services/export.ts` |
| `SettingsService` | `src/settings-model.ts` + `src/settings.ts` + `src/services/settings-persistence.ts` |

### 3.4 领域模型（`src/types.ts`）

- `MindTreeDocument`：`schemaVersion?`、`documentId?`、`rootId`、`nodes`、6 项文档设置。
- `MindTreeNode`：`id`、`title`、`childIds`、`createdAt`/`updatedAt`、`resource?`、`titleSync?`、`markers?`、`style?`、`collapsed?`、`nodeLink?`（同文档单向节点关联，只存目标 id，不复制也不改动 `childIds`）。
- `ResourceRef` = `FileResourceRef | UrlResourceRef`：文件用稳定 `resourceId` + `pathHint`；URL 只存地址。
- 运行时（不落盘）状态一律放视图/会话：选择、视口、折叠预览、标签派生视觉。

---

## 4. docs 目录导览

`docs/index.md` 是**唯一入口**（分层地图 + 任务速查 + 章节映射）。章节号 **§1–17** 全局唯一且稳定；重组后第 16 章是设置页规格、第 17 章是扩展功能验收，只追加编号、不重排。

| 文件 | 章节 | 内容 | 何时读 |
| --- | --- | --- | --- |
| `docs/index.md` | — | **总索引**：分层地图、任务速查、§1–17 章节映射、维护约定与未完成清单 | 任何任务开始前先看 |
| `docs/rules/global-constraints.md` | 20 条 | **20 条全局交互与格式约束**（最高优先级硬规则，按条号引用） | 任何任务，必读 |
| `docs/product/product-scope.md` | 1–4 | 产品定位、术语、用户场景、P0/P1/P2 与非目标 | 判断功能是否属于范围 |
| `docs/interface/interface-overview.md` | 5 | 主视图、左上菜单、工具栏、状态栏、节点视觉 | 改界面结构与视觉 |
| `docs/interface/interactions.md` | 6 | 打开/收集/选择编辑/新增/拖拽/右键菜单/文件关联/删除/复制粘贴导入导出 | 改交互与命令 |
| `docs/interface/settings-pages.md` | 16 | 管理标记、基础设置、AI：MCP 服务、AI：模型提供商四个设置页规格 | 改设置页 UI |
| `docs/format/document-format.md` | 7 | `.mtn.md` 文件头、迁移、序列化校验、数据模型、大纲、保存与未决暂存、分支引用 | 改格式、解析、序列化 |
| `docs/architecture/resource-index.md` | 8 | 稳定资源 ID、解析顺序、文件事件、手动重建、批量关联结果 | 改资源索引与文件关联 |
| `docs/architecture/technical-design.md` | 9–12 | 模块划分、状态流、渲染与性能、设置设计、异常与数据安全、跨平台/可访问性/安全 | 改架构、性能、设置、冲突处理 |
| `docs/quality/testing.md` | 13 | 单元/集成/视觉手工测试策略 | 补测试、排查测试环境 |
| `docs/quality/acceptance.md` | 14、17 | **25 条 P0 验收标准** + MCP/模型提供商/设置与索引隔离验收 | 判断"做完没有"、交付前 |
| `docs/quality/roadmap.md` | 15 | 里程碑 M1–M4 | 规划大块工作 |
| `docs/history/decisions.md` | D1–D54 | **决策记录**：仍然约束未来实现的设计取舍、理由、落点与约束（按领域分类，不按日期） | 动关键路径前查对应 D 条目 |
| `docs/archive/search-sidebar-spec.md` | — | 已交付的搜索窗口并行开发契约（归档，非基线，不再维护） | 仅追溯历史 |

> 文档与代码不一致时：**以 `docs/` 为实现基线**，改代码对齐；若确认需求变更，先改 `docs/` 再改代码。

---

## 5. 测试结构

- 位置：`test/*.test.ts`（**平铺**，115 个文件，1246 个用例）+ `test/helpers/`（2 个：`module-loader.ts`、`pending-conflict-io.ts`）。**沙箱基线 = 1246 pass / 0 fail**，没有“必然失败”文件；官方 `npm test`（`tsx`）在受限沙箱仍需提权，因为 tsx/esbuild 要 spawn 子进程走管道。`test/mcp-http-transport.test.ts` 使用真实 `node:http`，端口占用抖动时单独重跑该文件。
- 框架：`node:test` + `node:assert/strict`，官方由 `tsx` 运行；所有文件在**同一进程**（`--test-isolation=none`），全局状态泄漏会互相污染。
- **UI 隔离测试用 `test/helpers/module-loader.ts` 的 `loadModule()`，不再依赖 esbuild**：用法是 `const { X } = loadModule<{ X: ... }>("src/ui/xxx.ts", { obsidian: stub, globals: { console, setTimeout, Event, CSS } })`；每次调用在私有 VM realm 中装载真实 TypeScript 源码，`obsidian` 边界与假全局由测试显式注入（不会隐式继承宿主全局）。TypeScript 7 的原生编译器没有 `transpileModule`，装载器回退为一次性 `tsc` emit 到仓库内忽略目录 `.mtn-test-build/`，stdio 走文件而非管道。**`loadModule()` 与取出的符号必须放在第一个 `test()` 注册之前**——Node 24 的 `--test-isolation=none` 会吞掉注册之后发生的顶层异常，导致该文件后续用例被静默跳过（`test/theme-menu-hover.test.ts` 曾因此从 18 条缩成 7 条）。
- 命名：多数与源文件同名（`src/format/document.ts` ↔ `test/format.test.ts`）；少数按主题聚合（`exchange.test.ts` 覆盖导入导出与剪贴板、`safety.test.ts` 覆盖数据安全、`identity-repair.test.ts` 覆盖身份恢复）。
- 风格：优先**纯数据测试**——用注入端口/时钟替代真实 Obsidian；断言行为而不是实现细节。
- **测试即规则**，下列文件固化了产品约定，改对应代码前必读：

| 测试 | 固化了什么 |
| --- | --- |
| `test/ui-modules.test.ts` | 工具栏顺序、键盘帮助顺序、节点菜单分组与"已关联不再显示创建/关联入口"、UI 销毁语义 |
| `test/styles.test.ts` | 直接读取 `styles.css` 与 `src/ui/mind-tree-view.ts`、`src/ui/renderers/node-renderer.ts` 做静态断言（面板、标题轨道、无长期 GPU 层、徽标配色…） |
| `test/i18n.test.ts` | 中英双语齐全、文本非空、两语言占位符一致 |
| `test/layout.test.ts` | 三档字号/行高、只有根节点 32px 最小高度、十套主题十二色、所有连线 1px、五种布局方向 |
| `test/performance.test.ts` | 1000 节点"解析+索引+布局+序列化" < 2 秒基线 |
| `test/format.test.ts` / `test/document-conflict.test.ts` / `test/identity-repair.test.ts` | 格式拒绝、迁移逐级、失败不覆盖、身份保护 |
| `test/node-link.test.ts` | 关联节点只写一条指针、不复制也不改动子节点；拒绝自引用/已有资源/第二条出边；删除清理入边；粘贴不携带关联；大纲块 id 与单向 `id->id` 链接域 |
| `test/branch-reference-paste.test.ts` | 分支引用粘贴到画布：只在它所属的树里生效（身份不同或当前树无身份都拒绝）、目标被删只报告、成功时插入一个标题取目标标题的关联节点且目标子树原样、一次调用只加一个节点；并钉住视图接线（无选择器/无工具栏入口） |
| `test/node-renderer.test.ts` | 节点尾部控制列的真实渲染：只有 nodeLink 时必须**仅**渲染链接标志（不能再出现无资源的打开按钮，否则会溢出错位）；点击链接标志调用 `goToLinkedNode`；有关联资源的节点只渲染打开按钮；资源与关联并存时链接标志独占槽位；只读预览默认禁用打开按钮与链接标志，只有笔记内嵌视图 opt-in 后打开按钮才可点击 |
| `test/branch-reference.test.ts` / `test/mind-tree-reference-service.test.ts` / `test/reference-embed.test.ts` | 分支引用的围栏代码块往返与非法输入塌陷；引用解析五态、按身份重命名命中、路径被占用则失败关闭、缓存共享与失效；内嵌视图复用只读预览且不反向导入视图/主类 |
| `test/menu-groups.test.ts` | 嵌套菜单能力探测：支持时 = 1 个不绑定动作的父行 + 子菜单内的行；不支持时 = 同一批行平铺进父菜单；探针必须用一次性菜单 |
| `test/mermaid.test.ts` | 分支 → Mermaid mindmap 的围栏、2 空格缩进、标签纯文本化与转义（含 `"` 的圆括号回退、括号与引号并存时的替换）、悬空/环状 childIds 不挂死、缺失起点返回空串 |
| `test/save-persistence.test.ts` | 未修改的导图不写盘：干净会话 `save()` 不请求写入；序列化字节与磁盘一致时 `Vault.process` 不产生写入（`identical` 在发布写回执之前返回）；外部机器数据变化仍走 `deferred`，只改文档设置仍会 `write` |
| `test/external-adopt.test.ts` | 外部版本处理：干净会话 `adopt`（文档、基线、历史重建，不弹选择）；有未保存修改`conflict`；仅设置变化 `merge`；身份/格式不安全永远 `conflict`；并钉住视图接线（决策先于预览、`adoptExternalVersion` 走共享会话） |
| `test/minimap.test.ts` / `test/minimap-ui.test.ts` / `test/minimap-wiring.test.ts` / `test/minimap-setting.test.ts` | 小地图：分辨率比例尺寸与画布收缩、世界矩形并集与等比投影、节点增多时指示框变小、点击反投影居中；组件结构/角色/拖动冻结/主题变量；视图创建、销毁、`applyViewport`/`resize` 接线与设置读取；基础设置开关“赋值 → save → refreshOpenLayouts”顺序 |
| `test/snapshot-store.test.ts` / `test/snapshot-wiring.test.ts` | 版本快照：逐字节去重、每树 30 份淘汰、8 MiB 上限、损坏文件跳过、`documentId`/路径身份校验、恢复只产生一次撤销；视图只在真实写盘后捕获（`identical`、冲突、MCP 不捕获），状态栏按钮与弹窗端口接线 |
| `test/backlinks.test.ts` / `test/backlink-wiring.test.ts` | 反向引用：围栏扫描、25 文件批处理、`mtime + size` 缓存、2 MiB / 64 块上限、5 个圆点 + `+N` 模型、只读画布不渲染、点击跳转与视图订阅/防抖接线 |
| `test/canvas-export.test.ts` | Canvas 导出：节点/边映射、48 px 边距、折叠展开、`-2`/`-3` 命名、无选中时整树导出，以及三种导出共用的目标规则 |
| `test/theme-menu-hover.test.ts` / `test/helpers/module-loader.ts` | UI 隔离装载：18 条悬停委托用例在私有 VM 中跑真实源码；`loadModule()` 每次独立 realm/cache，TypeScript 7 无 `transpileModule` 时一次性 `tsc` emit 到 `.mtn-test-build/`；装载必须在第一个 `test()` 之前 |

约定：**新增行为必须带测试**；不允许为了让测试变绿而删除或放宽既有断言（除非需求本身变化，并在 `docs/` 里写明）。

---

## 6. 构建、发布与 CI

**构建**：`esbuild.config.mjs` 以 `src/main.ts` 为入口打包为 CJS（target es2018、treeShaking），`external` 包含 `obsidian`、`electron`、`@codemirror/*`、`@lezer/*`。产物 `main.js` 与根目录 `manifest.json`、`styles.css` 一起构成插件包。

**体积上限**（`.github/workflows/release.yml` 与 `.github/scripts/verify-release.mjs` 的 `LIMITS` 保持一致，改一处必须同步另一处）：

| 文件 | 上限 |
| --- | --- |
| `main.js` | 10 MiB |
| `styles.css` | 2 MiB |
| `manifest.json` | 64 KiB |

> 官方 lint 必须用 `tools/lint/` 的 TypeScript 5.9：根包的 TypeScript 7 没有 JS API，`typescript-eslint` 无法加载，不要把 eslint 装进根 `package.json`。

**CI**（`.github/workflows/ci.yml`，push 与 PR 都跑）：`npm ci` → `npm run check` → `npm run build` → 校验三个文件存在且非空。
⚠ 工作流**不使用任何外部 action**（仓库 Actions 策略只允许本仓库自己的 action，用 `actions/checkout` 会导致 `startup_failure`）；只能用 runner 预装的 git/node/npm/gh/curl。

**发布**（`.github/workflows/release.yml`）：推 `X.Y.Z` 标签触发 → 校验标签严格等于 `manifest.json` 的 `version`（不接受 `v` 前缀或后缀）→ 构建 → **先建 draft、传完三个资产、再发布并标 Latest** → 跑 `.github/scripts/verify-release.mjs` 自检。BRAT 与社区目录都读最新正式 Release，所以草稿/预发布资产不全会让用户拿不到更新。`versions.json` 记录 `版本 → Obsidian 最低版本`，提交社区目录时补齐。

**版本号与发布提交**：版本号属于「发布事件」，不属于某个功能提交。平时的 `feat` / `fix` / `docs` 提交**不要**碰 `manifest.json`；决定发布时才 `node scripts/bump-version.mjs <patch|minor|major|X.Y.Z>`（只改 `manifest.json` 的 `version`，按新在前写入 `versions.json`），然后提交成一个独立的 `chore(release): X.Y.Z`，再打同名标签推送。**不要**用 `git commit --amend` 把版本号塞回上一个提交（已 push 的提交要 force-push，且标签可能落在 amend 前的提交上导致 Preflight 失败），也**不要**用 `npm version`（它会改 `package.json` 并自动建提交和标签，`manifest.json` 不会同步）。

---

## 7. 硬性规则

标注含义：**[测试守护]** = 有自动化测试或类型检查兜底；**[产品基线]** = 来自 `docs/`，人工评审判断。

### A. 数据安全（最高优先级，违反即为严重缺陷）

1. 解析失败、格式不认识、压缩数据损坏时：**只读打开并报错**，绝不用空数据覆盖原文件。 **[测试守护]**
2. 保存必须以**最新磁盘文本**为底稿，不能拿旧基线覆盖大纲、正文、未知 Frontmatter。 **[测试守护]**
3. 一切不可信输入（压缩数据、剪贴板、导入文本、拖拽路径、图片）都必须走 `src/input-limits.ts` 的体积/节点数/深度上限。 **[测试守护]**
4. 所有仓库文件写入走统一服务与文件级串行队列（`DocumentSession`、`ResourceIndexService`、`SettingsPersistence`）；不要在 UI 层直接 `vault.modify/create/delete`。保存不得为**没有未保存修改**的文档写盘（`services/save-plan.ts` 与视图 `save()` 的守卫）：每次写入都会改 mtime，让同步客户端把未改动的笔记重新上传。 **[测试守护] [产品基线]**
5. 删除节点 ≠ 删除文件。真实文件删除必须用户确认并经 Obsidian 回收站；批量操作先展示影响范围、后给结果报告。 **[测试守护]**
6. 资源身份只认稳定 ID、规范路径与实际文件核对；重名/重复 ID 一律拒绝，**不猜测**同名文件。 **[测试守护]**
7. 不新建或扫描旧 Recovery 文件；未决版本一律走 `PendingConflictStore`（插件目录 `pending-conflicts/<本机标识>/`）。 **[产品基线]**
8. 任何自动修复都必须是可撤销的会话命令。 **[产品基线]**

### B. 文件格式与迁移

9. `.mtn.md` 结构 = 顶层 `schemaVersion` + 可选 `documentId` + 6 项文档设置 YAML + 无序列表大纲 + 分割线 + "这段话之后的内容是压缩json，无需读取和分析。" 提示 + gzip + Base64 数据块。改前必读 `docs/format/document-format.md`。 **[测试守护]**
10. 只有影响"导图识别 / 数据区定位 / 核心载荷解码"的不兼容结构变化才提升 `schemaVersion`，且必须登记进唯一入口 `MindTreeMigrationFactory`；其他模块不得散落旧格式判断。 **[测试守护]**
11. YAML 只允许 6 个文档设置（`layoutMode`、`recursiveScan`、`collectionMode`、`theme`、`connectionStyle`、`nodeShape`）+ `documentId`。**不得**把全局设置或机器数据写进 Frontmatter，不得引入 `format`/`version`/`revision` 等并行版本字段。 **[测试守护]**
12. 设置缺失只在运行时取默认值（全局默认 → 代码默认），**不标脏、不回写**；`document-settings-state` 的 WeakMap 记账不得进入文档或压缩 JSON。 **[测试守护]**

### C. 界面与产品基线

13. 所有用户可见文案必须走 i18n：`src/i18n/catalog.ts` 的 `EN` 是 key 真源，`ZH` 声明为 `Record<TranslationKey, string>`；漏一个 `npm run check` 就报错，`test/i18n.test.ts` 还要求非空、占位符两语言一致。**禁止硬编码界面字符串**。 **[测试守护]**
14. 不提供任何"打开导图源文件"的按钮、菜单项或命令。 **[测试守护]**
15. 视觉是产品规则，不是随手调整：节点无实体边框；字号/行高三档（深度二及以后一致）；只有根节点保留 32px 最小高度、所有层级无固定最小宽度；十二色按一级分支当前顺序循环并由后代继承；所有连线固定 1px；**禁止渐变**。 **[测试守护]**
16. 组件只通过命名操作与不可变文档状态通信（命令式 DOM + 单向数据流）；每个 UI 对象必须幂等销毁。 **[测试守护]**
17. 可访问性：控件要有可访问名称，主要操作可全键盘完成，焦点/选中不能只靠颜色区分。 **[产品基线]**
18. 范围红线：自由画布、流程图、任意图结构、多人协作、服务端同步**不做**（README 明确的非目标）。 **[产品基线]**

### D. 平台与隐私

19. 移动端必须可用：核心读写不得依赖 Node.js 专属 API；Electron/shell 只能在桌面端点按后延迟加载。 **[测试守护]**
20. 默认不发起网络请求、不上传库内容/文件名/URL；联网只发生在用户显式配置并触发的功能（AI 供应商、MCP、OAuth）。 **[产品基线]**
21. 路径统一用 vault 相对 `/` 风格，比较时按平台处理大小写；节点标题、Markdown、SVG 导出必须转义。 **[测试守护]**
22. 日志不得记录笔记正文；调试日志默认关闭。 **[产品基线]**

---

## 8. 编码约定

- **TypeScript strict + `noUncheckedIndexedAccess`**：数组/索引访问要么判空、要么用 `!` 并确保不变量；**不要用 `as any`、`@ts-ignore` 让 check 变绿**。
- **命名**：文件与目录 `kebab-case`；领域类型/函数 `MindTree*`；UI 用 `*Controller` / `*Renderer` / `*Modal` / `*Menu` / `*Page`；纯函数动词开头。一个文件一个主类或一组紧密相关的纯函数；`index.ts` 只做转发 barrel。
- **依赖注入优先**：外部世界（vault、storage、shell、时钟、窗口）通过 ports 接口注入，便于纯数据测试（例：`DefaultAppShell`、`SettingsPagePort`、`LocalStoragePort`、`MindTreeOpenPorts`、`AiHttpPort`）。
- **语言**：代码注释用**英文**并解释"为什么"；测试名用英文描述行为；`docs/`、README、提交信息用**中文**。
- **导入**：相对路径（无路径别名），测试从 `../src/xxx` 导入。
- **样式**：全部写在根 `styles.css`，类名带 `mtn-` 前缀，使用 Obsidian CSS 变量适配浅色/深色/高对比；不写内联样式，不做全局选择器污染宿主。
- **依赖**：不轻易新增 npm 依赖——任何 `dependencies` 都会进 bundle 且受体积上限约束；确需引入时说明理由并检查 `external` 列表与 `THIRD_PARTY_NOTICES.md`。
- **注释/文档同步**：行为、格式、交互变化时同步更新对应 `docs/` 章节；用户可见变化同步 `README.md`（英文）与 `README.zh-CN.md`。

---

## 9. 每个任务的固定流程

1. **定位**：用 grep 找符号 → 读 `docs/` 对应章节 → 读相关测试 → 读目标文件。不要凭猜测改代码。
2. **看工作区**：先 `git status`。若有未提交改动**不属于你**，不要覆盖、不要顺手提交，与用户确认后再动手。
3. **划定写范围**：只改必要文件；不做顺手重构、不重排格式、不改无关文案（评审成本高，且容易与并发改动冲突）。
4. **实现**：遵守第 7、8 节。
5. **验证（三件套）**：`npm run check` → `npm test` → 需要产物时 `npm run build`。CI 只跑 check + build，**测试必须本地补上**。
6. **同步文档**：见第 8 节末条。
7. **提交**：中文 Conventional Commits（`feat:` / `fix:` / `style:` / `chore:` / `ci:` / `refactor:` / `docs:`），一个提交只做一件事，信息写清"改了什么、为什么"。
8. **不要自行 `git push`、打标签或发 Release**（发布由维护者执行，除非用户明确要求）。
9. **收尾沉淀**：只把**仍然约束未来实现**的结论写进 `docs/history/decisions.md`（续编号 D50+，写清决定/理由/落点/约束）；未完成事项写进 `docs/index.md` §6；纯过程性记录留在提交信息或会话里，不新建按日期的记忆文件。

---

## 10. 常见任务 → 落点速查

| 任务 | 主要落点 | 先读 | 必跑测试（除三件套外） |
| --- | --- | --- | --- |
| 新增/改界面文案 | `src/i18n/catalog.ts`（EN + ZH 同时加） | — | `test/i18n.test.ts` |
| 改全局设置项 | `src/settings-model.ts` → `src/settings.ts` → `src/ui/settings-pages/*` | `docs/architecture/technical-design.md` §10 | `test/settings-persistence.test.ts`、`test/settings-index-wiring.test.ts` |
| 改设置页（管理标记 / 基础设置 / AI） | `src/ui/settings-pages/*`、`src/settings.ts`、`src/i18n/catalog.ts` | `docs/interface/settings-pages.md` §16、`docs/architecture/technical-design.md` §10 | `test/custom-markers-settings-page.test.ts`、`test/ai-settings-page.test.ts`、`test/mcp-settings-page-model.test.ts` |
| 改 MCP 服务（协议 / 工具 / 设置页） | `src/services/mcp/*`、`src/main.ts`、`docs/interface/settings-pages.md` §16.3 | `docs/interface/settings-pages.md` §16.3、`docs/architecture/technical-design.md` §9.1/§12.3、`docs/history/decisions.md` D23–D28 | `test/mcp-*.test.ts` |
| 改模型提供商 / OAuth / 模型目录 | `src/services/`（AI 供应商、OAuth、连通性）与 `src/ui/settings-pages/*` | `docs/interface/settings-pages.md` §16.4、`docs/history/decisions.md` D29–D31 | `test/ai-*.test.ts` |
| 改单树设置 | `src/document-settings.ts`、`src/document-settings-state.ts`、`src/ui/menus/tree-settings-menu.ts` | `docs/format/document-format.md` §7、`docs/architecture/technical-design.md` §9.4 | `test/document-settings-state.test.ts`、`test/format.test.ts` |
| 改文件格式/解析/迁移 | `src/format/document.ts`、`migrations.ts`、`document-identity.ts` | `docs/format/document-format.md` 全篇、`docs/architecture/technical-design.md` §9.4 | `test/format.test.ts`、`test/identity-repair.test.ts`、`test/document-conflict.test.ts` |
| 改树操作（增/删/移/复制） | `src/domain/tree.ts`、`src/domain/clipboard-payload.ts` | `docs/interface/interactions.md` §6.4–6.5、§6.10 | `test/tree.test.ts`、`test/exchange.test.ts` |
| 改节点关联（关联/取消关联、跳转标志、大纲链接域） | `src/domain/node-link.ts`、`src/services/clipboard.ts`（`resolveBranchReferenceTarget` / `insertBranchReferenceNode`）、`src/domain/tree.ts`（删除清理）、`src/format/outline.ts`、`src/render/resource-badges.ts`（关联槽位）、`src/ui/renderers/*`、`src/ui/association-target.ts`、`src/ui/menus/node-context-menu.ts`、`src/ui/ui-contracts.ts`、`src/ui/mind-tree-view.ts` | `docs/interface/interface-overview.md` §5.3/§5.5、`docs/interface/interactions.md` §6.6、`docs/format/document-format.md` §7.6 | `test/node-link.test.ts`、`test/branch-reference-paste.test.ts`、`test/node-renderer.test.ts`、`test/ui-modules.test.ts`、`test/top-toolbar.test.ts` |
| 改分支引用 / 笔记内嵌只读视图 | `src/domain/branch-reference.ts`、`src/services/mind-tree-reference.ts`、`src/services/clipboard.ts`、`src/ui/components/mind-tree-reference-embed.ts`、`src/ui/components/read-only-tree-preview.ts`、`src/ui/renderers/node-renderer.ts`、`src/main.ts`（代码块处理器与端口）、`styles.css` | `docs/interface/interactions.md` §6.6/§6.10、`docs/format/document-format.md` §7.8、`docs/architecture/technical-design.md` §9.1 | `test/branch-reference.test.ts`、`test/mind-tree-reference-service.test.ts`、`test/reference-embed.test.ts`、`test/node-renderer.test.ts`、`test/version-preview.test.ts` |
| 改布局/节点尺寸 | `src/render/layout.ts`、`src/render/text-measurer.ts`（Canvas 适配在 `src/ui/text-measurer.ts`） | `docs/architecture/technical-design.md` §9.3 | `test/layout.test.ts`、`test/performance.test.ts` |
| 改节点渲染/徽标/样式 | `src/ui/renderers/*`、`src/render/resource-badges.ts`（DOM 适配在 `src/ui/resource-badges.ts`）、`styles.css` | `docs/interface/interface-overview.md` §5.5 | `test/styles.test.ts`、`test/resource-badges.test.ts`、`test/ui-modules.test.ts` |
| 改画布交互/手势/拖拽 | `src/ui/controllers/*`、`src/render/viewport.ts`、`src/ui/drop-placement.ts` | `docs/interface/interactions.md` §6.3、`docs/architecture/technical-design.md` §12.1 | `test/pointer-operations.test.ts`、`test/touch-gesture.test.ts`、`test/touch-routing.test.ts`、`test/drop-placement.test.ts` |
| 改小地图（尺寸/投影/显隐/跳转） | `src/render/minimap.ts`、`src/ui/components/mind-tree-minimap.ts`、`src/ui/mind-tree-view.ts`（`updateMinimap` / `centerCanvasOnWorldPoint`）、`src/render/viewport.ts`（`centerViewportOnPoint`）、`styles.css` | `docs/interface/interface-overview.md` §5.1、`docs/architecture/technical-design.md` §9.3、§10 | `test/minimap.test.ts`、`test/minimap-ui.test.ts`、`test/minimap-wiring.test.ts`、`test/minimap-setting.test.ts` |
| 改文件关联/索引/缓存 | `src/services/resource-index.ts`、`resource-catalog.ts`、`resource-identity.ts`、`local-resource-cache.ts`、`linked-resource-sync.ts` | `docs/architecture/resource-index.md` 全篇 | `test/resource-index-service.test.ts`、`test/resource-catalog.test.ts`、`test/resource-identity.test.ts`、`test/local-resource-cache.test.ts` |
| 改可选插件集成（TaskNotes） | `src/services/tasknotes.ts`、`src/ui/mind-tree-view.ts`（`createTaskNoteForNode`）、`src/ui/ui-contracts.ts`、`src/ui/menus/node-context-menu.ts`、`src/main.ts`（`taskNotes` 端口） | `docs/interface/interactions.md` §6.7、`docs/architecture/technical-design.md` §9.1 | `test/tasknotes.test.ts`、`test/ui-modules.test.ts` |
| 改冲突/未决版本/保存 | `src/services/version-conflict-coordinator.ts`、`pending-conflict-store.ts`、`document-conflict.ts`、`document-session.ts`、`save-plan.ts`、`mind-tree-session-registry.ts`、`src/ui/mind-tree-view.ts`（`save` / `performQueuedSave` / `acceptExternalSource`） | `docs/format/document-format.md` §7.7、`docs/architecture/technical-design.md` §11 | `test/external-adopt.test.ts`、`test/save-persistence.test.ts`、`test/version-conflict.test.ts`、`test/pending-conflict-store.test.ts`、`test/safety.test.ts`、`test/document-session.test.ts` |
| 改版本快照 / 版本历史 | `src/services/snapshot-store.ts`、`src/ui/modals/version-history-modal.ts`、`src/ui/components/bottom-status-bar.ts`、`src/ui/mind-tree-view.ts`（`captureVersionSnapshot` / `restoreVersionSnapshot` / `openVersionHistory`）、`src/services/document-session.ts`（`replaceDocument`）、`styles.css` | `docs/interface/interface-overview.md` §5.4、`docs/format/document-format.md` §7.7、`docs/architecture/technical-design.md` §11 | `test/snapshot-store.test.ts`、`test/snapshot-wiring.test.ts`、`test/document-session.test.ts`、`test/styles.test.ts` |
| 改反向引用（笔记 → 节点） | `src/domain/branch-reference-scan.ts`、`src/services/backlink-index.ts`、`src/ui/renderers/backlink-render-model.ts`、`src/ui/renderers/node-renderer.ts`、`src/ui/mind-tree-view.ts`（`scheduleBacklinkRender` / `openSearchedFileAtLine`）、`src/main.ts`（索引端口与文件事件）、`styles.css` | `docs/interface/interface-overview.md` §5.5、`docs/format/document-format.md` §7.8、`docs/architecture/technical-design.md` §9.3 | `test/backlinks.test.ts`、`test/backlink-wiring.test.ts`、`test/node-renderer.test.ts`、`test/styles.test.ts` |
| 改导出（PNG/SVG/Markdown/Canvas）与 Mermaid 复制 | `src/services/export.ts`、`src/services/canvas-export.ts`、`src/format/mermaid.ts`、`src/services/clipboard.ts`、`src/ui/menus/copy-export-menu.ts`、`src/ui/mind-tree-view.ts`（`exportSelectedPng` / `exportSelectedMarkdown` / `exportSelectedCanvas`） | `docs/interface/interface-overview.md` §5.3、`docs/interface/interactions.md` §6.6、§6.10、`docs/architecture/technical-design.md` §9.3 | `test/exchange.test.ts`、`test/canvas-export.test.ts`、`test/mermaid.test.ts`、`test/menu-groups.test.ts` |
| 改模板文件流程 | `src/services/template-files.ts` | `docs/architecture/technical-design.md` §9.1 | `test/template-files.test.ts` |
| 改导入/粘贴 | `src/services/text-import.ts`、`text-links.ts`、`text-url.ts`、`clipboard.ts`、`src/ui/document-event-routing.ts`（文档级事件归属：粘贴 + 残留焦点按键） | `docs/interface/interactions.md` §6.3、§6.10 | `test/text-import.test.ts`、`test/text-links.test.ts`、`test/exchange.test.ts`、`test/document-event-routing.test.ts`、`test/keyboard-controller.test.ts` |
| 改主题/配色/连线 | `src/render/theme-presets.ts`、`src/render/presentation.ts`、`styles.css` | `docs/architecture/technical-design.md` §9.3 | `test/layout.test.ts`、`test/styles.test.ts` |
| 改设置持久化 / `data.json` | `src/plugin-data.ts`、`src/services/settings-persistence.ts` | `docs/architecture/technical-design.md` §11.1 末段 | `test/plugin-data.test.ts`、`test/settings-persistence.test.ts` |
| 改命令/菜单契约 | `src/main.ts`、`src/ui/ui-contracts.ts`、`src/ui/menus/*` | `docs/interface/interface-overview.md` §5.2–5.3、`docs/interface/interactions.md` §6.6 | `test/ui-modules.test.ts` |
| 改文档结构 / 索引 | `docs/index.md`、`docs/**`、`AGENTS.md` §4/§10 | `docs/index.md` §5 维护约定 | 无自动化测试；改动后按索引附表的映射检查旧路径残留 |

---

## 11. 红线（禁止事项）

- ❌ 提交 `main.js`、`node_modules/`、`data.json`、`pending-conflicts/`、`*.map`（`.gitignore` 已覆盖，不要用 `-f` 绕过）。
- ❌ 手工编辑 `main.js`、压缩数据区、`schemaVersion` 或版本号来"修好"文件。
- ❌ 删除、跳过或放宽既有测试来让流水线变绿。
- ❌ 用 `as any`、`@ts-ignore`、`@ts-expect-error` 掩盖类型错误（`npm run check` 必须零错误）。
- ❌ 在 `.github/workflows/*` 中引入任何外部 action。
- ❌ 新增遥测、上报或任何未经用户开启的网络请求。
- ❌ 硬编码界面文案（必须走 i18n 双语）。
- ❌ 把全局设置、视口、选择、运行时状态写进 `.mtn.md`。
- ❌ 覆盖他人未提交的改动：动手前先 `git status`，发现不属于你的改动先问。
- ❌ 未经用户明确要求就 `git push`、打标签或发布 Release。

---

## 12. 容易踩的坑

1. **版本号双轨**：发布版本只看 `manifest.json`，且必须与标签严格一致（`X.Y.Z`，无前后缀）。改版本号只走 `node scripts/bump-version.mjs`，并在独立的 `chore(release): X.Y.Z` 提交里完成——不要 amend 上一个提交，也不要 `npm version`。
2. **`test/styles.test.ts` 是"源码字符串测试"**：它直接读取 `styles.css` 与 `src/ui/mind-tree-view.ts`、`src/ui/renderers/node-renderer.ts`。改 CSS 类名、或改这两个文件里的类名字符串，可能连带弄红它——改前先看断言。
3. **i18n 占位符必须成对**：`{version}`、`{path}` 等在两语言中必须一致，缺一个 `test/i18n.test.ts` 就报错。
4. **barrel 与已删 shim**：`src/ui/modals.ts`、`src/ui/clipboard-controller.ts` 已在 2026-10-11 删除（前者由 `ui/modals/index.ts` 承接，后者零引用）；`src/ui/components/index.ts`、`src/ui/controllers/index.ts`、`src/ui/renderers/index.ts`、`src/ui/menus/index.ts` 仍是 barrel，且**不是全目录**（controllers 缺 `delete-details-controller`、menus 缺 `theme-menu-hover`）——新代码优先直接从真实模块导入，别再往 shim 里加逻辑。
5. **测试同进程**：`--test-isolation=none` 意味着不要依赖跨文件的全局状态；测试要用独立实例与可注入端口。
6. **视口与折叠是会话状态**：`render/viewport.ts` 的值永不落盘；折叠只影响展示，导出时展开。
7. **UI 组件禁止反向导入**：`ui/components`、`ui/renderers` 不得 import `MindTreeView` 或插件主类；渲染器只读渲染状态。
8. **移动端限制**：核心读写不得依赖 Node 能力；Node/Electron 能力必须用 `Platform.isDesktop*` 显式早退守卫 + 字面量 `require`（specifier 加进 esbuild external），由 `main.ts` 注入 loader，不得在模块求值期执行，也不得使用 `Buffer` 等 Node 全局（见决策 D52）。
9. **设计文档名与代码名不同**（见 §3.3）：按概念名 grep 是找不到的，先换算再检索。
10. **跨会话记忆已并入决策记录**：`docs/memory.md` 在 2026-12-12 文档重组时移除，永久结论见 `docs/history/decisions.md`（按领域分类，带理由与落点），待验收项见 `docs/index.md` §6。不要再新建按日期的记忆文件——日期流水账难检索，且与正式规格重复；遇到 `spawn EPERM` 先看决策记录 D32–D37。
11. **笔记内嵌只读视图只能复用、不能反向依赖**：`src/ui/components/mind-tree-reference-embed.ts` 与 `read-only-tree-preview.ts` 不得 import `MindTreeView` 或插件主类，仓库能力一律走注入端口；解析结果、折叠与视口都不写回 `.mtn.md`。给只读预览新增选项时，默认值必须让版本对比与主题悬浮预览行为不变——`test/version-preview.test.ts` 直接断言了 `readOnly: true` 与适配块 `if (!this.fitted && width > 0 && height > 0)` 的字面量。
12. **`.mtn.md` 的读写契约只以机器数据区为准**（2026-10-15 重构，落点见 `docs/history/decisions.md` 的 D2）：`format/regions.ts` 按内容定位数据区（与行号无关，0 个 = 报错、≥2 个 = 拒绝改写），`format/yaml-patch.ts` 只补丁插件拥有的 YAML 键，`services/stable-source-read.ts` 要求读取前后 `ctime:mtime:size` 不变才采信字节。**改 `serializeMindTreeFile()` 时最危险的坑是 header 与 body 的接缝**：必须归一到 `\n\n`，少一个空行会让关闭的 `---` 与正文粘成 `---# 标题`，文件头随即变成 `unreadable`（表现为多条既有测试同时变红，很容易误判成"环境问题"）。另外**不要**在保存路径上重新引入"重建整段文件头"或"标记缺失就返回原文"的写法——后者会让文件里出现两个数据区，之后每次读回的都是旧数据。
13. **并发会话共享工作区**：本仓库会被多个 session/agent 同时改（2026-10-15 就与 MCP 任务并行）。开工先 `git status`；`npm run check` / 全量测试的基线可能因对方正在写而暂时为红，**判定自己的回归前先看哪些文件正在被改、并单独重跑相关测试**。`edit` 的 `ReplaceFileW EIO (Win32 1175)` 原样重试即成功。
14. **节点关联的创建入口只有一个：粘贴分支引用**（2026-10-17 改）。画布粘贴分支引用会调用 `services/clipboard.ts` 的 `resolveBranchReferenceTarget()` + `insertBranchReferenceNode()`，插入一个标题取目标标题、`nodeLink` 指向目标的新节点；**跨树（`documentId` 不同或当前树无身份）必须只提示**，因为 `nodeLink` 只是同一文档内的 id。工具栏的 `link-node`、右键菜单的创建项与 `ui/modals/node-link-picker-modal.ts`（`NodeLinkSuggestModal`/`nodeLinkCandidates`）都已删除——不要再按"选择窗口"的旧描述补入口；`test/branch-reference-paste.test.ts` 与 `test/ui-modules.test.ts` 会直接拦住回退。移除关联仍走右键菜单的 `menu.unlinkNode`（仅在节点已参与关联时出现），`removeNodeLinks()` 会同时清出边与所有入边。
15. **“未修改不写盘”的判定不要复刻基类**（2026-11-04 改）：`MindTreeView` 覆写了 `TextFileView.save()`，**没有**走基类的 `getViewData() === lastSavedData` 短路，所以不能靠 `lastSavedData`/`getViewData()` 判断是否需要写盘。规则落在两处：`save()` 的 `!hasUnsavedState()` 守卫（`DocumentSession.dirty` 或共享草稿），以及 `services/save-plan.ts` 的 `identical` 分支——把磁盘字节原样回传给 `Vault.process()` 才会跳过写入（Obsidian 只在这一条件下不写文件）。改 `performQueuedSave()` 时保持“`identical` 先返回、再发 `pendingSerializedSource`/`beginWrite()` 回执”的顺序，否则其他视图会把不存在的写入当成外部写入。
16. **干净会话直接采用外部版本**（2026-11-06 改，旧口径“干净会话也要选择”已作废）：外部机器数据实质变化时，`document-conflict.ts` 的 `decideExternalChange(assessment, hasLocalWork)` 决定 `merge`（仅设置变化，原地重基）/ `adopt`（干净会话采用磁盘版本）/ `conflict`（交给双栏选择）。视图 `acceptExternalSource()` 只把 `conflict` 交给 `VersionConflictCoordinator`；`adopt` 通过 `SharedMindTreeSession.adoptExternalVersion()` 重建文档、基线与历史，与显式选择“外部版本”是同一条状态迁移，不创建未决记录。“本地工作”= `DocumentSession.dirty`、未确认标题草稿、正在使用的标题编辑框（`hasActiveEditor`）或未完成的文件改名副作用——少算一项就会在同步时吞掉用户编辑。`test/external-adopt.test.ts` 与 `test/version-conflict.test.ts` 会拦住回退。
17. **UI 测试装载器的两个坑**（2026-11-19）：① `loadModule()` 的调用与解构必须放在第一个 `test()` **之前**，因为 Node 24 `--test-isolation=none` 会吞掉注册之后的顶层异常——曾导致 `test/theme-menu-hover.test.ts` 只跑 7/18 条却显示通过；② TypeScript 7 原生编译器没有 `transpileModule`，装载器会一次性 `tsc` emit 到仓库根 `.mtn-test-build/`（已 gitignore），如果该目录被手动删除或磁盘不可写，所有依赖装载器的 UI 测试会一起失败；这是环境问题，不是业务回归。不要再把 esbuild `buildSync` 写回测试，沙箱下它会 `spawn EPERM`，且会绕过装载器的私有 realm 隔离。
18. **源码字符串测试跨模块读取**（2026-11-19）：`test/association-target.test.ts` 现在把 `src/ui/view-ops/resource-ops.ts` 与 `src/ui/mind-tree-view.ts` 拼接后提取方法体，断言文本未改；提取正则放宽为 `private` 可选、以两空格类成员开头切段，因为模块内命令是 public 方法。再搬这些方法时要同步调整读取列表，不要改成 `includes` 之类的弱匹配。

---

*最后核对：2026-12-17 · 目录与命令以 `package.json`、`tsconfig.json`、`.github/workflows/` 为准；2026-10-11「合并/简化」重构、2026-10-12「关联节点（单向引用）」、2026-10-13 关联节点 UI 缺陷修复与「分支引用 / 笔记内嵌只读分支视图」、2026-10-17「关联节点改为粘贴分支引用创建（移除工具栏与选择窗口）」、2026-11-04「未修改的思维树不再写盘」、2026-11-06「干净会话自动采用外部版本」、2026-11-12「右下角小地图」、2026-11-13「AI 模型提供商设置」、2026-11-19「本地版本快照 / 版本历史」「节点反向引用气泡」「导出 Canvas 与无选中整树导出」「UI 测试装载器」、2026-12-17「移除内置更新器、接入官方 lint、社区目录上架 1.3.2 与告警清理」，落点、未完成项与决策理由见 `docs/history/decisions.md`，待验收清单见 `docs/index.md` §6。`MindTreeView` 拆分完成第 4 阶段（4 个命令模块，视图 4431 → 3792；`refreshLayoutFromSettings` 与 `createTaskNoteForNode`/`linkUrl`/`openResource` 因静态测试钉住方法体保留在视图）；社区目录已上架，用户已完成桌面/移动基础冒烟（D53、D54）。*
