# PolyBlock 系统架构与工程方案

> 本文档描述 PolyBlock **当前生效**的系统架构；完整文档导航见 [`docs/README.md`](../README.md)，最高层红线见 [`AGENTS.md`](../../AGENTS.md)，详细开发规范见 [`docs/guidelines/`](../guidelines/)，各目标语言作用域细节见 [`docs/languages/README.md`](../languages/README.md)，未来演进规划见 [`roadmap.md`](./roadmap.md)。

> **系统定位**：PolyBlock 是一套**纯前端离线、面向私有硬件与嵌入式脚本引擎的业务层安全编排与模拟预演底座**——设备固件管底层驱动与滤波，原生脚本库（`libs[]`）承接复杂算法，PolyBlock 通过 JSON 声明式快速接入任意非标设备并提供浏览器模拟、多隔离句柄单轨协程编排、工业级纯净多语言代码导出与 `.polyblock.zip` 严格版本锁定交付。

## 0. 文档体系导航

| 文档路径 | 职责边界 | 何时查阅 |
| --- | --- | --- |
| [`AGENTS.md`](../../AGENTS.md) | 精简版最高层架构红线、文档路由与交付门禁（**不含路线图**） | 每次任务启动前快速定位规范入口 |
| [`docs/guidelines/`](../guidelines/) | 4 份领域开发规范（工程包化 / 并发作用域 / 积木代码生成 / UI 交付） | 修改对应领域前逐条对照 |
| [`docs/architecture/system-architecture.md`](./system-architecture.md) | 当前生效的分层架构、工程拓扑与部署约束 | 了解全局模块边界与数据流 |
| [`docs/languages/`](../languages/README.md) | 跨语言作用域契约、三语言对比矩阵及 Lua/Python/JS 单语言规范 | 排查或扩展具体语言作用域与插件 |
| [`docs/specs/extension-pack-spec.md`](../specs/extension-pack-spec.md) | 标准扩展包目录 / `.polyext.zip`（`pack.polyext.json` + `mock/` + `libs/`）与 `.polyboard.json` 声明式协议 | 开发外设包、模拟控件、通道池或目标板型 |
| [`docs/architecture/roadmap.md`](./roadmap.md) | 非阻塞的未来架构演进与拆瘦计划（**独立于红线**） | 规划下一阶段架构迭代 |
| [`docs/qa/gui-regression-checklist.md`](../qa/gui-regression-checklist.md) | 发版前真实浏览器 GUI 与排版回归验收清单 | UI / 画布 / 弹窗 / 演示工程改动后的验收 |

## 1. 四层解耦架构总览

```text
+------------------------------------------------------------------------------+
|                       UI 表现层 (React 19 + TypeScript)                       |
|  [TopBar] [ActivityRail (#/hash)] [BlocklyWorkbench] [CodeInspector] [Logs]  |
+---------------------------------------+--------------------------------------+
                                        | Blockly JSON / CompileContext / 事件
                                        v
+------------------------------------------------------------------------------+
|            Layer 0 · 通用编程内核 (src/core/blocks + src/core/projects)       |
|  - MicroZelosRenderer + Light/Dark Theme + 10 个核心积木分类 (10..90，含字典) |
|  - 官方 Blockly 钩子: fieldRegistry / plugins.metricsManager / Extensions    |
|  - WeakMap<Workspace, Context/CodegenPass/UiBindings> 全链路按画布隔离可重入 |
|  - 三层工程树: Project -> RuntimeHandle -> ProjectScript (含只读 shared 模块)  |
|  - 3 级变量作用域 (共享/文件全局/提升局部) + 纯循环局部隔离 + 2 级函数作用域   |
+---------------------------------------+--------------------------------------+
                                        |
                                        v
+------------------------------------------------------------------------------+
|       Layer 0.5 · 协作运行时宿主 ABI (WorkerRuntimeScheduler / 真机 C 宿主)   |
|  - 单句柄单轨协程循环: on_start 主协程 + 周期/定时槽 + on_stop + 通用事件队列  |
|  - 跨沙箱与真机共用的最小宿主契约，不含任何具体扩展包 ID 或专有事件通道        |
+---------------------------------------+--------------------------------------+
                                        |
                                        v
+------------------------------------------------------------------------------+
|       Layer 1~3 · 声明式板型与单轨扩展体系 (src/{packs,boards,demos,templates})|
|  - 全成品标准目录默认种子 + manifest.json 顺序清单（零 builtin 字段与特权判定）  |
|  - TargetProfile (.polyboard.json): 目标语言 / 最大句柄数 / 默认能力裁剪       |
|  - PolyExtensionPack (.polyext.zip / pack.polyext.json + mock/ + libs/):      |
|    · 磁盘清单零内嵌代码字符串，脚本独立存放于 mock/ 与 libs/ 目录并按需水合      |
|    · 全局包与板型 100% 平权（含 src/packs/rt/ 可同权升级/移除/恢复默认）        |
|    · 3 层纯作用域解析: 句柄脚本 > 项目锁定包 > 全局扩展包 (libs vs sandboxMock)|
|    · 声明式能力: hat (singleton/dispatch) / handleConfigs / runtimeMonitor   |
|                 / simWidgets (packId::key 命名空间隔离 + emitEvent)           |
+---------------------------------------+--------------------------------------+
                                        |
                                        v
+------------------------------------------------------------------------------+
|                  多语言插件层 (src/plugins/languages，完全独立于 src/core)     |
|  LanguagePlugin 单一入口 (Dialect + BackendAdapter + 可选 createRunner + Worker) |
|  main.tsx 调用 registerDefaultLanguagePlugins() 由外向内注册至 backendRegistry |
|    ├── plugins/languages/lua/    (Lua 5.4 + SourceMap + Wasmoon Worker)       |
|    ├── plugins/languages/python/ (Python 3 + async/await + MicroPython WASM)  |
|    └── plugins/languages/js/     (ES2023/CJS + 原生 Web Worker 零体积 Runner)  |
+---------------------------------------+--------------------------------------+
                                        | cleanCode (导出) / debugCode (沙箱)
                                        v
+------------------------------------------------------------------------------+
|            可插拔执行器与导出层 (src/core/runners + workers + export)          |
|  - RunnerManager 订阅 backendRegistry 自动挂载语言 Runner + MultiHandleRunner |
|  - 单句柄单轨协程调度器 (WorkerRuntimeScheduler) + 断点/单步/遥测/外设总线     |
|  - BundleExporter: 单脚本 / 单句柄 .zip / 整工程 .zip (自动剥离 sandboxMock)  |
+------------------------------------------------------------------------------+
```

## 2. 工程模型、作用域与协程并发

### 2.1 三层工程拓扑与同构工程目录（`Project → RuntimeHandle → ProjectScript`）
- **Project（项目）与零嵌套/零代码内嵌协议**：`project.polyblock.json` 仅绑定目标语言（`language`）、目标板型引用（`targetProfileId`）、统一能力引用列表（`enabledCapabilities`）与句柄/脚本数据，**严禁内嵌扩展包或板型正文**；扩展包 `pack.polyext.json` 仅存纯声明式配置并通过 `files` 引用独立 `mock/` 与 `libs/` 脚本，**严禁在 JSON 中内嵌代码字符串**。仓库 Demo（`src/demos/<demoId>/`）与便携工程归档（`.polyblock.zip`）100% 同构，均为 `project.polyblock.json` + 独立 `extensions/<id>/{pack.polyext.json, mock/, libs/}` + 独立 `boards/<id>.polyboard.json`。
- **双类导出、文件夹直导与严格版本锁定**：
  - **PolyBlock 工程与扩展包归档**（源文件，可重新编辑）：工程支持「纯配置 `.polyblock.json`」、「完整归档 `.polyblock.zip`」与浏览器直选**「导入文件夹」**（均按策略 1 将随包扩展与板型严格锁定于项目本地作用域，不污染全局库）；扩展包支持标准目录（文件夹直导 / `.polyext.zip`）、纯模板 `.polyext.json` 以及**单文件热覆盖**（单 `mock/`、`libs/` 脚本或同 ID `pack.polyext.json`）。
  - **真机部署代码包**（编译产物，给设备运行）：仅导出当前项目选定目标语言的纯净脚本 + 真实 `libs/`（单脚本 / 当前句柄 / 全部句柄），严格剥离 `sandboxMock`。
- **大容量本地持久化（纯 `IndexedDB`）**：多工程工作区、全局扩展包与全局板型规格差分统一基于 [`indexedDbStore.ts`](../../src/core/storage/indexedDbStore.ts) 持久化，应用入口 [`src/main.tsx`](../../src/main.tsx) 在渲染前并行水合三者，避免首帧闪烁并突破浏览器 5 MB 配额限制。
- **RuntimeHandle（隔离运行句柄）**：1:1 映射真机独立 VM（如 `lua_State*`）。持有独立 `capabilityConfigs`（按 `configKey` 隔离通道池数量与别名）、唯一主入口标记（`entryScriptId`）、以及 `sharedVariables` / `sharedFunctions` 清单。
- **只读 `shared.<ext>` 模块**：只要句柄存在任一跨文件共享变量或公共函数，即自动生成只读 `shared.<ext>` 并在调用方顶部自动引入；伴随普通脚本不自动导入，须显式拖入「加载脚本」（`require` / `import`）。

### 2.2 单轨协程与零闭包事件分发 ABI
- **1 句柄 = 1 线程 / 单轨协程循环**：同一句柄内所有脚本共享状态但不开多线程，确保浏览器沙箱与真机 C 宿主模型完全一致。
- **`on_start` 主协程与 `sleep_ms`**：只有 `on_start`（及其传递调用的自定义函数）允许调用阻塞延时 `sleep_ms(ms)`（Lua）/`await sleep_ms(ms)`（Python / JavaScript）；事件回调与顶层浮动语句内禁止阻塞延时并在静态诊断中标错。
- **零闭包顶层事件帽块**：所有顶层帽块由 `hat.mode` 声明驱动：
  - `singleton`（如 `on_start`、`on_run`、`on_stop`）：全句柄唯一，仅主入口可用。
  - `dispatch`（如 `on_timer` 及外设扩展包声明的异步中断）：跨脚本自动在主入口聚合为单一顶层分发路由函数（可选 `extractBranchFnPrefix` 拆出独立全局分支函数），无闭包注册表开销。
- **各语言作用域与协程落地细节**：完整规则分别归档于 [`docs/languages/lua.md`](../languages/lua.md)、[`docs/languages/python.md`](../languages/python.md) 与 [`docs/languages/javascript.md`](../languages/javascript.md)。

### 2.3 双代码产线（纯净导出 vs 沙箱调试）
- **`cleanCode`**：零调试桩、零 `provideFunction_` 隐藏魔术代码、零隐式类型兜底，直接用于代码预览与真机部署导出。
- **`debugCode` / `moduleDebugCode`**：仅在浏览器沙箱（WASM / 原生 Web Worker）运行，注入行号/块步进桩与非阻塞协程让出点；伴随脚本使用 `moduleDebugCode`（保留断点与单步桩，剥离顶层入口调度心跳），在断点暂停与显式等待期间自动暂停看门狗计时防止误杀。

## 3. 声明式扩展包与 3 层模块解析

详见完整协议文档：[docs/specs/extension-pack-spec.md](../specs/extension-pack-spec.md) 与 [schemas/polyext.schema.json](../../schemas/polyext.schema.json)。

- **Layer 0 边界**：10 个核心分类（`event #10`、`print #20`、`control #30`、`variables #40`、`math #50`、`logic #60`、`text #70`、`lists #80`、`dicts #85`、`functions #90`）涵盖所有零外部依赖语言原语；容器操作统一遵循纯值槽原则（`input_value`）。
- **单轨 `sections[]`、协议同构与出厂种子包只读保护**：`src/packs/` 下的出厂种子包（`rt` 含 `rt.lifecycle` / `rt.timers` / `rt.tick`、`logger` 设备分级日志、`virtual-board`、`clock-timer`）与用户包遵循同一套零 `builtin` 字段协议；出厂种子包在全局库严格只读（支持查看源码、导出、克隆为新包或单项目私有覆盖），用户自建/导入的全局包与项目私有包支持 4 标签页 Pack Studio 全量零 JSON 可视化工作台（基础分类、语句/表达式/事件帽块与动态通道积木、`mock/`·`libs[]` 源码与智能增量重扫、8 种 `simWidgets` + `emitEvent` 与 `handleConfigs` 通道池及一键生成多语言假桩骨架）与单文件热覆盖。
- **3 层作用域解析与交付解耦（`moduleResolver.ts`）**：
  1. 唯一优先级：`当前句柄脚本` > `项目私有/锁定包` > `全局扩展包`；同层级重复声明同一 `moduleName` 触发静态 Error 阻断运行与导出。
  2. 交付属性解耦：`libs[]`（真实纯脚本库，支持 `role: 'entry' | 'helper'`）在沙箱与真机 `.zip` 导出中共用；`sandboxMock` 仅在浏览器沙箱挂载，导出真机 `.zip` 时严格剥离。
- **8 种声明式模拟控件（`SimWidgetPanel`）**：`led`、`tricolor`、`rgb`、`bar`、`screen`、`slider`、`toggle`、`button`，按 `<packId>::<key>` 自动隔离（`global:` 前缀跨包共享），跨句柄实时广播同步并支持通过 `emitEvent` 派发异步回调。

## 4. 多语言插件边界与运行器

- **`LanguagePlugin` 物理外置与单向无环注册（`src/plugins/languages/` → `backendRegistry` → `extensionRegistry` / `RunnerManager`）**：每种语言的方言、代码生成后端与可选沙箱 Worker 独立高内聚于 `src/plugins/languages/<lang>/`（`src/core/` 与 `src/workers/` 零具体语言文件、零反向 import `src/plugins/`）。`backendRegistry` 保持单向无环叶节点，下游通过 `onAdapterLifecycle` / `onPluginChange` 响应式订阅；应用入口 [`src/main.tsx`](../../src/main.tsx) 通过 [`registerDefaultLanguagePlugins`](../../src/plugins/languages/index.ts) 主动注册出厂插件，全语言插件平权，第三方或未来新语言只需新增独立插件目录并调用 `backendRegistry.registerPlugin(plugin)` 即可接入全链路（无运行器的仅导出型语言自动优雅降级；导入外部工程时依据 `backendRegistry.has()` 动态拦截未安装语言插件并列出当前已安装语言）。

## 5. 静态部署约束（GitHub Pages）

1. `vite.config.ts` 使用 `base: './'`，兼容子路径部署（`https://<user>.github.io/<repo>/`）。
2. `wasmoon` 与 MicroPython 的 `.wasm` 均本地打包为静态资产，Blockly 媒体资源置于 `public/blockly-media/`，零外部 CDN 依赖。
3. 使用 Hash 路由（`#/blocks`、`#/projects`、`#/devices`、`#/extensions`、`#/settings`），刷新无 404。
4. 不依赖 `SharedArrayBuffer` / COOP·COEP 响应头，通过 `.github/workflows/deploy.yml` 自动测试、构建并发布至 GitHub Pages。
