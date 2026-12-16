# Mind Tree Nature 文档索引

> 状态：实现基线入口
> 目标平台：Obsidian Desktop / Mobile
> 用途：这是 `docs/` 的唯一入口。先看分层地图定位目录，再按「我要做什么」跳到具体章节；章节号是全库稳定的引用坐标。
> 仓库级协作规则见 [AGENTS.md](../AGENTS.md)；用户使用说明见 [README.md](../README.md)。

## 0. 三条约定

1. **`docs/` 优先于 `AGENTS.md`**：两者冲突时以本目录为准，并把 `AGENTS.md` 改对。
2. **章节号 1–17 全局唯一且稳定**：正文用 `§7.6`、`§16.3` 这样的坐标引用，索引负责把章节号映射到文件。新增章节只追加编号（当前最大为 §17），不重排、不复用已删除的编号。
3. **文档分三档**：`实现基线`（规格，改代码前必读）、`决策记录`（为什么这样定，防止回退）、`归档`（已交付任务的历史契约，不再维护）。

## 1. 分层地图

| 层 | 目录 | 文档 | 章节 | 回答什么问题 | 何时读 |
| --- | --- | --- | --- | --- | --- |
| 规则 | [`rules/`](rules/global-constraints.md) | [全局交互与格式约束](rules/global-constraints.md) | 20 条（无编号章节） | 哪些产品规则任何实现都不得违反？ | 任何任务开始前先扫一遍 |
| 产品 | [`product/`](product/product-scope.md) | [产品定位与范围](product/product-scope.md) | §1–4 | 这个功能属于范围吗？P0/P1/P2 是什么？ | 判断需求取舍、写 README |
| 界面 | [`interface/`](interface/interface-overview.md) | [信息架构与界面](interface/interface-overview.md) | §5 | 主视图、菜单、工具栏、状态栏、节点长什么样？ | 改任何视觉与界面结构 |
| 界面 | `interface/` | [详细交互设计](interface/interactions.md) | §6 | 打开、编辑、拖拽、菜单、文件关联、复制导出怎么响应？ | 改任何交互与命令 |
| 界面 | `interface/` | [设置页规格](interface/settings-pages.md) | §16 | 管理标记、资源索引、AI（MCP / 模型提供商）设置页怎么排、怎么校验？ | 改设置页 UI |
| 数据 | [`format/`](format/document-format.md) | [文档格式](format/document-format.md) | §7 | `.mtn.md` 怎么存、怎么迁移、怎么保存、分支引用怎么写？ | 改解析/序列化/迁移/保存 |
| 架构 | [`architecture/`](architecture/technical-design.md) | [资源索引与引用](architecture/resource-index.md) | §8 | 稳定资源 ID、索引、解析顺序与文件事件 | 改文件关联与索引 |
| 架构 | `architecture/` | [技术设计](architecture/technical-design.md) | §9–12 | 模块依赖、状态流、性能、设置模型、异常与安全 | 改架构、性能、设置、冲突处理 |
| 质量 | [`quality/`](quality/testing.md) | [测试策略](quality/testing.md) | §13 | 单元/集成/视觉手工测试怎么分层？ | 补测试、排查测试环境 |
| 质量 | `quality/` | [验收标准](quality/acceptance.md) | §14、§17 | 什么算做完？P0 与已交付扩展能力各有哪些验收项？ | 判断「做完没有」、交付前 |
| 质量 | `quality/` | [里程碑建议](quality/roadmap.md) | §15 | M1–M4 的推进顺序 | 规划大块工作 |
| 决策 | [`history/`](history/decisions.md) | [决策记录](history/decisions.md) | D1–D49 | 当初为什么这样定？后来的人容易在哪儿改错？ | 动关键路径前查对应 D 条目 |
| 归档 | [`archive/`](archive/search-sidebar-spec.md) | [右侧搜索窗口接口契约（已归档）](archive/search-sidebar-spec.md) | — | 一次已交付的并行开发契约长什么样 | 仅追溯历史，不作为基线 |

## 2. 按任务查找

| 我要做什么 | 先读 | 同步更新 |
| --- | --- | --- |
| 新接手仓库、建立整体认识 | 本索引 → [全局约束](rules/global-constraints.md) → [技术设计 §9](architecture/technical-design.md) → [文档格式 §7](format/document-format.md) → [决策记录](history/decisions.md) | — |
| 判断一个需求是否在产品范围内 | [产品范围 §1–4](product/product-scope.md)、[全局约束](rules/global-constraints.md) | 产品范围、README |
| 改画布、菜单、工具栏、状态栏、节点视觉 | [界面 §5](interface/interface-overview.md) | [交互 §6](interface/interactions.md)、`styles.css`、`test/styles.test.ts` |
| 改选择、编辑、增删移动、右键菜单、文件关联 | [交互 §6](interface/interactions.md) | 相关测试（见 `AGENTS.md` §10） |
| 改管理标记 / 基础设置 / AI 设置页 | [设置页 §16](interface/settings-pages.md) | [设置设计 §10](architecture/technical-design.md)、i18n |
| 改 `.mtn.md` 解析、序列化、迁移 | [文档格式 §7.1–7.5](format/document-format.md)、决策 D1–D3 | `test/format.test.ts`、`test/identity-repair.test.ts` |
| 改保存、未修改不写盘、外部版本与冲突 | [文档格式 §7.7](format/document-format.md)、[技术设计 §11](architecture/technical-design.md)、决策 D4–D8 | `test/save-persistence.test.ts`、`test/external-adopt.test.ts` |
| 改大纲、节点关联、分支引用与内嵌视图 | [文档格式 §7.6/§7.8](format/document-format.md)、[交互 §6.6/§6.10](interface/interactions.md)、决策 D9–D14 | 对应 `test/node-link*`、`test/branch-reference*` |
| 改资源索引、文件事件、重建 | [资源索引 §8](architecture/resource-index.md)、决策 D43 | `test/resource-*.test.ts` |
| 改渲染、布局、主题、小地图、导出 | [技术设计 §9.3](architecture/technical-design.md)、[界面 §5.5](interface/interface-overview.md)、决策 D19–D21、D42、D47 | `test/layout.test.ts`、`test/minimap*`、`test/canvas-export.test.ts` |
| 改 MCP 服务（协议 / 工具 / 修改审批） | [设置页 §16.3](interface/settings-pages.md)、[交互 §6.11](interface/interactions.md)、[技术设计 §12.3](architecture/technical-design.md)、决策 D23–D28、D50 | `test/mcp-*.test.ts`、`test/review*.test.ts`、`test/pending-review-store.test.ts` |
| 改模型提供商 / OAuth / 模型目录 | [设置页 §16.4](interface/settings-pages.md)、决策 D29–D31 | `test/ai-*.test.ts` |
| 改 i18n 文案 | [全局约束 7](rules/global-constraints.md)、决策 D41 | `src/i18n/catalog.ts`、`test/i18n.test.ts` |
| 补测试 / 排查测试环境 | [测试策略 §13](quality/testing.md)、决策 D32–D37 | `test/helpers/module-loader.ts` |
| 发版 | [全局约束](rules/global-constraints.md)、决策 D38–D39、`AGENTS.md` §6 | `manifest.json`、`versions.json`、`.github/workflows/` |
| 交付前验收 | [验收标准 §14/§17](quality/acceptance.md)、[里程碑 §15](quality/roadmap.md) | — |

## 3. 章节索引（§1–§17）

| 章节 | 标题 | 文件 | 内容要点 |
| --- | --- | --- | --- |
| §1–4 | 产品定位与范围 | [product/product-scope.md](product/product-scope.md) | 产品概述、术语、目标用户与场景、P0/P1/P2 与非目标 |
| §5 | 信息架构与界面 | [interface/interface-overview.md](interface/interface-overview.md) | 主视图、左上菜单、工具栏、状态栏、节点视觉状态 |
| §6 | 详细交互设计 | [interface/interactions.md](interface/interactions.md) | 6.1 打开与外部同步 → 6.10 复制、粘贴、导入与导出 |
| §7 | 文件格式 | [format/document-format.md](format/document-format.md) | 7.1 原则 / 7.2 示例 / 7.3 迁移 / 7.4 序列化校验 / 7.5 数据模型 / 7.6 大纲与外部编辑 / 7.7 保存与未决版本 / 7.8 分支引用 |
| §8 | 资源索引与引用 | [architecture/resource-index.md](architecture/resource-index.md) | 8.1 边界 → 8.7 批量关联结果 |
| §9 | 技术架构 | [architecture/technical-design.md](architecture/technical-design.md) | 9.1 模块划分 / 9.2 状态流 / 9.3 渲染与性能 / 9.4 迁移约束 |
| §10 | 设置设计 | 同上 | 全局设置、单树设置与持久化边界 |
| §11 | 异常处理与数据安全 | 同上 | 11.1 原则 / 11.2 典型错误 |
| §12 | 跨平台、可访问性与安全 | 同上 | 12.1 跨平台 / 12.2 可访问性 / 12.3 安全与隐私 |
| §13 | 测试策略 | [quality/testing.md](quality/testing.md) | 13.1 单元 / 13.2 集成 / 13.3 视觉与手工 |
| §14 | P0 验收标准 | [quality/acceptance.md](quality/acceptance.md) | 首个可用版本的 25 条验收项 |
| §15 | 里程碑建议 | [quality/roadmap.md](quality/roadmap.md) | M1 格式与领域模型 → M4 交换与发布准备 |
| §16 | 设置页规格 | [interface/settings-pages.md](interface/settings-pages.md) | 16.1 管理标记 / 16.2 基础设置 / 16.3 AI：MCP 服务 / 16.4 AI：模型提供商 |
| §17 | 扩展功能验收 | [quality/acceptance.md](quality/acceptance.md) | 17.1 MCP / 17.2 模型提供商 / 17.3 设置与索引隔离 |

## 4. 推荐阅读路径

- **30 分钟上手**：本索引 → [全局约束](rules/global-constraints.md) → [技术设计 §9.1](architecture/technical-design.md) → [文档格式 §7](format/document-format.md) → [决策记录](history/decisions.md) 的 D1–D8。
- **改交互之前**：先读 [§6 全章](interface/interactions.md)，再在 [决策记录](history/decisions.md) 里找该交互的 D 条目；很多「看起来可以简化」的写法都曾在 D 条目里被否决。
- **改保存/冲突之前**：`§7.7` + `§11` + D4–D8 是一个整体，单独看任意一处都会漏掉「未修改不写盘」「干净会话自动采用外部版本」的联动。
- **交付/验收之前**：`§14`（P0）→ `§17`（扩展能力）→ 本索引 §6「当前状态」。
- **测试环境报错**：先看 [测试策略 §13](quality/testing.md) 与决策 D32–D37，再判断是不是业务回归。

## 5. 维护约定

1. **新增文档**：先归入 `rules/ product/ interface/ format/ architecture/ quality/ history/ archive/` 之一，再在本索引登记；不要在第 1–17 章之外新起一套编号。
2. **新增章节**：追加到当前最大编号之后（§18、§19…），在索引 §3 登记；不要重排已有章节，以免全库 `§` 引用失效。
3. **新增决策**：写入 [决策记录](history/decisions.md)，编号续在 D50 之后；只记「仍然约束未来实现」的决定、理由与落点，过程性记录不写入。
4. **不再维护 `docs/memory.md`**：跨会话记忆只沉淀到决策记录与本索引的「当前状态」；临时过程信息留在提交信息或会话里。
5. **代码与文档不一致**：以 `docs/` 为实现基线，改代码对齐；确认是需求变更时，先改 `docs/` 再改代码。
6. **重建文档时同步引用**：`AGENTS.md`、`README.md`、`README.zh-CN.md` 与源码注释里的 `docs/` 路径必须一起改，不允许留旧路径。

## 6. 当前状态与未完成

- **已上架**：Mind Tree Nature 已发布到 [Obsidian 社区目录](https://community.obsidian.md/plugins/mind-tree-nature)；当前 `1.3.2` 的自动审核为 **Completed（0 Error）**，`DEPENDENCIES Pass`、`BUILD VERIFICATION Pass`。应用内「浏览」列表由 Obsidian Bot 约每小时把目录镜像到 `obsidian-releases`，发布或修改 listing 后需等下一次镜像并刷新/重启 Obsidian 才能搜到（见 D53）。
- **实现状态**：代码侧功能已按基线与决策实现，`npm run check` 与测试套件的通过标准见 `AGENTS.md` §1/§5。
- **人工冒烟（2026-12-17）**：用户按冒烟清单回报通过（桌面与移动：启用、打开/编辑/保存、设置页、PNG/Markdown/Canvas 导出、版本历史、MCP 分区可见性）。以下细项仍未有逐项人工证据，需以代码现状复核：小地图、反向引用圆点/胶囊、移动端触摸、AI 供应商/OAuth 真实请求、单服务器 MCP、MCP 修改审批（红绿 diff、悬浮勾叉、子树菜单、底栏与 `x/n` 导航）、分支引用内嵌视图、搜索面板、自定义标记视觉、资源图标与失效红色图标、右键「创建新思维树」。
- **未做真实同步环境验收**：跨设备自动采用外部版本、MCP 令牌跨设备固定。
- **已知未完成**：跨文件节点关联（当前 `nodeLink` 仅同文档）；未决冲突改「内存 + 有界 localStorage」；「恢复上一次成功数据」命令；底部状态栏 `nodeLinked`；内嵌分支视图与 `MindTreeView` 的 DOM 运行时测试。
- **审核告警（非阻塞，1.3.2 的 13 Warning / 19 Recommendation）**：D54 已清理 `globalThis`、裸定时器、未使用变量、`setDynamicTooltip` 等；剩余项为 `execCommand` 剪贴板回退、`setWarning()`（`setDestructive` 需 1.13.0 而 minAppVersion 为 1.8.7）、`MindTreeSettingTab` 未实现 `getSettingDefinitions()`（声明式设置 API 迁移）、后台的 `document.createElement` 与 `require()` 提示、CSS `!important`/`clip-path`/`text-decoration` lint，以及 Vault Enumeration / Clipboard / GitHub artifact attestations 三项 Recommendation（运行时行为或 CI 策略取舍）。本地 lint 基线为 0 errors / 4 warnings。
- **受限沙箱**：`npm run build` 仍可能 `spawn EPERM`，发布前需在正常环境构建；测试替代命令见 `AGENTS.md` §5。

> 以上待验收清单来自历史会话，完成一项就把它从这里删掉，并在对应验收章节留下证据。

## 附：2026-12 文档重组路径对照

重组把平铺的 `docs/0X-*.md` 拆成按层分类的子目录，章节号保持不变；旧提交、旧笔记里的路径按此表换算。

| 旧路径 | 新路径 | 说明 |
| --- | --- | --- |
| `docs/requirements.md` | [`docs/rules/global-constraints.md`](rules/global-constraints.md) | 只保留 20 条全局约束；导航迁到本索引 |
| `docs/01-product-scope.md` | [`docs/product/product-scope.md`](product/product-scope.md) | §1–4 原样迁移 |
| `docs/02-interface-interactions.md` §5 | [`docs/interface/interface-overview.md`](interface/interface-overview.md) | §5 单独成篇 |
| `docs/02-interface-interactions.md` §6 | [`docs/interface/interactions.md`](interface/interactions.md) | §6.1–6.10 |
| `docs/02-interface-interactions.md` 无编号设置页 | [`docs/interface/settings-pages.md`](interface/settings-pages.md) | 升为 §16（16.1–16.4） |
| `docs/03-document-format.md` | [`docs/format/document-format.md`](format/document-format.md) | §7.1–7.8；原重复的 §7.6 拆为 §7.7/§7.8 |
| `docs/04-resource-index.md` | [`docs/architecture/resource-index.md`](architecture/resource-index.md) | §8 原样迁移 |
| `docs/05-technical-design.md` | [`docs/architecture/technical-design.md`](architecture/technical-design.md) | §9–12 原样迁移 |
| `docs/06-quality-roadmap.md` §13 | [`docs/quality/testing.md`](quality/testing.md) | 测试策略单独成篇 |
| `docs/06-quality-roadmap.md` §14 + 无编号验收 | [`docs/quality/acceptance.md`](quality/acceptance.md) | 无编号验收升为 §17 |
| `docs/06-quality-roadmap.md` §15 | [`docs/quality/roadmap.md`](quality/roadmap.md) | 里程碑单独成篇 |
| `docs/search-sidebar-spec.md` | [`docs/archive/search-sidebar-spec.md`](archive/search-sidebar-spec.md) | 已交付，归档 |
| `docs/memory.md` | [`docs/history/decisions.md`](history/decisions.md) | 按领域提炼为决策记录，过程性条目删除 |
