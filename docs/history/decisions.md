# 决策记录

> 说明：本文件从 `docs/memory.md`（2026-10-09 至 2026-11-23 的 37 条 Agent 会话记忆）中提炼**仍然约束后续实现**的设计决策，按领域而非日期组织，供接手者在改动前对齐。一次性产品规格按重组后的正式文档归位，纯流水账不复述；每条都给出理由、落点与约束，文末列出被整体剔除的条目。文中文档路径按 2026-12 的 `docs/` 新结构书写，不引用旧的 `01-…` 等文件名。

## 一、文件格式与保存

### D1 机器数据区是唯一硬契约，文件头三态可容错

- **决定**：解析与序列化以压缩数据区为准。`locateDataRegion()` 按内容定位数据区：0 个 = `missing`、≥2 个 = `ambiguous`（失败关闭、拒绝改写）；文件头状态为 `ok | missing | unreadable`，`unreadable` 时按 v1 解析、设置取运行时默认、`documentId` 不自动分配、保存原样保留文件头。
- **为什么**：外部拖动文件夹、Obsidian「更新双链」曾触发假损坏（文件头或围栏标记坏了就判整文件损坏）；冲突指纹本来就只比较机器数据，收益是消除假损坏，不是减少冲突。
- **落点**：`docs/format/document-format.md` §7.1/§7.4；`docs/architecture/technical-design.md` §11.2；`src/format/regions.ts`、`src/format/document.ts`。
- **约束**：不要恢复「文件头坏了 = 整文件损坏」；改解析必须同时处理文件头三态与数据区定位。

### D2 序列化只替换插件拥有的区域，header/body 接缝必须 `\n\n`

- **决定**：保存只替换 `OUTLINE_START..OUTLINE_END` 与数据区；YAML 用 `patchYamlHeader()` 按节点 range 只补丁 `documentId`/`schemaVersion`/六项设置，无法安全补丁时返回 `undefined` 并保留原字节；文件头与正文接缝归一到两个换行。
- **为什么**：重建整段文件头会丢注释；标记残缺时不剥离旧数据区会追加出**两个数据区**，之后每次读回都是旧数据；接缝少一个空行会让 `---` 与正文粘成 `---# 标题`、立刻变 `unreadable`（曾导致 7 条既有测试同时变红，很容易误判成环境问题）。
- **落点**：`docs/format/document-format.md` §7.4/§7.7；`src/format/document.ts`、`src/format/yaml-patch.ts`、`src/format/regions.ts`。
- **约束**：不要在保存路径重新引入「重建整段文件头」或「标记缺失就返回原文」。

### D3 YAML 只允许身份与六项文档设置；新建默认不写设置

- **决定**：插件在 Frontmatter 中只写 `documentId`/`schemaVersion` 与六项树设置；新建 `.mtn.md` 只写 `schemaVersion`，缺失项在运行时取全局默认值；只有用户主动选择某项时才写入并固定为该树的值。
- **为什么**：以前新建会把当时的全局默认整份复制固定，之后改默认对旧树无效；现在未主动设置的树跟随全局，但全局值只在解析（打开/重开）时生效，已打开的视图不会即时重排。
- **落点**：`docs/format/document-format.md` §7.1/§7.2；`docs/architecture/technical-design.md` §10；`src/document-settings-state.ts`、`src/format/document.ts`、`src/settings-model.ts`。
- **约束**：不得整份回写默认值（`documentSettingsToYaml` 被删除即为此）；设置缺失不标脏、不回写；全局设置与机器数据不得写进 Frontmatter。

### D4 未修改不写盘，`identical` 把磁盘字节原样回传

- **决定**：无未保存修改的文档绝不写盘；脏但序列化字节与磁盘一致时，`planMindTreeSave` 返回 `identical`，并把磁盘字节原样作为 `Vault.process()` 回调的返回值；外部版本、身份或格式不安全时返回 `deferred`，只有 `write` 才带出真正的写入。
- **为什么**：`TextFileView.onUnloadFile` 每次关闭都调 `save(true)`，而 `Vault.process()` 只在回调返回入参同一字符串时才不写文件；每次写都改 mtime，让同步客户端把未改动的笔记反复上传。保存以最新磁盘文本为底稿，也是为了防止旧基线覆盖插件不拥有的区域。
- **落点**：`docs/format/document-format.md` §7.7；`docs/architecture/technical-design.md` §11.1；`src/services/save-plan.ts`、`src/ui/mind-tree-view.ts`。
- **约束**：不要用 `lastSavedData`/`getViewData()` 复刻基类短路；`identical` 必须先于 `pendingSerializedSource`/`beginWrite()` 回执返回，否则其他视图会把不存在的写入当成外部写入。

## 二、冲突与外部版本

### D5 稳定读取：`ctime:mtime:size` 未变才采信字节

- **决定**：读取用 `readStableSource()`/`confirmUsableSource()`，要求读取前后 `path:ctime:mtime:size` 不变；未稳定按 120/400/1000 ms 退避重读；未稳定的字节**不作为版本**、也**不判损坏**。
- **为什么**：外部同步或物理撕裂读会被当成「文件无法解码 / 思维树损坏」，用户曾见「关闭后重开就正常」。
- **落点**：`docs/architecture/technical-design.md` §11.2；`docs/format/document-format.md` §7.7；`src/services/stable-source-read.ts`。
- **约束**：新增读取路径也沿用稳定读取；不要把未稳定字节写进基线。

### D6 干净会话自动采用外部版本，只有本地工作才冲突

- **决定**：外部机器数据变化时 `decideExternalChange(assessment, hasLocalWork)` 给出 `merge`（仅设置/正文变化，原地重基）/`adopt`（无本地工作，直接采用磁盘版本）/`conflict`（其余，含身份/格式不安全）。`adopt` 复用 `acceptVersion({ choice: "external" })` 重建文档、基线、历史，不创建未决记录；只有 `conflict` 交给双栏选择。
- **为什么**：旧口径「干净会话也要选择」已作废；同步客户端在另一设备改完后，本端应原地刷新而不是弹选择框。
- **落点**：`docs/interface/interactions.md` §6.1.1；`docs/format/document-format.md` §7.7；`src/services/document-conflict.ts`、`src/services/mind-tree-session-registry.ts`、`src/ui/mind-tree-view.ts`。
- **约束**：「本地工作」必须同时包含 dirty/draft、未完成的文件改名副作用、正在使用的标题编辑框（`hasActiveEditor`）；少算一项就会在同步时吞掉用户编辑。不要为「更旧的同步版本」在视图里另写分支，只改 `decideExternalChange()`。

### D7 未决版本只走 `PendingConflictStore`，孤儿清理只看证据

- **决定**：未决版本记录只存 `pending-conflicts/<本机标识>/`；`resolvePendingConflict()` 只看证据给出 `live`/`rebind`/`stale-path`/`retain`，不猜路径；启动时等资源索引重建完成后清理，删除/重命名事件 800 ms 防抖再跑；`discard()`/`abandon()` 清记录与内存锁，清理失败也必须解锁。
- **为什么**：源文件被删除/移动后记录会永久保留，启动时反复提示；活动会话的冲突锁还会因 `file.missing` 无法通过「保留版本」解开而阻断关闭。
- **落点**：`docs/format/document-format.md` §7.7；`docs/architecture/technical-design.md` §11.1/§11.2；`src/services/pending-conflict-store.ts`、`src/services/pending-conflict-maintenance.ts`、`src/services/version-conflict-coordinator.ts`。
- **约束**：不新建或扫描旧 Recovery 文件；`retain` 只留给启动恢复与移动歧义；记录里的冻结版本随记录一起丢弃是有意取舍。

### D8 源文件被删除是正常结束，不是保存失败

- **决定**：`backingFilePresent()` 用 `vault.getFileByPath()` 判定，父目录仍在才算「单个文件被删」；命中后 `SharedMindTreeSession.markDeleted()` 同步清冲突/草稿/待写并 `history.markSaved()`，`save()`/`performQueuedSave()`/`scheduleSave()`/`queueTitleRename()` 一律不写、不重建、不改名；视图保持只读打开。
- **为什么**：以前删除会创建未决记录、把「文件不存在」写成红色保存失败、文件副作用继续执行；`VersionConflictCoordinator.abandon()` 的存在就是为了让锁不会活得比文件久。
- **落点**：`docs/format/document-format.md` §7.7；`docs/architecture/technical-design.md` §11.2；`src/ui/mind-tree-view.ts`、`src/services/mind-tree-session-registry.ts`。
- **约束**：全文件夹被删仍回退保存失败（父目录判断是刻意的保护）；未落盘的内存修改不写入记录，也不伪造保存成功。

## 三、节点关联与分支引用

### D9 `nodeLink` 是同文档单向引用，只存目标 id

- **决定**：`MindTreeNode.nodeLink?: NodeId` 只表示同一文档内的有向引用：最多一条出边、入边可多条，A→B 与 B→A 可并存；不复制子节点、不双向同步、不改任何一方 `childIds`；不提升 `schemaVersion`、不进 YAML、不新增文档设置项。
- **为什么**：最初讨论的镜像/同步引擎与「丢弃子节点确认」并未实现（用户中途收窄）；数据共享会把两棵树绑死。
- **落点**：`docs/format/document-format.md` §7.5/§7.6；`docs/interface/interactions.md` §6.6；`src/domain/node-link.ts`、`src/types.ts`。
- **约束**：创建前置条件 = 源/目标存在、非自引用、源无 `resource`、源无 `nodeLink`（目标不限制）；删除节点时清理出边与所有入边，加载期丢弃自引用/悬空值，粘贴副本剥离 `nodeLink`。

### D10 创建节点关联的唯一入口是粘贴分支引用

- **决定**：画布粘贴分支引用时，插入一个标题取目标标题的新节点并让它单向关联到引用中的目标节点；只支持同一棵树（`documentId` 相同），跨树只提示、不插入。工具栏 `link-node`、右键创建项与节点选择窗口已删除；移除仍走右键「取消关联节点」。
- **为什么**：用户明确只支持同一棵树；`nodeLink` 只存 id，跨文件会指向错误节点。选择窗口加工具栏是旧口径，不要再按旧描述补。
- **落点**：`docs/interface/interactions.md` §6.6/§6.10；`src/services/clipboard.ts`（`resolveBranchReferenceTarget` / `insertBranchReferenceNode`）、`src/ui/mind-tree-view.ts`。
- **约束**：不要再补回选择窗口或工具栏入口（`test/branch-reference-paste.test.ts` 与 `test/ui-modules.test.ts` 会拦）；将来要做跨文件，必须先把 `nodeLink` 扩展为「树身份 + 节点 id」并同步大纲链接域与旧数据兼容。

### D11 节点尾部只有唯一关联槽位，控件数必须等于预留宽度

- **决定**：`hasOpenButton = resource && !nodeLink`；打开按钮只在 `hasResource` 时创建；资源与关联并存时链接标志独占 22px 槽位；同步关闭标志不能脱离打开按钮；已参与关联的节点不再提供创建资源入口（右键菜单与 Ctrl/Cmd+E 两条路径都拦）。
- **为什么**：把方法门禁从「有资源」放宽为「控制列宽度 > 0」后，只有 `nodeLink` 的节点会多渲染一个打开按钮，而 CSS 只预留一个 22px 槽位，flex 右对齐让多出的按钮向左侧溢出盖住标题，且那个按钮背后没有资源、点了没反应。**放宽调用门禁时必须逐个核对方法内部的无条件副作用**，判据是渲染出的元素数量与布局预留数量一致，不是类型检查通过。
- **落点**：`docs/interface/interactions.md` §5.5/§6.6；`src/render/resource-badges.ts`、`src/ui/renderers/node-renderer.ts`。
- **约束**：历史数据里 `resource` 与 `nodeLink` 并存时不静默清理，只由渲染/菜单体现互斥；尾部控制类名不要以 `.mtn-node` 开头（touch-routing 桩会把 `mtn-node-link` 误判成节点元素）。

### D12 分支引用格式冻结为单行 JSON 围栏块（4 KiB 上限）

- **决定**：引用是语言标记为 `mind-tree-ref` 的围栏代码块 + 单行 JSON `{"tree":"<documentId>","node":"<nodeId>","path":"<仓库相对路径>"}`；`path` 可选、仅作快速定位；缺 `tree`/`node`、类型错、总长超过 `MAX_BRANCH_REFERENCE_BYTES`（4 KiB）一律塌陷为 `undefined`，笔记里显示 `embed.invalidSyntax`。
- **为什么**：`.mtn.md` 也是普通 Markdown，Obsidian 原生嵌入会直接渲染大纲与压缩数据块，且没有 API 能按文件类型接管嵌入渲染；单行 JSON 让路径里的反引号也构造不出独立的关闭围栏。
- **落点**：`docs/format/document-format.md` §7.8；`docs/interface/interactions.md` §6.6/§6.10；`src/domain/branch-reference.ts`、`src/input-limits.ts`。
- **约束**：改格式必须保持「单行 + 体积上限」；它不进入 `.mtn.md`；多选时始终引用右键点击的那个节点。

### D13 分支引用解析只接受 `documentId` 一致的候选，失败关闭且不缓存

- **决定**：候选顺序 = `pathHint` → 索引里该 `documentId` 的全部 `.mtn.md`；只接受解析出的 `documentId` 与引用一致的候选；命中 ≥2 → `ambiguous`；节点不存在 → `missing-node`（带解析出的 path，树改名后按钮仍可用）；读/解析失败 → `unreadable`；按路径缓存 + in-flight 去重，**失败不缓存**，按 vault/metadataCache 事件精准失效。
- **为什么**：树改名后仍要认自己的引用；路径被别的树占用时必须失败关闭，用路径猜测会打开错误文件或误报失效。
- **落点**：`docs/architecture/technical-design.md` §9.1；`src/services/mind-tree-reference.ts`。
- **约束**：解析依赖资源索引，索引未就绪或刚改名未入库时，合法引用会短暂显示 `missing-tree`——这是已知降级，不要加路径兜底。

### D14 大纲链接域必须在 `OUTLINE_END` 之内，块 id 复用节点 id

- **决定**：参与关联的节点大纲行尾追加 ` ^<节点id>`（块 id 复用节点自身稳定 id，只保留 `[A-Za-z0-9-]`）；大纲列表之后、`OUTLINE_END` 之前追加 `<!-- mtn:links -->`，每行 `<源id>-><目标id>`，无关联时整块不输出；`renderBranchMarkdown` 保留 `^id`、不带链接域。
- **为什么**：序列化只重建 `OUTLINE_START..OUTLINE_END` 之间的内容；写在域外会被当成用户正文跨保存累积。
- **落点**：`docs/format/document-format.md` §7.6；`src/format/outline.ts`。
- **约束**：不要新增块 id 持久字段（复用节点 id）；若将来要短块 id，需要节点新增字段并同步大纲、渲染与旧数据兼容。

## 四、视图、搜索与导出

### D15 搜索窗口是圆角悬浮卡片，不是贴边侧栏

- **决定**：面板浮在画布之上（`top: 62px; right: 12px`、13px 圆角、半透明 + 模糊 + 阴影、`z-index: 44`），与顶部工具栏同参数；结果区是唯一滚动容器；空 query 时结果区整体 `hidden`（不占空间、不留分割线、不留空白）；失焦不关闭，只有 ×/Esc；再次 `Ctrl/Cmd+F` 只聚焦已打开的窗口；清除按钮 28×28、`tabindex="-1"`。
- **为什么**：曾按「右侧贴边侧栏」（`bottom: 0` + `border-left`）实现，用户要求改成悬浮卡片；卡片级整行背景 hover 也被用户否掉。
- **落点**：`docs/interface/interactions.md` §5.1/§5.3/§6.3；`docs/archive/search-sidebar-spec.md`；`src/ui/search/search-panel.ts`、`styles.css`。
- **约束**：不要写回 `bottom: 0`/`border-left`/全高贴边；标题 hover 只 `scale(1.02)` + 下划线，命中行才保留整行背景。

### D16 搜索是字面量匹配，命中与读取都有硬上限

- **决定**：NFKC + 小写折叠后按字面量匹配，**禁止把 query 拼进 RegExp**；来源 = 节点名/文件名/已关联 `.md` 正文，`.mtn.md` 不解析正文；结果 ≤200 张卡、单卡 ≤30 条命中（截断标 `truncated`）、文件预算默认 400 个/单文件 512 KiB（超限只计入 `skipped`、不阻塞界面）。
- **为什么**：拼 RegExp 有注入与性能风险；不设上限会让大库搜索卡死；截断必须明确告知，不能静默少结果。
- **落点**：`docs/interface/interactions.md` §6.3；`docs/archive/search-sidebar-spec.md`；`src/ui/search/search-core.ts`。
- **约束**：点击标题会展开折叠祖先（`collapsed` 是持久化字段）→ 产生文档修改与撤销记录，文档不能写「搜索绝不产生撤销」；`SearchCard.nodePath`（根→自身）与 `ancestorIds`（根→父，不含自身）不能混，优先用 `SearchContext.nodeAncestorIds` 惰性回调。

### D17 复制/导出统一为嵌套菜单，`setSubmenu` 必须能力探测

- **决定**：节点右键与工具栏共用一份菜单描述（`copy-export-menu.ts`）与行序常量（`ui-contracts.ts`）。嵌套用宿主 `MenuItem.setSubmenu()`：先 `supportsSubmenus()` 探测，支持时 = 1 个不绑定动作的父行 + 子菜单，不支持时 = 同一批行平铺进父菜单；探测必须在一次性 `Menu` 上做。
- **为什么**：自造 DOM 或「点父行再开第二个 Menu」会脱离宿主菜单生命周期；`setSubmenu` 不在 `obsidian.d.ts` 中（未公开 API），未来可能改名，探测失败只能降级平铺，绝不能留一条点了没反应的空行。
- **落点**：`docs/interface/interactions.md` §5.3/§6.6/§6.10；`src/ui/menus/menu-groups.ts`、`src/ui/menus/copy-export-menu.ts`。
- **约束**：改行序要同步 `ui-contracts.ts` 与 `test/ui-modules.test.ts`；不要逐行绑定子菜单或自绘行。

### D18 Mermaid 复制是 `mindmap` 围栏，只导层级与标题

- **决定**：输出 `mermaid` 围栏 + `mindmap`、2 空格缩进，节点一律 `n<i>["标签"]`，标签取标题纯文本；含 `"` 时改用圆括号形状，同时含 `"` 与 `()`/`[]`/`{}` 时才把 `"` 换成 `'`；只导出层级与标题，不导出资源链接、节点标记与节点 id。
- **为什么**：mindmap 的标签由 shape 承载，`["…"]` 能容纳除 `"` 以外的一切；mindmap 的 `sanitizeText` 不解码 `#quot;` 之类实体（flowchart 才解码），照抄 flowchart 的转义惯例会原样显示。
- **落点**：`docs/interface/interactions.md` §6.6/§6.10；`src/format/mermaid.ts`、`src/ui/menus/copy-export-menu.ts`。
- **约束**：资源链接/标记/id 在 mindmap 里没有承载形式，刻意不导出；必须防环、跳过悬空 `childId`；被复制的节点自己当根。

### D19 导出目标统一：未选中时从根导出整树，Canvas 复用同一布局

- **决定**：未选中节点时 PNG / Markdown / Canvas 都从根节点导出整棵树；Canvas 用与 PNG 相同的 `layoutTree` 几何（48 px 边距、展开折叠、按布局选连接边），候选路径 `<标题>.canvas` / `-2` / `-3`；三种导出共用目标规则。
- **为什么**：以前导出要求先选节点；Canvas 若另写一套布局会与画布/PNG 不一致。
- **落点**：`docs/interface/interactions.md` §6.10；`docs/architecture/technical-design.md` §9.3；`src/services/export.ts`、`src/services/canvas-export.ts`。
- **约束**：改布局/测量会同时影响画布与三条导出，必须跑 `exchange`/`canvas-export`/`layout` 相关测试。

### D20 小地图按分辨率 12% 取尺寸，拖动时冻结投影

- **决定**：目标尺寸 `clamp(round(screenW*0.12), 150, 320)` × `clamp(round(screenH*0.12), 110, 240)`，再与画布 55%/45% 及边距取小，宽 <96 或高 <72 时隐藏；内容包围盒 = 布局世界矩形 ∪ 可见世界矩形；点击/拖动只改平移、缩放不变；拖动期间冻结「世界→缩略图」投影。
- **为什么**：拖动时按最新视口重算包围盒与缩放，会让缩略图在指针下方重新缩放、指示框与指针互相追逐；缩略比例下连线只是噪声、十二色像色块，反而看不出结构。
- **落点**：`docs/interface/interactions.md` §5.1；`docs/architecture/technical-design.md` §9.3/§10；`src/render/minimap.ts`、`src/ui/components/mind-tree-minimap.ts`。
- **约束**：只持久化开关，视口绝不写盘；关闭/解析失败/版本对比/画布过小时整块不渲染；缩略图不画连线，节点统一 `--mtn-node-text`，仅根节点略高不透明度。

### D21 主题悬浮预览在菜单容器上做事件委托

- **决定**：`pointerover`/`pointerout` 在菜单容器上委托，每次事件实时取 `.menu-item`、校验「非 label 行数 === 主题数」再按 DOM 顺序映射；`relatedTarget` 仍在列表只换主题不隐藏；touch 忽略；`matchMedia("(any-hover: hover)")` 为 false 时不绑定；scroll（capture）立即隐藏。
- **为什么**：Obsidian `showAtPosition` 会 `sort()` 同步重挂行，逐行绑定会失效；label 行是 `.menu-item.is-label`，`--layer-menu` 是 65 不是 1000，`.menu-scroll` 滚动不冒泡（必须 capture）。
- **落点**：`docs/interface/interactions.md` §5.2；`src/ui/menus/theme-menu-hover.ts`、`src/ui/components/theme-preview.ts`。
- **约束**：复用 `ReadOnlyTreePreview` 时面板必须先取消 `hidden` 再渲染，并在 CSS 里给定尺寸——`.mtn-canvas` 绝对定位不会撑开父容器，否则 `clientWidth/Height` 为 0、首次 fit 永不生效；示例标题要短，否则 fit 后字号过小。

### D22 `Tab` 由画布消费，隐藏编辑区的残留焦点也要接管

- **决定**：画布收到 `Tab` 就先 `preventDefault()`——无主选时也消费并调 `addChild`（「无选中→根节点」的兜底在视图命令里，不在控制器），重复按键消费但不建节点；`Shift+Tab` 无主选不建父。另设文档级捕获：`shouldHandleMindTreeStaleKey()` 只在「树已绘制 + 按键目标在别的文本编辑面 + 该面未绘制 + 无可见弹窗/菜单」时接管，`keyDownFromStaleFocus()` 跳过 `isTextEditingTarget`。
- **为什么**：空选中时 Tab 走宿主焦点顺序落进笔记 `contenteditable`，表现成另一篇笔记一直被缩进；切走标签页后隐藏编辑器仍是 `document.activeElement`，点画布也抢不回焦点。
- **落点**：`docs/interface/interactions.md` §6.3；`src/ui/document-event-routing.ts`、`src/ui/controllers/keyboard-controller.ts`、`src/ui/components/canvas-shell.ts`。
- **约束**：可见编辑器/弹窗/菜单保留原生 Tab；未绘制的树不抢别处按键；不要在控制器里复刻「无选中→根节点」。

## 五、MCP 服务

### D23 只有一个 MCP 服务器，读与写共用同一条客户端审批策略

- **决定**：唯一服务器 `mind-tree-nature`，单开关、单端口（默认 27321）、单令牌、单条客户端配置，承担全部 18 个工具（9 只读 + 9 会改动）；工具目录不再有 `server`/`access` 字段，插件不按工具做权限拦截。
- **为什么**：双服务器方案（2026-10-17）已被用户在 2026-11-10 撤销；MCP 客户端审批只能挂在**服务器**上，所以单服务器下「读取免审批、写入需确认」不可行，文档不能这样写。
- **落点**：`docs/architecture/technical-design.md` §9.1/§10/§12.3；`docs/interface/settings-pages.md` §16「AI：MCP 服务」；`src/services/mcp/*`、`src/main.ts`。
- **约束**：不要再拆回两个服务器或恢复插件级权限开关；迁移时旧只读记录（`:mcp-server:read`）的端口/令牌可沿用，但同一端点升级后也带写工具——这是用户明确改变的授权口径，不适用「升级只能收窄授权」的旧说法。

### D24 手写 MCP 传输子集，不引入 SDK

- **决定**：单一 `POST /mcp`、`application/json` 响应、`Accept` 必须同时含 `application/json` 与 `text/event-stream`（否则 406）、通知/响应 202、未提供 SSE 时 `GET` 405、`Mcp-Session-Id`（`initialize` 签发，缺失/未知 404）、未知方法 `-32601`；不引入 `@modelcontextprotocol/sdk`。
- **为什么**：SDK 会带来整棵依赖树与体积压力（`main.js` 上限 10 MiB），而插件只需要传输子集。
- **落点**：`docs/architecture/technical-design.md` §9.1；`src/services/mcp/http-transport.ts`、`src/services/mcp/json-rpc-core.ts`。
- **约束**：对齐 MCP 2025-06-18 Transports；新增方法/错误码先改工具目录与测试，不要在协议层写用户界面文案。

### D25 安全边界固定在回环地址、来源校验、Bearer 与体积上限

- **决定**：只绑 `127.0.0.1`；`Host`/`Origin` 必须在回环集合内（防 DNS rebinding）；每请求 `Authorization: Bearer <token>`；请求体 64 KiB 上限；默认关闭、桌面端专属；移动端 `isMcpSupported` 是唯一判定点，不构造服务器启动器，因此永不执行 `node:http`。
- **为什么**：本机其他进程或网页也能发请求；平台门禁必须先于设置值——桌面开启 MCP 后把 `data.json` 同步到手机也不能启动。
- **落点**：`docs/architecture/technical-design.md` §12.3；`src/services/mcp/mcp-server.ts`、`src/services/mcp/http-transport.ts`、`src/main.ts`。
- **约束**：`node:http` 只允许在 `main.ts` 的 `loadNodeHttpModule()` 里以**字面量** `require("node:http")` 加载，且同一函数内必须先 `if (!Platform.isDesktop) throw`；`esbuild.config.mjs` 的 external 包含 `node:http`。`http-transport.ts` 不直接 require，只接收注入的 `NodeHttpLoader`（`createNodeHttpListenerFactory(loader)`）；不要在模块求值期加载，见 D52。

### D26 MCP 令牌改为随 `data.json` 跨设备固定

- **决定**：新增全局 `mcpToken` 存入 `data.json`；`resolveSyncedMcpToken(synced, localRecords)` 的优先级 = `data.json` 合法令牌 → 旧设备本地记录（当前键优先，其次 `:mcp-server:read`）→ `undefined`；桌面端 `ensureSyncedMcpToken()` 在缺失时用 `crypto.randomUUID()` 生成并 `saveSettings()` 写回；端口实际生效值与绑定记录仍在设备本地。
- **为什么**：令牌原先只存设备本地，每台设备首启各生成一个，同步后每个客户端的配置都失效；用户明确要求固定下来。
- **落点**：`docs/architecture/technical-design.md` §10/§12.3；`src/services/mcp/connection.ts`、`src/settings-model.ts`、`src/plugin-data.ts`、`src/main.ts`。
- **约束**：`data.json` 现在含 MCP 令牌，必须当敏感文件（拿到它即可取得读写权限），界面不回显；多台桌面在同步前各自首启会以最后同步值为准，需要重新复制一次配置。

### D27 建树只有一条路径，且必须先创建目标目录

- **决定**：`MindTreeCreationService` 是 Ribbon/命令/MCP/右键「创建新思维树」的唯一建树路径；MCP 传 `focus: false`，绝不抢焦点；`create()` 在首写前调 `ensureFolder(directory)`，`main.ts` 的端口按路径逐段 `vault.createFolder`。
- **为什么**：`vault.create` 不创建父目录，右键创建到 `<树目录>/<节点标题>/` 时报 `ENOENT: no such file`；旧调用方都只传已存在的目录，所以从未暴露。
- **落点**：`docs/architecture/technical-design.md` §9.1；`docs/interface/interactions.md` §6.6；`src/services/tree-creation.ts`、`src/main.ts`、`src/ui/view-ops/resource-ops.ts`。
- **约束**：新增建树入口必须复用该服务并确保目录；不要直接 `vault.create` 到未建目录；建树后的关联仍走 `ensureStableReference`。

### D28 工具目录是协议面：静态英文、错误本地化、`link_file` 与界面同路径

- **决定**：工具描述是静态英文、不走 i18n（工具目录是给模型读的协议面）；宿主抛出的 `McpToolError{code,message}` 由协议层**原样透传**，协议层只为自己产生的错误调 `t()`；`link_file` 与界面关联走同一条 `resources.ensureStableReference`，并设 `titleSync: "off"`。
- **为什么**：一次工具调用不能开启双向改名；尚无资源身份的非 Markdown 文件会在原目录补 `@`/`%` 身份后缀——这是获得可引用身份的必要步骤，README 早先「不重命名任何文件」的承诺并不准确。
- **落点**：`docs/architecture/technical-design.md` §9.1；`docs/architecture/resource-index.md` §8；`src/services/mcp/tool-schemas.ts`、`src/services/mcp/mcp-core.ts`、`src/services/mcp/session-writer.ts`。
- **约束**：新增工具要给出 schema 与错误码，但不要指望客户端逐工具审批；错误文案归属「谁抛谁本地化」。

### D50 MCP 改动先暂存，视图按 git diff 审批，工具读始终看到“全部接受”的树

- **决定**：除 `create_tree` 外的 MCP 写工具不再改 `.mtn.md`，只延伸 `.mind-tree-nature-data/pending/<路径哈希>.json` 里的候选文档；打开树后画布进入审批模式：新增绿、删除红、修改按红旧版 + 绿新版成对展示（中间节点会出现两棵子树），悬浮勾/叉决定单节点，右键决定整棵子树，底部“全部接受/全部拒绝”，右下角 `x/n` 箭头在未处理项间循环。全部处理完后候选作为**一次可撤销的整树替换**经正常保存管线只写盘一次；无实际差异时直接丢弃暂存。MCP 读取与后续写入始终看到候选（等价于全部接受），看不到红色旧版与审批状态。
- **为什么**：用户要求 AI 的修改先经过人工审批再进入笔记；如果工具读也看到 diff 视图，后续工具调用会把旧版/幽灵节点当成真实结构，等于让审批状态污染模型上下文。落盘放磁盘而不是内存，是为了在用户尚未打开树、或中途关闭 Obsidian 时暂存仍可恢复；基线哈希则保证文件被外部改过后不会把旧候选套到新树上。
- **落点**：`src/domain/review.ts`（差异/复合树/拒绝回滚纯函数）、`src/services/pending-review-store.ts`（暂存、哈希、失效、订阅）、`src/services/mcp/session-writer.ts`（只暂存）、`src/services/mcp/tree-reader.ts`（读叠加）、`src/ui/mind-tree-view.ts`、`src/ui/renderers/node-renderer.ts`、`src/ui/components/review-bar.ts`、`src/ui/menus/review-menu.ts`、`styles.css`；`docs/interface/interactions.md` §6.11、`docs/interface/settings-pages.md` §16.3、`docs/quality/acceptance.md` §17.1。
- **约束**：新增写工具必须走 `MindTreeSessionWriter.apply`（暂存），不得自己 `Vault.process` 写 `.mtn.md`；读工具必须经 `MindTreeReader` 的叠加，不得把复合树当文档。暂存记录不是第二数据源：用正常 `.mtn.md` 序列化器写入、加载时重新走 `parseMindTreeFile`，基线哈希不一致或解析失败时整条丢弃并提示。审批完成前禁止保存与普通编辑；完成后只写一次；拒绝新增要保留被吸收的基线节点（回到原父节点），拒绝删除要恢复基线子树，拒绝修改要回滚节点字段但保留无关新增。`create_tree` 仍即时创建，不进入审批（新树没有旧版本可对比）。视图有未保存本地编辑或磁盘基线已变时，工具暂存必须拒绝，不能把审批基线建立在用户看不到的树上。

## 六、模型提供商

### D29 AI 设置只是配置层，没有聊天/推理消费方

- **决定**：除 OAuth 登录与用户点击「测试」/「拉取模型目录」外不发模型请求；打开设置页、保存配置、插件启动都不拉模型、不发送笔记内容；搜索/写文件也不使用这些配置；已连接 OAuth 的令牌在读取状态时可能自动续期一次（属登录会话维护，不是模型调用）。
- **为什么**：当前插件没有聊天/推理消费方，文档若暗示已有聊天功能就是虚假；网络与隐私边界是产品承诺。
- **落点**：`docs/interface/settings-pages.md` §16「AI：模型提供商」；`docs/architecture/technical-design.md` §12.3；`src/services/ai/connectivity.ts`、`src/services/ai/model-catalog.ts`。
- **约束**：新增任何模型请求必须由用户主动触发并写清边界；远程目录结果不持久化，关闭弹窗即丢弃。

### D30 凭据边界：OAuth 只写设备本地，API Key 明文随 `data.json`

- **决定**：OAuth 凭据键为 `ai-oauth:<providerId>`（宿主再加 `${manifest.id}:` 前缀），**只写设备本地存储，不进 `data.json`**；API Key 以明文随 `data.json` 保存；界面不回显 Key 与令牌，日志与错误消息不记录它们。
- **为什么**：OAuth 是设备登录会话，API Key 是配置；用户同步/备份 `data.json` 会带走 Key。
- **落点**：`docs/architecture/technical-design.md` §10/§12.3；`docs/interface/settings-pages.md` §16；`src/services/ai/oauth.ts`、`src/plugin-data.ts`。
- **约束**：README 与文档持续提醒 `data.json` 敏感；不要把凭据渲染到设置页（MCP 配置区同样只提供复制按钮，不展示令牌）。

### D31 不内置 Google OAuth 客户端，Gemini 必须用户自备

- **决定**：`gemini-oauth` 预设把 `oauthClientId`/`oauthClientSecret` 声明为必填；`validateProvider` 以 `provider-oauth-client-required` 拦截缺失，`oauth.ts` 只在用户填写的值存在时才发起浏览器登录；仓库与发布包不得再写入任何 Google OAuth client ID 或 secret。
- **为什么**：内置公开 CLI 凭据会被 GitHub Push Protection 拒绝整个 ref；用新增提交删除 secret 无效（历史仍在），必须改写未推送历史；工程上无法既保留内置凭据又通过扫描。
- **落点**：`docs/architecture/technical-design.md` §9.1/§12.3；`docs/interface/settings-pages.md` §16；`src/services/ai/presets.ts`、`src/services/ai/oauth.ts`、`src/services/ai/normalize.ts`、`THIRD_PARTY_NOTICES.md`。
- **约束**：不要把被拦凭据或可识别片段写进文档；搬其他 OAuth 常量前先核对上游与许可声明；文档不得写成「已验证可用」。

## 七、测试与工程环境

### D32 受限沙箱不能跑官方 `npm test`/`build`，替代运行器有固定形态

- **决定**：`workspace-write` 沙箱下官方 `npm test`/`npm run build` 因 esbuild `spawn EPERM` 失败（`tsx` 同样），替代路径 = `.mtn-test-build/`（`tsc` emit，或 `node --experimental-transform-types` + `node:module` resolve 钩子）+ `node --test --test-isolation=none`；测试若读源码，要把 `styles.css` 与 `src/**/*.ts` **原样复制**进去；跑完整体删除。
- **为什么**：esbuild/tsx 要 spawn 子进程走管道，沙箱也拒绝写系统临时目录；早期直接调 `buildSync` 的 DOM 测试会整文件 0 用例执行（2026-11-19 起改用装载器，但环境限制仍在），这类失败是环境问题，不是仓库回归。
- **落点**：`docs/quality/testing.md` §13.1；`AGENTS.md` §1 的沙箱基线；`test/helpers/module-loader.ts`。
- **约束**：判定回归先单独重跑该文件；不带 `--test` 直接 `node a.ts b.ts` 只会统计第一个文件的用例；需要产物时可用 `./node_modules/@esbuild/win32-x64/esbuild.exe` 以同参数打包绕过 Node API。

### D33 `loadModule()` 必须放在第一个 `test()` 之前

- **决定**：`loadModule()` 的调用与符号解构必须位于该文件第一个 `test()` 注册之前。
- **为什么**：Node 24 `--test-isolation=none` 会吞掉 `test()` 注册之后发生的顶层异常，导致后续用例被静默跳过——`test/theme-menu-hover.test.ts` 曾从 18 条缩成 7 条却显示通过。
- **落点**：`docs/quality/testing.md` §13.1；`test/helpers/module-loader.ts`。
- **约束**：装载器在私有 VM realm 中装载真实 TypeScript 源码并显式注入 `obsidian` 桩与假全局；TypeScript 7 原生编译器没有 `transpileModule`，回退为一次性 `tsc` emit 到 `.mtn-test-build/`，该目录被删或磁盘不可写会让所有装载器测试一起失败（环境问题，不是业务回归）；不要写回 esbuild `buildSync`（沙箱 EPERM 且绕过私有 realm 隔离）。

### D34 每个测试文件用独立 mock URL；不要再用 `registerHooks`

- **决定**：每个测试文件使用**自己独立的** mock URL。`--test-isolation=none` 下 ESM 模块缓存按 URL 键且是进程级的，多个文件把 `obsidian` 解析到同一个 mock URL 但导出集合不同时，后加载文件会报 `does not provide an export named`，是否复现取决于文件调度顺序；仅按 `parentURL` 窄化 hook 不解决。
- **为什么**：这个坑曾让 `resource-index-service` 间歇性失败；另 `registerHooks` 需要 Node ≥ 22.15，而项目钉的是 ≥ 20。
- **落点**：`docs/quality/testing.md` §13.1；`test/*.test.ts` 的桩。
- **约束**：新测试桩给独立 URL；新文件用 `module.register`，不要再用 `registerHooks`（仍有历史测试文件未清理，见 2026-10-15/10-17 条目）；测试不要依赖跨文件全局状态。

### D35 源码字符串测试是契约，DOM 断言不要比较元素本身

- **决定**：`test/styles.test.ts` 直接读取 `styles.css` 与 `src/ui/mind-tree-view.ts`/`src/ui/renderers/node-renderer.ts` 做静态断言；源码字符串断言要求类名、方法体片段与顺序原样保留。DOM 断言只比较派生字符串，不对元素做 `deepEqual`。
- **为什么**：真实渲染缺陷（只有 `nodeLink` 却多渲染打开按钮）纯函数测试看不到；DOM 桩保留 `parent` 链，`deepEqual` 会遍历环形对象，一条断言就能把单测从 0.4 s 拖到 90 s；放宽成 `includes` 之类弱匹配会丢覆盖。
- **落点**：`docs/quality/testing.md` §13.1/§13.3；`test/styles.test.ts`、`test/node-renderer.test.ts`、`test/custom-markers-settings-page.test.ts`。
- **约束**：改类名/方法体/顺序前先读断言；比较派生字符串数组；假 DOM 的 `click()` 在 `disabled` 时必须直接返回（真实按钮语义）；`setIcon` 桩要提供 `getLanguage`，否则 `t()` 在加载期抛错。

### D36 中文文件只用 `write`/`edit` 改，`EIO` 原样重试

- **决定**：仓库内的中文文件一律用 `write`/`edit` 工具改，禁止用 shell（`Set-Content`/`Out-File`）重写；`edit` 偶发 `ReplaceFileW EIO (Win32 1175)` 时原样重试即成功。
- **为什么**：PowerShell 往返编码会把中文写成 U+FFFD 与 mojibake（曾把 `markers.ts`/`resource-badges.ts` 写坏，靠 `git checkout` + edit 重做）；判断 mojibake 必须看字节（`TextDecoder("utf-8",{fatal:true})` + U+FFFD 计数），不要看控制台呈现。
- **落点**：`docs/quality/testing.md` §13.3；仓库编辑约定。
- **约束**：并发 session 共享同一工作区，开工先 `git status`，行号会漂移要重读再改；受限沙箱删除文件、写 `.git/index` 需一次性提权，**不要用「清空文件」绕过删除失败**。

### D37 跨 realm 不能用 `instanceof`；整文件 0 用例是盲区

- **决定**：跨 realm 传递的错误对象不能靠 `instanceof` 判断，改为鸭子类型读 `message`。
- **为什么**：页面在 `esbuild buildSync + node:vm` 的新 realm 中求值时，另一个 realm 抛出的 `Error` 不满足本 realm 的 `instanceof Error`，状态行会变成 `Could not start: Error: ...`；该缺陷直到 `buildSync` 能跑、用例真正执行才第一次暴露。
- **落点**：`docs/quality/testing.md` §13.1；`src/ui/settings-pages/ai-settings-page.ts`。
- **约束**：任何要放进独立 realm 求值的模块都不要用 `instanceof` 判错误/宿主对象；文件级失败先确认是环境还是代码——长期 0 用例的文件是盲区，必须争取真跑一次。

## 八、发布与合规

### D38 版本号属于发布事件，独立 `chore(release)` 提交

- **决定**：平时 `feat`/`fix`/`docs` 提交不碰 `manifest.json`；决定发布时运行 `node scripts/bump-version.mjs <patch|minor|major|X.Y.Z>`（只改 `version`、按新在前写 `versions.json`），然后单独提交 `chore(release): X.Y.Z`、push、打同名标签。
- **为什么**：把 bump 塞进收尾提交再 `git commit --amend` 有三个实伤：已 push 的提交需要 force-push；标签可能落在 amend 之前的提交上导致 release Preflight 失败；`git log -- manifest.json` 的时间线被折叠。
- **落点**：`docs/quality/roadmap.md` §15；`AGENTS.md` §6；`scripts/bump-version.mjs`。
- **约束**：不要用 `npm version`（会改 `package.json` 并自动建提交和标签，manifest 不同步）；标签必须与 `manifest.json` 的 `version` 一致（release Preflight 会校验）。

### D39 网络只在用户主动操作时发起，且不发送库内容

- **决定**：出站请求只在用户主动操作后发生（OAuth 登录、模型连通性测试、拉取模型目录等）；请求不得发送笔记内容、文件名或 URL；日志与错误消息不记录凭据；移动端核心功能不依赖 Node API，`node:http`/`electron` 只在桌面端点按延迟加载。
- **为什么**：模型目录拉取的边界明确「不发送笔记内容、文件名或 URL」；TaskNotes 集成不发起网络请求；`data.json` 还含 MCP 令牌与 AI Key，更需按敏感文件对待。
- **落点**：`docs/architecture/technical-design.md` §12.1/§12.3；`src/services/ai/model-catalog.ts`、`src/services/tasknotes.ts`、`src/services/mcp/mcp-server.ts`。
- **约束**：新增网络能力必须由用户触发并写明发送内容；`node:http`/`electron` 的加载必须带 `Platform.isDesktop*` 守卫且不在模块求值期执行（见 D25、D52）；不要把凭据写进日志或文档。

## 九、其他产品与呈现规则

### D40 不提供打开导图源文件的入口

- **决定**：不提供任何「打开导图源文件」的按钮、菜单项或命令；笔记内嵌视图的「打开原树」必须调 `activateMindTree`，任何入口都不得 `openFile(.mtn.md)` 或 `vault.read` 原文。
- **为什么**：`.mtn.md` 是带大纲与压缩数据块的普通 Markdown，打开源文件会让用户看到不可读内容并可能误改；这是验收红线（C.14），`test/reference-embed.test.ts` 已有源码断言。
- **落点**：`docs/interface/interactions.md` §6.6/§6.10；`src/main.ts`、`src/ui/components/mind-tree-reference-embed.ts`；`test/reference-embed.test.ts`。
- **约束**：新增跳转入口必须走 `activateMindTree`；不要为了调试方便暴露源文件。

### D41 新增/修改界面文案必须 EN+ZH 成对，占位符一致

- **决定**：所有用户可见文案走 `src/i18n/catalog.ts`；新增或修改必须 EN 与 ZH 成对，占位符两语言一致、相对顺序一致；废弃 key 要两语言同步删除；`test/i18n.test.ts` 是每轮验证项。
- **为什么**：搜索面板落地时曾因 key 合并/废弃需要 EN/ZH 同步删 4 个 key；AI 与 TaskNote 的文案也都要求双语成对；占位符不一致会把 `{path}` 之类原文显示给用户。
- **落点**：`docs/rules/global-constraints.md`；`src/i18n/catalog.ts`；`test/i18n.test.ts`。
- **约束**：唯一例外是 MCP 工具描述（协议面，见 D28）；`services/*.ts` 不要直接 `import { t }`——`node_modules/obsidian` 的 `main: ""` 会让加载该服务的测试在加载期 `ERR_MODULE_NOT_FOUND`；导出无标题节点暂按 `DEFAULT_NODE_TITLE`（中文），与画布有细微差异，待产品决策。

### D42 同一棵树在画布、导出与只读预览中共用同一套视觉

- **决定**：分支配色、深度字号、节点尺寸与连线是产品规则；同一棵树在画布、PNG/SVG 导出、版本对比/主题预览/笔记内嵌分支视图里必须保持同一套布局、测量与配色；小地图是唯一刻意的例外——不画连线、不用十二色分支调色板，节点框统一 `--mtn-node-text`，仅根节点略高不透明度。
- **为什么**：分支引用视图明确要求「深度字号与分支配色保持它在原树中的样子」；行内公式修复也确认画布、预览与导出共用一条渲染路径，一处修复三处生效。缩略比例下连线只是噪声、彩虹配色看不出结构。
- **落点**：`docs/interface/interface-overview.md` §5.5；`docs/architecture/technical-design.md` §9.3；`src/render/presentation.ts`、`src/ui/components/read-only-tree-preview.ts`、`src/ui/components/mind-tree-minimap.ts`。
- **约束**：改配色/布局/测量要同时验证画布、导出与只读预览三条路径；不要把小地图的例外规则推广到主画布。

### D43 资源失效判定必须等索引完全校验

- **决定**：`isResourceInvalid(resource, isFileResolved?)` 放在 `render/resource-badges.ts`，不拿 vault 引用、回调由调用方注入；URL 用 `isSafeHttpUrl` 判（非 http/https 即失效），文件的「解析不到」只有在 `ResourceIndexService.isVerified()`（catalog fully verified）之后才判失效。
- **为什么**：启动瞬间索引未建完，会把正常文件标红；失效图标与无障碍名要跟着索引恢复而恢复。
- **落点**：`docs/architecture/resource-index.md` §8；`src/services/resource-index.ts`、`src/render/resource-badges.ts`、`src/ui/renderers/node-render-model.ts`。
- **约束**：只读预览没有资源索引能力，失效资源仍显示类型图标（要在内嵌视图标红需给 `MindTreeReferenceEmbedPorts` 增加解析端口）；`isVerified()` 门禁不要去掉。

### D44 打开按钮图标只用 Obsidian 内置存在的 Lucide id

- **决定**：url→`globe-2`、note→`file-text`、image→`image`、canvas→`layout-dashboard`、audio/video/archive/code/table→`file-audio`/`file-video`/`file-archive`/`file-code`/`file-spreadsheet`、mind-tree→`git-fork`、未知→`file`。
- **为什么**：`setIcon` 遇到未注册 id 会静默渲染空按钮（上一轮用的 `globe`/`music`/`archive`/`code`/`table` 在 Obsidian 内置表里并不存在，打开按钮位置只剩空白）；Obsidian 自己的 Canvas 图标是 `layout-dashboard`。
- **落点**：`docs/interface/interface-overview.md` §5.5；`src/render/resource-badges.ts`、`src/ui/renderers/node-renderer.ts`。
- **约束**：新增图标名先确认存在于目标 Obsidian 版本——读 `obsidian.asar` 用 `node -e` 批量 `includes(JSON.stringify(name))`，不要用 `grep -a` 扫 24 MB 单行包；按钮 `stroke-width` 用 2 px（内置 Lucide 是 24 viewBox），自制 100 viewBox 图标才需要 8 px。

### D45 节点编号是派生标签，不写标题

- **决定**：`NodeNumbering{format,scope,start}` 随节点保存；编号只在前端显示为标题前缀，不写进 `title`；`layoutTree`、`node-renderer`、`export`、`canvas-export`、`outline` 各自从当前 `childIds` 派生同一份 `computeNodeNumbering`。
- **为什么**：写标题会污染搜索、文件名与资源同步；编号参与标题测量与导出，必须三处一致。
- **落点**：`docs/format/document-format.md` §7.5/§7.6；`docs/interface/interactions.md` §6.6/§6.10；`src/domain/node-numbering.ts`、`src/format/document.ts`。
- **约束**：`nodeToMachineData` 的白名单必须含 `numbering`（漏了表现为保存后重开编号丢失）；新增导出通道必须用同一派生函数，否则画布/导出/大纲不一致。

### D46 TaskNotes 集成只走公开运行时 API v1，fail closed

- **决定**：只使用 `app.plugins.getPlugin("tasknotes").api`，要求 `apiVersion === 1`、`hasCapability("tasks.write")`、`tasks.create` 是函数；指定目录时还要求 `tasks.move`。菜单项对未关联节点**始终显示**，点击后才判可用；创建成功后立即 move，移动失败保留原路径并提示。
- **为什么**：`tasks.create` 没有目录参数（`tasksFolder` 只读设置）；不导入内部模块、不新增依赖、不发网络；安装状态不应决定菜单是否出现，否则用户不知道有这项功能。
- **落点**：`docs/architecture/technical-design.md` §9.1；`docs/interface/interactions.md` §6.6/§6.7；`src/services/tasknotes.ts`。
- **约束**：TaskNotes 升 API 只改版本/能力判断并补 `test/tasknotes.test.ts`；不要指望 `tasks.create` 支持目录参数。

### D47 行内公式一条必须一次排完，不拼接多段 SVG

- **决定**：MathJax 用 `linebreaks: { inline: false }`；从容器 `adaptor.childNodes()` 取**直接子级** `<svg>`，直接子级不等于 1 段时返回 `undefined` 走源码兜底；宽度护栏 `MAX_INLINE_FORMULA_EM_WIDTH = 1024`；画布、预览、PNG/SVG 导出共用同一条路径。
- **为什么**：MathJax 默认给每个二元运算符插入行内断行，一条公式被拆成多个兄弟 `<svg>`；用贪婪正则拼接会把两段都放在 (0,0) 且只按第一段 viewBox 测宽，导致运算符重叠、末尾放大；`\\` / `\newline` 会把行宽撑到 1e8 单位，照它缩放会变成看不见的小点。
- **落点**：`docs/interface/interface-overview.md` §5.5；`docs/architecture/technical-design.md` §9.3；`src/ui/inline-math.ts`、`test/node-title.test.ts`。
- **约束**：不要用正则切 markup（`\overbrace` 的拉伸括号是嵌套 svg，不能算多段）；改一处即三处生效。

## 十、架构与代码组织

### D48 `render/` 是中性层，`services` 不得反向依赖 `ui`

- **决定**：布局/测量/徽标/主题/色槽/视口/小地图投影只放 `src/render/` 的纯函数（零 ui、零 Obsidian）；需要 Canvas、`getComputedStyle`、Obsidian DOM 的 `Browser*` 适配器留在 `ui/` 并反向依赖 `render/`；`services/` 不得 import `ui/`。
- **为什么**：曾出现 `services→ui` 反向依赖；导出与画布必须共用同一套布局与测量，否则 PNG/Canvas 与画布不一致。
- **落点**：`docs/architecture/technical-design.md` §9.1/§9.3；`src/render/*`、`src/services/export.ts`、`src/ui/text-measurer.ts`。
- **约束**：新增渲染逻辑先判断能否放 `render/` 纯函数；UI 组件不得反向导入 `MindTreeView` 或插件主类。

### D49 重构视图接线必须逐段对照旧实现

- **决定**：重构 `MindTreeView` 的生命周期接线（销毁/重建/清缓存/注册）必须用 `git show <base>:src/ui/mind-tree-view.ts` 逐段对照旧实现，并为新接线补源码级断言。
- **为什么**：`search-controller` 下沉时把「清空候选/正文缓存」改写成 `destroy(); this.searchController = undefined`，而控制器只在 `buildShell()` 创建一次 → 打开任意导图后 `Ctrl/Cmd+F` 与工具栏搜索永久失效；`npm run check` 与 686 条用例全绿，功能却坏了。修复是新增 `reset()`（只丢缓存、保留面板与 DOM）+ `search-view-wiring` 断言。
- **落点**：`docs/architecture/technical-design.md` §9.2；`src/ui/controllers/search-controller.ts`、`src/ui/mind-tree-view.ts`。
- **约束**：拆分类似命令/控制器时先确认对象是「创建一次」还是「每次重建」；缓存失效用 `reset`，不要用 `destroy`；`MindTreeView` 没有 DOM 集成测试，等价性不能只靠类型检查与既有测试。

### D52 桌面 Node 能力统一走「Platform 守卫 + 字面量 require + 注入 loader」

- **决定**：唯一的 `require("node:http")` 字面量在 `src/main.ts` 的 `loadNodeHttpModule()` 内，先 `if (!Platform.isDesktop) throw`，再以字面量加载；`esbuild.config.mjs` 的 external 加入 `node:http`。`services/mcp/http-transport.ts` 不再自己 require（删除 `NODE_HTTP_SPECIFIER` / `loadNodeHttp()`），`createNodeHttpListenerFactory(loader)` 接收注入的 loader，未注入时监听器直接拒绝。`default-app-opener.ts` 的 `require("electron")` 保持函数内延迟加载，调用方（`resource-ops.ts`）在调用前显式检查 `Platform.isDesktopApp`。`format/document.ts` 与 `http-transport.ts` 移除全部 `Buffer` 依赖：Base64 只用 `globalThis.atob/btoa`，请求体合并改用 `Uint8Array` + `TextDecoder`。
- **为什么**：Obsidian 社区目录要求 `isDesktopOnly: false` 的插件不得在移动端依赖 Node/Electron；官方 `eslint-plugin-obsidianmd` 的 `no-nodejs-modules` 只认可 `Platform.isDesktop*` 守卫下的字面量 `require()`。非字面量 specifier 会绕过静态检查、也被审核视为规避；而字面量需要 esbuild external 才不会在构建期解析。
- **落点**：`docs/architecture/technical-design.md` §12.1；`src/main.ts`、`src/services/mcp/http-transport.ts`、`src/services/default-app-opener.ts`、`src/ui/view-ops/resource-ops.ts`、`src/format/document.ts`、`esbuild.config.mjs`。
- **约束**：新增任何 Node/Electron 能力：先 `Platform.isDesktop*` 早退守卫，再字面量 `require`，并把 specifier 加入 esbuild external；不要在模块顶层加载；核心读写不得使用 `Buffer`/`process` 等 Node 全局。`isDesktopOnly` 保持 `false`。

### D51 移除内置更新器：插件不安装、不更新自己

- **决定**：删除 `src/services/updates/**`、更新弹窗与设置页分区、`autoCheckUpdates` 设置、`updateRuntime`/`UpdateActivity` 的暂停与基线机制以及对应的 i18n 与测试；更新只通过手动替换三个文件、BRAT 或 Obsidian 社区目录完成。
- **为什么**：Obsidian 社区目录的 Developer policies 明确禁止插件「Install or update themselves or their dependencies」。原内置更新器会从 GitHub Releases 下载并替换插件目录里的 `main.js`/`manifest.json`/`styles.css`，再经私有 `app.plugins` 热重载自身，属于自动审核必拒的硬红线；默认关闭、校验与回滚都不能豁免。移除后同时去掉了对 `app.plugins` 的依赖和更新期间冻结视图的运行时状态。
- **落点**：`docs/architecture/technical-design.md` §9/§12.3；`README.md`、`README.zh-CN.md`；`src/main.ts`、`src/ui/mind-tree-view.ts`、`src/settings-model.ts`、`src/plugin-data.ts`、`src/i18n/catalog.ts`、`styles.css`。
- **约束**：不要再恢复任何"插件写自己的程序文件并重载自身"的能力；不要使用 `app.plugins` 等 Obsidian 私有 API；网络请求只保留用户显式触发的 AI/MCP/OAuth 通道。

### D53 官方社区目录上架：1.3.0→1.3.2 的审核修复与发布节奏

- **决定**：2026-12-17 通过 <https://community.obsidian.md> 开发者后台提交并发布 Mind Tree Nature，条目为 <https://community.obsidian.md/plugins/mind-tree-nature>（当前 `1.3.2`，commit `e21b245`）。审核状态必须为 **Completed 且 0 Error**；Warning / Recommendation 不阻塞，但公开展示在 listing 的 Scorecard。
- **为什么 / 踩到的坑**：
  - 1.3.0、1.3.1 的自动审核均为 **Failed**，唯一 Error 是 `obsidianmd/no-static-styles-assignment` 命中三处 `.style.x = ""` 清空写法（`adaptive-tooltip.ts`、`mind-tree-view.ts` 两处）。本地 `eslint-plugin-obsidianmd@0.6.0` 不报，后台扫描器更严。1.3.2 改用 `setCssProps({ maxHeight: "" })` / `setCssProps({ transform: "" })` 后 **Completed**：0 Error、`DEPENDENCIES Pass`、`BUILD VERIFICATION Pass`（release 的 `main.js` 可由仓库逐字节重建）。
  - 审核的 DEPENDENCIES Warning 指出 `markdown-it@15.0.2` 安全公告（GHSA-vfgh-jcmw-g37q）；1.3.1 升至 `15.0.3`，并在 `package.json` 用 `overrides` 固定 `glob@^15.0.5`、`minimatch@^11.0.13`（MathJax 的传递依赖），`npm audit --omit=dev` 清零。
  - 应用内「浏览」列表仍由 `obsidianmd/obsidian-releases` 的 `community-plugins.json` 提供，Obsidian Bot **约每小时**把新目录镜像一次。在 community 站点 Publish / 修改 listing 后，应用内搜索要等下一次镜像（并刷新列表或重启 Obsidian）才能看到，并非审核失败。
- **落点**：`manifest.json`、`package.json`、`package-lock.json`、`src/ui/adaptive-tooltip.ts`、`src/ui/mind-tree-view.ts`；`README.md`、`README.zh-CN.md`（社区目录安装说明）。
- **约束**：写内联样式只能用 CSS 类或 `setCssProps` / `setCssStyles`（包括清空），不要用 `.style.x = ""`；升级依赖后要过 check / 测试 / 构建 / audit。本地 lint 通过不等于后台审核通过，仍以目录 Review 结果为准；发布后应用内搜不到先核对镜像时间。

### D54 社区目录告警清理：宿主定时器适配与 window API

- **决定**：清理 1.3.2 审核告警。`globalThis.*` 改为按环境取 `window`（Node 单测回退原生 Web API）；定时器统一经新模块 `src/host-timers.ts`（`hostSetTimeout` / `hostClearTimeout` / `hostSetInterval` / `hostClearInterval`：Obsidian 内用 `window.*`，Node 单测回退原生定时器），覆盖 `connectivity`、`model-catalog`、`oauth`、`resource-index`、`settings-persistence`、`ai-providers-section`、`ai-settings-page`。删除未使用的导入 / 类型 / 函数；移除 `setDynamicTooltip()` 调用；`createEl("span"/"div")` 改 `createSpan` / `createDiv`；`fontStretch` 改 `getPropertyValue("font-stretch")`；`ignoredPathPrefixes` 默认只留 `.trash/`，视图扫描候选时动态追加 `app.vault.configDir`；`activeLeaf` 改 `workspace.getActiveViewOfType(MindTreeView)`，临时复制容器改用 `activeDocument`。
- **为什么**：后台扫描的 `prefer-window-timers` / `no-global-this` 等告警影响公开 Scorecard；但 `test/settings-index-wiring.test.ts` 明确禁止 `ai-settings-page.ts` 出现 `window.`，且给 Node 全局注入 `window` 会干扰 MathJax 的浏览器环境检测，所以用宿主适配模块，而不是全局 window 或直接写 `window.*`。VM 装载测试的假 `window` 仍由测试显式注入（`test/ai-settings-page.test.ts`）。
- **落点**：`src/host-timers.ts`（新增）、`src/domain/tree.ts`、`src/format/document.ts`、`src/format/resource-id.ts`、`src/services/ai/{oauth,connectivity,model-catalog}.ts`、`src/services/{resource-index,settings-persistence}.ts`、`src/ui/settings-pages/ai-{settings-page,providers-section}.ts`、`src/ui/search/search-panel.ts`、`src/ui/adaptive-tooltip.ts`、`src/ui/mind-tree-view.ts`、`src/ui/text-measurer.ts`、`src/settings-model.ts`、`test/ai-settings-page.test.ts`、`test/top-toolbar.test.ts`、`test/settings-index-wiring.test.ts`。
- **约束与保留项**：新增服务定时器一律用 `host-timers`，不要再直接裸调 `setTimeout/setInterval` 或使用 `globalThis`；domain/format 的 Web API 访问保留 `typeof window === "undefined"` 回退以免破坏 Node 单测。清理后本地 lint 基线为 **0 errors / 4 warnings**（`execCommand` 剪贴板回退 ×2、`setWarning()`、`getSettingDefinitions` 未实现）。暂不处理的非阻塞项：`setWarning` 的替代 `setDestructive` 需 Obsidian 1.13.0 而 minAppVersion 是 1.8.7；`MindTreeSettingTab` 迁移声明式设置 API 另立任务；后台独有的 `document.createElement`、因 D52 必需而保留的 `require()` 提示、CSS `!important` / `clip-path` / `text-decoration` lint，以及 Vault Enumeration / Clipboard / GitHub artifact attestations 三项 Recommendation（属运行时行为或 CI 策略取舍）。

## 附：已剔除的过程性记录

以下条目只记录当时修了什么，未沉淀出跨期规则；对应行为已由正式文档或测试固化，故不在此复述。

- 2026-10-10 · 无选择时禁用节点工具栏操作 —— 已入界面规格，无跨期决策
- 2026-10-17 · 紧凑布局向左时一级节点被钉到叶子列 —— bug 已由布局测试固化
- 2026-11-17 · 关联网页的标题默认填入节点文本 —— 已入交互规格
- 2026-11-21 · 打开资源按钮按资源类型显示图标 —— 已被 2026-11-23 的图标表取代
- 2026-10-16 · MCP 两个独立权限 —— 权限模型随后被整体撤销
- 2026-10-17 · MCP 改为两个服务器 —— 2026-11-10 已合并回一个
- 2026-10-11 · 模块「合并 / 简化」审计落地 —— 仅保留分层与重构纪律
