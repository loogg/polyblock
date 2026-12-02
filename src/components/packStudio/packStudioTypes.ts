import type { ScriptLanguageId } from '../../types/project';
import { backendRegistry } from '../../core/backends/registry';
import { formatTemplateModifier } from '../../core/extensions/templateRenderer';
import type {
  ExtensionBlockDef,
  PolyExtensionPack,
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
  | 'field_checkbox';

export function deepClonePack(pack: PolyExtensionPack): PolyExtensionPack {
  return JSON.parse(JSON.stringify(pack)) as PolyExtensionPack;
}

export function sanitizePackId(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

export function sanitizeIdentifier(raw: string, fallback = 'mod'): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9_]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!cleaned) return fallback;
  return /^[0-9]/.test(cleaned) ? `_${cleaned}` : cleaned;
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
 * Updates `pack.id`, and ONLY when `syncDefaultPlaceholders` is true (create mode for a fresh draft),
 * smoothly updates untouched auto-generated default `imports` and default starter block placeholders
 * without ever overwriting user-edited imports or cloned/existing pack module bindings.
 */
export function renamePackIdWithSmartSync(
  prev: PolyExtensionPack,
  nextRawId: string,
  syncDefaultPlaceholders: boolean,
): PolyExtensionPack {
  const nextId = sanitizePackId(nextRawId) || nextRawId.trim();
  if (!syncDefaultPlaceholders || nextId === prev.id) {
    return { ...prev, id: nextId };
  }

  const oldMod = sanitizeIdentifier(prev.id.replace(/-/g, '_'), 'my_device');
  const nextMod = sanitizeIdentifier(nextId.replace(/-/g, '_'), 'my_device');
  if (oldMod === nextMod) {
    return { ...prev, id: nextId };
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
    ...prev,
    id: nextId,
    ...(nextImports ? { imports: nextImports } : {}),
    sections: nextSections,
  };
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

export function createNewBlockInSection(
  pack: PolyExtensionPack,
  kind: 'statement' | 'value',
  sectionIndex: number,
): ExtensionBlockDef {
  const usedTypes = new Set(
    pack.sections.flatMap((s) => s.blocks.map((b) => b.type)),
  );
  const idPrefix = `ext_${sanitizeIdentifier(pack.id.replace(/-/g, '_'), 'pack')}`;
  const baseName = kind === 'value' ? 'read_val' : 'run_cmd';
  let candidate = `${idPrefix}_${baseName}`;
  let idx = 2;
  while (usedTypes.has(candidate)) {
    candidate = `${idPrefix}_${baseName}_${idx}`;
    idx += 1;
  }

  const primaryMod =
    pack.sandboxMock?.moduleName ||
    pack.libs?.[0]?.moduleName ||
    sanitizeIdentifier(pack.id.replace(/-/g, '_'), 'device');
  const dialects = backendRegistry.listDialects();
  const code: NonNullable<ExtensionBlockDef['code']> = {};
  for (const d of dialects) {
    if (d.libBinding) {
      const call = d.libBinding.formatCall(
        primaryMod,
        baseName,
        kind === 'value' ? [] : ['{{ARG1}}'],
      );
      code[d.id] = {
        template: kind === 'value' ? call.replace(/;$/, '') : call,
      };
    } else {
      code[d.id] = {
        template:
          kind === 'value'
            ? `${primaryMod}.${baseName}()`
            : `${primaryMod}.${baseName}({{ARG1}})`,
      };
    }
  }

  const secLabel = pack.sections[sectionIndex]?.label ?? pack.name;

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

/**
 * Renders a realistic single-line code preview for `block` in `lang` by substituting
 * each placeholder with the block's configured shadow/default value.
 */
export function renderBlockPreviewCode(
  block: ExtensionBlockDef,
  lang: ScriptLanguageId,
): string {
  if (block.kind === 'hat' && block.hat) {
    const params = (block.hat.params ?? []).join(', ');
    return `${block.hat.eventName}(${params})  [事件帽块 · ${block.hat.mode}]`;
  }
  const tpl = block.code?.[lang]?.template?.trim();
  if (!tpl) return '// 未配置当前语言的代码模板';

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
        raw: val === true || val === 'TRUE' || val === 'true' ? 'true' : 'false',
        isExpr: false,
      });
    } else if (type === 'field_input') {
      const val = block.fields?.[name] ?? arg.text ?? 'text';
      argDefaults.set(name, { raw: String(val), isExpr: false });
    } else if (type === 'field_channel_id') {
      argDefaults.set(name, { raw: '0', isExpr: false });
    }
  }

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
        'preview',
        'CH',
        4,
      );
    },
  );
}

/** Counts preserved advanced features that v1 edits non-destructively in pass-through mode. */
export function summarizePreservedAdvancedFeatures(
  pack: PolyExtensionPack,
): string[] {
  const notes: string[] = [];
  const hatCount = pack.sections.reduce(
    (sum, s) => sum + s.blocks.filter((b) => b.kind === 'hat').length,
    0,
  );
  if (hatCount > 0) notes.push(`${hatCount} 个事件帽块`);
  if ((pack.simWidgets?.length ?? 0) > 0) {
    notes.push(`${pack.simWidgets!.length} 个模拟控件`);
  }
  const poolCount = pack.sections.reduce(
    (sum, s) => sum + (s.handleConfigs?.length ?? 0),
    0,
  );
  if (poolCount > 0) notes.push(`${poolCount} 组通道池配置`);
  return notes;
}
