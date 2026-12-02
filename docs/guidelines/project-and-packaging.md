# 工程目录、打包导出与扩展包平权规范

> 归属：`docs/guidelines/` · 配套协议：[`docs/specs/extension-pack-spec.md`](../specs/extension-pack-spec.md)

---

## 1. 全资产标准目录化、协议同构与出厂种子包只读保护

- `src/packs/<id>/`、`src/boards/*.polyboard.json`、`src/demos/<demo>/` 与 `src/templates/` 作为**出厂默认种子清单**，与用户导出文件保持 100% 同构，经统一 `manifest.json` 顺序清单与同一套校验器加载。
- **严禁 `builtin` 协议字段与硬编码包/板型 ID 常量**：
  - 便携 JSON 协议严禁出现 `builtin` 字段；
  - 核心引擎、编译器与 UI 严禁保留 `RT_PACK` / `LOGGER_PACK` / `VIRTUAL_BOARD_PACK` / `CLOCK_TIMER_PACK` / `CAP_RT*` / `'generic-script'` 等硬编码包/板型 ID 常量。
- **出厂种子扩展包全局只读（要修改出厂包须改源码）**：
  - `extensionRegistry` 动态根据运行时从 `src/packs/` 发现的默认种子集合判定 `isSeedPackId(id)`（零硬编码 ID）；
  - 出厂种子包在全局库中**严格只读不可原位编辑、不可热覆盖脚本、不可删除、不可同 ID 导入覆盖**；应用内仅支持查看源码、导出 `.polyext.zip`、**克隆为新 ID 自定义包**，或在**单个项目内复制/锁定为项目私有包**（隔离于单项目，绝不污染全局库）；
  - 用户自建/导入的自定义全局包与项目私有包享有完整可视化编辑、脚本源码在线修改、`libs[]` 增量重扫、回形针热覆盖与移除权；「恢复默认」清理用户自定义全局包及板型差分。
- **板型开放语言校验**：`validateTargetProfile` 仅对 `defaultLanguage` 执行开放标识符格式校验（`^[a-z][a-z0-9_-]{0,23}$`），不在加载阶段提前强转，实例化工程时再按当前已注册语言插件归一化，确保指向热注册或未来语言的板型规格无损保留。

---

## 2. 元数据声明式驱动（零硬编码扫描）

- 扩展包的能力开关、帽块生命周期/保活（`hat.mode` / `hat.keepsAlive`）、模拟控件事件（`simWidgets[].emitEvent`）、句柄通道池（`handleConfigs`）、运行时监控（`sections[].runtimeMonitor`）统一由 `pack.polyext.json` / `.polyboard.json` 声明驱动。
- **严禁**在编译器、Worker、调度器或 UI 中按具体包 ID、具体积木名或具体外设事件名写特例分支；若发现需要给某个默认包开特例，一律补齐声明式协议字段。
- 多语言声明（`imports`、`code`、`files` / 内存水合 `sources`、`hat.condition`、`hat.branchComment`）统一按 `Record<ScriptLanguageId, ...>` 映射，严禁写死二元语言键。

---

## 3. 标准目录协议：零 JSON 套 JSON & 零 JSON 套代码字符串

### 3.1 双重解耦铁律
- **工程文件零嵌套 JSON**：`project.polyblock.json` **严禁内嵌任何扩展包或板型定义正文**（禁止出现 `localExtensions` / `bundledExtensions` / `localTargetProfile` 等内嵌资产字段）；它只记录项目元数据、目标语言（`language`）、引用 ID（`targetProfileId`、`enabledCapabilities`）以及句柄与脚本数据。
- **扩展包清单零内嵌代码字符串**：磁盘上的 `pack.polyext.json` **严禁出现 `sources` 代码字符串**；`sandboxMock` 与 `libs[]` 必须通过 `files` 映射指向包目录内的真实独立脚本文件（`mock/<module>.<ext>`、`libs/<module>.<ext>`），在加载时由 `packArchive.ts` 统一水合至内存供沙箱与编译器消费。

### 3.2 100% 同构目录结构

1. **标准扩展包目录 / `.polyext.zip`**（`src/packs/<id>/`、`src/templates/sample-extension/`、独立导入导出 `<id>.polyext.zip` 与工程内 `extensions/<id>/` 100% 同构）：
   ```text
   <pack-id>/
   ├── pack.polyext.json           # 纯声明式清单（sandboxMock / libs 仅含 files 相对路径）
   ├── mock/<module>.<ext>         # 可选：独立 sandboxMock 假桩脚本（仅浏览器沙箱）
   └── libs/<module>.<ext>         # 可选：独立真实脚本库文件（沙箱与真机导出共用）
   ```
   > 无 `sandboxMock` 且无 `libs[]` 的**纯模板扩展包**不含外部脚本文件，支持直接以单文件 `<id>.polyext.json` 导入导出。

2. **标准工程目录 / `.polyblock.zip`**（仓库演示工程 `src/demos/<demoId>/` 与完整工程归档 `.polyblock.zip` 100% 同构）：
   ```text
   <project-root>/
   ├── project.polyblock.json                # 纯工程配置与积木脚本（仅存引用 ID）
   ├── extensions/<id>/
   │   ├── pack.polyext.json                 # 项目实际引用的独立扩展包清单
   │   ├── mock/<module>.<ext>               # 可选：沙箱假桩脚本
   │   └── libs/<module>.<ext>               # 可选：真实脚本库
   └── boards/<id>.polyboard.json            # 项目锁定的独立目标板型文件（可选）
   ```

---

## 4. 两类导出边界与严格版本锁定

1. **PolyBlock 工程与扩展归档（源文件，用于分享与重新编辑）**：
   - **扩展包 `.polyext.zip` / 文件夹导入 / 单文件热更新**：
     - 导出按是否含 `sandboxMock` / `libs[]` 自动输出 `.polyext.zip` 或纯模板 `.polyext.json`；
     - 导入同时支持 `.polyext.zip`、浏览器直选本地扩展包目录（「导入文件夹」，免压 `.zip`）以及 OS 压缩单层外包目录自动解套；
     - **零打包单文件热覆盖**：对已存在的扩展包，直接上传单个 `.lua/.py/.js` 脚本可按 `moduleName` 自动热更新 `sandboxMock`（`mock/`）或 `libs[]`；单独上传已编辑的同 `id` `pack.polyext.json` 可自动复用已有包内脚本源码完成清单热更新；仍严格拒绝旧式内嵌 `sources` JSON。
   - **纯工程文件 `.polyblock.json`**：仅保存引用 ID 与积木数据，零内嵌包。
   - **完整工程包 `.polyblock.zip` / 工程文件夹导入**：按标准目录结构打包项目实际引用的**全部**扩展包（`extensions/<id>/pack.polyext.json` + 独立 `mock/` 与 `libs/`，零默认包特判）与精确匹配 `targetProfileId` 的目标板型；支持 `.polyblock.zip` 与「导入文件夹」两种方式导入。
   - **导入严格版本锁定（Strict Version Pinning）**：导入 `.polyblock.zip` 或工程文件夹时，随包的 `extensions/<id>/` 与 `boards/*.polyboard.json` 严格锁定在**该项目的本地覆盖作用域**内，**绝不污染全局库**；全局库后续升级不会破坏旧工程，用户亦可随时解除锁定回退全局版。
   - **本地持久化底座**：多工程工作区、全局扩展包与板型差分统一基于浏览器 **`IndexedDB`**（[`indexedDbStore.ts`](../../src/core/storage/indexedDbStore.ts)）在 [`src/main.tsx`](../../src/main.tsx) 启动渲染前并行水合与持久化；`src/core/` 严禁引入 `localStorage`。
2. **目标真机部署代码（编译产物，直接给设备运行）**：
   - 仅导出**当前项目选定目标语言**的纯净脚本（单脚本 / 当前句柄 `.zip` / 全部句柄 `.zip`）与胜出的真实 `libs`。
   - **严格剥离 `sandboxMock`**，不掺入多语言目录或 `.polyblock.json` 源文件。

---

## 5. 三层作用域模块解析（`moduleResolver.ts`）

- **唯一查找优先级**：`当前句柄脚本 (handle)` > `项目私有/锁定包 (project)` > `全局扩展包 (global)`。
- **同层级冲突阻断**：同一作用域层级内若有两个已启用包声明同一 `moduleName`，触发静态 Error 阻断运行与导出。
- **交付属性与优先级正交**：`libs[]`（真实脚本库，沙箱与导出共用）与 `sandboxMock`（仅沙箱挂载，导出严格剥离）不参与优先级竞争；高优先级 `sandboxMock` 可干净抑制低优先级同名 `libs[]`。
