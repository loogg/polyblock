import {
  ArrowDown,
  ArrowUp,
  Copy,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { backendRegistry } from '../../core/backends/registry';
import { parseExtensionBlockMessage } from '../../core/extensions/registry';
import type {
  ExtensionBlockDef,
  PolyExtensionPack,
} from '../../core/extensions/types';
import { PolySelect, type PolySelectOption } from '../PolySelect';
import {
  createNewBlockInSection,
  renderBlockPreviewCode,
  sanitizeIdentifier,
  type EditableArgKind,
} from './packStudioTypes';

interface PackStudioBlocksTabProps {
  draft: PolyExtensionPack;
  onChangeDraft: (updater: (prev: PolyExtensionPack) => PolyExtensionPack) => void;
}

const KIND_OPTIONS: Array<PolySelectOption<'statement' | 'value'>> = [
  { value: 'statement', label: '语句块 (statement · 上下拼接)' },
  { value: 'value', label: '表达式块 (value · 返回值)' },
];

const OUTPUT_TYPE_OPTIONS: Array<PolySelectOption<string>> = [
  { value: 'any', label: '任意类型 (null)' },
  { value: 'Number', label: '数字 (Number)' },
  { value: 'String', label: '文本 (String)' },
  { value: 'Boolean', label: '布尔 (Boolean)' },
];

const ARG_TYPE_OPTIONS: Array<PolySelectOption<EditableArgKind>> = [
  { value: 'input_value', label: '值插槽 (input_value)' },
  { value: 'field_dropdown', label: '下拉框 (field_dropdown)' },
  { value: 'field_input', label: '文本框 (field_input)' },
  { value: 'field_number', label: '数字框 (field_number)' },
  { value: 'field_checkbox', label: '勾选框 (field_checkbox)' },
];

const SHADOW_TYPE_OPTIONS: Array<PolySelectOption<'none' | 'math_number' | 'text'>> = [
  { value: 'text', label: '默认文本' },
  { value: 'math_number', label: '默认数字' },
  { value: 'none', label: '无默认阴影' },
];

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
}: PackStudioBlocksTabProps) {
  const [sectionIdx, setSectionIdx] = useState(0);
  const [blockIdx, setBlockIdx] = useState(0);
  const dialects = backendRegistry.listDialects();
  const [previewLang, setPreviewLang] = useState<string>(
    () => dialects[0]?.id ?? 'lua',
  );

  const safeSecIdx = Math.min(sectionIdx, Math.max(0, draft.sections.length - 1));
  const activeSection = draft.sections[safeSecIdx];
  const blocks = activeSection?.blocks ?? [];
  const safeBlkIdx = Math.min(blockIdx, Math.max(0, blocks.length - 1));
  const activeBlock: ExtensionBlockDef | undefined = blocks[safeBlkIdx];

  useEffect(() => {
    if (sectionIdx !== safeSecIdx) setSectionIdx(safeSecIdx);
    if (blockIdx !== safeBlkIdx) setBlockIdx(safeBlkIdx);
  }, [sectionIdx, safeSecIdx, blockIdx, safeBlkIdx]);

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

  const handleAddBlock = (kind: 'statement' | 'value') => {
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
    if (!activeBlock || activeBlock.kind === 'hat') return;
    updateActiveBlock((blk) => {
      const existing = blk.args0 ?? [];
      const usedNames = new Set(
        existing.map((a) => String(a.name ?? '')).filter(Boolean),
      );
      let idx = existing.length + 1;
      let nextName = `ARG${idx}`;
      while (usedNames.has(nextName)) {
        idx += 1;
        nextName = `ARG${idx}`;
      }
      const nextArgs = [...existing, { type: 'input_value', name: nextName }];
      const placeholderIdx = nextArgs.length;
      const nextMsg = blk.message0.includes(`%${placeholderIdx}`)
        ? blk.message0
        : `${blk.message0.trim()} %${placeholderIdx}`.trim();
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

  const handleRenameArg = (argIndex: number, rawName: string) => {
    const clean = sanitizeIdentifier(rawName.toUpperCase(), `ARG${argIndex + 1}`);
    updateActiveBlock((blk) => {
      const args = [...(blk.args0 ?? [])];
      const old = args[argIndex];
      if (!old) return blk;
      const oldName = String(old.name ?? '');
      if (oldName === clean) return blk;
      args[argIndex] = { ...old, name: clean };

      const nextShadows = { ...(blk.shadows ?? {}) };
      if (oldName && oldName in nextShadows) {
        nextShadows[clean] = nextShadows[oldName];
        delete nextShadows[oldName];
      }
      const nextFields = { ...(blk.fields ?? {}) };
      if (oldName && oldName in nextFields) {
        nextFields[clean] = nextFields[oldName];
        delete nextFields[oldName];
      }
      const nextCode = { ...(blk.code ?? {}) };
      if (oldName) {
        const re = new RegExp(`\\{\\{${oldName}(?::([a-z0-9_:]+))?\\}\\}`, 'g');
        for (const [lang, entry] of Object.entries(nextCode)) {
          if (entry?.template) {
            nextCode[lang] = {
              ...entry,
              template: entry.template.replace(
                re,
                (_m, mod?: string) => (mod ? `{{${clean}:${mod}}}` : `{{${clean}}}`),
              ),
            };
          }
        }
      }

      return {
        ...blk,
        args0: args,
        shadows: Object.keys(nextShadows).length > 0 ? nextShadows : undefined,
        fields: Object.keys(nextFields).length > 0 ? nextFields : undefined,
        code: nextCode,
      };
    });
  };

  const handleRemoveArg = (argIndex: number) => {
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
      // Re-index `%k` placeholders in message0 safely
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

  const handleAppendPlaceholder = (langId: string, token: string) => {
    updateActiveBlock((blk) => {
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
    ? parseExtensionBlockMessage(activeBlock)
    : [];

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
            style={{ flex: 1, justifyContent: 'center', fontSize: 11.5, padding: '4px 6px' }}
            onClick={() => handleAddBlock('statement')}
          >
            <Plus size={11} />
            <span>语句块</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            style={{ flex: 1, justifyContent: 'center', fontSize: 11.5, padding: '4px 6px' }}
            onClick={() => handleAddBlock('value')}
          >
            <Plus size={11} />
            <span>表达式</span>
          </button>
        </div>

        <div className="pack-studio-block-list">
          {blocks.map((blk, idx) => (
            <button
              key={`${blk.type}-${idx}`}
              type="button"
              className={`pack-studio-block-item ${idx === safeBlkIdx ? 'active' : ''}`}
              onClick={() => setBlockIdx(idx)}
            >
              <span className={`pack-kind-dot kind-${blk.kind}`}>
                {blk.kind === 'value' ? '值' : blk.kind === 'hat' ? '帽' : '语'}
              </span>
              <span className="pack-studio-block-item-text">
                <strong>{blk.message0}</strong>
                <code>{blk.type}</code>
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
                    background: activeSection?.color ?? draft.color,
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

            {activeBlock.kind === 'hat' ? (
              <div className="pack-studio-card">
                <div className="pack-studio-card-title">
                  事件回调帽块（高级声明 · 无损保留）
                </div>
                <p className="settings-hint" style={{ marginBottom: 10 }}>
                  此积木为顶层事件帽块（<code>{activeBlock.hat?.eventName}</code> ·{' '}
                  <code>{activeBlock.hat?.mode}</code>），保存时会自动无损保留全部路由条件与参数声明；以下可微调展示文案与提示。
                </p>
                <div className="pack-studio-grid-2">
                  <label className="pack-studio-field">
                    <span>展示文案 (message0)</span>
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
                    <span>悬浮提示 (tooltip)</span>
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
              </div>
            ) : (
              <>
                <div className="pack-studio-card">
                  <div className="pack-studio-grid-3">
                    <label className="pack-studio-field">
                      <span>积木唯一 ID (type)</span>
                      <input
                        type="text"
                        className="settings-input pack-studio-mono"
                        value={activeBlock.type}
                        onChange={(e) =>
                          updateActiveBlock((b) => ({
                            ...b,
                            type: sanitizeIdentifier(e.target.value, b.type),
                          }))
                        }
                      />
                    </label>
                    <div className="pack-studio-field">
                      <span>积木形态 (kind)</span>
                      <PolySelect<'statement' | 'value'>
                        ariaLabel="积木形态"
                        value={activeBlock.kind}
                        options={KIND_OPTIONS}
                        size="sm"
                        fullWidth
                        onChange={(nextKind) =>
                          updateActiveBlock((b) => ({
                            ...b,
                            kind: nextKind,
                            outputType:
                              nextKind === 'value'
                                ? (b.outputType === undefined ? null : b.outputType)
                                : undefined,
                          }))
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

                  {(activeBlock.args0 ?? []).length === 0 ? (
                    <div className="pack-studio-subtle">
                      无参数积木（如 <code>device.reset()</code>）；点击右上角「添加参数」可增加值插槽、下拉菜单或数字输入框。
                    </div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                      {(activeBlock.args0 ?? []).map((arg, aIdx) => {
                        const rawType = String(arg.type ?? 'input_value');
                        const name = String(arg.name ?? `ARG${aIdx + 1}`);
                        const isEditableKind = ARG_TYPE_OPTIONS.some(
                          (o) => o.value === rawType,
                        );
                        const shadow = activeBlock.shadows?.[name];
                        const shadowKind: 'none' | 'math_number' | 'text' = shadow
                          ? shadow.type
                          : 'none';
                        return (
                          <div key={`${name}-${aIdx}`} className="pack-studio-arg-row">
                            <span className="pack-arg-index">%{aIdx + 1}</span>
                            <input
                              type="text"
                              className="settings-input pack-studio-mono"
                              style={{ width: 96 }}
                              value={name}
                              title="模板参数名（在下方代码模板中写作 {{NAME}}）"
                              onChange={(e) => handleRenameArg(aIdx, e.target.value)}
                            />
                            {isEditableKind ? (
                              <div style={{ width: 168, flexShrink: 0 }}>
                                <PolySelect<EditableArgKind>
                                  ariaLabel={`参数 ${name} 类型`}
                                  value={rawType as EditableArgKind}
                                  options={ARG_TYPE_OPTIONS}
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
                              <textarea
                                className="settings-input pack-studio-mono"
                                style={{ flex: 1, minWidth: 160 }}
                                rows={2}
                                value={formatDropdownOptionsText(arg.options)}
                                title="每行一项，格式：展示名=代码值"
                                placeholder={'开启=true\n关闭=false'}
                                onChange={(e) => {
                                  const parsed = parseDropdownOptionsText(e.target.value);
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
                        const suggestedToken =
                          type === 'field_input'
                            ? `{{${name}:json}}`
                            : type === 'field_checkbox'
                              ? `{{${name}:bool}}`
                              : type === 'field_number' || type === 'field_channel_id'
                                ? `{{${name}:int}}`
                                : `{{${name}}}`;
                        return (
                          <button
                            key={name}
                            type="button"
                            className="pack-token-chip"
                            title={`点击插入 ${suggestedToken} 到当前预览语言模板`}
                            onClick={() =>
                              handleAppendPlaceholder(previewLang, suggestedToken)
                            }
                          >
                            <Sparkles size={10} />
                            <span>{suggestedToken}</span>
                          </button>
                        );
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
                              {renderBlockPreviewCode(activeBlock, d.id)}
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
              </>
            )}
          </>
        ) : null}
      </div>
    </div>
  );
}
