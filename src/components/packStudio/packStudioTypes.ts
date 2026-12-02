import type { ScriptLanguageId } from '../../types/project';
import { backendRegistry } from '../../core/backends/registry';
import type { SandboxMockMethodSpec } from '../../core/backends/types';
import { formatTemplateModifier } from '../../core/extensions/templateRenderer';
import type {
  ExtensionBlockDef,
  ExtensionHatSpec,
  ExtensionModuleSource,
  HandleChannelPoolConfigSpec,
  PolyExtensionPack,
  ResolvedPackSection,
  SimWidgetKind,
  SimWidgetSpec,
} from '../../core/extensions/types';

export type PackStudioMode = 'create' | 'edit' | 'clone';
export type PackStudioScope = 'global' | 'project';

export interface PackStudioRequest {
  mode: PackStudioMode;
  scope: PackStudioScope;
  projectId?: string;
  sourcePack?: PolyExtensionPack;
  /** When true (e.g. "copy to current project"), preserves the original pack ID & block types for clean project-level shadowing. */
  preserveIdForProjectOverride?: boolean;
}

export const PACK_COLOR_PRESETS = [
  '#0284c7',
  '#0d9488',
  '#10b981',
  '#6366f1',
  '#8b5cf6',
  '#ec4899',
  '#f59e0b',
  '#ef4444',
  '#0ea5e9',
  '#475569',
];

export type EditableArgKind =
  | 'input_value'
  | 'field_input'
  | 'field_number'
  | 'field_dropdown'
  | 'field_checkbox'
  | 'field_channel_id';

export interface SimWidgetKindMeta {
  kind: SimWidgetKind;
  label: string;
  category: 'output' | 'input';
  summary: string;
}

export const SIM_WIDGET_KIND_META: readonly SimWidgetKindMeta[] = [
  { kind: 'led', label: '单色 LED 灯', category: 'output', summary: '开关状态指示灯（布尔 true/false）' },
  { kind: 'tricolor', label: '三色指示灯', category: 'output', summary: '红 / 绿 / 蓝三色离散灯 + 关闭' },
  { kind: 'rgb', label: '全彩 RGB 灯', category: 'output', summary: '任意 #RRGGBB 256 级调色灯' },
  { kind: 'bar', label: '数值进度条', category: 'output', summary: '只读数值进度条（如 PWM / 电量）' },
  { kind: 'screen', label: '微型文本屏 (OLED)', category: 'output', summary: '多行文本屏幕（支持 :append / :clear）' },
  { kind: 'slider', label: '传感器滑块', category: 'input', summary: '可拖动模拟输入值（如温度 / 光照）' },
  { kind: 'toggle', label: '拨动开关', category: 'input', summary: '交互式 ON/OFF 开关（支持触发事件）' },
  { kind: 'button', label: '交互按键', category: 'input', summary: '交互式按钮（支持按下/释放触发事件）' },
] as const;

export const BLOCK_STYLE_PRESETS = [
  { value: '', label: '默认（跟随组件主题色）' },
  { value: 'event_blocks', label: '事件帽块琥珀色 (event_blocks)' },
  { value: 'event_stmt_blocks', label: '事件语句块 (event_stmt_blocks)' },
  { value: 'timer_hat_blocks', label: '定时帽块靛蓝色 (timer_hat_blocks)' },
  { value: 'timer_blocks', label: '定时语句块 (timer_blocks)' },
] as const;

export function deepClonePack(pack: PolyExtensionPack): PolyExtensionPack {
  return JSON.parse(JSON.stringify(pack)) as PolyExtensionPack;
}

/** Strict finalized sanitizer for auto-generated IDs (never use directly in keystroke `onChange`). */
export function sanitizePackId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

/** Strict finalized sanitizer for code identifiers (never use directly in keystroke `onChange`). */
export function sanitizeIdentifier(raw: string, fallback = 'mod'): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
}

/** Non-destructive keystroke filters: allow clearing and typing trailing `-`/`_` smoothly. */
export function filterPackIdInput(raw: string): string {
  return raw.toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 48);
}

export function filterSectionIdInput(raw: string): string {
  return raw.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 32);
}

export function filterIdentInput(raw: string, maxLen = 64): string {
  return raw.replace(/[^A-Za-z0-9_]/g, '').slice(0, maxLen);
}

export function filterArgNameInput(raw: string): string {
  return raw.toUpperCase().replace(/[^A-Z0-9_]/g, '').slice(0, 32);
}

export function filterModuleNameInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_.-]/g, '').slice(0, 64);
}

export function filterSimKeyInput(raw: string): string {
  return raw.replace(/[^A-Za-z0-9_:.-]/g, '').slice(0, 48);
}

/** Builds canonical top-level `imports` lines for `moduleName` across all registered language plugins. */
export function buildDefaultImportsForModule(
  moduleName: string,
): Record<ScriptLanguageId, string[]> {
  const cleanMod = moduleName.trim() || 'custom_mod';
  const imports: Record<ScriptLanguageId, string[]> = {};
  for (const d of backendRegistry.listDialects()) {
    if (d.libBinding) {
      imports[d.id] = [d.libBinding.formatImport(cleanMod)];
    }
  }
  return imports;
}

/** Resolves the most likely moduleName for one-click import generation (mock > entry lib > sanitized pack ID). */
export function resolvePreferredModuleName(pack: PolyExtensionPack): string {
  if (pack.sandboxMock?.moduleName?.trim()) {
    return pack.sandboxMock.moduleName.trim();
  }
  const entryLib =
    pack.libs?.find((l) => l.role !== 'helper' && l.moduleName.trim()) ??
    pack.libs?.find((l) => l.moduleName.trim());
  if (entryLib) return entryLib.moduleName.trim();
  return sanitizeIdentifier(pack.id.replace(/-/g, '_'), 'my_device');
}

/**
 * Updates `pack.id` cleanly while allowing keystroke-by-keystroke typing (including clearing the input
 * or typing trailing hyphens/underscores). When `syncDefaultPlaceholders` is true (create mode),
 * untouched auto-generated `imports` and default starter block follow the new module name smoothly
 * without ever overwriting manual edits or cloned/existing pack module bindings.
 */
export function renamePackIdWithSmartSyncResult(
  prev: PolyExtensionPack,
  nextRawId: string,
  syncDefaultPlaceholders: boolean,
  trackedPlaceholderMod?: string,
): { pack: PolyExtensionPack; nextPlaceholderMod: string } {
  const nextId = filterPackIdInput(nextRawId);
  const oldMod =
    trackedPlaceholderMod ??
    sanitizeIdentifier(prev.id.replace(/-/g, '_'), 'my_device');

  if (!syncDefaultPlaceholders || nextId === prev.id) {
    return { pack: { ...prev, id: nextId }, nextPlaceholderMod: oldMod };
  }

  const candidateClean = nextId.replace(/^-+|-+$/g, '').replace(/-/g, '_');
  const nextMod = candidateClean
    ? sanitizeIdentifier(candidateClean, '')
    : '';
  // When user temporarily cleared input to "" or only typed "-", keep old placeholder intact until valid chars arrive
  if (!nextMod || oldMod === nextMod) {
    return { pack: { ...prev, id: nextId }, nextPlaceholderMod: oldMod };
  }

  const dialects = backendRegistry.listDialects();
  let nextImports = prev.imports;
  if (prev.imports) {
    const updatedImports: Partial<Record<ScriptLanguageId, string[]>> = {
      ...prev.imports,
    };
    let importsChanged = false;
    for (const d of dialects) {
      if (!d.libBinding) continue;
      const curLines = updatedImports[d.id];
      const expectedOld = d.libBinding.formatImport(oldMod);
      if (
        Array.isArray(curLines) &&
        curLines.length === 1 &&
        curLines[0].trim() === expectedOld.trim()
      ) {
        updatedImports[d.id] = [d.libBinding.formatImport(nextMod)];
        importsChanged = true;
      }
    }
    if (importsChanged) {
      nextImports = updatedImports;
    }
  }

  const expectedOldBlockType = `ext_${oldMod}_action`;
  const nextSections = prev.sections.map((sec) => ({
    ...sec,
    blocks: sec.blocks.map((blk) => {
      if (blk.type !== expectedOldBlockType || blk.kind === 'hat') return blk;
      const nextCode = blk.code ? { ...blk.code } : undefined;
      if (nextCode) {
        for (const d of dialects) {
          const curEntry = nextCode[d.id];
          if (!curEntry?.template) continue;
          const expectedOldTpl = d.libBinding
            ? d.libBinding.formatCall(oldMod, 'action', ['{{VALUE}}'])
            : `${oldMod}.action({{VALUE}})`;
          if (curEntry.template.trim() === expectedOldTpl.trim()) {
            const nextTpl = d.libBinding
              ? d.libBinding.formatCall(nextMod, 'action', ['{{VALUE}}'])
              : `${nextMod}.action({{VALUE}})`;
            nextCode[d.id] = { ...curEntry, template: nextTpl };
          }
        }
      }
      return {
        ...blk,
        type: `ext_${nextMod}_action`,
        tooltip:
          blk.tooltip === `调用 ${oldMod}.action(value)`
            ? `调用 ${nextMod}.action(value)`
            : blk.tooltip,
        keywords:
          blk.keywords === `自定义 动作 ${oldMod} action`
            ? `自定义 动作 ${nextMod} action`
            : blk.keywords,
        ...(nextCode ? { code: nextCode } : {}),
      };
    }),
  }));

  return {
    pack: {
      ...prev,
      id: nextId,
      ...(nextImports ? { imports: nextImports } : {}),
      sections: nextSections,
    },
    nextPlaceholderMod: nextMod,
  };
}

export function renamePackIdWithSmartSync(
  prev: PolyExtensionPack,
  nextRawId: string,
  syncDefaultPlaceholders: boolean,
  trackedPlaceholderMod?: string,
): PolyExtensionPack {
  return renamePackIdWithSmartSyncResult(
    prev,
    nextRawId,
    syncDefaultPlaceholders,
    trackedPlaceholderMod,
  ).pack;
}

export function createBlankPackDraft(
  existingIds: Set<string>,
): PolyExtensionPack {
  let baseId = 'my-custom-pack';
  let seq = 2;
  while (existingIds.has(baseId)) {
    baseId = `my-custom-pack-${seq}`;
    seq += 1;
  }
  const modName = sanitizeIdentifier(baseId.replace(/-/g, '_'), 'my_device');
  const dialects = backendRegistry.listDialects();
  const imports: Record<ScriptLanguageId, string[]> = {};
  const code: NonNullable<ExtensionBlockDef['code']> = {};
  for (const d of dialects) {
    if (d.libBinding) {
      imports[d.id] = [d.libBinding.formatImport(modName)];
      code[d.id] = {
        template: d.libBinding.formatCall(modName, 'action', ['{{VALUE}}']),
      };
    } else {
      code[d.id] = {
        template: `${modName}.action({{VALUE}})`,
      };
    }
  }

  return {
    $schema: './schemas/polyext.schema.json',
    format: 'polyblock-extension',
    version: 1,
    id: baseId,
    name: '自定义扩展包',
    packVersion: '1.0.0',
    iconLabel: '扩展',
    color: '#0284c7',
    description: '通过可视化扩展包工作台创建的自定义业务/外设扩展包。',
    tags: ['自定义'],
    ...(Object.keys(imports).length > 0 ? { imports } : {}),
    sections: [
      {
        id: 'main',
        label: '自定义',
        visible: true,
        categoryTarget: 'own',
        toolboxOrder: 130,
        color: '#0284c7',
        blocks: [
          {
            type: `ext_${modName}_action`,
            kind: 'statement',
            message0: '执行动作 参数 %1',
            args0: [{ type: 'input_value', name: 'VALUE' }],
            inputsInline: true,
            shadows: {
              VALUE: { type: 'math_number', value: 1 },
            },
            tooltip: `调用 ${modName}.action(value)`,
            keywords: `自定义 动作 ${modName} action`,
            code,
          },
        ],
      },
    ],
  };
}

/**
 * Clones an existing pack either as a fresh independent ID (renaming block types to prevent
 * global collisions) OR preserving the original ID for project-local override.
 */
export function clonePackForStudio(
  source: PolyExtensionPack,
  existingIds: Set<string>,
  preserveIdForProjectOverride = false,
): PolyExtensionPack {
  const cloned = deepClonePack(source);
  if (preserveIdForProjectOverride) {
    return cloned;
  }

  const base = sanitizePackId(`${source.id}-custom`) || 'custom-pack';
  let nextId = base;
  let seq = 2;
  while (existingIds.has(nextId)) {
    nextId = `${base.slice(0, 42)}-${seq}`;
    seq += 1;
  }
  const typePrefix = `ext_${nextId.replace(/-/g, '_')}_`;
  const oldPrefix = `ext_${source.id.replace(/-/g, '_')}_`;

  cloned.id = nextId;
  cloned.name = `${source.name} (定制)`;
  cloned.sections = cloned.sections.map((sec) => ({
    ...sec,
    blocks: sec.blocks.map((blk, idx) => {
      let nextType = blk.type;
      if (nextType.startsWith(oldPrefix)) {
        nextType = `${typePrefix}${nextType.slice(oldPrefix.length)}`;
      } else {
        nextType = `${typePrefix}${sanitizeIdentifier(blk.type, `blk_${idx + 1}`)}`;
      }
      return {
        ...blk,
        type: nextType,
      };
    }),
  }));

  return cloned;
}

export function createDefaultChannelPool(
  sectionLabel = '通道',
): HandleChannelPoolConfigSpec {
  const cleanLabel = sectionLabel.trim() || '通道';
  return {
    kind: 'channel-pool',
    label: cleanLabel.endsWith('通道') ? cleanLabel : `${cleanLabel}通道`,
    prefix: 'CH',
    min: 1,
    max: 16,
    defaultCount: 4,
    presets: [2, 4, 8, 16],
    hint: '每个句柄独立持有自己的编号通道池与中文别名，彼此互不干扰。',
  };
}

export function createDefaultSimWidget(
  kind: SimWidgetKind,
  existingKeys: Set<string>,
): SimWidgetSpec {
  const baseKeys: Record<SimWidgetKind, string> = {
    led: 'led',
    tricolor: 'tricolor',
    rgb: 'rgb',
    bar: 'level',
    screen: 'oled',
    slider: 'sensor',
    toggle: 'sw',
    button: 'btn',
  };
  const baseKey = baseKeys[kind];
  let key = baseKey;
  let seq = 2;
  while (existingKeys.has(key)) {
    key = `${baseKey}${seq}`;
    seq += 1;
  }

  switch (kind) {
    case 'led':
      return {
        kind: 'led',
        key,
        label: '状态 LED',
        color: '#22c55e',
        default: false,
      };
    case 'tricolor':
      return {
        kind: 'tricolor',
        key,
        label: '三色指示灯',
        default: '#1e293b',
      };
    case 'rgb':
      return {
        kind: 'rgb',
        key,
        label: '全彩 RGB 灯',
        default: '#1e293b',
      };
    case 'bar':
      return {
        kind: 'bar',
        key,
        label: '输出进度条',
        min: 0,
        max: 100,
        unit: '%',
        color: '#0ea5e9',
        default: 0,
      };
    case 'screen':
      return {
        kind: 'screen',
        key,
        label: '虚拟 OLED 屏',
        maxLines: 4,
        default: ['等待脚本输出...'],
      };
    case 'slider':
      return {
        kind: 'slider',
        key,
        label: '模拟传感器',
        min: 0,
        max: 100,
        step: 1,
        unit: '',
        default: 25,
      };
    case 'toggle':
      return {
        kind: 'toggle',
        key,
        label: '拨动开关',
        color: '#10b981',
        default: false,
      };
    case 'button':
      return {
        kind: 'button',
        key,
        label: '按键',
        default: false,
        activeLabel: '按下中',
        idleLabel: '释放',
      };
  }
}

export function convertSimWidgetKind(
  prev: SimWidgetSpec,
  nextKind: SimWidgetKind,
): SimWidgetSpec {
  if (prev.kind === nextKind) return prev;
  const fresh = createDefaultSimWidget(nextKind, new Set());
  const keepEmit =
    (nextKind === 'button' || nextKind === 'toggle') && prev.emitEvent
      ? { emitEvent: prev.emitEvent }
      : {};
  return {
    ...fresh,
    key: prev.key,
    label: prev.label,
    ...(prev.hint ? { hint: prev.hint } : {}),
    ...keepEmit,
  };
}

/**
 * Renames a simWidget key keystroke-safely (supporting select-all -> Backspace -> retype via `trackedOldKey`)
 * and propagates the rename across ALL blocks' `simWidgetKeys` AND sibling widgets' `emitEvent` `$state:<key>` refs.
 */
export function renameSimWidgetKeyInPack(
  pack: PolyExtensionPack,
  widgetIdx: number,
  rawNextKey: string,
  trackedOldKey?: string,
): PolyExtensionPack {
  const widgets = pack.simWidgets ?? [];
  const target = widgets[widgetIdx];
  if (!target) return pack;
  const curKey = target.key;
  const nextKey = filterSimKeyInput(rawNextKey);
  if (nextKey === curKey) return pack;

  const sourceOldKey = curKey || trackedOldKey || '';
  const shouldPropagate =
    sourceOldKey.length > 0 && nextKey.length > 0 && sourceOldKey !== nextKey;

  const nextWidgets = widgets.map((w, i) => {
    const base = i === widgetIdx ? { ...w, key: nextKey } : w;
    if (
      shouldPropagate &&
      base.emitEvent?.args?.some((a) => a === `$state:${sourceOldKey}`)
    ) {
      return {
        ...base,
        emitEvent: {
          ...base.emitEvent,
          args: base.emitEvent.args.map((a) =>
            a === `$state:${sourceOldKey}` ? `$state:${nextKey}` : a,
          ),
        },
      };
    }
    return base;
  });
  const nextSections = shouldPropagate
    ? pack.sections.map((sec) => ({
        ...sec,
        blocks: sec.blocks.map((blk) => {
          if (!blk.simWidgetKeys || !blk.simWidgetKeys.includes(sourceOldKey)) {
            return blk;
          }
          const replaced = Array.from(
            new Set(
              blk.simWidgetKeys.map((k) => (k === sourceOldKey ? nextKey : k)),
            ),
          );
          return { ...blk, simWidgetKeys: replaced };
        }),
      }))
    : pack.sections;

  return {
    ...pack,
    simWidgets: nextWidgets,
    sections: nextSections,
  };
}

/** Deletes a simWidget and automatically prunes its key from every block's `simWidgetKeys`. */
export function removeSimWidgetInPack(
  pack: PolyExtensionPack,
  widgetIdx: number,
): PolyExtensionPack {
  const widgets = pack.simWidgets ?? [];
  const target = widgets[widgetIdx];
  if (!target) return pack;
  const removedKey = target.key;
  const nextWidgets = widgets.filter((_, i) => i !== widgetIdx);
  const nextSections = pack.sections.map((sec) => ({
    ...sec,
    blocks: sec.blocks.map((blk) => {
      if (!blk.simWidgetKeys || !blk.simWidgetKeys.includes(removedKey)) {
        return blk;
      }
      const filtered = blk.simWidgetKeys.filter((k) => k !== removedKey);
      return {
        ...blk,
        simWidgetKeys: filtered.length > 0 ? filtered : undefined,
      };
    }),
  }));

  return {
    ...pack,
    simWidgets: nextWidgets.length > 0 ? nextWidgets : undefined,
    sections: nextSections,
  };
}

function buildDefaultCodeTemplatesForBlock(
  primaryMod: string,
  fnName: string,
  argNames: string[],
  kind: 'statement' | 'value',
): NonNullable<ExtensionBlockDef['code']> {
  const dialects = backendRegistry.listDialects();
  const placeholders = argNames.map((n) => `{{${n}}}`);
  const code: NonNullable<ExtensionBlockDef['code']> = {};
  for (const d of dialects) {
    if (d.libBinding) {
      const call = d.libBinding.formatCall(primaryMod, fnName, placeholders);
      code[d.id] = {
        template: kind === 'value' ? call.replace(/;$/, '') : call,
      };
    } else {
      code[d.id] = {
        template: `${primaryMod}.${fnName}(${placeholders.join(', ')})`,
      };
    }
  }
  return code;
}

export function buildDefaultHatConditions(
  block: ExtensionBlockDef,
): Partial<Record<ScriptLanguageId, string>> {
  const dialects = backendRegistry.listDialects();
  const params = block.hat?.params ?? [];
  const args = block.args0 ?? [];
  const out: Partial<Record<ScriptLanguageId, string>> = {};

  for (const d of dialects) {
    const eqOp = d.packStudioHints?.eqOp ?? '==';
    const andOp = d.packStudioHints?.andOp ?? 'and';
    const parts: string[] = [];

    args.forEach((arg, idx) => {
      const argName = typeof arg.name === 'string' ? arg.name : '';
      const argType = typeof arg.type === 'string' ? arg.type : '';
      if (!argName) return;
      const paramName = params[idx] || params[0];
      if (!paramName) return;

      if (argType === 'field_channel_id' || argType === 'field_number') {
        parts.push(`${paramName} ${eqOp} {{${argName}:int}}`);
      } else if (argType === 'field_checkbox') {
        parts.push(`${paramName} ${eqOp} {{${argName}:bool}}`);
      } else if (argName === 'EDGE') {
        parts.push(`{{${argName}:edge:${paramName}}}`);
      } else {
        parts.push(`${paramName} ${eqOp} {{${argName}:json}}`);
      }
    });

    out[d.id] = parts.length > 0 ? parts.join(` ${andOp} `) : d.boolTrue;
  }
  return out;
}

export function createNewBlockInSection(
  pack: PolyExtensionPack,
  kind: 'statement' | 'value' | 'hat',
  sectionIndex: number,
  sectionLabelOverride?: string,
): ExtensionBlockDef {
  const usedTypes = new Set(
    pack.sections.flatMap((s) => s.blocks.map((b) => b.type)),
  );
  const idPrefix = `ext_${sanitizeIdentifier(pack.id.replace(/-/g, '_'), 'pack')}`;
  const baseName =
    kind === 'hat' ? 'on_event' : kind === 'value' ? 'read_val' : 'run_cmd';
  let candidate = `${idPrefix}_${baseName}`;
  let idx = 2;
  while (usedTypes.has(candidate)) {
    candidate = `${idPrefix}_${baseName}_${idx}`;
    idx += 1;
  }

  const primaryMod = resolvePreferredModuleName(pack);
  const secLabel =
    sectionLabelOverride ?? pack.sections[sectionIndex]?.label ?? pack.name;

  if (kind === 'hat') {
    const widgetEvent = (pack.simWidgets ?? []).find((w) => w.emitEvent)?.emitEvent;
    const eventName =
      widgetEvent?.eventName ||
      `on_${sanitizeIdentifier(primaryMod, 'device')}_event`;
    const params =
      widgetEvent?.args && widgetEvent.args.length > 0
        ? widgetEvent.args.map((a, i) =>
            a === '$value' ? 'value' : i === 0 ? 'source' : `arg${i + 1}`,
          )
        : [];
    return {
      type: candidate,
      kind: 'hat',
      message0: `当 ${secLabel} 事件触发时`,
      inputsInline: true,
      blockStyle: 'event_blocks',
      tooltip: `响应顶层异步事件回调 ${eventName}(${params.join(', ')})`,
      keywords: `${secLabel} 当 事件 回调 ${eventName}`,
      hat: {
        eventName,
        params,
        mode: 'singleton',
        scopeLabelTemplate: `${eventName} (${secLabel})`,
        scopeShortTemplate: eventName,
        scopeCategory: 'event',
        keepsAlive: true,
      },
    };
  }

  const code = buildDefaultCodeTemplatesForBlock(
    primaryMod,
    baseName,
    kind === 'value' ? [] : ['ARG1'],
    kind,
  );

  if (kind === 'value') {
    return {
      type: candidate,
      kind: 'value',
      outputType: 'Number',
      message0: '读取数值',
      inputsInline: true,
      tooltip: `调用 ${primaryMod}.${baseName}() 返回结果`,
      keywords: `${secLabel} 读取 ${primaryMod} ${baseName}`,
      code,
    };
  }

  return {
    type: candidate,
    kind: 'statement',
    message0: '执行指令 %1',
    args0: [{ type: 'input_value', name: 'ARG1' }],
    inputsInline: true,
    shadows: {
      ARG1: { type: 'text', value: 'ok' },
    },
    tooltip: `调用 ${primaryMod}.${baseName}(arg1)`,
    keywords: `${secLabel} 指令 ${primaryMod} ${baseName}`,
    code,
  };
}

/** Safely converts a block between `statement`, `value`, and `hat` while maintaining strict schema validity. */
export function convertBlockKind(
  pack: PolyExtensionPack,
  blk: ExtensionBlockDef,
  nextKind: 'statement' | 'value' | 'hat',
): ExtensionBlockDef {
  if (blk.kind === nextKind) return blk;
  const primaryMod = resolvePreferredModuleName(pack);

  if (nextKind === 'hat') {
    const cleanArgs = (blk.args0 ?? []).map((a) =>
      a.type === 'input_value'
        ? { type: 'field_input', name: String(a.name ?? 'ARG'), text: 'A' }
        : a,
    );
    const widgetEvent = (pack.simWidgets ?? []).find((w) => w.emitEvent)?.emitEvent;
    const defaultEventName =
      blk.hat?.eventName ||
      widgetEvent?.eventName ||
      `on_${sanitizeIdentifier(blk.type.replace(/^ext_/, ''), 'event')}`;
    const nextHat: ExtensionHatSpec = blk.hat ?? {
      eventName: defaultEventName,
      params: [],
      mode: 'singleton',
      scopeLabelTemplate: `${defaultEventName}`,
      scopeShortTemplate: defaultEventName,
      scopeCategory: 'event',
      keepsAlive: true,
    };
    const nextBlk: ExtensionBlockDef = {
      ...blk,
      kind: 'hat',
      args0: cleanArgs.length > 0 ? cleanArgs : undefined,
      blockStyle: blk.blockStyle ?? 'event_blocks',
      hat: nextHat,
    };
    delete nextBlk.code;
    delete nextBlk.outputType;
    delete nextBlk.shadows;
    return nextBlk;
  }

  // Converting from `hat` (or between `statement` and `value`)
  const argNames = (blk.args0 ?? [])
    .map((a) => (typeof a.name === 'string' ? a.name : ''))
    .filter(Boolean);
  const shortFn = sanitizeIdentifier(
    blk.type.replace(/^ext_[^_]+_/, ''),
    nextKind === 'value' ? 'read_val' : 'run_cmd',
  );
  const nextCode =
    blk.code && Object.keys(blk.code).length > 0
      ? blk.code
      : buildDefaultCodeTemplatesForBlock(primaryMod, shortFn, argNames, nextKind);

  const nextBlk: ExtensionBlockDef = {
    ...blk,
    kind: nextKind,
    code: nextCode,
    outputType:
      nextKind === 'value'
        ? blk.outputType === undefined
          ? null
          : blk.outputType
        : undefined,
  };
  delete nextBlk.hat;
  if (nextBlk.blockStyle === 'event_blocks') {
    delete nextBlk.blockStyle;
  }
  return nextBlk;
}

/**
 * Renames a block argument keystroke-safely while syncing placeholders `{{OLD}}` / `{{OLD:mod}}`
 * across `shadows`, `fields`, `code[lang].template`, and ALL `hat` template strings.
 */
export function renameBlockArgWithSync(
  blk: ExtensionBlockDef,
  argIndex: number,
  rawName: string,
  trackedOldName?: string,
): ExtensionBlockDef {
  const clean = filterArgNameInput(rawName);
  const args = [...(blk.args0 ?? [])];
  const old = args[argIndex];
  if (!old) return blk;
  const curName = String(old.name ?? '');
  if (curName === clean) return blk;

  args[argIndex] = { ...old, name: clean };

  const sourceOldName = curName || trackedOldName || '';
  const shouldPropagate =
    sourceOldName.length > 0 && clean.length > 0 && sourceOldName !== clean;
  const replaceTpl = (tpl: string): string => {
    if (!shouldPropagate) return tpl;
    const re = new RegExp(`\\{\\{${sourceOldName}(?::([a-z0-9_:]+))?\\}\\}`, 'g');
    return tpl.replace(re, (_m, mod?: string) =>
      mod ? `{{${clean}:${mod}}}` : `{{${clean}}}`,
    );
  };

  const nextShadows = blk.shadows ? { ...blk.shadows } : undefined;
  if (shouldPropagate && nextShadows && sourceOldName in nextShadows) {
    nextShadows[clean] = nextShadows[sourceOldName];
    delete nextShadows[sourceOldName];
  }
  const nextFields = blk.fields ? { ...blk.fields } : undefined;
  if (shouldPropagate && nextFields && sourceOldName in nextFields) {
    nextFields[clean] = nextFields[sourceOldName];
    delete nextFields[sourceOldName];
  }

  let nextCode = blk.code;
  if (shouldPropagate && blk.code) {
    const updatedCode = { ...blk.code };
    for (const [lang, entry] of Object.entries(updatedCode)) {
      if (entry?.template) {
        updatedCode[lang] = {
          ...entry,
          template: replaceTpl(entry.template),
        };
      }
    }
    nextCode = updatedCode;
  }

  let nextHat = blk.hat;
  if (shouldPropagate && blk.hat) {
    const h = { ...blk.hat };
    if (h.condition) {
      const nextCond: Partial<Record<ScriptLanguageId, string>> = {};
      for (const [lang, tpl] of Object.entries(h.condition)) {
        if (typeof tpl === 'string') nextCond[lang] = replaceTpl(tpl);
      }
      h.condition = nextCond;
    }
    if (h.branchComment) {
      const nextBCom: Partial<Record<ScriptLanguageId, string>> = {};
      for (const [lang, tpl] of Object.entries(h.branchComment)) {
        if (typeof tpl === 'string') nextBCom[lang] = replaceTpl(tpl);
      }
      h.branchComment = nextBCom;
    }
    if (h.duplicateKeyTemplate) {
      h.duplicateKeyTemplate = replaceTpl(h.duplicateKeyTemplate);
    }
    if (h.scopeLabelTemplate) {
      h.scopeLabelTemplate = replaceTpl(h.scopeLabelTemplate);
    }
    if (h.scopeShortTemplate) {
      h.scopeShortTemplate = replaceTpl(h.scopeShortTemplate);
    }
    nextHat = h;
  }

  return {
    ...blk,
    args0: args,
    ...(nextShadows && Object.keys(nextShadows).length > 0
      ? { shadows: nextShadows }
      : { shadows: undefined }),
    ...(nextFields && Object.keys(nextFields).length > 0
      ? { fields: nextFields }
      : { fields: undefined }),
    ...(nextCode ? { code: nextCode } : {}),
    ...(nextHat ? { hat: nextHat } : {}),
  };
}

function buildPreviewArgDefaults(
  block: ExtensionBlockDef,
): Map<string, { raw: string; isExpr: boolean }> {
  const argDefaults = new Map<string, { raw: string; isExpr: boolean }>();
  for (const arg of block.args0 ?? []) {
    const name = typeof arg.name === 'string' ? arg.name : '';
    const type = typeof arg.type === 'string' ? arg.type : '';
    if (!name) continue;
    if (type === 'input_value') {
      const sh = block.shadows?.[name];
      if (sh?.type === 'math_number') {
        argDefaults.set(name, { raw: String(sh.value), isExpr: true });
      } else if (sh?.type === 'text') {
        argDefaults.set(name, {
          raw: JSON.stringify(String(sh.value)),
          isExpr: true,
        });
      } else {
        argDefaults.set(name, { raw: '0', isExpr: true });
      }
    } else if (type === 'field_dropdown') {
      const opts = Array.isArray(arg.options) ? arg.options : [];
      const firstVal =
        (typeof block.fields?.[name] === 'string'
          ? String(block.fields[name])
          : undefined) ??
        (Array.isArray(opts[0]) ? String(opts[0][1] ?? '') : '');
      argDefaults.set(name, { raw: firstVal, isExpr: false });
    } else if (type === 'field_number') {
      const val = block.fields?.[name] ?? arg.value ?? 0;
      argDefaults.set(name, { raw: String(val), isExpr: false });
    } else if (type === 'field_checkbox') {
      const val = block.fields?.[name] ?? arg.checked ?? true;
      argDefaults.set(name, {
        raw:
          val === true || val === 'TRUE' || val === 'true' ? 'true' : 'false',
        isExpr: false,
      });
    } else if (type === 'field_input') {
      const val = block.fields?.[name] ?? arg.text ?? 'text';
      argDefaults.set(name, { raw: String(val), isExpr: false });
    } else if (type === 'field_channel_id') {
      const val = block.fields?.[name] ?? '0';
      argDefaults.set(name, { raw: String(val), isExpr: false });
    }
  }
  return argDefaults;
}

function substitutePreviewTemplate(
  tpl: string,
  argDefaults: Map<string, { raw: string; isExpr: boolean }>,
  lang: ScriptLanguageId,
  section?: ResolvedPackSection,
): string {
  const poolKey = section?.channelPool?.configKey ?? 'preview';
  const poolPrefix = section?.channelPool?.prefix ?? 'CH';
  const poolDefault = section?.channelPool?.defaultCount ?? 4;

  return tpl.replace(
    /\{\{([A-Za-z0-9_]+)(?::([a-z0-9_]+)(?::([A-Za-z0-9_]+))?)?\}\}/g,
    (_m, name: string, mod?: string, modParam?: string) => {
      const entry = argDefaults.get(name);
      if (!entry) return `{{${name}}}`;
      if (entry.isExpr && !mod) return entry.raw;
      return formatTemplateModifier(
        entry.raw,
        mod,
        modParam,
        lang,
        poolKey,
        poolPrefix,
        poolDefault,
      );
    },
  );
}

/**
 * Renders a realistic code preview for `block` in `lang` (supporting statement, value, AND hat blocks
 * across all registered target language backends).
 */
export function renderBlockPreviewCode(
  block: ExtensionBlockDef,
  lang: ScriptLanguageId,
  section?: ResolvedPackSection,
): string {
  const argDefaults = buildPreviewArgDefaults(block);

  if (block.kind === 'hat' && block.hat) {
    const hat = block.hat;
    const params = hat.params ?? [];
    const paramsStr = params.join(', ');
    const dialect = backendRegistry.getDialect(lang);
    const commentTok = dialect?.commentToken ?? '//';
    const bodyPlaceholder = `${commentTok} ...`;

    if (hat.mode === 'dispatch') {
      const condTpl = hat.condition?.[lang]?.trim() || dialect?.boolTrue || 'true';
      const condRendered = substitutePreviewTemplate(
        condTpl,
        argDefaults,
        lang,
        section,
      );
      const commentRendered = hat.branchComment?.[lang]
        ? substitutePreviewTemplate(hat.branchComment[lang]!, argDefaults, lang, section)
        : '';
      const fnName = hat.extractBranchFnPrefix
        ? `${hat.extractBranchFnPrefix}0`
        : `${hat.eventName}_branch_0`;

      if (backendRegistry.has(lang)) {
        const adapter = backendRegistry.get(lang);
        const router = adapter.formatDispatchRouter(
          hat.eventName,
          [
            {
              eventName: hat.eventName,
              blockType: block.type,
              params,
              fnPrefix: hat.extractBranchFnPrefix ?? `${hat.eventName}_`,
              fnName,
              dupKey: '0',
              passParams: !hat.extractBranchFnPrefix,
              condition: { [lang]: condRendered },
              comment: commentRendered ? { [lang]: commentRendered } : {},
              scriptId: 'preview',
              scriptName: 'main',
              isLocal: true,
            },
          ],
          false,
        );
        if (router.code.trim()) return router.code.trim();
      }
      return `${hat.eventName}(${paramsStr}) { if (${condRendered}) { ${bodyPlaceholder} } }`;
    }

    // Singleton hat preview delegated to target language plugin's dialect hints
    if (dialect?.packStudioHints) {
      return dialect.packStudioHints.formatSingletonHatPreview(
        hat.eventName,
        params,
      );
    }
    return `function ${hat.eventName}(${paramsStr}) { ${bodyPlaceholder} }`;
  }

  const tpl = block.code?.[lang]?.template?.trim();
  if (!tpl) return '// 未配置当前语言的代码模板';
  return substitutePreviewTemplate(tpl, argDefaults, lang, section);
}

/**
 * Generates runnable multi-language `sandboxMock` stub files (`lua`, `python`, `js`, plus comment
 * placeholders for other registered dialects) derived automatically from `pack.simWidgets` and
 * blocks that reference `<modName>.<fn>(...)`, so newly designed hardware packs work in the browser
 * simulator immediately with zero hand-written boilerplate.
 */
export function buildSandboxMockScaffoldForPack(
  pack: PolyExtensionPack,
): ExtensionModuleSource {
  const modName = resolvePreferredModuleName(pack);
  const widgets = pack.simWidgets ?? [];
  const widgetByKey = new Map(widgets.map((w) => [w.key, w]));

  interface StubMethod {
    name: string;
    argCount: number;
    kind: 'statement' | 'value';
    widget?: SimWidgetSpec;
  }

  const methods = new Map<string, StubMethod>();
  const callRe = new RegExp(
    `\\b${modName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.([A-Za-z_][A-Za-z0-9_]*)\\s*\\(([^)]*)\\)`,
  );

  for (const sec of pack.sections) {
    for (const blk of sec.blocks) {
      if (blk.kind === 'hat' || !blk.code) continue;
      for (const entry of Object.values(blk.code)) {
        const tpl = entry?.template;
        if (!tpl) continue;
        const m = callRe.exec(tpl);
        if (!m) continue;
        const fnName = m[1];
        if (methods.has(fnName)) break;
        const rawArgs = m[2].trim();
        const argCount = rawArgs ? rawArgs.split(',').length : 0;
        const boundWidget = blk.simWidgetKeys
          ?.map((k) => widgetByKey.get(k))
          .find(Boolean);
        methods.set(fnName, {
          name: fnName,
          argCount,
          kind: blk.kind,
          widget: boundWidget,
        });
        break;
      }
    }
  }

  // Ensure every simWidget also has at least one accessible stub if no block called a method for it yet
  const boundKeys = new Set(
    Array.from(methods.values())
      .map((m) => m.widget?.key)
      .filter(Boolean),
  );
  for (const w of widgets) {
    if (boundKeys.has(w.key)) continue;
    const safeKey = sanitizeIdentifier(w.key.replace(/^global:/, ''), 'val');
    if (w.kind === 'slider' || w.kind === 'button' || w.kind === 'toggle') {
      const fn = `read_${safeKey}`;
      if (!methods.has(fn)) {
        methods.set(fn, { name: fn, argCount: 0, kind: 'value', widget: w });
      }
    } else if (w.kind === 'screen') {
      const fn = `${safeKey}_show`;
      if (!methods.has(fn)) {
        methods.set(fn, { name: fn, argCount: 1, kind: 'statement', widget: w });
      }
    } else {
      const fn = `set_${safeKey}`;
      if (!methods.has(fn)) {
        methods.set(fn, { name: fn, argCount: 1, kind: 'statement', widget: w });
      }
    }
  }

  const list: SandboxMockMethodSpec[] = Array.from(methods.values()).map(
    (m) => ({
      name: m.name,
      argCount: m.argCount,
      kind: m.kind,
      widgetKey: m.widget?.key,
      widgetKind: m.widget?.kind,
      widgetDefault: m.widget?.default,
      widgetMin: m.widget?.min,
    }),
  );
  const sources: Partial<Record<ScriptLanguageId, string>> = {};
  const dialects = backendRegistry.listDialects();

  for (const d of dialects) {
    sources[d.id] = d.packStudioHints
      ? d.packStudioHints.formatSandboxMockModule(modName, list)
      : `${d.commentToken} ${modName} sandbox mock stub`;
  }

  return {
    moduleName: modName,
    sources,
  };
}
