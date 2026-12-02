import { Plus, RefreshCw, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { backendRegistry } from '../../core/backends/registry';
import { CORE_TOOLBOX_ORDERS } from '../../core/blocks/catalog';
import type {
  CategoryTargetSpec,
  ExtensionSectionSpec,
  PolyExtensionPack,
} from '../../core/extensions/types';
import { PolySelect, type PolySelectOption } from '../PolySelect';
import { BufferedTextarea } from './BufferedFields';
import {
  PACK_COLOR_PRESETS,
  buildDefaultImportsForModule,
  createNewBlockInSection,
  filterSectionIdInput,
  resolvePreferredModuleName,
  sanitizeIdentifier,
} from './packStudioTypes';

interface PackStudioMetaTabProps {
  draft: PolyExtensionPack;
  idLocked: boolean;
  onRenamePackId: (rawNextId: string) => void;
  onChangeDraft: (updater: (prev: PolyExtensionPack) => PolyExtensionPack) => void;
}

const CATEGORY_TARGET_OPTIONS: Array<PolySelectOption<CategoryTargetSpec>> = [
  { value: 'own', label: '独立侧边栏分类' },
  ...CORE_TOOLBOX_ORDERS.map((c) => ({
    value: c.id as CategoryTargetSpec,
    label: `并入「${c.label}」(#${c.order})`,
  })),
];

export function PackStudioMetaTab({
  draft,
  idLocked,
  onRenamePackId,
  onChangeDraft,
}: PackStudioMetaTabProps) {
  const [tagInput, setTagInput] = useState('');
  const dialects = backendRegistry.listDialects();
  const preferredModName = resolvePreferredModuleName(draft);

  const handleAddTag = () => {
    const clean = tagInput.trim().slice(0, 12);
    if (!clean) return;
    onChangeDraft((prev) => {
      const existing = prev.tags ?? [];
      if (existing.includes(clean) || existing.length >= 6) return prev;
      return { ...prev, tags: [...existing, clean] };
    });
    setTagInput('');
  };

  const handleRemoveTag = (tag: string) => {
    onChangeDraft((prev) => ({
      ...prev,
      tags: (prev.tags ?? []).filter((t) => t !== tag),
    }));
  };

  const handleUpdateImports = (langId: string, rawMultiline: string) => {
    const lines = rawMultiline
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    onChangeDraft((prev) => {
      const nextImports = { ...(prev.imports ?? {}) };
      if (lines.length > 0) {
        nextImports[langId] = lines;
      } else {
        delete nextImports[langId];
      }
      return {
        ...prev,
        imports: Object.keys(nextImports).length > 0 ? nextImports : undefined,
      };
    });
  };

  const handleUpdateSection = (
    idx: number,
    patch: Partial<ExtensionSectionSpec>,
  ) => {
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((s, i) => (i === idx ? { ...s, ...patch } : s)),
    }));
  };

  const handleAddSection = () => {
    onChangeDraft((prev) => {
      const used = new Set(prev.sections.map((s) => s.id));
      let nextSecId = `part_${prev.sections.length + 1}`;
      let seq = prev.sections.length + 2;
      while (used.has(nextSecId)) {
        nextSecId = `part_${seq}`;
        seq += 1;
      }
      const nextIdx = prev.sections.length;
      const nextLabel = `组件${nextIdx + 1}`;
      const newSec: ExtensionSectionSpec = {
        id: nextSecId,
        label: nextLabel,
        visible: true,
        categoryTarget: 'own',
        toolboxOrder: 130 + nextIdx * 5,
        color: prev.color,
        blocks: [createNewBlockInSection(prev, 'statement', nextIdx, nextLabel)],
      };
      return {
        ...prev,
        sections: [...prev.sections, newSec],
      };
    });
  };

  const handleRemoveSection = (idx: number) => {
    onChangeDraft((prev) => {
      if (prev.sections.length <= 1) return prev;
      return {
        ...prev,
        sections: prev.sections.filter((_, i) => i !== idx),
      };
    });
  };

  return (
    <div className="pack-studio-stack">
      <div className="pack-studio-card">
        <div className="pack-studio-card-title">基础标识与外观</div>
        <div className="pack-studio-grid-2">
          <label className="pack-studio-field">
            <span>扩展包 ID（2~48 位字母 / 数字 / - / _）</span>
            <input
              type="text"
              className="settings-input pack-studio-mono"
              value={draft.id}
              disabled={idLocked}
              placeholder="my-sensor-pack"
              onChange={(e) => onRenamePackId(e.target.value)}
            />
          </label>
          <label className="pack-studio-field">
            <span>展示名称</span>
            <input
              type="text"
              className="settings-input"
              value={draft.name}
              placeholder="如：Modbus 传感器包"
              onChange={(e) =>
                onChangeDraft((prev) => ({ ...prev, name: e.target.value }))
              }
            />
          </label>
          <label className="pack-studio-field">
            <span>语义版本号</span>
            <input
              type="text"
              className="settings-input"
              value={draft.packVersion}
              placeholder="1.0.0"
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  packVersion: e.target.value.trim(),
                }))
              }
            />
          </label>
          <label className="pack-studio-field">
            <span>卡片图标缩写（1~6 字）</span>
            <input
              type="text"
              className="settings-input"
              value={draft.iconLabel}
              maxLength={6}
              placeholder="传感"
              onChange={(e) =>
                onChangeDraft((prev) => ({
                  ...prev,
                  iconLabel: e.target.value.slice(0, 6),
                }))
              }
            />
          </label>
        </div>

        <label className="pack-studio-field" style={{ marginTop: 10 }}>
          <span>功能描述</span>
          <textarea
            className="settings-input"
            rows={2}
            value={draft.description}
            placeholder="简要说明该扩展包对应的固件模块、适用场景与导出行为"
            onChange={(e) =>
              onChangeDraft((prev) => ({ ...prev, description: e.target.value }))
            }
          />
        </label>

        <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
          <div className="pack-studio-field">
            <span>主题主色</span>
            <div className="pack-color-row">
              {PACK_COLOR_PRESETS.map((c) => (
                <button
                  key={c}
                  type="button"
                  className={`pack-color-swatch ${draft.color.toLowerCase() === c ? 'active' : ''}`}
                  style={{ background: c }}
                  title={c}
                  aria-label={`选择颜色 ${c}`}
                  onClick={() =>
                    onChangeDraft((prev) => ({
                      ...prev,
                      color: c,
                      sections:
                        prev.sections.length === 1
                          ? [{ ...prev.sections[0], color: c }]
                          : prev.sections,
                    }))
                  }
                />
              ))}
              <input
                type="color"
                aria-label="自定义主题色"
                value={/^#[0-9a-fA-F]{6}$/.test(draft.color) ? draft.color : '#0284c7'}
                onChange={(e) =>
                  onChangeDraft((prev) => ({ ...prev, color: e.target.value }))
                }
                style={{ width: 28, height: 24, border: 'none', background: 'none', cursor: 'pointer' }}
              />
            </div>
          </div>

          <div className="pack-studio-field">
            <span>标签（最多 6 个）</span>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', alignItems: 'center' }}>
              {(draft.tags ?? []).map((t) => (
                <span key={t} className="pack-studio-tag-pill">
                  <span>{t}</span>
                  <button
                    type="button"
                    aria-label={`移除标签 ${t}`}
                    onClick={() => handleRemoveTag(t)}
                  >
                    ×
                  </button>
                </span>
              ))}
              {(draft.tags ?? []).length < 6 && (
                <div style={{ display: 'inline-flex', gap: 4 }}>
                  <input
                    type="text"
                    className="settings-input"
                    style={{ width: 106, padding: '3px 7px', fontSize: 11.5 }}
                    value={tagInput}
                    maxLength={12}
                    placeholder="添加标签..."
                    onChange={(e) => setTagInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        handleAddTag();
                      }
                    }}
                  />
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ padding: '3px 7px', fontSize: 11.5 }}
                    onClick={handleAddTag}
                  >
                    <Plus size={11} />
                  </button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <div className="pack-studio-card">
        <div className="pack-studio-card-head">
          <div>
            <div className="pack-studio-card-title">包级默认顶部导入（imports，按已注册语言动态派生）</div>
            <div className="pack-studio-subtle" style={{ marginTop: 2 }}>
              每行一条导入语句，包内普通积木自动继承并按内容全局去重；扩展包 ID 与固件模块名可独立命名
            </div>
          </div>
          <button
            type="button"
            className="btn-outline"
            style={{ fontSize: 11.5, padding: '3px 8px', flexShrink: 0 }}
            title={`按当前模块名 "${preferredModName}" 为所有已注册语言一键生成标准顶部导入`}
            onClick={() =>
              onChangeDraft((prev) => ({
                ...prev,
                imports: buildDefaultImportsForModule(
                  resolvePreferredModuleName(prev),
                ),
              }))
            }
          >
            <RefreshCw size={11} />
            <span>按模块名生成 ({preferredModName})</span>
          </button>
        </div>
        <div className="pack-studio-grid-3">
          {dialects.map((d) => (
            <label key={d.id} className="pack-studio-field">
              <span>
                {d.displayName} (<code>.{d.extension}</code>)
              </span>
              <BufferedTextarea
                className="settings-input pack-studio-mono"
                rows={2}
                syncKey={`imports-${d.id}`}
                value={(draft.imports?.[d.id] ?? []).join('\n')}
                placeholder={
                  d.libBinding
                    ? d.libBinding.formatImport(
                        sanitizeIdentifier(draft.id.replace(/-/g, '_'), 'mod'),
                      )
                    : ''
                }
                onChangeValue={(raw) => handleUpdateImports(d.id, raw)}
              />
            </label>
          ))}
        </div>
      </div>

      <div className="pack-studio-card">
        <div className="pack-studio-card-head">
          <div className="pack-studio-card-title">
            工具箱组件与落位（sections · 共 {draft.sections.length} 个组件）
          </div>
          <button
            type="button"
            className="btn-outline"
            style={{ fontSize: 11.5, padding: '3px 8px' }}
            onClick={handleAddSection}
          >
            <Plus size={12} />
            <span>新增组件</span>
          </button>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {draft.sections.map((sec, idx) => {
            const target: CategoryTargetSpec = sec.categoryTarget ?? 'own';
            const pool = sec.handleConfigs?.find((c) => c.kind === 'channel-pool');
            return (
              <div key={`sec-${idx}`} className="pack-studio-section-row">
                <div className="pack-studio-grid-4">
                  <label className="pack-studio-field">
                    <span>组件 ID</span>
                    <input
                      type="text"
                      className="settings-input pack-studio-mono"
                      value={sec.id}
                      placeholder="main"
                      onChange={(e) =>
                        handleUpdateSection(idx, {
                          id: filterSectionIdInput(e.target.value),
                        })
                      }
                    />
                  </label>
                  <label className="pack-studio-field">
                    <span>侧边栏分类名</span>
                    <input
                      type="text"
                      className="settings-input"
                      value={sec.label}
                      maxLength={12}
                      onChange={(e) =>
                        handleUpdateSection(idx, {
                          label: e.target.value.slice(0, 12),
                        })
                      }
                    />
                  </label>
                  <div className="pack-studio-field">
                    <span>侧边栏落位</span>
                    <PolySelect<CategoryTargetSpec>
                      ariaLabel={`组件 ${sec.label} 侧边栏落位`}
                      value={target}
                      options={CATEGORY_TARGET_OPTIONS}
                      size="sm"
                      fullWidth
                      onChange={(nextTarget) =>
                        handleUpdateSection(idx, { categoryTarget: nextTarget })
                      }
                    />
                  </div>
                  <label className="pack-studio-field">
                    <span>排序号（仅独立分类）</span>
                    <input
                      type="number"
                      className="settings-input"
                      min={0}
                      max={9999}
                      disabled={target !== 'own'}
                      value={sec.toolboxOrder ?? 100}
                      onChange={(e) =>
                        handleUpdateSection(idx, {
                          toolboxOrder: Math.max(
                            0,
                            Math.min(9999, Math.trunc(Number(e.target.value) || 100)),
                          ),
                        })
                      }
                    />
                  </label>
                </div>

                <div className="pack-studio-grid-2" style={{ marginTop: 8 }}>
                  <label className="pack-studio-field">
                    <span>组件说明（可选，悬浮组件开关显示）</span>
                    <input
                      type="text"
                      className="settings-input"
                      value={sec.description ?? ''}
                      placeholder="简要描述本组件提供的能力范围"
                      onChange={(e) =>
                        handleUpdateSection(idx, {
                          description: e.target.value || undefined,
                        })
                      }
                    />
                  </label>
                  <div className="pack-studio-field" style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 12 }}>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, paddingBottom: 5 }}>
                      <input
                        type="checkbox"
                        checked={sec.visible !== false}
                        onChange={(e) =>
                          handleUpdateSection(idx, { visible: e.target.checked })
                        }
                      />
                      <span>在左侧工具箱显示</span>
                    </label>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 12, paddingBottom: 3 }}>
                      <span>组件色</span>
                      <input
                        type="color"
                        aria-label={`组件 ${sec.label} 颜色`}
                        value={
                          /^#[0-9a-fA-F]{6}$/.test(sec.color ?? '')
                            ? sec.color!
                            : draft.color
                        }
                        onChange={(e) =>
                          handleUpdateSection(idx, { color: e.target.value })
                        }
                        style={{ width: 26, height: 22, border: 'none', background: 'none', cursor: 'pointer' }}
                      />
                    </label>
                  </div>
                </div>

                <div className="pack-studio-section-foot">
                  <span className="pack-studio-subtle">
                    含 {sec.blocks.length} 个积木
                    {pool
                      ? ` · 通道池 ${pool.prefix ?? 'CH'}0~${pool.max - 1}`
                      : ''}
                    {sec.runtimeMonitor ? ` · 运行监控 (${sec.runtimeMonitor})` : ''}
                  </span>
                  {draft.sections.length > 1 && (
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ color: 'var(--danger)', padding: '2px 6px', fontSize: 11.5 }}
                      onClick={() => handleRemoveSection(idx)}
                    >
                      <Trash2 size={12} />
                      <span>删除组件</span>
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
