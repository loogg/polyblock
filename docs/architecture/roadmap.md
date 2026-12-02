# PolyBlock 架构演进与产品路线

> 本文档记录**已确认的产品推进优先级与面向未来的非阻塞结构演进**（不含日常开发红线与已完成项；日常红线见 [`AGENTS.md`](../../AGENTS.md) 与 [`docs/guidelines/`](../guidelines/)）。
>
> **定位锚点**：PolyBlock 是面向私有硬件与嵌入式脚本引擎的**业务层安全编排、秒级离线模拟与纯净脚本下发底座**——底层驱动与滤波归属设备固件，复杂算法沉淀在原生脚本库，工程以 `.polyblock.zip` 严格锁定整包交付、永不丢环境。

---

## 1. 近期产品主线（按推进优先级排序）

### P1 · 真实设备脚本下载通道 + 只读日志回显
- **优先级理由**：离线编排、多语言沙箱仿真、设备日志标准扩展包（`logger`）与纯净脚本导出均已闭环，打通「一键下发真机 + 只读日志回显」即可跑完端到端硬件交付最后一公里。
- **边界明确**：**只做脚本下发与可选只读日志回显，不做联机真机单步断点调试**（逻辑调试与断点在浏览器仿真阶段完成，底层驱动与抗干扰由板子固件保障）。
- **规划内容**：
  - 基于现有 `ScriptRunner` / `RunnerManager` 抽象，按需接入真实下载通道（Web Serial 串口 / 本机桥接 Agent / HTTP·WS 接口），一键将纯净导出脚本与 `libs` 下发至设备；
  - 支持将设备吐出的分级日志流只读回显至底部 `LogConsole`（天然复用 `DBG / INFO / WARN / ERROR` 分级着色与过滤），并复用 `SourceMap` 与 `extractErrorLine` 实现设备运行报错行号反向定位积木。

### P2 · 扩展包可视化工作台 v2（模拟控件 / 事件帽块 / 通道池图形化配置）
- **优先级理由**：可视化新建/编辑/克隆扩展包工作台 v1（基本信息、积木参数、多语言模板实时预览、在线编辑 `mock/`·`libs[]` 与 `libs[]` 智能增量重扫）及出厂种子包只读保护已落地；后续按需补齐高阶外设声明的零 JSON 配置体验。
- **规划内容**：
  - 在现有 Pack Studio 中新增「模拟控件与高级外设」标签页，图形化配置 8 种 `simWidgets[]` 并勾选绑定积木 `simWidgetKeys`；
  - 支持可视化配置 `handleConfigs`（`channel-pool` 通道池）与 `hat` 事件回调帽块（`singleton` / `dispatch` 路由条件），让非工程人员也能零手写 JSON 构建带完整交互模拟面板的外设扩展包。

### P3 · AI 受控白名单积木编排
- **优先级理由**：在基础工具链与真机交付闭环后，结合 PolyBlock 的声明式能力白名单形成核心差异化提效能力。
- **规划内容**：
  - 基于当前项目启用的板型与扩展包白名单（`pack.polyext.json` + JSON Schema），支持由自然语言让 AI 生成严格受限于当前板型能力白名单的工作区积木 JSON；
  - 生成结果经 PolyBlock 静态诊断与本地沙箱仿真跑通、人工可视化微调后再下发设备（兼具 AI 提效与积木护栏防呆；可先从无后端导出能力上下文 / 校验导入起步，按需扩展自带 API Key 面板）。

### P4（暂缓 / 后期可选）· 本地工作目录双向同步（File System Access API）
- **双模定位（不增加普通用户门槛）**：当前「`IndexedDB` 工作区 + `.polyblock.zip` / `.polyext.zip` + 文件夹直导 + 单文件热覆盖」已覆盖全浏览器日常开发；该项作为 Chrome / Edge 专属研发增强模式延后按需评估。
- **规划内容**：
  - 允许将单个工程或扩展包直接绑定至本地硬盘目录，编辑保存直接按标准目录（`project.polyblock.json` + `extensions/<id>/{pack.polyext.json, mock/, libs/}`）落盘，天然对接 Git；
  - 在 VS Code 或由 AI 修改本地 `mock/` / `libs/` / `pack.polyext.json` 后，点击「一键重载」免弹窗拉取最新文件，不支持该 API 的浏览器自动回退默认模式。

---

## 2. 按需推进的架构提纯与扩展前瞻（非阻塞）

以下事项仅在引入新目标语言或模块继续增长时按需推进，不阻塞核心业务闭环：

- **收敛多语言后端公共样板至 `BaseScriptBackend`**：将 Lua / Python / JS 后端在扩展帽块注册（`registerExtensionHat`）、`poly_local_*`、`variables_get/set` 与 `poly_call_shared_*` 上的重复骨架进一步上移至基类。
- **消除 `workspaceContextBridge` 渲染期同步**：将代码生成依赖的句柄变量、通道池与伴随脚本元信息全面收口为纯输入参数 `CompileContext`。
- **未知动态语言 ID 保留与板型上限提示**：打开未安装动态语言插件创建的工程时保留原 `project.language` 并展示缺失插件横幅；在新建句柄流程按需接入 `TargetProfile.maxHandles` 提示；完善 `RunnerManager` 单实例外部 Runner 与多句柄工厂的能力区分。
- **前端 3 大 Hook 解耦与超千行模块拆瘦**：
  - `useProjectStore` / `useExecutionController` / `useExtensionActions` 的双向回调可升级为轻量 Context 或事件总线；
  - 按需垂直拆分 [`useProjectStore.ts`](../../src/hooks/useProjectStore.ts)（~1,430 行）、[`extensions/registry.ts`](../../src/core/extensions/registry.ts)（~1,440 行）与 [`BlocklyWorkbench.tsx`](../../src/components/BlocklyWorkbench.tsx)（~1,240 行）。
- **编译型 / 静态类型语言（如 C / Rust / TypeScript）前瞻**：Layer 0.5 单句柄单轨协程模型与显式变量初值天然兼容静态类型与嵌入式 C 宿主；后续可在 `LanguageDialect.exportToolchain` 扩展多产物输出（如 `.h` + `.c`），列表/字典纯值槽原语可直接映射目标固件轻量容器库。
