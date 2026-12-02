import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  Cpu,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { backendRegistry } from '../../core/backends/registry';
import { parseExtensionBlockMessage } from '../../core/extensions/registry';
import { resolvePackSections } from '../../core/extensions/templateRenderer';
import type {
  ExtensionBlockDef,
  ExtensionHatSpec,
  PolyExtensionPack,
} from '../../core/extensions/types';
import { PolySelect, type PolySelectOption } from '../PolySelect';
import { BufferedTextarea, BufferedTextInput } from './BufferedFields';
import {
  BLOCK_STYLE_PRESETS,
  buildDefaultHatConditions,
  convertBlockKind,
  createDefaultChannelPool,
  createNewBlockInSection,
  filterIdentInput,
  renameBlockArgWithSync,
  renderBlockPreviewCode,
  type EditableArgKind,
} from './packStudioTypes';

interface PackStudioBlocksTabProps {
  draft: PolyExtensionPack;
  onChangeDraft: (updater: (prev: PolyExtensionPack) => PolyExtensionPack) => void;
  onJumpToHardwareTab: () => void;
}

const KIND_OPTIONS: Array<PolySelectOption<'statement' | 'value' | 'hat'>> = [
  { value: 'statement', label: '语句块 (statement · 上下拼接)' },
  { value: 'value', label: '表达式块 (value · 返回值)' },
  { value: 'hat', label: '事件帽块 (hat · 顶层回调)' },
];

const OUTPUT_TYPE_OPTIONS: Array<PolySelectOption<string>> = [
  { value: 'any', label: '任意类型 (null)' },
  { value: 'Number', label: '数字 (Number)' },
  { value: 'String', label: '文本 (String)' },
  { value: 'Boolean', label: '布尔 (Boolean)' },
];

const REGULAR_ARG_TYPE_OPTIONS: Array<PolySelectOption<EditableArgKind>> = [
  { value: 'input_value', label: '值插槽 (input_value)' },
  { value: 'field_dropdown', label: '下拉框 (field_dropdown)' },
  { value: 'field_channel_id', label: '动态通道 (field_channel_id)' },
  { value: 'field_input', label: '文本框 (field_input)' },
  { value: 'field_number', label: '数字框 (field_number)' },
  { value: 'field_checkbox', label: '勾选框 (field_checkbox)' },
];

const HAT_ARG_TYPE_OPTIONS: Array<PolySelectOption<EditableArgKind>> = [
  { value: 'field_dropdown', label: '下拉框 (field_dropdown)' },
  { value: 'field_channel_id', label: '动态通道 (field_channel_id)' },
  { value: 'field_number', label: '数字框 (field_number)' },
  { value: 'field_input', label: '文本框 (field_input)' },
  { value: 'field_checkbox', label: '勾选框 (field_checkbox)' },
];

const SHADOW_TYPE_OPTIONS: Array<PolySelectOption<'none' | 'math_number' | 'text'>> = [
  { value: 'text', label: '默认文本' },
  { value: 'math_number', label: '默认数字' },
  { value: 'none', label: '无默认阴影' },
];

const HAT_MODE_OPTIONS: Array<PolySelectOption<'singleton' | 'dispatch'>> = [
  { value: 'singleton', label: 'singleton · 单实例顶层回调' },
  { value: 'dispatch', label: 'dispatch · 多分支零闭包聚合分发' },
];

const SCOPE_CATEGORY_OPTIONS: Array<PolySelectOption<'event' | 'lifecycle' | 'function'>> = [
  { value: 'event', label: '事件回调 (event)' },
  { value: 'lifecycle', label: '生命周期 (lifecycle)' },
  { value: 'function', label: '函数 (function)' },
];

const BLOCK_STYLE_OPTIONS: Array<PolySelectOption<string>> = BLOCK_STYLE_PRESETS.map(
  (p) => ({ value: p.value, label: p.label }),
);

function formatDropdownOptionsText(raw: unknown): string {
  if (!Array.isArray(raw)) return '开启=true\n关闭=false';
  return raw
    .filter((item): item is [string, string] => Array.isArray(item) && item.length >= 2)
    .map(([label, val]) => `${label}=${val}`)
    .join('\n');
}

function parseDropdownOptionsText(text: string): Array<[string, string]> {
  const rows = text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line): [string, string] => {
      const sep = line.indexOf('=');
      if (sep > 0) {
        return [line.slice(0, sep).trim(), line.slice(sep + 1).trim()];
      }
      return [line, line];
    });
  return rows.length > 0 ? rows : [['选项1', 'opt1']];
}

export function PackStudioBlocksTab({
  draft,
  onChangeDraft,
  onJumpToHardwareTab,
}: PackStudioBlocksTabProps) {
  const [sectionIdx, setSectionIdx] = useState(0);
  const [blockIdx, setBlockIdx] = useState(0);
  const dialects = backendRegistry.listDialects();
  const [previewLang, setPreviewLang] = useState<string>(
    () => dialects[0]?.id ?? 'lua',
  );
  const [showHatAdvanced, setShowHatAdvanced] = useState(false);
  const trackedArgNamesRef = useRef<Map<string, string>>(new Map());

  const resolvedSections = useMemo(() => resolvePackSections(draft), [draft]);
  const safeSecIdx = Math.min(sectionIdx, Math.max(0, draft.sections.length - 1));
  const activeSection = draft.sections[safeSecIdx];
  const activeResolvedSection = resolvedSections[safeSecIdx];
  const blocks = activeSection?.blocks ?? [];
  const safeBlkIdx = Math.min(blockIdx, Math.max(0, blocks.length - 1));
  const activeBlock: ExtensionBlockDef | undefined = blocks[safeBlkIdx];

  useEffect(() => {
    if (sectionIdx !== safeSecIdx) setSectionIdx(safeSecIdx);
    if (blockIdx !== safeBlkIdx) setBlockIdx(safeBlkIdx);
  }, [sectionIdx, safeSecIdx, blockIdx, safeBlkIdx]);

  const widgetEventSuggestions = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const w of draft.simWidgets ?? []) {
      if (!w.emitEvent?.eventName) continue;
      if (!map.has(w.emitEvent.eventName)) {
        const inferredParams = (w.emitEvent.args ?? []).map((a, idx) =>
          a === '$value' ? 'pressed' : idx === 0 ? 'key' : `arg${idx + 1}`,
        );
        map.set(w.emitEvent.eventName, inferredParams);
      }
    }
    return Array.from(map.entries());
  }, [draft.simWidgets]);

  const updateActiveBlock = (
    updater: (blk: ExtensionBlockDef) => ExtensionBlockDef,
  ) => {
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, sI) =>
        sI === safeSecIdx
          ? {
              ...sec,
              blocks: sec.blocks.map((b, bI) =>
                bI === safeBlkIdx ? updater(b) : b,
              ),
            }
          : sec,
      ),
    }));
  };

  const updateActiveHat = (
    updater: (hat: ExtensionHatSpec) => ExtensionHatSpec,
  ) => {
    updateActiveBlock((blk) => {
      if (!blk.hat) return blk;
      return { ...blk, hat: updater(blk.hat) };
    });
  };

  const handleAddBlock = (kind: 'statement' | 'value' | 'hat') => {
    const nextIdx = blocks.length;
    onChangeDraft((prev) => {
      const nextBlock = createNewBlockInSection(prev, kind, safeSecIdx);
      return {
        ...prev,
        sections: prev.sections.map((sec, sI) =>
          sI === safeSecIdx
            ? { ...sec, blocks: [...sec.blocks, nextBlock] }
            : sec,
        ),
      };
    });
    setBlockIdx(nextIdx);
  };

  const handleDuplicateBlock = () => {
    if (!activeBlock) return;
    const used = new Set(
      draft.sections.flatMap((s) => s.blocks.map((b) => b.type)),
    );
    let nextType = `${activeBlock.type}_copy`;
    let seq = 2;
    while (used.has(nextType)) {
      nextType = `${activeBlock.type}_copy_${seq}`;
      seq += 1;
    }
    const copy = JSON.parse(JSON.stringify(activeBlock)) as ExtensionBlockDef;
    copy.type = nextType;
    const insertIdx = safeBlkIdx + 1;
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, sI) => {
        if (sI !== safeSecIdx) return sec;
        const nextList = [...sec.blocks];
        nextList.splice(insertIdx, 0, copy);
        return { ...sec, blocks: nextList };
      }),
    }));
    setBlockIdx(insertIdx);
  };

  const handleMoveBlock = (delta: -1 | 1) => {
    const target = safeBlkIdx + delta;
    if (target < 0 || target >= blocks.length) return;
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, sI) => {
        if (sI !== safeSecIdx) return sec;
        const list = [...sec.blocks];
        const [moved] = list.splice(safeBlkIdx, 1);
        list.splice(target, 0, moved);
        return { ...sec, blocks: list };
      }),
    }));
    setBlockIdx(target);
  };

  const handleDeleteBlock = () => {
    if (blocks.length <= 1) return;
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, sI) =>
        sI === safeSecIdx
          ? { ...sec, blocks: sec.blocks.filter((_, i) => i !== safeBlkIdx) }
          : sec,
      ),
    }));
    setBlockIdx(Math.max(0, safeBlkIdx - 1));
  };

  const handleAddArg = () => {
    if (!activeBlock) return;
    updateActiveBlock((blk) => {
      const existing = blk.args0 ?? [];
      const usedNames = new Set(
        existing.map((a) => String(a.name ?? '')).filter(Boolean),
      );
      let idx = existing.length + 1;
      let nextName = blk.kind === 'hat' ? `KEY${idx === 1 ? '' : idx}` : `ARG${idx}`;
      while (usedNames.has(nextName)) {
        idx += 1;
        nextName = blk.kind === 'hat' ? `KEY${idx}` : `ARG${idx}`;
      }
      const newArg =
        blk.kind === 'hat'
          ? {
              type: 'field_dropdown',
              name: nextName,
              options: [
                ['选项 A', 'A'],
                ['选项 B', 'B'],
              ],
            }
          : { type: 'input_value', name: nextName };
      const nextArgs = [...existing, newArg];
      const placeholderIdx = nextArgs.length;
      const nextMsg = blk.message0.includes(`%${placeholderIdx}`)
        ? blk.message0
        : `${blk.message0.trim()} %${placeholderIdx}`.trim();
      if (blk.kind === 'hat') {
        return {
          ...blk,
          message0: nextMsg,
          args0: nextArgs,
          fields: {
            ...(blk.fields ?? {}),
            [nextName]: 'A',
          },
        };
      }
      return {
        ...blk,
        message0: nextMsg,
        args0: nextArgs,
        shadows: {
          ...(blk.shadows ?? {}),
          [nextName]: { type: 'math_number', value: 0 },
        },
      };
    });
  };

  const handleChangeArgType = (argIndex: number, nextType: EditableArgKind) => {
    updateActiveBlock((blk) => {
      const args = [...(blk.args0 ?? [])];
      const old = args[argIndex];
      if (!old) return blk;
      const name = String(old.name ?? `ARG${argIndex + 1}`);
      const nextShadows = { ...(blk.shadows ?? {}) };
      const nextFields = { ...(blk.fields ?? {}) };

      if (nextType === 'input_value') {
        args[argIndex] = { type: 'input_value', name };
        nextShadows[name] = nextShadows[name] ?? { type: 'math_number', value: 0 };
        delete nextFields[name];
      } else if (nextType === 'field_dropdown') {
        args[argIndex] = {
          type: 'field_dropdown',
          name,
          options: [
            ['开启', 'true'],
            ['关闭', 'false'],
          ],
        };
        delete nextShadows[name];
        nextFields[name] = 'true';
      } else if (nextType === 'field_channel_id') {
        args[argIndex] = { type: 'field_channel_id', name };
        delete nextShadows[name];
        nextFields[name] = '0';
      } else if (nextType === 'field_input') {
        args[argIndex] = { type: 'field_input', name, text: 'hello' };
        delete nextShadows[name];
        delete nextFields[name];
      } else if (nextType === 'field_number') {
        args[argIndex] = { type: 'field_number', name, value: 0 };
        delete nextShadows[name];
        delete nextFields[name];
      } else {
        args[argIndex] = { type: 'field_checkbox', name, checked: true };
        delete nextShadows[name];
        delete nextFields[name];
      }

      return {
        ...blk,
        args0: args,
        shadows: Object.keys(nextShadows).length > 0 ? nextShadows : undefined,
        fields: Object.keys(nextFields).length > 0 ? nextFields : undefined,
      };
    });
  };

  const handleRemoveArg = (argIndex: number) => {
    trackedArgNamesRef.current.clear();
    updateActiveBlock((blk) => {
      const args = [...(blk.args0 ?? [])];
      const [removed] = args.splice(argIndex, 1);
      const removedName = String(removed?.name ?? '');
      const nextShadows = { ...(blk.shadows ?? {}) };
      const nextFields = { ...(blk.fields ?? {}) };
      if (removedName) {
        delete nextShadows[removedName];
        delete nextFields[removedName];
      }
      let nextMsg = blk.message0
        .replace(new RegExp(`\\s*%${argIndex + 1}\\b`, 'g'), '')
        .trim();
      for (let i = argIndex + 2; i <= args.length + 1; i++) {
        nextMsg = nextMsg.replace(new RegExp(`%${i}\\b`, 'g'), `%${i - 1}`);
      }
      return {
        ...blk,
        message0: nextMsg || blk.message0,
        args0: args.length > 0 ? args : undefined,
        shadows: Object.keys(nextShadows).length > 0 ? nextShadows : undefined,
        fields: Object.keys(nextFields).length > 0 ? nextFields : undefined,
      };
    });
  };

  const handleToggleSimWidgetKey = (widgetKey: string) => {
    updateActiveBlock((blk) => {
      const cur = new Set(blk.simWidgetKeys ?? []);
      if (cur.has(widgetKey)) {
        cur.delete(widgetKey);
      } else {
        cur.add(widgetKey);
      }
      const next = Array.from(cur);
      return {
        ...blk,
        simWidgetKeys: next.length > 0 ? next : undefined,
      };
    });
  };

  const handleEnableSectionChannelPool = () => {
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, idx) => {
        if (idx !== safeSecIdx) return sec;
        if ((sec.handleConfigs?.length ?? 0) > 0) return sec;
        return {
          ...sec,
          handleConfigs: [createDefaultChannelPool(sec.label)],
        };
      }),
    }));
  };

  const handleAppendPlaceholder = (langId: string, token: string) => {
    updateActiveBlock((blk) => {
      if (blk.kind === 'hat' && blk.hat) {
        const curCond = blk.hat.condition?.[langId] ?? '';
        return {
          ...blk,
          hat: {
            ...blk.hat,
            condition: {
              ...(blk.hat.condition ?? {}),
              [langId]: curCond ? `${curCond} ${token}` : token,
            },
          },
        };
      }
      const curTpl = blk.code?.[langId]?.template ?? '';
      return {
        ...blk,
        code: {
          ...(blk.code ?? {}),
          [langId]: {
            ...(blk.code?.[langId] ?? {}),
            template: `${curTpl}${token}`,
          },
        },
      };
    });
  };

  const sectionOptions: Array<PolySelectOption<string>> = draft.sections.map(
    (s, idx) => ({
      value: String(idx),
      label: `${s.label} (${s.blocks.length} 块)`,
    }),
  );

  const previewSegments = activeBlock
    ? parseExtensionBlockMessage(activeBlock, activeResolvedSection)
    : [];

  const usesChannelArg = (activeBlock?.args0 ?? []).some(
    (a) => a.type === 'field_channel_id',
  );
  const sectionHasChannelPool = Boolean(activeResolvedSection?.channelPool);
  const definedWidgets = draft.simWidgets ?? [];
  const argOptionsForActive =
    activeBlock?.kind === 'hat' ? HAT_ARG_TYPE_OPTIONS : REGULAR_ARG_TYPE_OPTIONS;

  return (
    <div className="pack-studio-split">
      <aside className="pack-studio-sidebar">
        {draft.sections.length > 1 && (
          <div style={{ marginBottom: 8 }}>
            <PolySelect
              ariaLabel="选择编辑的组件"
              value={String(safeSecIdx)}
              options={sectionOptions}
              size="sm"
              fullWidth
              onChange={(v) => {
                setSectionIdx(Number(v));
                setBlockIdx(0);
              }}
            />
          </div>
        )}

        <div className="pack-studio-sidebar-actions">
          <button
            type="button"
            className="btn-outline"
            style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '4px 4px' }}
            onClick={() => handleAddBlock('statement')}
          >
            <Plus size={11} />
            <span>语句</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '4px 4px' }}
            onClick={() => handleAddBlock('value')}
          >
            <Plus size={11} />
            <span>值</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            style={{ flex: 1, justifyContent: 'center', fontSize: 11, padding: '4px 4px' }}
            onClick={() => handleAddBlock('hat')}
          >
            <Plus size={11} />
            <span>帽块</span>
          </button>
        </div>

        <div className="pack-studio-block-list">
          {blocks.map((blk, idx) => (
            <button
              key={`${idx}-${blk.kind}`}
              type="button"
              className={`pack-studio-block-item ${idx === safeBlkIdx ? 'active' : ''}`}
              onClick={() => setBlockIdx(idx)}
            >
              <span className={`pack-kind-dot kind-${blk.kind}`}>
                {blk.kind === 'value' ? '值' : blk.kind === 'hat' ? '帽' : '语'}
              </span>
              <span className="pack-studio-block-item-text">
                <strong>{blk.message0 || '(未命名积木)'}</strong>
                <code>{blk.type || '(空 type)'}</code>
              </span>
            </button>
          ))}
        </div>
      </aside>

      <div className="pack-studio-editor">
        {activeBlock ? (
          <>
            <div className="pack-studio-preview-banner">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                <span className="pack-studio-subtle" style={{ fontWeight: 600 }}>
                  积木实时预览
                </span>
                <span
                  className="pack-block-chip"
                  style={{
                    background:
                      activeBlock.kind === 'hat'
                        ? '#d97706'
                        : activeSection?.color ?? draft.color,
                    color: '#fff',
                    borderColor: 'transparent',
                    padding: '4px 10px',
                    fontSize: 12,
                  }}
                >
                  {previewSegments.map((seg, i) =>
                    seg.kind === 'arg' ? (
                      <span
                        key={`p-${i}`}
                        style={{
                          background: 'rgba(255,255,255,0.22)',
                          color: '#fff',
                          borderRadius: 99,
                          padding: '1px 7px',
                          margin: '0 2px',
                          fontSize: 11,
                        }}
                      >
                        {seg.label}
                      </span>
                    ) : (
                      <span key={`t-${i}`}>{seg.text}</span>
                    ),
                  )}
                </span>
              </div>
              <div style={{ display: 'flex', gap: 4 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '3px 5px' }}
                  disabled={safeBlkIdx === 0}
                  title="上移积木"
                  onClick={() => handleMoveBlock(-1)}
                >
                  <ArrowUp size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '3px 5px' }}
                  disabled={safeBlkIdx >= blocks.length - 1}
                  title="下移积木"
                  onClick={() => handleMoveBlock(1)}
                >
                  <ArrowDown size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '3px 5px' }}
                  title="复制积木"
                  onClick={handleDuplicateBlock}
                >
                  <Copy size={13} />
                </button>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ padding: '3px 5px', color: 'var(--danger)' }}
                  disabled={blocks.length <= 1}
                  title={blocks.length <= 1 ? '每个组件至少保留 1 个积木' : '删除此积木'}
                  onClick={handleDeleteBlock}
                >
                  <Trash2 size={13} />
                </button>
              </div>
            </div>

            <div className="pack-studio-card">
              <div className="pack-studio-grid-3">
                <label className="pack-studio-field">
                  <span>积木唯一 ID (type)</span>
                  <input
                    type="text"
                    className="settings-input pack-studio-mono"
                    value={activeBlock.type}
                    placeholder="ext_my_pack_action"
                    onChange={(e) =>
                      updateActiveBlock((b) => ({
                        ...b,
                        type: filterIdentInput(e.target.value, 64),
                      }))
                    }
                  />
                </label>
                <div className="pack-studio-field">
                  <span>积木形态 (kind)</span>
                  <PolySelect<'statement' | 'value' | 'hat'>
                    ariaLabel="积木形态"
                    value={activeBlock.kind}
                    options={KIND_OPTIONS}
                    size="sm"
                    fullWidth
                    onChange={(nextKind) =>
                      updateActiveBlock((b) =>
                        convertBlockKind(draft, b, nextKind),
                      )
                    }
                  />
                </div>
                {activeBlock.kind === 'value' ? (
                  <div className="pack-studio-field">
                    <span>返回值类型 (outputType)</span>
                    <PolySelect
                      ariaLabel="返回值类型"
                      value={
                        typeof activeBlock.outputType === 'string'
                          ? activeBlock.outputType
                          : 'any'
                      }
                      options={OUTPUT_TYPE_OPTIONS}
                      size="sm"
                      fullWidth
                      onChange={(v) =>
                        updateActiveBlock((b) => ({
                          ...b,
                          outputType: v === 'any' ? null : v,
                        }))
                      }
                    />
                  </div>
                ) : (
                  <div className="pack-studio-field">
                    <span>主题样式覆写 (blockStyle)</span>
                    <PolySelect
                      ariaLabel="积木样式"
                      value={activeBlock.blockStyle ?? ''}
                      options={BLOCK_STYLE_OPTIONS}
                      size="sm"
                      fullWidth
                      onChange={(v) =>
                        updateActiveBlock((b) => ({
                          ...b,
                          blockStyle: v || undefined,
                        }))
                      }
                    />
                  </div>
                )}
              </div>

              <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                <label className="pack-studio-field">
                  <span>积木展示文案 (message0，用 %1、%2 占位)</span>
                  <input
                    type="text"
                    className="settings-input"
                    value={activeBlock.message0}
                    onChange={(e) =>
                      updateActiveBlock((b) => ({ ...b, message0: e.target.value }))
                    }
                  />
                </label>
                <label className="pack-studio-field">
                  <span>悬浮说明 (tooltip)</span>
                  <input
                    type="text"
                    className="settings-input"
                    value={activeBlock.tooltip ?? ''}
                    onChange={(e) =>
                      updateActiveBlock((b) => ({ ...b, tooltip: e.target.value }))
                    }
                  />
                </label>
              </div>

              <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                <label className="pack-studio-field">
                  <span>搜索关键词 (keywords)</span>
                  <input
                    type="text"
                    className="settings-input"
                    value={activeBlock.keywords ?? ''}
                    placeholder="空格分隔中英文检索词"
                    onChange={(e) =>
                      updateActiveBlock((b) => ({ ...b, keywords: e.target.value }))
                    }
                  />
                </label>
                {activeBlock.kind !== 'hat' ? (
                  <div className="pack-studio-field" style={{ justifyContent: 'flex-end' }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                      <input
                        type="checkbox"
                        checked={activeBlock.sandboxRunnable !== false}
                        onChange={(e) =>
                          updateActiveBlock((b) => ({
                            ...b,
                            sandboxRunnable: e.target.checked ? undefined : false,
                          }))
                        }
                      />
                      <span>支持浏览器沙箱运行（取消勾选则标记为「仅真机导出」）</span>
                    </label>
                  </div>
                ) : (
                  <div className="pack-studio-field" style={{ justifyContent: 'flex-end' }}>
                    <span className="pack-studio-subtle" style={{ paddingBottom: 6 }}>
                      事件帽块不继承包级 imports，可在下方独立配置触发回调与分支路由。
                    </span>
                  </div>
                )}
              </div>
            </div>

            <div className="pack-studio-card">
              <div className="pack-studio-card-head">
                <div className="pack-studio-card-title">
                  关联模拟控件（simWidgetKeys · 按积木按需加载仿真面板）
                </div>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ fontSize: 11.5, padding: '2px 8px' }}
                  onClick={onJumpToHardwareTab}
                >
                  <Cpu size={11} />
                  <span>管理模拟控件</span>
                </button>
              </div>
              {definedWidgets.length === 0 ? (
                <div className="pack-studio-subtle">
                  当前扩展包尚未定义模拟控件；若为外设硬件包，可前往「4. 模拟控件与通道池」添加 LED、屏幕、滑块或按键后在此勾选绑定。
                </div>
              ) : (
                <div className="pack-widget-bind-row">
                  {definedWidgets.map((w) => {
                    const bound = (activeBlock.simWidgetKeys ?? []).includes(w.key);
                    return (
                      <button
                        key={w.key}
                        type="button"
                        className={`pack-widget-bind-chip ${bound ? 'active' : ''}`}
                        onClick={() => handleToggleSimWidgetKey(w.key)}
                      >
                        {bound && <Check size={11} />}
                        <span>{w.label}</span>
                        <code>{w.key}</code>
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            <div className="pack-studio-card">
              <div className="pack-studio-card-head">
                <div className="pack-studio-card-title">
                  参数插槽与内联控件（args0 · 共 {activeBlock.args0?.length ?? 0} 个）
                </div>
                <button
                  type="button"
                  className="btn-outline"
                  style={{ fontSize: 11.5, padding: '3px 8px' }}
                  onClick={handleAddArg}
                >
                  <Plus size={11} />
                  <span>添加参数</span>
                </button>
              </div>

              {usesChannelArg && !sectionHasChannelPool && (
                <div className="pack-studio-warn-banner" style={{ marginBottom: 8 }}>
                  <AlertTriangle size={13} style={{ flexShrink: 0 }} />
                  <span style={{ flex: 1 }}>
                    当前积木使用了动态通道参数（<code>field_channel_id</code>），但所属组件「{activeSection?.label}」尚未启用通道池配置。
                  </span>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ fontSize: 11.5, padding: '2px 8px' }}
                    onClick={handleEnableSectionChannelPool}
                  >
                    一键启用默认通道池
                  </button>
                </div>
              )}

              {(activeBlock.args0 ?? []).length === 0 ? (
                <div className="pack-studio-subtle">
                  {activeBlock.kind === 'hat'
                    ? '无参数事件帽块（如 on_run / on_stop）；若需按按键或通道号路由分发，点击右上角「添加参数」。'
                    : '无参数积木（如 device.reset()）；点击右上角「添加参数」可增加值插槽、下拉菜单、动态通道或数字框。'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {(activeBlock.args0 ?? []).map((arg, aIdx) => {
                    const rawType = String(arg.type ?? 'input_value');
                    const name = String(arg.name ?? '');
                    const isEditableKind = argOptionsForActive.some(
                      (o) => o.value === rawType,
                    );
                    const shadow = activeBlock.shadows?.[name];
                    const shadowKind: 'none' | 'math_number' | 'text' = shadow
                      ? shadow.type
                      : 'none';
                    return (
                      <div key={`arg-${aIdx}`} className="pack-studio-arg-row">
                        <span className="pack-arg-index">%{aIdx + 1}</span>
                        <input
                          type="text"
                          className="settings-input pack-studio-mono"
                          style={{ width: 98 }}
                          value={name}
                          placeholder={`ARG${aIdx + 1}`}
                          title="模板参数名（在下方代码/条件模板中写作 {{NAME}}）"
                          onChange={(e) => {
                            const trackKey = `${safeSecIdx}-${safeBlkIdx}-${aIdx}`;
                            const trackedOld =
                              name || trackedArgNamesRef.current.get(trackKey) || '';
                            const nextVal = e.target.value;
                            const cleanNext = nextVal
                              .toUpperCase()
                              .replace(/[^A-Z0-9_]/g, '')
                              .slice(0, 32);
                            if (cleanNext) {
                              trackedArgNamesRef.current.set(trackKey, cleanNext);
                            } else if (trackedOld) {
                              trackedArgNamesRef.current.set(trackKey, trackedOld);
                            }
                            updateActiveBlock((blk) =>
                              renameBlockArgWithSync(blk, aIdx, nextVal, trackedOld),
                            );
                          }}
                        />
                        {isEditableKind ? (
                          <div style={{ width: 178, flexShrink: 0 }}>
                            <PolySelect<EditableArgKind>
                              ariaLabel={`参数 ${name || aIdx + 1} 类型`}
                              value={rawType as EditableArgKind}
                              options={argOptionsForActive}
                              size="sm"
                              fullWidth
                              onChange={(nextT) =>
                                handleChangeArgType(aIdx, nextT)
                              }
                            />
                          </div>
                        ) : (
                          <span className="count-badge">{rawType} (保留)</span>
                        )}

                        {rawType === 'field_channel_id' && (
                          <span className="pack-studio-subtle" style={{ fontSize: 11.5 }}>
                            绑定本组件通道池（前缀{' '}
                            <code>{activeResolvedSection?.channelPool?.prefix ?? 'CH'}</code>
                            ，模板可用 <code>{`{{${name || 'CH'}:int}}`}</code> /{' '}
                            <code>{`{{${name || 'CH'}:channel_comment}}`}</code>）
                          </span>
                        )}

                        {rawType === 'input_value' && (
                          <div style={{ display: 'flex', gap: 6, flex: 1, minWidth: 160 }}>
                            <div style={{ width: 108, flexShrink: 0 }}>
                              <PolySelect<'none' | 'math_number' | 'text'>
                                ariaLabel={`参数 ${name} 阴影类型`}
                                value={shadowKind}
                                options={SHADOW_TYPE_OPTIONS}
                                size="sm"
                                fullWidth
                                onChange={(nextSk) =>
                                  updateActiveBlock((blk) => {
                                    const nextShadows = { ...(blk.shadows ?? {}) };
                                    if (nextSk === 'none') {
                                      delete nextShadows[name];
                                    } else if (nextSk === 'math_number') {
                                      nextShadows[name] = {
                                        type: 'math_number',
                                        value: Number(shadow?.value) || 0,
                                      };
                                    } else {
                                      nextShadows[name] = {
                                        type: 'text',
                                        value: String(shadow?.value ?? ''),
                                      };
                                    }
                                    return {
                                      ...blk,
                                      shadows:
                                        Object.keys(nextShadows).length > 0
                                          ? nextShadows
                                          : undefined,
                                    };
                                  })
                                }
                              />
                            </div>
                            {shadowKind !== 'none' && (
                              <input
                                type={shadowKind === 'math_number' ? 'number' : 'text'}
                                className="settings-input"
                                style={{ flex: 1, minWidth: 70 }}
                                value={String(shadow?.value ?? '')}
                                placeholder="默认阴影值"
                                onChange={(e) =>
                                  updateActiveBlock((blk) => ({
                                    ...blk,
                                    shadows: {
                                      ...(blk.shadows ?? {}),
                                      [name]:
                                        shadowKind === 'math_number'
                                          ? {
                                              type: 'math_number',
                                              value: Number(e.target.value) || 0,
                                            }
                                          : {
                                              type: 'text',
                                              value: e.target.value,
                                            },
                                    },
                                  }))
                                }
                              />
                            )}
                          </div>
                        )}

                        {rawType === 'field_input' && (
                          <input
                            type="text"
                            className="settings-input"
                            style={{ flex: 1 }}
                            value={String(arg.text ?? '')}
                            placeholder="默认文本"
                            onChange={(e) =>
                              updateActiveBlock((blk) => ({
                                ...blk,
                                args0: (blk.args0 ?? []).map((a, i) =>
                                  i === aIdx ? { ...a, text: e.target.value } : a,
                                ),
                              }))
                            }
                          />
                        )}

                        {rawType === 'field_number' && (
                          <input
                            type="number"
                            className="settings-input"
                            style={{ width: 96 }}
                            value={Number(arg.value ?? 0)}
                            onChange={(e) =>
                              updateActiveBlock((blk) => ({
                                ...blk,
                                args0: (blk.args0 ?? []).map((a, i) =>
                                  i === aIdx
                                    ? { ...a, value: Number(e.target.value) || 0 }
                                    : a,
                                ),
                              }))
                            }
                          />
                        )}

                        {rawType === 'field_dropdown' && (
                          <BufferedTextarea
                            className="settings-input pack-studio-mono"
                            style={{ flex: 1, minWidth: 160 }}
                            rows={2}
                            syncKey={`${safeSecIdx}-${safeBlkIdx}-${aIdx}`}
                            value={formatDropdownOptionsText(arg.options)}
                            title="每行一项，格式：展示名=代码值"
                            placeholder={'开启=true\n关闭=false'}
                            onChangeValue={(rawText) => {
                              const parsed = parseDropdownOptionsText(rawText);
                              updateActiveBlock((blk) => ({
                                ...blk,
                                args0: (blk.args0 ?? []).map((a, i) =>
                                  i === aIdx ? { ...a, options: parsed } : a,
                                ),
                                fields: {
                                  ...(blk.fields ?? {}),
                                  [name]: parsed[0]?.[1] ?? '',
                                },
                              }));
                            }}
                          />
                        )}

                        {rawType === 'field_checkbox' && (
                          <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5 }}>
                            <input
                              type="checkbox"
                              checked={Boolean(arg.checked)}
                              onChange={(e) =>
                                updateActiveBlock((blk) => ({
                                  ...blk,
                                  args0: (blk.args0 ?? []).map((a, i) =>
                                    i === aIdx ? { ...a, checked: e.target.checked } : a,
                                  ),
                                }))
                              }
                            />
                            <span>默认勾选</span>
                          </label>
                        )}

                        <button
                          type="button"
                          className="btn-ghost"
                          style={{ padding: '3px 5px', color: 'var(--danger)' }}
                          title={`删除参数 ${name}`}
                          onClick={() => handleRemoveArg(aIdx)}
                        >
                          <Trash2 size={12} />
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {activeBlock.kind === 'hat' && activeBlock.hat ? (
              <div className="pack-studio-card">
                <div className="pack-studio-card-head">
                  <div className="pack-studio-card-title">
                    事件回调帽块配置（hat · 顶层回调函数与路由分发）
                  </div>
                  {widgetEventSuggestions.length > 0 && (
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                      <span className="pack-studio-subtle" style={{ fontSize: 11 }}>
                        来自模拟控件事件：
                      </span>
                      {widgetEventSuggestions.map(([evName, inferredParams]) => (
                        <button
                          key={evName}
                          type="button"
                          className="pack-token-chip"
                          title={`填入事件名 ${evName}(${inferredParams.join(', ')})`}
                          onClick={() =>
                            updateActiveHat((h) => ({
                              ...h,
                              eventName: evName,
                              params:
                                inferredParams.length > 0 ? inferredParams : h.params,
                            }))
                          }
                        >
                          <Sparkles size={10} />
                          <span>{evName}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                <div className="pack-studio-grid-3">
                  <label className="pack-studio-field">
                    <span>顶层回调函数名 (eventName)</span>
                    <input
                      type="text"
                      className="settings-input pack-studio-mono"
                      value={activeBlock.hat.eventName}
                      placeholder="on_button"
                      onChange={(e) =>
                        updateActiveHat((h) => ({
                          ...h,
                          eventName: filterIdentInput(e.target.value, 48),
                        }))
                      }
                    />
                  </label>
                  <label className="pack-studio-field">
                    <span>回调形参 (params，逗号分隔)</span>
                    <BufferedTextInput
                      className="settings-input pack-studio-mono"
                      syncKey={`${safeSecIdx}-${safeBlkIdx}-hat-params`}
                      value={(activeBlock.hat.params ?? []).join(', ')}
                      placeholder="如：key, pressed 或 id"
                      onChangeValue={(rawText) => {
                        const rawParts = rawText
                          .split(',')
                          .map((p) => p.trim())
                          .filter(Boolean);
                        updateActiveHat((h) => ({
                          ...h,
                          params: rawParts,
                        }));
                      }}
                    />
                  </label>
                  <div className="pack-studio-field">
                    <span>路由聚合模式 (mode)</span>
                    <PolySelect<'singleton' | 'dispatch'>
                      ariaLabel="事件路由模式"
                      value={activeBlock.hat.mode}
                      options={HAT_MODE_OPTIONS}
                      size="sm"
                      fullWidth
                      onChange={(nextMode) =>
                        updateActiveBlock((blk) => {
                          if (!blk.hat) return blk;
                          const inferredParams =
                            nextMode === 'dispatch' &&
                            (blk.hat.params?.length ?? 0) === 0 &&
                            (blk.args0?.length ?? 0) > 0
                              ? (blk.args0 ?? [])
                                  .map((a) =>
                                    typeof a.name === 'string'
                                      ? a.name.toLowerCase()
                                      : '',
                                  )
                                  .filter((p) => /^[a-z_][a-z0-9_]*$/.test(p))
                              : blk.hat.params;
                          const nextHat: ExtensionHatSpec = {
                            ...blk.hat,
                            mode: nextMode,
                            params: inferredParams,
                          };
                          if (
                            nextMode === 'dispatch' &&
                            (!nextHat.condition ||
                              Object.keys(nextHat.condition).length === 0)
                          ) {
                            nextHat.condition = buildDefaultHatConditions({
                              ...blk,
                              hat: nextHat,
                            });
                          }
                          return { ...blk, hat: nextHat };
                        })
                      }
                    />
                  </div>
                </div>

                <div className="pack-studio-grid-3" style={{ marginTop: 10 }}>
                  <div className="pack-studio-field">
                    <span>作用域分类 (scopeCategory)</span>
                    <PolySelect<'event' | 'lifecycle' | 'function'>
                      ariaLabel="作用域分类"
                      value={activeBlock.hat.scopeCategory ?? 'event'}
                      options={SCOPE_CATEGORY_OPTIONS}
                      size="sm"
                      fullWidth
                      onChange={(v) =>
                        updateActiveHat((h) => ({ ...h, scopeCategory: v }))
                      }
                    />
                  </div>
                  <label className="pack-studio-field">
                    <span>作用域完整标题模板</span>
                    <input
                      type="text"
                      className="settings-input"
                      value={activeBlock.hat.scopeLabelTemplate ?? ''}
                      placeholder="如：on_button · 按键 {{KEY}}"
                      onChange={(e) =>
                        updateActiveHat((h) => ({
                          ...h,
                          scopeLabelTemplate: e.target.value || undefined,
                        }))
                      }
                    />
                  </label>
                  <label className="pack-studio-field">
                    <span>作用域简短徽标</span>
                    <input
                      type="text"
                      className="settings-input"
                      value={activeBlock.hat.scopeShortTemplate ?? ''}
                      placeholder="如：按键{{KEY}}"
                      onChange={(e) =>
                        updateActiveHat((h) => ({
                          ...h,
                          scopeShortTemplate: e.target.value || undefined,
                        }))
                      }
                    />
                  </label>
                </div>

                <div style={{ marginTop: 10, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
                  <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                    <input
                      type="checkbox"
                      checked={activeBlock.hat.keepsAlive !== false}
                      onChange={(e) =>
                        updateActiveHat((h) => ({
                          ...h,
                          keepsAlive: e.target.checked,
                        }))
                      }
                    />
                    <span>常驻等待外部事件 (keepsAlive · 外部按键/串口事件建议勾选，周期/定时可取消)</span>
                  </label>
                  {activeBlock.hat.mode === 'dispatch' && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ fontSize: 11.5, padding: '2px 7px' }}
                      onClick={() => setShowHatAdvanced((v) => !v)}
                    >
                      {showHatAdvanced ? '收起高级路由选项' : '展开高级路由选项 (拆分前缀 / 尾注)'}
                    </button>
                  )}
                </div>

                {activeBlock.hat.mode === 'dispatch' && (
                  <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                    <div className="pack-studio-card-head">
                      <div className="pack-studio-card-title" style={{ fontSize: 12 }}>
                        dispatch 分支条件模板（按已注册语言动态派生）
                      </div>
                      <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                        <button
                          type="button"
                          className="btn-outline"
                          style={{ fontSize: 11, padding: '2px 7px' }}
                          onClick={() =>
                            updateActiveBlock((blk) => {
                              if (!blk.hat) return blk;
                              const nextParams =
                                (blk.hat.params?.length ?? 0) === 0 &&
                                (blk.args0?.length ?? 0) > 0
                                  ? (blk.args0 ?? [])
                                      .map((a) =>
                                        typeof a.name === 'string'
                                          ? a.name.toLowerCase()
                                          : '',
                                      )
                                      .filter((p) => /^[a-z_][a-z0-9_]*$/.test(p))
                                  : blk.hat.params;
                              const nextHat: ExtensionHatSpec = {
                                ...blk.hat,
                                params: nextParams,
                              };
                              nextHat.condition = buildDefaultHatConditions({
                                ...blk,
                                hat: nextHat,
                              });
                              return { ...blk, hat: nextHat };
                            })
                          }
                        >
                          <Wand2 size={10} />
                          <span>按参数自动生成条件</span>
                        </button>
                        {(activeBlock.args0 ?? []).map((arg) => {
                          const name = String(arg.name ?? '');
                          const type = String(arg.type ?? '');
                          if (!name) return null;
                          const token =
                            type === 'field_number' || type === 'field_channel_id'
                              ? `{{${name}:int}}`
                              : type === 'field_checkbox'
                                ? `{{${name}:bool}}`
                                : `{{${name}:json}}`;
                          return (
                            <button
                              key={name}
                              type="button"
                              className="pack-token-chip"
                              onClick={() =>
                                handleAppendPlaceholder(previewLang, token)
                              }
                            >
                              <Sparkles size={10} />
                              <span>{token}</span>
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="pack-studio-grid-2" style={{ marginBottom: 8 }}>
                      <label className="pack-studio-field">
                        <span>防重分支键模板 (duplicateKeyTemplate)</span>
                        <input
                          type="text"
                          className="settings-input pack-studio-mono"
                          value={activeBlock.hat.duplicateKeyTemplate ?? ''}
                          placeholder="如：{{KEY}}:{{EDGE}} 或 {{ID:int}}"
                          onChange={(e) =>
                            updateActiveHat((h) => ({
                              ...h,
                              duplicateKeyTemplate: e.target.value || undefined,
                            }))
                          }
                        />
                      </label>
                      {showHatAdvanced && (
                        <label className="pack-studio-field">
                          <span>独立分支函数提取前缀 (extractBranchFnPrefix)</span>
                          <input
                            type="text"
                            className="settings-input pack-studio-mono"
                            value={activeBlock.hat.extractBranchFnPrefix ?? ''}
                            placeholder="留空内联；如 on_timer_"
                            onChange={(e) =>
                              updateActiveHat((h) => ({
                                ...h,
                                extractBranchFnPrefix:
                                  filterIdentInput(e.target.value, 32) || undefined,
                              }))
                            }
                          />
                        </label>
                      )}
                    </div>

                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {dialects.map((d) => {
                        const condVal = activeBlock.hat?.condition?.[d.id] ?? '';
                        const isFocused = previewLang === d.id;
                        return (
                          <div
                            key={d.id}
                            className={`pack-lang-tpl-row ${isFocused ? 'focused' : ''}`}
                            onFocus={() => setPreviewLang(d.id)}
                          >
                            <div className="pack-lang-tpl-head">
                              <span style={{ fontWeight: 600, fontSize: 12 }}>
                                {d.displayName} <code>.{d.extension}</code> 条件
                              </span>
                            </div>
                            <input
                              type="text"
                              className="settings-input pack-studio-mono"
                              value={condVal}
                              placeholder={`如：key == {{KEY:json}}`}
                              onChange={(e) => {
                                const nextVal = e.target.value;
                                updateActiveHat((h) => {
                                  const nextCond = { ...(h.condition ?? {}) };
                                  if (nextVal.trim()) {
                                    nextCond[d.id] = nextVal;
                                  } else {
                                    delete nextCond[d.id];
                                  }
                                  return {
                                    ...h,
                                    condition:
                                      Object.keys(nextCond).length > 0
                                        ? nextCond
                                        : undefined,
                                  };
                                });
                              }}
                            />
                            {showHatAdvanced && (
                              <input
                                type="text"
                                className="settings-input pack-studio-mono"
                                style={{ fontSize: 11.5 }}
                                value={activeBlock.hat?.branchComment?.[d.id] ?? ''}
                                placeholder="可选分支行尾注释模板（如 {{TIMER_ID:channel_comment}}）"
                                onChange={(e) => {
                                  const nextVal = e.target.value;
                                  updateActiveHat((h) => {
                                    const nextC = { ...(h.branchComment ?? {}) };
                                    if (nextVal.trim()) {
                                      nextC[d.id] = nextVal;
                                    } else {
                                      delete nextC[d.id];
                                    }
                                    return {
                                      ...h,
                                      branchComment:
                                        Object.keys(nextC).length > 0
                                          ? nextC
                                          : undefined,
                                    };
                                  });
                                }}
                              />
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                <div style={{ marginTop: 12, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
                  <div className="pack-studio-card-title" style={{ fontSize: 12, marginBottom: 6 }}>
                    多语言事件回调实时生成预览
                  </div>
                  <div className="pack-studio-grid-3">
                    {dialects.map((d) => (
                      <div key={d.id} className="pack-hat-preview-card">
                        <div className="pack-hat-preview-lang">
                          {d.displayName} <code>.{d.extension}</code>
                        </div>
                        <pre className="pack-hat-preview-code">
                          {renderBlockPreviewCode(
                            activeBlock,
                            d.id,
                            activeResolvedSection,
                          )}
                        </pre>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <div className="pack-studio-card">
                <div className="pack-studio-card-head">
                  <div className="pack-studio-card-title">
                    多语言代码生成模板（至少填写 1 门目标语言）
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
                    {(activeBlock.args0 ?? []).map((arg) => {
                      const name = String(arg.name ?? '');
                      const type = String(arg.type ?? '');
                      if (!name) return null;
                      const tokens =
                        type === 'field_channel_id'
                          ? [`{{${name}:int}}`, `{{${name}:channel_comment}}`]
                          : type === 'field_input'
                            ? [`{{${name}:json}}`]
                            : type === 'field_checkbox'
                              ? [`{{${name}:bool}}`]
                              : type === 'field_number'
                                ? [`{{${name}:int}}`]
                                : [`{{${name}}}`];
                      return tokens.map((tok) => (
                        <button
                          key={`${name}-${tok}`}
                          type="button"
                          className="pack-token-chip"
                          title={`点击插入 ${tok} 到当前聚焦语言模板`}
                          onClick={() =>
                            handleAppendPlaceholder(previewLang, tok)
                          }
                        >
                          <Sparkles size={10} />
                          <span>{tok}</span>
                        </button>
                      ));
                    })}
                  </div>
                </div>

                <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                  {dialects.map((d) => {
                    const tplVal = activeBlock.code?.[d.id]?.template ?? '';
                    const isFocused = previewLang === d.id;
                    return (
                      <div
                        key={d.id}
                        className={`pack-lang-tpl-row ${isFocused ? 'focused' : ''}`}
                        onFocus={() => setPreviewLang(d.id)}
                      >
                        <div className="pack-lang-tpl-head">
                          <span style={{ fontWeight: 600, fontSize: 12 }}>
                            {d.displayName} <code>.{d.extension}</code>
                          </span>
                          <code className="pack-lang-preview-out">
                            {renderBlockPreviewCode(
                              activeBlock,
                              d.id,
                              activeResolvedSection,
                            )}
                          </code>
                        </div>
                        <input
                          type="text"
                          className="settings-input pack-studio-mono"
                          value={tplVal}
                          placeholder={`留空表示此积木暂不提供 ${d.shortLabel} 代码`}
                          onChange={(e) => {
                            const nextVal = e.target.value;
                            updateActiveBlock((blk) => {
                              const nextCode = { ...(blk.code ?? {}) };
                              if (nextVal.trim()) {
                                nextCode[d.id] = {
                                  ...(nextCode[d.id] ?? {}),
                                  template: nextVal,
                                };
                              } else {
                                delete nextCode[d.id];
                              }
                              return { ...blk, code: nextCode };
                            });
                          }}
                        />
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
