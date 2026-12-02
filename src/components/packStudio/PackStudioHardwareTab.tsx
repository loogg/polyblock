import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { resolveTricolorState } from '../../core/extensions/simState';
import type {
  HandleChannelPoolConfigSpec,
  PolyExtensionPack,
  RuntimeMonitorKind,
  SimWidgetKind,
  SimWidgetSpec,
} from '../../core/extensions/types';
import { PolySelect, type PolySelectOption } from '../PolySelect';
import { BufferedTextarea, BufferedTextInput } from './BufferedFields';
import {
  PACK_COLOR_PRESETS,
  SIM_WIDGET_KIND_META,
  buildSandboxMockScaffoldForPack,
  convertSimWidgetKind,
  createDefaultChannelPool,
  createDefaultSimWidget,
  filterIdentInput,
  filterSimKeyInput,
  removeSimWidgetInPack,
  renameSimWidgetKeyInPack,
} from './packStudioTypes';

interface PackStudioHardwareTabProps {
  draft: PolyExtensionPack;
  onChangeDraft: (updater: (prev: PolyExtensionPack) => PolyExtensionPack) => void;
  onNotify: (msg: string) => void;
  onJumpToScriptsTab: () => void;
}

const WIDGET_KIND_OPTIONS: Array<PolySelectOption<SimWidgetKind>> =
  SIM_WIDGET_KIND_META.map((m) => ({
    value: m.kind,
    label: `${m.label} (${m.kind})`,
  }));

const WIDGET_SHORT_BADGE: Record<SimWidgetKind, string> = {
  led: '灯',
  tricolor: '三色',
  rgb: 'RGB',
  bar: '条',
  screen: '屏',
  slider: '滑',
  toggle: '关',
  button: '键',
};

const TRICOLOR_DEFAULT_OPTIONS: Array<PolySelectOption<string>> = [
  { value: '#1e293b', label: '关闭 (OFF)' },
  { value: '#ef4444', label: '红灯 (#ef4444)' },
  { value: '#10b981', label: '绿灯 (#10b981)' },
  { value: '#3b82f6', label: '蓝灯 (#3b82f6)' },
];

const EMIT_TRIGGER_OPTIONS: Array<PolySelectOption<'change' | 'rising'>> = [
  { value: 'change', label: 'change · 每次按下/释放或切换触发' },
  { value: 'rising', label: 'rising · 仅变为 true（上升沿）触发' },
];

type EmitArgKind = 'value' | 'state' | 'string' | 'number' | 'boolean';

const EMIT_ARG_KIND_OPTIONS: Array<PolySelectOption<EmitArgKind>> = [
  { value: 'value', label: '当前值 ($value)' },
  { value: 'state', label: '同包状态 ($state)' },
  { value: 'string', label: '文本常量' },
  { value: 'number', label: '数字常量' },
  { value: 'boolean', label: '布尔常量' },
];

const RUNTIME_MONITOR_OPTIONS: Array<PolySelectOption<'none' | RuntimeMonitorKind>> = [
  { value: 'none', label: '无运行时监控卡' },
  { value: 'scheduler', label: '周期调度器遥测 (scheduler)' },
  { value: 'timers', label: '多路定时器监控 (timers)' },
];

function classifyEmitArg(val: string | number | boolean): EmitArgKind {
  if (val === '$value') return 'value';
  if (typeof val === 'string' && val.startsWith('$state:')) return 'state';
  if (typeof val === 'number') return 'number';
  if (typeof val === 'boolean') return 'boolean';
  return 'string';
}

function parsePresetsText(raw: string, min: number, max: number): number[] | undefined {
  const nums = raw
    .split(/[,，\s]+/)
    .map((s) => Number(s.trim()))
    .filter((n) => Number.isFinite(n))
    .map((n) => Math.max(min, Math.min(max, Math.trunc(n))));
  const uniq = Array.from(new Set(nums)).sort((a, b) => a - b);
  return uniq.length > 0 ? uniq : undefined;
}

export function PackStudioHardwareTab({
  draft,
  onChangeDraft,
  onNotify,
  onJumpToScriptsTab,
}: PackStudioHardwareTabProps) {
  const [newWidgetKind, setNewWidgetKind] = useState<SimWidgetKind>('led');
  const [widgetIdx, setWidgetIdx] = useState(0);
  const trackedWidgetKeysRef = useRef<Map<number, string>>(new Map());

  const widgets = draft.simWidgets ?? [];
  const safeIdx = Math.min(widgetIdx, Math.max(0, widgets.length - 1));
  const activeWidget: SimWidgetSpec | undefined = widgets[safeIdx];

  useEffect(() => {
    if (widgetIdx !== safeIdx) setWidgetIdx(safeIdx);
  }, [widgetIdx, safeIdx]);

  const hatEventNames = useMemo(() => {
    const set = new Set<string>();
    for (const sec of draft.sections) {
      for (const blk of sec.blocks) {
        if (blk.kind === 'hat' && blk.hat?.eventName) {
          set.add(blk.hat.eventName);
        }
      }
    }
    return Array.from(set);
  }, [draft.sections]);

  const boundCountByKey = useMemo(() => {
    const map = new Map<string, number>();
    for (const sec of draft.sections) {
      for (const blk of sec.blocks) {
        for (const k of blk.simWidgetKeys ?? []) {
          map.set(k, (map.get(k) ?? 0) + 1);
        }
      }
    }
    return map;
  }, [draft.sections]);

  const hasSimDriver = Boolean(
    (draft.sandboxMock &&
      Object.values(draft.sandboxMock.sources).some((s) => Boolean(s?.trim()))) ||
      (draft.libs?.some((l) =>
        Object.values(l.sources).some((s) => Boolean(s?.trim())),
      ) ??
        false),
  );

  const updateActiveWidget = (updater: (w: SimWidgetSpec) => SimWidgetSpec) => {
    onChangeDraft((prev) => ({
      ...prev,
      simWidgets: (prev.simWidgets ?? []).map((w, i) =>
        i === safeIdx ? updater(w) : w,
      ),
    }));
  };

  const handleAddWidget = (kind: SimWidgetKind = newWidgetKind) => {
    const nextIndex = widgets.length;
    onChangeDraft((prev) => {
      const existingKeys = new Set((prev.simWidgets ?? []).map((w) => w.key));
      const created = createDefaultSimWidget(kind, existingKeys);
      return {
        ...prev,
        simWidgets: [...(prev.simWidgets ?? []), created],
      };
    });
    setWidgetIdx(nextIndex);
  };

  const handleMoveWidget = (delta: -1 | 1) => {
    const target = safeIdx + delta;
    if (target < 0 || target >= widgets.length) return;
    trackedWidgetKeysRef.current.clear();
    onChangeDraft((prev) => {
      const list = [...(prev.simWidgets ?? [])];
      const [moved] = list.splice(safeIdx, 1);
      list.splice(target, 0, moved);
      return { ...prev, simWidgets: list };
    });
    setWidgetIdx(target);
  };

  const handleDeleteWidget = () => {
    if (!activeWidget) return;
    trackedWidgetKeysRef.current.clear();
    onChangeDraft((prev) => removeSimWidgetInPack(prev, safeIdx));
    setWidgetIdx(Math.max(0, safeIdx - 1));
  };

  const handleGenerateMockScaffold = () => {
    const scaffold = buildSandboxMockScaffoldForPack(draft);
    onChangeDraft((prev) => ({
      ...prev,
      sandboxMock: scaffold,
    }));
    onNotify(
      `已按当前模拟控件与积木生成多语言沙箱假桩骨架（mock/${scaffold.moduleName}.*），可前往「3. 脚本源码」微调。`,
    );
  };

  const updateSectionChannelPool = (
    secIdx: number,
    updater: (
      cur: HandleChannelPoolConfigSpec | undefined,
    ) => HandleChannelPoolConfigSpec | undefined,
  ) => {
    onChangeDraft((prev) => ({
      ...prev,
      sections: prev.sections.map((sec, idx) => {
        if (idx !== secIdx) return sec;
        const curPool = (sec.handleConfigs ?? []).find(
          (c) => c.kind === 'channel-pool',
        );
        const nextPool = updater(curPool);
        return {
          ...sec,
          handleConfigs: nextPool ? [nextPool] : undefined,
        };
      }),
    }));
  };

  const renderWidgetMiniPreview = (w: SimWidgetSpec) => {
    if (w.kind === 'led') {
      const litColor = w.color || '#22c55e';
      const on = Boolean(w.default);
      return (
        <span className="pack-widget-mini-preview">
          <span
            className="vboard-led"
            style={
              on
                ? {
                    background: litColor,
                    borderColor: '#ffffffcc',
                    boxShadow: `0 0 10px ${litColor}`,
                  }
                : undefined
            }
          />
          <span>
            {w.label}：{on ? 'ON' : 'OFF'}
          </span>
        </span>
      );
    }
    if (w.kind === 'tricolor') {
      const tri = resolveTricolorState(w.default);
      return (
        <span className="pack-widget-mini-preview">
          <span
            className="vboard-rgb vboard-tricolor"
            style={{
              background: tri.hex,
              boxShadow: tri.active ? `0 0 10px ${tri.hex}` : 'none',
            }}
          />
          <span>
            {w.label}：{tri.labelZh}
          </span>
        </span>
      );
    }
    if (w.kind === 'rgb') {
      const hex = String(w.default || '#1e293b');
      const active = hex !== '#1e293b' && hex !== '#334155';
      return (
        <span className="pack-widget-mini-preview">
          <span
            className="vboard-rgb"
            style={{
              background: hex,
              boxShadow: active ? `0 0 10px ${hex}` : 'none',
            }}
          />
          <span>
            {w.label} ({hex})
          </span>
        </span>
      );
    }
    if (w.kind === 'bar' || w.kind === 'slider') {
      const val = typeof w.default === 'number' ? w.default : (w.min ?? 0);
      return (
        <span className="pack-widget-mini-preview">
          <span>{w.label}</span>
          <code>
            {val}
            {w.unit ?? ''} ({w.min ?? 0} ~ {w.max ?? 100})
          </code>
        </span>
      );
    }
    if (w.kind === 'screen') {
      const lines = Array.isArray(w.default) ? w.default : [];
      return (
        <span className="pack-widget-mini-preview">
          <span>{w.label}</span>
          <code>
            {w.maxLines ?? 4} 行 · 初始 {lines.length} 行
          </code>
        </span>
      );
    }
    if (w.kind === 'toggle') {
      return (
        <span className="pack-widget-mini-preview">
          <span>{w.label}</span>
          <code>{w.default ? 'ON' : 'OFF'}</code>
        </span>
      );
    }
    return (
      <span className="pack-widget-mini-preview">
        <span>{w.label}</span>
        <code>
          {w.default ? (w.activeLabel ?? '按下中') : (w.idleLabel ?? '释放')}
        </code>
      </span>
    );
  };

  return (
    <div className="pack-studio-stack">
      {widgets.length > 0 && !hasSimDriver && (
        <div className="pack-studio-warn-banner">
          <AlertTriangle size={14} style={{ flexShrink: 0 }} />
          <span style={{ flex: 1 }}>
            已配置 {widgets.length} 个模拟控件，但扩展包尚未包含 <code>sandboxMock</code> 或{' '}
            <code>libs[]</code>；右侧「模拟」面板仅在存在沙箱假桩或脚本库时显示控件。
          </span>
          <button
            type="button"
            className="btn-primary"
            style={{ fontSize: 11.5, padding: '4px 9px' }}
            onClick={handleGenerateMockScaffold}
          >
            <Wand2 size={12} />
            <span>一键生成沙箱假桩骨架</span>
          </button>
          <button
            type="button"
            className="btn-outline"
            style={{ fontSize: 11.5, padding: '4px 8px' }}
            onClick={onJumpToScriptsTab}
          >
            前往脚本页
          </button>
        </div>
      )}

      <div className="pack-studio-card">
        <div className="pack-studio-card-head">
          <div>
            <div className="pack-studio-card-title">
              外设模拟控件资产表（simWidgets · 共 {widgets.length} 个）
            </div>
            <div className="pack-studio-subtle" style={{ marginTop: 2 }}>
              支持 8 种内置声明式仿真控件；改名控件 key 自动同步全部积木的 simWidgetKeys，删除自动清理悬挂绑定
            </div>
          </div>
          <div style={{ display: 'flex', gap: 6, alignItems: 'center', flexWrap: 'wrap' }}>
            <div style={{ width: 176 }}>
              <PolySelect<SimWidgetKind>
                ariaLabel="选择新增模拟控件类型"
                value={newWidgetKind}
                options={WIDGET_KIND_OPTIONS}
                size="sm"
                fullWidth
                onChange={setNewWidgetKind}
              />
            </div>
            <button
              type="button"
              className="btn-outline"
              style={{ fontSize: 11.5, padding: '4px 9px' }}
              onClick={() => handleAddWidget(newWidgetKind)}
            >
              <Plus size={12} />
              <span>新增控件</span>
            </button>
          </div>
        </div>

        {widgets.length === 0 ? (
          <div className="pack-studio-empty-box">
            <div className="pack-studio-subtle" style={{ marginBottom: 8 }}>
              当前扩展包暂无模拟控件。可直接快捷添加常用外设控件：
            </div>
            <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
              {SIM_WIDGET_KIND_META.map((meta) => (
                <button
                  key={meta.kind}
                  type="button"
                  className="btn-outline"
                  style={{ fontSize: 11.5, padding: '4px 9px' }}
                  title={meta.summary}
                  onClick={() => handleAddWidget(meta.kind)}
                >
                  <Plus size={11} />
                  <span>{meta.label}</span>
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="pack-studio-split pack-studio-split-compact">
            <aside className="pack-studio-sidebar">
              <div className="pack-studio-block-list">
                {widgets.map((w, idx) => {
                  const boundCount = boundCountByKey.get(w.key) ?? 0;
                  return (
                    <button
                      key={`widget-${idx}`}
                      type="button"
                      className={`pack-studio-block-item ${idx === safeIdx ? 'active' : ''}`}
                      onClick={() => setWidgetIdx(idx)}
                    >
                      <span className="pack-kind-dot kind-sim">
                        {WIDGET_SHORT_BADGE[w.kind]}
                      </span>
                      <span className="pack-studio-block-item-text">
                        <strong>{w.label || '(未命名控件)'}</strong>
                        <code>
                          {w.key || '(空 key)'} · 绑 {boundCount} 块
                        </code>
                      </span>
                    </button>
                  );
                })}
              </div>
            </aside>

            <div className="pack-studio-editor">
              {activeWidget && (
                <div className="pack-studio-card" style={{ background: 'var(--bg-panel)' }}>
                  <div className="pack-studio-preview-banner" style={{ marginBottom: 10 }}>
                    {renderWidgetMiniPreview(activeWidget)}
                    <div style={{ display: 'flex', gap: 4 }}>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '3px 5px' }}
                        disabled={safeIdx === 0}
                        title="上移控件"
                        onClick={() => handleMoveWidget(-1)}
                      >
                        <ArrowUp size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '3px 5px' }}
                        disabled={safeIdx >= widgets.length - 1}
                        title="下移控件"
                        onClick={() => handleMoveWidget(1)}
                      >
                        <ArrowDown size={13} />
                      </button>
                      <button
                        type="button"
                        className="btn-ghost"
                        style={{ padding: '3px 5px', color: 'var(--danger)' }}
                        title="删除此模拟控件（并自动清理积木引用）"
                        onClick={handleDeleteWidget}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>

                  <div className="pack-studio-grid-3">
                    <div className="pack-studio-field">
                      <span>控件类型 (kind)</span>
                      <PolySelect<SimWidgetKind>
                        ariaLabel="模拟控件类型"
                        value={activeWidget.kind}
                        options={WIDGET_KIND_OPTIONS}
                        size="sm"
                        fullWidth
                        onChange={(nextK) =>
                          updateActiveWidget((w) => convertSimWidgetKind(w, nextK))
                        }
                      />
                    </div>
                    <label className="pack-studio-field">
                      <span>状态键名 (key，mock 读写键)</span>
                      <input
                        type="text"
                        className="settings-input pack-studio-mono"
                        value={activeWidget.key}
                        placeholder="如 led / temp / global:bus"
                        onChange={(e) => {
                          const trackedOld =
                            activeWidget.key ||
                            trackedWidgetKeysRef.current.get(safeIdx) ||
                            '';
                          const cleanNext = filterSimKeyInput(e.target.value);
                          if (cleanNext) {
                            trackedWidgetKeysRef.current.set(safeIdx, cleanNext);
                          } else if (trackedOld) {
                            trackedWidgetKeysRef.current.set(safeIdx, trackedOld);
                          }
                          onChangeDraft((prev) =>
                            renameSimWidgetKeyInPack(
                              prev,
                              safeIdx,
                              e.target.value,
                              trackedOld,
                            ),
                          );
                        }}
                      />
                    </label>
                    <label className="pack-studio-field">
                      <span>面板展示标签 (label)</span>
                      <input
                        type="text"
                        className="settings-input"
                        value={activeWidget.label}
                        placeholder="如：板载 LED"
                        onChange={(e) =>
                          updateActiveWidget((w) => ({
                            ...w,
                            label: e.target.value,
                          }))
                        }
                      />
                    </label>
                  </div>

                  <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                    <label className="pack-studio-field">
                      <span>可选辅助提示 (hint)</span>
                      <input
                        type="text"
                        className="settings-input"
                        value={activeWidget.hint ?? ''}
                        placeholder="如：board.read_temp"
                        onChange={(e) =>
                          updateActiveWidget((w) => ({
                            ...w,
                            hint: e.target.value || undefined,
                          }))
                        }
                      />
                    </label>

                    {(activeWidget.kind === 'led' ||
                      activeWidget.kind === 'toggle' ||
                      activeWidget.kind === 'button') && (
                      <div className="pack-studio-field" style={{ justifyContent: 'flex-end' }}>
                        <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12, paddingBottom: 6 }}>
                          <input
                            type="checkbox"
                            checked={Boolean(activeWidget.default)}
                            onChange={(e) =>
                              updateActiveWidget((w) => ({
                                ...w,
                                default: e.target.checked,
                              }))
                            }
                          />
                          <span>初始/复位状态为激活 (default = true)</span>
                        </label>
                      </div>
                    )}

                    {activeWidget.kind === 'tricolor' && (
                      <div className="pack-studio-field">
                        <span>初始三色状态 (default)</span>
                        <PolySelect
                          ariaLabel="三色灯默认色"
                          value={String(activeWidget.default || '#1e293b')}
                          options={TRICOLOR_DEFAULT_OPTIONS}
                          size="sm"
                          fullWidth
                          onChange={(v) =>
                            updateActiveWidget((w) => ({ ...w, default: v }))
                          }
                        />
                      </div>
                    )}

                    {activeWidget.kind === 'rgb' && (
                      <label className="pack-studio-field">
                        <span>初始 RGB 颜色 (default，#1e293b 为关闭)</span>
                        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                          <input
                            type="color"
                            value={
                              /^#[0-9a-fA-F]{6}$/.test(String(activeWidget.default ?? ''))
                                ? String(activeWidget.default)
                                : '#1e293b'
                            }
                            onChange={(e) =>
                              updateActiveWidget((w) => ({
                                ...w,
                                default: e.target.value,
                              }))
                            }
                            style={{ width: 32, height: 28, border: 'none', background: 'none', cursor: 'pointer' }}
                          />
                          <input
                            type="text"
                            className="settings-input pack-studio-mono"
                            value={String(activeWidget.default ?? '#1e293b')}
                            onChange={(e) =>
                              updateActiveWidget((w) => ({
                                ...w,
                                default: e.target.value,
                              }))
                            }
                          />
                        </div>
                      </label>
                    )}
                  </div>

                  {(activeWidget.kind === 'led' ||
                    activeWidget.kind === 'bar' ||
                    activeWidget.kind === 'slider' ||
                    activeWidget.kind === 'toggle') && (
                    <div className="pack-studio-field" style={{ marginTop: 10 }}>
                      <span>亮态 / 强调色 (color)</span>
                      <div className="pack-color-row">
                        {PACK_COLOR_PRESETS.map((c) => (
                          <button
                            key={c}
                            type="button"
                            className={`pack-color-swatch ${(activeWidget.color ?? '').toLowerCase() === c ? 'active' : ''}`}
                            style={{ background: c }}
                            title={c}
                            onClick={() =>
                              updateActiveWidget((w) => ({ ...w, color: c }))
                            }
                          />
                        ))}
                        <input
                          type="color"
                          aria-label="自定义控件强调色"
                          value={
                            /^#[0-9a-fA-F]{6}$/.test(activeWidget.color ?? '')
                              ? activeWidget.color!
                              : '#22c55e'
                          }
                          onChange={(e) =>
                            updateActiveWidget((w) => ({ ...w, color: e.target.value }))
                          }
                          style={{ width: 28, height: 24, border: 'none', background: 'none', cursor: 'pointer' }}
                        />
                      </div>
                    </div>
                  )}

                  {(activeWidget.kind === 'bar' || activeWidget.kind === 'slider') && (
                    <div className="pack-studio-grid-4" style={{ marginTop: 10 }}>
                      <label className="pack-studio-field">
                        <span>最小值 (min)</span>
                        <input
                          type="number"
                          className="settings-input"
                          value={activeWidget.min ?? 0}
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              min: Number(e.target.value) || 0,
                            }))
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>最大值 (max)</span>
                        <input
                          type="number"
                          className="settings-input"
                          value={activeWidget.max ?? 100}
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              max: Number(e.target.value) || 100,
                            }))
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>初始值 (default)</span>
                        <input
                          type="number"
                          className="settings-input"
                          value={
                            typeof activeWidget.default === 'number'
                              ? activeWidget.default
                              : (activeWidget.min ?? 0)
                          }
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              default: Number(e.target.value) || 0,
                            }))
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>单位 (unit)</span>
                        <input
                          type="text"
                          className="settings-input"
                          value={activeWidget.unit ?? ''}
                          placeholder="如 °C / %"
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              unit: e.target.value || undefined,
                            }))
                          }
                        />
                      </label>
                    </div>
                  )}

                  {activeWidget.kind === 'slider' && (
                    <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                      <label className="pack-studio-field">
                        <span>步进值 (step)</span>
                        <input
                          type="number"
                          className="settings-input"
                          min={0.01}
                          step="any"
                          value={activeWidget.step ?? 1}
                          onChange={(e) => {
                            const val = Number(e.target.value);
                            updateActiveWidget((w) => ({
                              ...w,
                              step: Number.isFinite(val) && val > 0 ? val : 1,
                            }));
                          }}
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>刻度标注（每行一条 marks）</span>
                        <BufferedTextarea
                          className="settings-input"
                          rows={2}
                          syncKey={`slider-marks-${safeIdx}`}
                          value={(activeWidget.marks ?? []).join('\n')}
                          placeholder={'0°C (低温)\n50°C (常态)\n100°C (高温)'}
                          onChangeValue={(rawText) => {
                            const lines = rawText
                              .split('\n')
                              .map((l) => l.trim())
                              .filter(Boolean);
                            updateActiveWidget((w) => ({
                              ...w,
                              marks: lines.length > 0 ? lines : undefined,
                            }));
                          }}
                        />
                      </label>
                    </div>
                  )}

                  {activeWidget.kind === 'screen' && (
                    <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                      <label className="pack-studio-field">
                        <span>最大保留行数 (maxLines，1~12)</span>
                        <input
                          type="number"
                          className="settings-input"
                          min={1}
                          max={12}
                          value={activeWidget.maxLines ?? 4}
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              maxLines: Math.max(
                                1,
                                Math.min(12, Math.trunc(Number(e.target.value) || 4)),
                              ),
                            }))
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>初始屏幕内容（每行一条）</span>
                        <BufferedTextarea
                          className="settings-input pack-studio-mono"
                          rows={3}
                          syncKey={`screen-lines-${safeIdx}`}
                          value={
                            Array.isArray(activeWidget.default)
                              ? activeWidget.default.join('\n')
                              : String(activeWidget.default ?? '')
                          }
                          placeholder={'PolyBlock OLED\n等待脚本输出...'}
                          onChangeValue={(rawText) => {
                            const lines = rawText
                              .split('\n')
                              .filter((l) => l.length > 0);
                            updateActiveWidget((w) => ({
                              ...w,
                              default: lines,
                            }));
                          }}
                        />
                      </label>
                    </div>
                  )}

                  {activeWidget.kind === 'button' && (
                    <div className="pack-studio-grid-2" style={{ marginTop: 10 }}>
                      <label className="pack-studio-field">
                        <span>按下态文案 (activeLabel)</span>
                        <input
                          type="text"
                          className="settings-input"
                          value={activeWidget.activeLabel ?? ''}
                          placeholder="按下中"
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              activeLabel: e.target.value || undefined,
                            }))
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>释放态文案 (idleLabel)</span>
                        <input
                          type="text"
                          className="settings-input"
                          value={activeWidget.idleLabel ?? ''}
                          placeholder="释放"
                          onChange={(e) =>
                            updateActiveWidget((w) => ({
                              ...w,
                              idleLabel: e.target.value || undefined,
                            }))
                          }
                        />
                      </label>
                    </div>
                  )}

                  {(activeWidget.kind === 'button' || activeWidget.kind === 'toggle') && (
                    <div
                      style={{
                        marginTop: 12,
                        paddingTop: 10,
                        borderTop: '1px solid var(--border)',
                      }}
                    >
                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}>
                        <input
                          type="checkbox"
                          checked={Boolean(activeWidget.emitEvent)}
                          onChange={(e) =>
                            updateActiveWidget((w) => {
                              if (!e.target.checked) {
                                const next = { ...w };
                                delete next.emitEvent;
                                return next;
                              }
                              return {
                                ...w,
                                emitEvent: {
                                  eventName: hatEventNames[0] || 'on_button',
                                  args: [w.key, '$value'],
                                  trigger: 'change',
                                },
                              };
                            })
                          }
                        />
                        <span>交互时向运行脚本派发异步事件回调 (emitEvent)</span>
                      </label>

                      {activeWidget.emitEvent && (
                        <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                          {hatEventNames.length > 0 && (
                            <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', alignItems: 'center' }}>
                              <span className="pack-studio-subtle" style={{ fontSize: 11 }}>
                                已有帽块事件名：
                              </span>
                              {hatEventNames.map((ev) => (
                                <button
                                  key={ev}
                                  type="button"
                                  className="pack-token-chip"
                                  onClick={() =>
                                    updateActiveWidget((w) =>
                                      w.emitEvent
                                        ? {
                                            ...w,
                                            emitEvent: { ...w.emitEvent, eventName: ev },
                                          }
                                        : w,
                                    )
                                  }
                                >
                                  <Sparkles size={10} />
                                  <span>{ev}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          <div className="pack-studio-grid-2">
                            <label className="pack-studio-field">
                              <span>目标回调函数名 (eventName)</span>
                              <input
                                type="text"
                                className="settings-input pack-studio-mono"
                                value={activeWidget.emitEvent.eventName}
                                placeholder="on_button"
                                onChange={(e) =>
                                  updateActiveWidget((w) =>
                                    w.emitEvent
                                      ? {
                                          ...w,
                                          emitEvent: {
                                            ...w.emitEvent,
                                            eventName: filterIdentInput(
                                              e.target.value,
                                              48,
                                            ),
                                          },
                                        }
                                      : w,
                                  )
                                }
                              />
                            </label>
                            <div className="pack-studio-field">
                              <span>触发时机 (trigger)</span>
                              <PolySelect<'change' | 'rising'>
                                ariaLabel="事件触发时机"
                                value={activeWidget.emitEvent.trigger ?? 'change'}
                                options={EMIT_TRIGGER_OPTIONS}
                                size="sm"
                                fullWidth
                                onChange={(tr) =>
                                  updateActiveWidget((w) =>
                                    w.emitEvent
                                      ? {
                                          ...w,
                                          emitEvent: { ...w.emitEvent, trigger: tr },
                                        }
                                      : w,
                                  )
                                }
                              />
                            </div>
                          </div>

                          <div>
                            <div className="pack-studio-card-head" style={{ marginBottom: 6 }}>
                              <span className="pack-studio-subtle" style={{ fontWeight: 600 }}>
                                传递给回调的实参列表 (args)
                              </span>
                              <button
                                type="button"
                                className="btn-outline"
                                style={{ fontSize: 11, padding: '2px 7px' }}
                                onClick={() =>
                                  updateActiveWidget((w) =>
                                    w.emitEvent
                                      ? {
                                          ...w,
                                          emitEvent: {
                                            ...w.emitEvent,
                                            args: [...(w.emitEvent.args ?? []), '$value'],
                                          },
                                        }
                                      : w,
                                  )
                                }
                              >
                                <Plus size={10} />
                                <span>添加实参</span>
                              </button>
                            </div>
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                              {(activeWidget.emitEvent.args ?? []).map((argVal, aIdx) => {
                                const argKind = classifyEmitArg(argVal);
                                return (
                                  <div key={`ev-arg-${aIdx}`} className="pack-studio-arg-row">
                                    <span className="pack-arg-index">#{aIdx + 1}</span>
                                    <div style={{ width: 152, flexShrink: 0 }}>
                                      <PolySelect<EmitArgKind>
                                        ariaLabel={`事件实参 ${aIdx + 1} 类型`}
                                        value={argKind}
                                        options={EMIT_ARG_KIND_OPTIONS}
                                        size="xs"
                                        fullWidth
                                        onChange={(nextK) => {
                                          const defaultNext: string | number | boolean =
                                            nextK === 'value'
                                              ? '$value'
                                              : nextK === 'state'
                                                ? `$state:${widgets[0]?.key ?? 'led'}`
                                                : nextK === 'number'
                                                  ? 0
                                                  : nextK === 'boolean'
                                                    ? true
                                                    : 'A';
                                          updateActiveWidget((w) =>
                                            w.emitEvent
                                              ? {
                                                  ...w,
                                                  emitEvent: {
                                                    ...w.emitEvent,
                                                    args: (w.emitEvent.args ?? []).map(
                                                      (v, i) =>
                                                        i === aIdx ? defaultNext : v,
                                                    ),
                                                  },
                                                }
                                              : w,
                                          );
                                        }}
                                      />
                                    </div>
                                    {argKind === 'value' && (
                                      <code className="pack-studio-subtle" style={{ flex: 1 }}>
                                        $value（当前控件布尔值）
                                      </code>
                                    )}
                                    {argKind === 'state' && (
                                      <input
                                        type="text"
                                        className="settings-input pack-studio-mono"
                                        style={{ flex: 1 }}
                                        value={String(argVal).slice(7)}
                                        placeholder="同包控件 key"
                                        onChange={(e) =>
                                          updateActiveWidget((w) =>
                                            w.emitEvent
                                              ? {
                                                  ...w,
                                                  emitEvent: {
                                                    ...w.emitEvent,
                                                    args: (w.emitEvent.args ?? []).map(
                                                      (v, i) =>
                                                        i === aIdx
                                                          ? `$state:${e.target.value}`
                                                          : v,
                                                    ),
                                                  },
                                                }
                                              : w,
                                          )
                                        }
                                      />
                                    )}
                                    {argKind === 'string' && (
                                      <input
                                        type="text"
                                        className="settings-input"
                                        style={{ flex: 1 }}
                                        value={String(argVal)}
                                        placeholder="如 A / B"
                                        onChange={(e) =>
                                          updateActiveWidget((w) =>
                                            w.emitEvent
                                              ? {
                                                  ...w,
                                                  emitEvent: {
                                                    ...w.emitEvent,
                                                    args: (w.emitEvent.args ?? []).map(
                                                      (v, i) =>
                                                        i === aIdx ? e.target.value : v,
                                                    ),
                                                  },
                                                }
                                              : w,
                                          )
                                        }
                                      />
                                    )}
                                    {argKind === 'number' && (
                                      <input
                                        type="number"
                                        className="settings-input"
                                        style={{ width: 96 }}
                                        value={Number(argVal)}
                                        onChange={(e) =>
                                          updateActiveWidget((w) =>
                                            w.emitEvent
                                              ? {
                                                  ...w,
                                                  emitEvent: {
                                                    ...w.emitEvent,
                                                    args: (w.emitEvent.args ?? []).map(
                                                      (v, i) =>
                                                        i === aIdx
                                                          ? Number(e.target.value) || 0
                                                          : v,
                                                    ),
                                                  },
                                                }
                                              : w,
                                          )
                                        }
                                      />
                                    )}
                                    {argKind === 'boolean' && (
                                      <label style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, flex: 1 }}>
                                        <input
                                          type="checkbox"
                                          checked={Boolean(argVal)}
                                          onChange={(e) =>
                                            updateActiveWidget((w) =>
                                              w.emitEvent
                                                ? {
                                                    ...w,
                                                    emitEvent: {
                                                      ...w.emitEvent,
                                                      args: (w.emitEvent.args ?? []).map(
                                                        (v, i) =>
                                                          i === aIdx ? e.target.checked : v,
                                                      ),
                                                    },
                                                  }
                                                : w,
                                            )
                                          }
                                        />
                                        <span>{argVal ? 'true' : 'false'}</span>
                                      </label>
                                    )}
                                    <button
                                      type="button"
                                      className="btn-ghost"
                                      style={{ padding: '2px 5px', color: 'var(--danger)' }}
                                      title="移除此实参"
                                      onClick={() =>
                                        updateActiveWidget((w) =>
                                          w.emitEvent
                                            ? {
                                                ...w,
                                                emitEvent: {
                                                  ...w.emitEvent,
                                                  args: (w.emitEvent.args ?? []).filter(
                                                    (_, i) => i !== aIdx,
                                                  ),
                                                },
                                              }
                                            : w,
                                        )
                                      }
                                    >
                                      <Trash2 size={12} />
                                    </button>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="pack-studio-card">
        <div className="pack-studio-card-title" style={{ marginBottom: 4 }}>
          每句柄通道池与运行时监控（handleConfigs · 按组件配置）
        </div>
        <div className="pack-studio-subtle" style={{ marginBottom: 10 }}>
          启用通道池后，项目句柄配置与工具箱顶部会自动生成「⚙ 配置本句柄通道」入口，并与组件内 <code>field_channel_id</code> 积木参数实时联动
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {draft.sections.map((sec, secIdx) => {
            const pool = (sec.handleConfigs ?? []).find(
              (c) => c.kind === 'channel-pool',
            );
            const channelBlockCount = sec.blocks.filter((b) =>
              (b.args0 ?? []).some((a) => a.type === 'field_channel_id'),
            ).length;
            return (
              <div key={`sec-hw-${secIdx}`} className="pack-studio-section-row">
                <div className="pack-studio-card-head" style={{ marginBottom: pool ? 8 : 0 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12.5 }}>
                      组件：{sec.label} (<code>{sec.id}</code>)
                    </strong>
                    <label style={{ display: 'inline-flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                      <input
                        type="checkbox"
                        checked={Boolean(pool)}
                        onChange={(e) =>
                          updateSectionChannelPool(secIdx, () =>
                            e.target.checked
                              ? createDefaultChannelPool(sec.label)
                              : undefined,
                          )
                        }
                      />
                      <span>启用通道池 (channel-pool)</span>
                    </label>
                    {channelBlockCount > 0 && (
                      <span className="count-badge">
                        {channelBlockCount} 个积木使用动态通道
                      </span>
                    )}
                  </div>
                  <div style={{ width: 210 }}>
                    <PolySelect<'none' | RuntimeMonitorKind>
                      ariaLabel={`组件 ${sec.label} 运行时监控`}
                      value={sec.runtimeMonitor ?? 'none'}
                      options={RUNTIME_MONITOR_OPTIONS}
                      size="xs"
                      fullWidth
                      onChange={(v) =>
                        onChangeDraft((prev) => ({
                          ...prev,
                          sections: prev.sections.map((s, i) =>
                            i === secIdx
                              ? {
                                  ...s,
                                  runtimeMonitor: v === 'none' ? undefined : v,
                                }
                              : s,
                          ),
                        }))
                      }
                    />
                  </div>
                </div>

                {!pool && channelBlockCount > 0 && (
                  <div className="pack-studio-warn-banner" style={{ marginTop: 8 }}>
                    <AlertTriangle size={13} />
                    <span>
                      本组件有 {channelBlockCount} 个积木使用了 <code>field_channel_id</code>，建议勾选上方「启用通道池」以自定义通道数量、前缀与别名。
                    </span>
                  </div>
                )}

                {pool && (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div className="pack-studio-grid-3">
                      <label className="pack-studio-field">
                        <span>通道资源名称 (label)</span>
                        <input
                          type="text"
                          className="settings-input"
                          value={pool.label}
                          placeholder="如：PWM 通道 / 定时器通道"
                          onChange={(e) =>
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur ? { ...cur, label: e.target.value } : cur,
                            )
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>编号前缀 (prefix，如 PWM / T)</span>
                        <input
                          type="text"
                          className="settings-input pack-studio-mono"
                          value={pool.prefix ?? ''}
                          maxLength={8}
                          placeholder="CH"
                          onChange={(e) =>
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur
                                ? {
                                    ...cur,
                                    prefix: e.target.value.replace(/\s+/g, '').slice(0, 8),
                                  }
                                : cur,
                            )
                          }
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>可选存储键覆盖 (configKey)</span>
                        <input
                          type="text"
                          className="settings-input pack-studio-mono"
                          value={pool.configKey ?? ''}
                          placeholder="留空自动派生"
                          onChange={(e) =>
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur
                                ? {
                                    ...cur,
                                    configKey: e.target.value.trim() || undefined,
                                  }
                                : cur,
                            )
                          }
                        />
                      </label>
                    </div>

                    <div className="pack-studio-grid-4">
                      <label className="pack-studio-field">
                        <span>最少路数 (min)</span>
                        <input
                          type="number"
                          className="settings-input"
                          min={1}
                          max={64}
                          value={pool.min}
                          onChange={(e) => {
                            const nextMin = Math.max(
                              1,
                              Math.min(64, Math.trunc(Number(e.target.value) || 1)),
                            );
                            updateSectionChannelPool(secIdx, (cur) => {
                              if (!cur) return cur;
                              const nextMax = Math.max(nextMin, cur.max);
                              const nextDef = Math.max(
                                nextMin,
                                Math.min(nextMax, cur.defaultCount),
                              );
                              return {
                                ...cur,
                                min: nextMin,
                                max: nextMax,
                                defaultCount: nextDef,
                              };
                            });
                          }}
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>最多路数 (max)</span>
                        <input
                          type="number"
                          className="settings-input"
                          min={pool.min}
                          max={64}
                          value={pool.max}
                          onChange={(e) => {
                            const nextMax = Math.max(
                              pool.min,
                              Math.min(64, Math.trunc(Number(e.target.value) || pool.min)),
                            );
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur
                                ? {
                                    ...cur,
                                    max: nextMax,
                                    defaultCount: Math.min(nextMax, cur.defaultCount),
                                  }
                                : cur,
                            );
                          }}
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>默认路数 (defaultCount)</span>
                        <input
                          type="number"
                          className="settings-input"
                          min={pool.min}
                          max={pool.max}
                          value={pool.defaultCount}
                          onChange={(e) => {
                            const nextDef = Math.max(
                              pool.min,
                              Math.min(
                                pool.max,
                                Math.trunc(Number(e.target.value) || pool.min),
                              ),
                            );
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur ? { ...cur, defaultCount: nextDef } : cur,
                            );
                          }}
                        />
                      </label>
                      <label className="pack-studio-field">
                        <span>快捷预设路数 (逗号分隔)</span>
                        <BufferedTextInput
                          className="settings-input pack-studio-mono"
                          syncKey={`pool-presets-${secIdx}`}
                          value={(pool.presets ?? []).join(', ')}
                          placeholder="4, 8, 16"
                          onChangeValue={(rawText) =>
                            updateSectionChannelPool(secIdx, (cur) =>
                              cur
                                ? {
                                    ...cur,
                                    presets: parsePresetsText(
                                      rawText,
                                      cur.min,
                                      cur.max,
                                    ),
                                  }
                                : cur,
                            )
                          }
                        />
                      </label>
                    </div>

                    <label className="pack-studio-field">
                      <span>面板底部补充说明 (hint)</span>
                      <input
                        type="text"
                        className="settings-input"
                        value={pool.hint ?? ''}
                        placeholder="向用户说明通道隔离与别名使用提示"
                        onChange={(e) =>
                          updateSectionChannelPool(secIdx, (cur) =>
                            cur
                              ? { ...cur, hint: e.target.value || undefined }
                              : cur,
                          )
                        }
                      />
                    </label>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
