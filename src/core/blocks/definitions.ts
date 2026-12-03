import * as Blockly from 'blockly';
import '@blockly/block-plus-minus';
import * as zhHans from 'blockly/msg/zh-hans';
import { extensionRegistry } from '../extensions/registry';
import { registerChannelIdField } from './channelField';
import { LOCAL_VAR_FIELD_TYPE, registerScopedFields } from './scopedFields';
import {
  getActiveHandleScriptId,
  getActiveHandleScripts,
  getActiveHandleSharedFunctions,
  getSiblingScriptDropdownOptions,
} from './workspaceContextBridge';

export const SCRIPT_NAME_FIELD_TYPE = 'field_script_name';

/** Single source of truth for loop block types recognized by `controls_flow_statements` (break/continue). */
export const POLY_LOOP_BLOCK_TYPES = new Set<string>([
  'poly_repeat_times',
  'poly_for_range',
  'controls_repeat',
  'controls_repeat_ext',
  'controls_forEach',
  'controls_for',
  'controls_whileUntil',
]);

let blocksRegistered = false;

/** Dynamic dropdown for sibling scripts inside the active handle (preserves serialized names cleanly). */
export class ScriptNameFieldDropdown extends Blockly.FieldDropdown {
  private pendingValue: string | null = null;

  static override fromJson(): ScriptNameFieldDropdown {
    return new ScriptNameFieldDropdown();
  }

  constructor() {
    super(function (this: Blockly.FieldDropdown) {
      const self = this as ScriptNameFieldDropdown;
      return getSiblingScriptDropdownOptions(
        self.pendingValue ?? self.getValue() ?? undefined,
        self.getSourceBlock()?.workspace ?? null,
      );
    });
  }

  override setSourceBlock(block: Blockly.Block): void {
    super.setSourceBlock(block);
    this.refreshFromWorkspace();
  }

  refreshFromWorkspace(): void {
    const opts = this.getOptions(false);
    const cur = this.getValue();
    const firstOpt = opts[0];
    if (
      !cur &&
      Array.isArray(firstOpt) &&
      typeof firstOpt[1] === 'string' &&
      firstOpt[1]
    ) {
      this.doValueUpdate_(firstOpt[1]);
    } else if (typeof cur === 'string') {
      this.doValueUpdate_(cur);
    }
    this.forceRerender();
  }

  protected override doClassValidation_(newValue?: string): string | null {
    const cleaned = String(newValue ?? '').trim();
    if (cleaned) {
      this.pendingValue = cleaned;
      this.getOptions(false);
    }
    const res = super.doClassValidation_(cleaned || undefined);
    this.pendingValue = null;
    return res;
  }
}

/**
 * Registers ONLY Layer 0 pure-language core blocks (zero hardware / zero timer / zero button hardcoding),
 * then delegates all runtime capabilities & peripheral packs to the unified declarative ExtensionRegistry.
 */
export function registerPolyBlocks(): void {
  if (blocksRegistered) return;

  // Apply Chinese simplified localization for built-in Blockly blocks
  Blockly.setLocale(zhHans as unknown as Record<string, string>);

  // Register custom PolyBlock field types into official `Blockly.fieldRegistry`
  registerChannelIdField();
  registerScopedFields();
  if (Blockly.registry.hasItem(Blockly.registry.Type.FIELD, SCRIPT_NAME_FIELD_TYPE)) {
    Blockly.fieldRegistry.unregister(SCRIPT_NAME_FIELD_TYPE);
  }
  Blockly.fieldRegistry.register(
    SCRIPT_NAME_FIELD_TYPE,
    ScriptNameFieldDropdown as unknown as Blockly.fieldRegistry.RegistrableField,
  );

  const coreBlockDefs = [
    // --- Layer 0 通用程序入口 ---
    {
      type: 'poly_on_start',
      message0: '当程序启动',
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'BODY' }],
      style: 'event_blocks',
      tooltip:
        '程序主入口（on_start）。在事件驱动模式下运行于独立协程中，允许使用死循环与 sleep_ms 非阻塞等待，不影响事件回调响应。',
    },

    // --- 打印 (Print) ---
    {
      type: 'poly_print',
      message0: '打印 %1',
      args0: [{ type: 'input_value', name: 'VALUE' }],
      previousStatement: null,
      nextStatement: null,
      style: 'print_blocks',
      tooltip: '向标准输出打印文本或表达式的值（纯语言 print，不依赖 logger 扩展包）。',
    },
    {
      type: 'poly_print_kv',
      message0: '打印标签 %1 值 %2',
      args0: [
        { type: 'field_input', name: 'LABEL', text: 'result' },
        { type: 'input_value', name: 'VALUE' },
      ],
      previousStatement: null,
      nextStatement: null,
      style: 'print_blocks',
      tooltip: '以 "标签 = 值" 格式快速打印调试信息。',
    },

    // --- 控制 (Control) ---
    {
      type: 'poly_repeat_times',
      message0: '重复执行 %1 次',
      args0: [{ type: 'input_value', name: 'TIMES', check: 'Number' }],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      previousStatement: null,
      nextStatement: null,
      style: 'control_blocks',
      tooltip: '将内部积木按指定次数循环执行。',
    },
    {
      type: 'poly_for_range',
      message0: '计次循环 %1 从 %2 到 %3 步长 %4',
      args0: [
        { type: 'field_variable', name: 'VAR', variable: 'i' },
        { type: 'input_value', name: 'FROM', check: 'Number' },
        { type: 'input_value', name: 'TO', check: 'Number' },
        { type: 'input_value', name: 'BY', check: 'Number' },
      ],
      message1: '%1',
      args1: [{ type: 'input_statement', name: 'DO' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'control_blocks',
      tooltip: '使用循环变量按起止值与步长（包含结束值）迭代执行。',
    },
    {
      type: 'poly_wait_ms',
      message0: '等待 %1 毫秒',
      args0: [{ type: 'input_value', name: 'MS', check: 'Number' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'control_blocks',
      tooltip:
        '非阻塞协程延时指定毫秒数（导出为 sleep_ms(ms) 或 await sleep_ms(ms)）。仅可在主程序 / on_start 协程中使用，禁止在同步事件回调内阻塞等待。',
    },
    {
      type: 'poly_comment',
      message0: '注释 %1',
      args0: [{ type: 'field_input', name: 'TEXT', text: '记录逻辑说明' }],
      previousStatement: null,
      nextStatement: null,
      style: 'control_blocks',
      tooltip: '在生成的目标脚本代码中保留对应注释行。',
    },

    // --- 局部变量 (Local Scoped Variable) ---
    {
      type: 'poly_local_set',
      message0: '局部变量 %1 = %2',
      args0: [
        { type: LOCAL_VAR_FIELD_TYPE, name: 'NAME', text: 'tmp' },
        { type: 'input_value', name: 'VALUE' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'variable_local_blocks',
      tooltip:
        '声明或赋值仅在当前回调/函数体内有效的局部变量（下拉可选同作用域已有局部变量或新建，自动提升声明，不污染文件或句柄全局变量）。',
    },
    {
      type: 'poly_local_get',
      message0: '局部 %1',
      args0: [{ type: LOCAL_VAR_FIELD_TYPE, name: 'NAME', text: 'tmp' }],
      output: null,
      style: 'variable_local_blocks',
      tooltip: '读取当前回调或函数内定义的局部变量（下拉自动列出当前作用域内已有局部变量）。',
    },

    // --- 文本辅助 ---
    {
      type: 'poly_to_string',
      message0: '转为文本 %1',
      args0: [{ type: 'input_value', name: 'VALUE' }],
      output: 'String',
      style: 'text_blocks',
      tooltip: '将数字、布尔或变量安全转换为字符串，方便拼接。',
    },
    {
      type: 'poly_str_replace',
      message0: '文本 %1 替换 %2 为 %3',
      args0: [
        { type: 'input_value', name: 'SRC', check: 'String' },
        { type: 'input_value', name: 'OLD', check: 'String' },
        { type: 'input_value', name: 'NEW', check: 'String' },
      ],
      inputsInline: true,
      output: 'String',
      style: 'text_blocks',
      tooltip: '将源文本中的指定子串替换为新内容。',
    },

    // --- 列表核心原语（纯值槽、零隐藏辅助函数注入，支持跨文件/单文件/局部变量与表达式） ---
    {
      type: 'poly_list_append',
      message0: '列表 %1 末尾追加 %2',
      args0: [
        { type: 'input_value', name: 'LIST' },
        { type: 'input_value', name: 'ITEM' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'list_blocks',
      tooltip: '向指定列表（可拖入任意作用域变量或列表表达式）末尾追加一个元素。',
    },
    {
      type: 'poly_list_get',
      message0: '列表 %1 取第 %2 项',
      args0: [
        { type: 'input_value', name: 'LIST' },
        { type: 'input_value', name: 'INDEX', check: 'Number' },
      ],
      inputsInline: true,
      output: null,
      style: 'list_blocks',
      tooltip: '读取列表第 N 项（从 1 开始计数，自动适配各目标语言的索引基数）。',
    },
    {
      type: 'poly_list_set',
      message0: '列表 %1 设置第 %2 项 = %3',
      args0: [
        { type: 'input_value', name: 'LIST' },
        { type: 'input_value', name: 'INDEX', check: 'Number' },
        { type: 'input_value', name: 'VALUE' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'list_blocks',
      tooltip: '修改列表第 N 项的值（从 1 开始计数）。',
    },
    {
      type: 'poly_list_remove',
      message0: '列表 %1 移除第 %2 项',
      args0: [
        { type: 'input_value', name: 'LIST' },
        { type: 'input_value', name: 'INDEX', check: 'Number' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'list_blocks',
      tooltip: '移除列表第 N 项（从 1 开始计数，自动生成目标语言原生删除语句）。',
    },

    // --- 字典核心原语（纯值槽、零外部依赖，支持跨文件/单文件/局部变量与嵌套字典） ---
    {
      type: 'poly_dict_new',
      message0: '空字典 { }',
      output: null,
      style: 'dict_blocks',
      tooltip: '创建一个空的键值字典（映射为各目标语言原生键值表/字典对象），可用于变量赋值或嵌套子字典。',
    },
    {
      type: 'poly_dict_set',
      message0: '字典 %1 设置键 %2 = %3',
      args0: [
        { type: 'input_value', name: 'DICT' },
        { type: 'input_value', name: 'KEY', check: 'String' },
        { type: 'input_value', name: 'VAL' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'dict_blocks',
      tooltip: '向指定字典（可拖入任意作用域变量或嵌套取键表达式）写入指定键名与值。',
    },
    {
      type: 'poly_dict_get',
      message0: '字典 %1 取键 %2',
      args0: [
        { type: 'input_value', name: 'DICT' },
        { type: 'input_value', name: 'KEY', check: 'String' },
      ],
      inputsInline: true,
      output: null,
      style: 'dict_blocks',
      tooltip: '从指定字典读取键对应的值（不存在返回空值 nil / None / null，支持多层嵌套读取）。',
    },
    {
      type: 'poly_dict_has',
      message0: '字典 %1 包含键 %2 ?',
      args0: [
        { type: 'input_value', name: 'DICT' },
        { type: 'input_value', name: 'KEY', check: 'String' },
      ],
      inputsInline: true,
      output: 'Boolean',
      style: 'dict_blocks',
      tooltip: '判断指定字典中是否存在该键名。',
    },
    {
      type: 'poly_dict_delete',
      message0: '字典 %1 删除键 %2',
      args0: [
        { type: 'input_value', name: 'DICT' },
        { type: 'input_value', name: 'KEY', check: 'String' },
      ],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'dict_blocks',
      tooltip: '从指定字典删除该键名（键不存在时静默跳过，自动生成目标语言原生删除语句）。',
    },
    {
      type: 'poly_require_script',
      message0: '加载脚本 %1',
      args0: [{ type: SCRIPT_NAME_FIELD_TYPE, name: 'SCRIPT' }],
      inputsInline: true,
      previousStatement: null,
      nextStatement: null,
      style: 'event_stmt_blocks',
      tooltip:
        '显式加载同句柄内的其他伴随脚本（按当前目标语言自动生成模块导入语句）。可放在「当程序启动」或条件分支内实现按需加载。',
    },
  ];

  Blockly.defineBlocksWithJsonArray(coreBlockDefs);

  // Cross-file shared function call blocks (statement & return-value variants).
  // Unlike Blockly's built-in `procedures_call*`, these NEVER auto-spawn ghost `procedures_def*`
  // blocks in the calling script and explicitly record `{ scriptName, fnName, params }`.
  interface SharedFnCallBlock extends Blockly.Block {
    sharedFnMeta_?: { scriptName: string; fnName: string; params: string[] };
    rebuildSharedCallShape_?: () => void;
  }

  const registerSharedFnCallBlock = (blockType: string, hasReturn: boolean) => {
    Blockly.Blocks[blockType] = {
      init(this: SharedFnCallBlock) {
        this.sharedFnMeta_ = {
          scriptName: 'utils',
          fnName: 'my_func',
          params: [],
        };
        this.setInputsInline(true);
        this.setStyle('procedure_blocks');
        if (hasReturn) {
          this.setOutput(true, null);
        } else {
          this.setPreviousStatement(true, null);
          this.setNextStatement(true, null);
        }
        this.rebuildSharedCallShape_ = () => {
          const meta = this.sharedFnMeta_ ?? {
            scriptName: 'utils',
            fnName: 'my_func',
            params: [],
          };
          const existingNames = this.inputList.map((inp) => inp.name);
          for (const name of existingNames) {
            if (name === 'HEADER') {
              this.removeInput(name, true);
            }
          }
          // Keep/update header at top (Style A1: all cross-file functions live uniformly in `shared`)
          const header = this.appendDummyInput('HEADER');
          header.appendField(`shared.${meta.fnName}`);

          // Remove stale ARG inputs beyond params.length
          for (const inp of [...this.inputList]) {
            if (inp.name.startsWith('ARG')) {
              const idx = Number(inp.name.slice(3));
              if (!Number.isInteger(idx) || idx < 0 || idx >= meta.params.length) {
                this.removeInput(inp.name, true);
              }
            }
          }

          meta.params.forEach((pName, idx) => {
            const argInputName = `ARG${idx}`;
            let inp = this.getInput(argInputName);
            if (!inp) {
              inp = this.appendValueInput(argInputName);
              inp.appendField(`${pName}:`);
            } else if (inp.fieldRow[0]) {
              inp.fieldRow[0].setValue(`${pName}:`);
            }
            this.moveInputBefore(argInputName, null);
          });

          if (meta.params.length > 0) {
            this.moveInputBefore('HEADER', 'ARG0');
          }

          this.setTooltip(
            `调用同句柄跨文件公共函数 shared.${meta.fnName}(${meta.params.join(', ')})（定义于 ${meta.scriptName}，自动归集至只读 shared 模块并在顶部自动引入）。`,
          );
        };
        this.rebuildSharedCallShape_();
      },
      saveExtraState(this: SharedFnCallBlock) {
        return {
          scriptName: this.sharedFnMeta_?.scriptName ?? 'utils',
          fnName: this.sharedFnMeta_?.fnName ?? 'my_func',
          params: [...(this.sharedFnMeta_?.params ?? [])],
        };
      },
      loadExtraState(
        this: SharedFnCallBlock,
        state: { scriptName?: string; fnName?: string; params?: string[] },
      ) {
        this.sharedFnMeta_ = {
          scriptName: String(state?.scriptName ?? 'utils').trim() || 'utils',
          fnName: String(state?.fnName ?? 'my_func').trim() || 'my_func',
          params: Array.isArray(state?.params)
            ? state.params.map((p) => String(p))
            : [],
        };
        this.rebuildSharedCallShape_?.();
      },
    };
  };

  registerSharedFnCallBlock('poly_call_shared_noreturn', false);
  registerSharedFnCallBlock('poly_call_shared_return', true);

  // Built-in Blockly blocks inherit our palette directly via `themes.ts` (`loop_blocks`, `math_blocks`,
  // `logic_blocks`, `text_blocks`, `list_blocks`, `variable_blocks`, `procedure_blocks`).
  // Only `controls_if` defaults to `logic_blocks` in Zelos while living under our `控制` category.
  const controlsIfDef = Blockly.Blocks['controls_if'];
  if (controlsIfDef && typeof controlsIfDef.init === 'function') {
    const origIfInit = controlsIfDef.init;
    controlsIfDef.init = function patchedControlsIfInit(this: Blockly.Block) {
      origIfInit.call(this);
      this.setStyle('control_blocks');
    };
  }

  // Override official `controls_flow_in_loop_check` extension via `Blockly.Extensions` so
  // `controls_flow_statements` (break/continue) recognizes our custom `poly_repeat_times` / `poly_for_range`
  // loops and emits statement prefixes cleanly for SourceMap & breakpoints.
  const FLOW_LOOP_EXTENSION_ID = 'controls_flow_in_loop_check';
  if (Blockly.Extensions.isRegistered(FLOW_LOOP_EXTENSION_ID)) {
    Blockly.Extensions.unregister(FLOW_LOOP_EXTENSION_ID);
  }
  Blockly.Extensions.register(
    FLOW_LOOP_EXTENSION_ID,
    function (
      this: Blockly.Block & { getSurroundLoop?: () => Blockly.Block | null },
    ) {
      this.suppressPrefixSuffix = false;
      this.getSurroundLoop = function (this: Blockly.Block) {
        let cur: Blockly.Block | null = this;
        do {
          if (POLY_LOOP_BLOCK_TYPES.has(cur.type)) return cur;
          cur = cur.getSurroundParent();
        } while (cur);
        return null;
      };
      this.setOnChange((e: Blockly.Events.Abstract) => {
        const ws = this.workspace;
        if (
          !ws ||
          (ws as { isDragging?: () => boolean }).isDragging?.() ||
          (e.type !== Blockly.Events.BLOCK_MOVE &&
            e.type !== Blockly.Events.BLOCK_CREATE &&
            e.type !== Blockly.Events.FINISHED_LOADING)
        ) {
          return;
        }
        const inLoop = Boolean(this.getSurroundLoop?.());
        this.setWarningText(
          inLoop ? null : Blockly.Msg['CONTROLS_FLOW_STATEMENTS_WARNING'],
        );
        if (!this.isInFlyout) {
          const prevRecordUndo = Blockly.Events.getRecordUndo();
          Blockly.Events.setRecordUndo(false);
          try {
            this.setDisabledReason(!inLoop, 'CONTROL_FLOW_NOT_IN_LOOP');
          } finally {
            Blockly.Events.setRecordUndo(prevRecordUndo);
          }
        }
      });
    },
  );

  // Work around upstream `@blockly/block-plus-minus@13.5.0` calling the removed Blockly v11
  // `workspace.deleteVariableById(id)` inside `procedure_def_mutator.finishEditing_` when editing
  // procedure parameter names (which otherwise throws TypeError, leaves orphaned vars, and breaks
  // Blockly ephemeral focus). Registered through official `Blockly.Extensions` (runs after mutator).
  type PlusMinusParamField = Blockly.FieldTextInput & {
    varIdsToDelete_?: string[];
    preEditVarModel_?: Blockly.IVariableModel<Blockly.IVariableState> | null;
  };
  type PlusMinusProcBlock = Blockly.Block & {
    argData_?: Array<{
      argId: string;
      model: Blockly.IVariableModel<Blockly.IVariableState>;
    }>;
    finishEditing_?: (this: PlusMinusParamField, finalVal: string) => void;
  };
  if (Blockly.Extensions.isRegistered('procedure_rename')) {
    Blockly.Extensions.unregister('procedure_rename');
  }
  Blockly.Extensions.register(
    'procedure_rename',
    function (this: PlusMinusProcBlock) {
      this.getField('NAME')?.setValidator(Blockly.Procedures.rename);
      if (typeof this.finishEditing_ === 'function') {
        this.finishEditing_ = function finishEditingV13Compat(
          this: PlusMinusParamField,
        ) {
          const blk = this.getSourceBlock() as PlusMinusProcBlock | null;
          const ws = blk?.workspace;
          const keepId = blk?.argData_
            ?.find((d) => d.argId === this.name)
            ?.model?.getId();
          if (ws && Array.isArray(this.varIdsToDelete_)) {
            const varMap = ws.getVariableMap();
            for (const id of this.varIdsToDelete_) {
              if (id && id !== keepId) {
                const model = varMap.getVariableById(id);
                if (model) varMap.deleteVariable(model);
              }
            }
          }
          if (Array.isArray(this.varIdsToDelete_)) {
            this.varIdsToDelete_.length = 0;
          }
          this.preEditVarModel_ = null;
        };
      }
    },
  );

  // Initialize declarative extension packs from the equal-rights global catalog
  extensionRegistry.ensureInitialized();

  blocksRegistered = true;
}

interface SharedFnCallBlockLike extends Blockly.Block {
  sharedFnMeta_?: { scriptName: string; fnName: string; params: string[] };
  rebuildSharedCallShape_?: () => void;
}

/**
 * Reconciles all `poly_call_shared_noreturn` / `poly_call_shared_return` blocks in `workspace`
 * against the handle's authoritative shared-function definitions (from `WeakMap` `handleScripts`
 * + live procedure blocks in `workspace`).
 *
 * - Automatically updates `params` & `scriptName` (preserving connected argument child blocks)
 *   whenever a shared function's parameters are added, renamed, or removed.
 * - Flags a non-destructive block warning if the referenced shared function was deleted, converted
 *   to private, or changed return-value kind.
 * - Returns `true` if any call block's shape or metadata was updated.
 */
export function reconcileSharedCallBlocks(
  workspace: Blockly.Workspace,
): boolean {
  const sharedFns = getActiveHandleSharedFunctions(workspace);
  const handleScripts = getActiveHandleScripts(workspace);
  if (sharedFns === null || handleScripts.length === 0) return false;

  const sharedSet = new Set(sharedFns.map((n) => n.trim()).filter(Boolean));
  const liveMetaByName = new Map<
    string,
    { scriptName: string; params: string[]; hasReturn: boolean }
  >();

  for (const scr of handleScripts) {
    for (const fn of scr.declaredFunctions ?? []) {
      if (sharedSet.has(fn.name) && !liveMetaByName.has(fn.name)) {
        liveMetaByName.set(fn.name, {
          scriptName: scr.name,
          params: [...fn.params],
          hasReturn: fn.hasReturn,
        });
      }
    }
  }

  // Override with freshest live procedure blocks on the current workspace (if any)
  for (const top of workspace.getTopBlocks(false)) {
    if (top.isShadow() || !top.isEnabled()) continue;
    if (
      top.type !== 'procedures_defnoreturn' &&
      top.type !== 'procedures_defreturn'
    ) {
      continue;
    }
    const fnName = String(top.getFieldValue('NAME') ?? '').trim();
    if (!fnName || !sharedSet.has(fnName)) continue;
    const proc = top as Blockly.Block & {
      getProcedureDef?: () => [string, string[], boolean];
    };
    const def = proc.getProcedureDef?.();
    const params = Array.isArray(def?.[1]) ? def[1].map(String) : [];
    const existing = liveMetaByName.get(fnName);
    const currentScriptId = getActiveHandleScriptId(workspace);
    const currentScriptName =
      handleScripts.find((s) => s.id === currentScriptId)?.name ??
      existing?.scriptName ??
      'shared';
    liveMetaByName.set(fnName, {
      scriptName: existing?.scriptName ?? currentScriptName,
      params,
      hasReturn: top.type === 'procedures_defreturn',
    });
  }

  let changed = false;
  const wasEnabled = Blockly.Events.isEnabled();
  for (const blk of workspace.getAllBlocks(false)) {
    if (blk.isShadow()) continue;
    if (
      blk.type !== 'poly_call_shared_noreturn' &&
      blk.type !== 'poly_call_shared_return'
    ) {
      continue;
    }
    const callBlk = blk as SharedFnCallBlockLike;
    const meta = callBlk.sharedFnMeta_;
    if (!meta?.fnName) continue;

    const live = liveMetaByName.get(meta.fnName);
    if (!live) {
      blk.setWarningText(
        `跨文件公共函数「${meta.fnName}」当前未定义或已转为私有函数，请检查源脚本`,
      );
      continue;
    }

    const expectedReturn = blk.type === 'poly_call_shared_return';
    if (live.hasReturn !== expectedReturn) {
      blk.setWarningText(
        `公共函数「${meta.fnName}」返回值类型已变更为${live.hasReturn ? '带返回值' : '无返回值'}，请重新从函数抽屉拖入调用积木`,
      );
    } else {
      blk.setWarningText(null);
    }

    const sameScript = meta.scriptName === live.scriptName;
    const sameParams =
      meta.params.length === live.params.length &&
      meta.params.every((p, idx) => p === live.params[idx]);
    if (!sameScript || !sameParams) {
      if (wasEnabled) Blockly.Events.disable();
      try {
        callBlk.sharedFnMeta_ = {
          scriptName: live.scriptName,
          fnName: meta.fnName,
          params: [...live.params],
        };
        callBlk.rebuildSharedCallShape_?.();
        changed = true;
      } finally {
        if (wasEnabled) Blockly.Events.enable();
      }
    }
  }
  return changed;
}

/**
 * Renames matching `poly_call_shared_*` call blocks directly on a live workspace
 * when a shared function is renamed in its defining script.
 */
export function renameSharedCallBlocksInWorkspace(
  workspace: Blockly.Workspace,
  oldName: string,
  newName: string,
): boolean {
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || !to || from === to) return false;
  let changed = false;
  const wasEnabled = Blockly.Events.isEnabled();
  for (const blk of workspace.getAllBlocks(false)) {
    if (blk.isShadow()) continue;
    if (
      blk.type !== 'poly_call_shared_noreturn' &&
      blk.type !== 'poly_call_shared_return'
    ) {
      continue;
    }
    const callBlk = blk as SharedFnCallBlockLike;
    if (callBlk.sharedFnMeta_?.fnName !== from) continue;
    if (wasEnabled) Blockly.Events.disable();
    try {
      callBlk.sharedFnMeta_ = {
        ...callBlk.sharedFnMeta_,
        fnName: to,
      };
      callBlk.rebuildSharedCallShape_?.();
      changed = true;
    } finally {
      if (wasEnabled) Blockly.Events.enable();
    }
  }
  return changed;
}
