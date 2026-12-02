import {
  CheckSquare,
  FileCode2,
  Plus,
  RefreshCw,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Wand2,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  backendRegistry,
  getSupportedScriptAcceptAttr,
} from '../../core/backends/registry';
import {
  applyPackLibRescanPlan,
  computePackLibRescanPlan,
  type LibRescanDiffPlan,
} from '../../core/extensions/libRescan';
import { scanScriptLibraryFile } from '../../core/extensions/scriptLibScanner';
import type {
  ExtensionModuleSource,
  PolyExtensionPack,
} from '../../core/extensions/types';
import { PolySelect, type PolySelectOption } from '../PolySelect';
import {
  buildSandboxMockScaffoldForPack,
  filterModuleNameInput,
  sanitizeIdentifier,
} from './packStudioTypes';

interface PackStudioScriptsTabProps {
  draft: PolyExtensionPack;
  onChangeDraft: (updater: (prev: PolyExtensionPack) => PolyExtensionPack) => void;
  onRescanApplied: (summary: string) => void;
}

const ROLE_OPTIONS: Array<PolySelectOption<'entry' | 'helper'>> = [
  { value: 'entry', label: '入口库 (entry · 可扫描积木)' },
  { value: 'helper', label: '辅助依赖 (helper · 随包导出)' },
];

type ScriptTarget = { kind: 'mock' } | { kind: 'lib'; idx: number };

export function PackStudioScriptsTab({
  draft,
  onChangeDraft,
  onRescanApplied,
}: PackStudioScriptsTabProps) {
  const dialects = backendRegistry.listDialects();
  const [activeTarget, setActiveTarget] = useState<ScriptTarget>(() =>
    draft.sandboxMock
      ? { kind: 'mock' }
      : (draft.libs?.length ?? 0) > 0
        ? { kind: 'lib', idx: 0 }
        : { kind: 'mock' },
  );
  const [activeLang, setActiveLang] = useState<string>(
    () => dialects[0]?.id ?? 'lua',
  );
  const [rescanPlan, setRescanPlan] = useState<LibRescanDiffPlan | null>(null);
  const [rescanMsg, setRescanMsg] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const supportedAccept = getSupportedScriptAcceptAttr();

  const libs = draft.libs ?? [];
  const isMockSelected = activeTarget.kind === 'mock';
  const safeLibIdx =
    activeTarget.kind === 'lib'
      ? Math.min(activeTarget.idx, Math.max(0, libs.length - 1))
      : -1;
  const selectedLib: ExtensionModuleSource | undefined =
    activeTarget.kind === 'lib' ? libs[safeLibIdx] : undefined;

  useEffect(() => {
    if (activeTarget.kind === 'lib' && libs.length === 0) {
      setActiveTarget({ kind: 'mock' });
    } else if (activeTarget.kind === 'lib' && activeTarget.idx !== safeLibIdx) {
      setActiveTarget({ kind: 'lib', idx: safeLibIdx });
    }
  }, [activeTarget, libs.length, safeLibIdx]);

  const handleToggleMock = (enable: boolean) => {
    onChangeDraft((prev) => {
      if (!enable) {
        return { ...prev, sandboxMock: undefined };
      }
      if ((prev.simWidgets?.length ?? 0) > 0 && !prev.sandboxMock) {
        return { ...prev, sandboxMock: buildSandboxMockScaffoldForPack(prev) };
      }
      const fallbackMod = sanitizeIdentifier(prev.id.replace(/-/g, '_'), 'device');
      return {
        ...prev,
        sandboxMock: prev.sandboxMock ?? {
          moduleName: fallbackMod,
          sources: {},
        },
      };
    });
    if (enable) setActiveTarget({ kind: 'mock' });
  };

  const handleRegenerateMockScaffold = () => {
    const scaffold = buildSandboxMockScaffoldForPack(draft);
    onChangeDraft((prev) => ({
      ...prev,
      sandboxMock: scaffold,
    }));
    onRescanApplied(`已按当前积木与模拟控件刷新多语言假桩骨架（mock/${scaffold.moduleName}.*）`);
  };

  const handleAddLibModule = () => {
    const used = new Set(libs.map((l) => l.moduleName));
    if (draft.sandboxMock?.moduleName) used.add(draft.sandboxMock.moduleName);
    let candidate = sanitizeIdentifier(draft.id.replace(/-/g, '_'), 'my_lib');
    let seq = 2;
    while (used.has(candidate)) {
      candidate = `lib_mod_${seq}`;
      seq += 1;
    }
    const nextIdx = libs.length;
    onChangeDraft((prev) => ({
      ...prev,
      libs: [
        ...(prev.libs ?? []),
        { moduleName: candidate, role: 'entry', sources: {} },
      ],
    }));
    setActiveTarget({ kind: 'lib', idx: nextIdx });
    setRescanPlan(null);
  };

  const handleDeleteLibModule = (libIdx: number) => {
    onChangeDraft((prev) => {
      const nextLibs = (prev.libs ?? []).filter((_, i) => i !== libIdx);
      return {
        ...prev,
        libs: nextLibs.length > 0 ? nextLibs : undefined,
      };
    });
    if (libs.length <= 1) {
      setActiveTarget({ kind: 'mock' });
    } else {
      setActiveTarget({ kind: 'lib', idx: Math.max(0, libIdx - 1) });
    }
    setRescanPlan(null);
  };

  const handleSourceChange = (nextText: string) => {
    if (isMockSelected) {
      onChangeDraft((prev) => {
        if (!prev.sandboxMock) return prev;
        const nextSources = { ...prev.sandboxMock.sources };
        if (nextText.length > 0) {
          nextSources[activeLang] = nextText;
        } else {
          delete nextSources[activeLang];
        }
        return {
          ...prev,
          sandboxMock: { ...prev.sandboxMock, sources: nextSources },
        };
      });
      return;
    }
    if (!selectedLib) return;
    onChangeDraft((prev) => ({
      ...prev,
      libs: (prev.libs ?? []).map((lib, idx) => {
        if (idx !== safeLibIdx) return lib;
        const nextSources = { ...lib.sources };
        if (nextText.length > 0) {
          nextSources[activeLang] = nextText;
        } else {
          delete nextSources[activeLang];
        }
        return { ...lib, sources: nextSources };
      }),
    }));
  };

  const handleInsertSimSnippet = (key: string) => {
    const activeDialect = backendRegistry.getDialect(activeLang);
    const snippetLine = activeDialect?.packStudioHints
      ? activeDialect.packStudioHints.formatSimSetSnippet(key)
      : `_poly.sim_set(${JSON.stringify(key)}, ${activeDialect?.boolTrue ?? 'true'})`;
    handleSourceChange(`${currentSource}\n${snippetLine}`);
  };

  const handleUploadScriptFiles = async (
    e: React.ChangeEvent<HTMLInputElement>,
  ) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0) return;
    const scannedList = await Promise.all(
      picked.map(async (f) =>
        scanScriptLibraryFile(f.name, await f.text(), activeLang),
      ),
    );

    if (isMockSelected && draft.sandboxMock) {
      onChangeDraft((prev) => {
        if (!prev.sandboxMock) return prev;
        const nextSources = { ...prev.sandboxMock.sources };
        for (const s of scannedList) {
          nextSources[s.language] = s.source;
        }
        return {
          ...prev,
          sandboxMock: { ...prev.sandboxMock, sources: nextSources },
        };
      });
      setActiveLang(scannedList[0].language);
      return;
    }

    let targetIndexToSelect = safeLibIdx >= 0 ? safeLibIdx : 0;
    onChangeDraft((prev) => {
      const nextList: ExtensionModuleSource[] = (prev.libs ?? []).map((lib) => ({
        ...lib,
        sources: { ...lib.sources },
      }));
      for (const s of scannedList) {
        if (picked.length === 1 && safeLibIdx >= 0 && nextList[safeLibIdx]) {
          nextList[safeLibIdx].sources[s.language] = s.source;
          targetIndexToSelect = safeLibIdx;
          continue;
        }
        const existingIdx = nextList.findIndex(
          (l) => l.moduleName === s.moduleName,
        );
        if (existingIdx >= 0) {
          nextList[existingIdx].sources[s.language] = s.source;
          targetIndexToSelect = existingIdx;
        } else {
          nextList.push({
            moduleName: s.moduleName,
            role: s.scanForBlocks ? 'entry' : 'helper',
            sources: { [s.language]: s.source },
          });
          targetIndexToSelect = nextList.length - 1;
        }
      }
      return { ...prev, libs: nextList };
    });
    setActiveTarget({ kind: 'lib', idx: targetIndexToSelect });
    setActiveLang(scannedList[0].language);
    setRescanPlan(null);
  };

  const handleRunRescan = () => {
    setRescanMsg(null);
    const plan = computePackLibRescanPlan(draft);
    if (plan.entryModules.length === 0) {
      setRescanPlan(null);
      setRescanMsg('当前包暂无标记为「入口库 (entry)」的 libs[] 模块可供扫描。');
      return;
    }
    if (!plan.hasChanges) {
      setRescanPlan(null);
      setRescanMsg(
        `已扫描 ${plan.entryModules.join(', ')}：全部 ${plan.unchangedCount} 个函数积木均与最新源码保持一致，无需同步。`,
      );
      return;
    }
    setRescanPlan(plan);
  };

  const handleApplyRescan = () => {
    if (!rescanPlan) return;
    const addedCount = rescanPlan.added.filter((a) => a.selected).length;
    const changedCount = rescanPlan.changed.filter((c) => c.selected).length;
    const removedCount = rescanPlan.removed.filter((r) => r.selected).length;
    if (addedCount + changedCount + removedCount === 0) {
      setRescanPlan(null);
      return;
    }
    const updated = applyPackLibRescanPlan(draft, rescanPlan);
    onChangeDraft(() => updated);
    setRescanPlan(null);
    const summaryParts: string[] = [];
    if (addedCount > 0) summaryParts.push(`新增 ${addedCount} 块`);
    if (changedCount > 0) summaryParts.push(`更新 ${changedCount} 块`);
    if (removedCount > 0) summaryParts.push(`移除 ${removedCount} 块`);
    const msg = `增量重扫同步完成：${summaryParts.join('、')}`;
    setRescanMsg(msg);
    onRescanApplied(msg);
  };

  const currentSource = isMockSelected
    ? (draft.sandboxMock?.sources[activeLang] ?? '')
    : (selectedLib?.sources[activeLang] ?? '');

  return (
    <div className="pack-studio-split">
      <aside className="pack-studio-sidebar">
        <div className="pack-studio-card-title" style={{ marginBottom: 6 }}>
          浏览器沙箱假桩 (mock/)
        </div>
        <button
          type="button"
          className={`pack-studio-block-item ${isMockSelected ? 'active' : ''}`}
          onClick={() => setActiveTarget({ kind: 'mock' })}
        >
          <span className="pack-kind-dot kind-mock">假</span>
          <span className="pack-studio-block-item-text">
            <strong>
              {draft.sandboxMock
                ? draft.sandboxMock.moduleName || '(未填模块名)'
                : '未启用 sandboxMock'}
            </strong>
            <code>仅浏览器沙箱 · 导出自动剥离</code>
          </span>
        </button>

        <div
          className="pack-studio-card-head"
          style={{ marginTop: 14, marginBottom: 6 }}
        >
          <span className="pack-studio-card-title">真实脚本库 (libs/)</span>
          <button
            type="button"
            className="btn-outline"
            style={{ fontSize: 11, padding: '2px 6px' }}
            onClick={handleAddLibModule}
          >
            <Plus size={11} />
            <span>新增库</span>
          </button>
        </div>

        {libs.length === 0 ? (
          <div className="pack-studio-subtle" style={{ fontSize: 11.5 }}>
            暂无真实脚本库模块；点击「新增库」或上传脚本文件添加（沙箱与真机 .zip 共用）。
          </div>
        ) : (
          <div className="pack-studio-block-list">
            {libs.map((lib, idx) => {
              const langCount = Object.values(lib.sources).filter((s) =>
                Boolean(s?.trim()),
              ).length;
              return (
                <button
                  key={`lib-${idx}`}
                  type="button"
                  className={`pack-studio-block-item ${activeTarget.kind === 'lib' && safeLibIdx === idx ? 'active' : ''}`}
                  onClick={() => setActiveTarget({ kind: 'lib', idx })}
                >
                  <span className="pack-kind-dot kind-lib">
                    {lib.role === 'helper' ? '辅' : '库'}
                  </span>
                  <span className="pack-studio-block-item-text">
                    <strong>{lib.moduleName || '(未填模块名)'}</strong>
                    <code>
                      {lib.role === 'helper' ? 'helper' : 'entry'} · {langCount} 语言
                    </code>
                  </span>
                </button>
              );
            })}
          </div>
        )}

        <div style={{ marginTop: 14 }}>
          <button
            type="button"
            className="btn-primary"
            style={{ width: '100%', justifyContent: 'center', fontSize: 12, padding: '6px 10px' }}
            disabled={libs.length === 0}
            title={
              libs.length === 0
                ? '添加 libs[] 入口脚本库后即可一键增量重扫'
                : '重新扫描 libs[] 入口模块的函数签名并与当前积木增量比对'
            }
            onClick={handleRunRescan}
          >
            <RefreshCw size={12} />
            <span>重扫 libs[] 同步积木</span>
          </button>
        </div>
      </aside>

      <div className="pack-studio-editor">
        {rescanMsg && (
          <div className="pack-studio-info-banner">{rescanMsg}</div>
        )}

        {rescanPlan && (
          <div className="pack-studio-card pack-rescan-box">
            <div className="pack-studio-card-head">
              <div className="pack-studio-card-title">
                检测到 libs[] 函数变更（已勾选项将增量合并，保留手工文案）
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <button
                  type="button"
                  className="btn-ghost"
                  style={{ fontSize: 11.5, padding: '3px 8px' }}
                  onClick={() => setRescanPlan(null)}
                >
                  取消
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ fontSize: 11.5, padding: '3px 10px' }}
                  onClick={handleApplyRescan}
                >
                  应用选中变更
                </button>
              </div>
            </div>

            <div className="pack-rescan-list">
              {rescanPlan.added.map((item, idx) => (
                <div key={`add-${item.id}`} className="pack-rescan-item tone-add">
                  <button
                    type="button"
                    className="pack-rescan-check"
                    onClick={() =>
                      setRescanPlan((prev) =>
                        prev
                          ? {
                              ...prev,
                              added: prev.added.map((a, i) =>
                                i === idx ? { ...a, selected: !a.selected } : a,
                              ),
                            }
                          : null,
                      )
                    }
                  >
                    {item.selected ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                  <span className="pack-rescan-badge add">新增</span>
                  <code className="pack-rescan-sig">
                    {item.id}({item.params.join(', ')})
                  </code>
                  <input
                    type="text"
                    className="settings-input"
                    style={{ width: 140, padding: '2px 6px', fontSize: 11.5 }}
                    value={item.label}
                    onChange={(e) =>
                      setRescanPlan((prev) =>
                        prev
                          ? {
                              ...prev,
                              added: prev.added.map((a, i) =>
                                i === idx ? { ...a, label: e.target.value } : a,
                              ),
                            }
                          : null,
                      )
                    }
                  />
                  <div style={{ width: 96 }}>
                    <PolySelect<'statement' | 'value'>
                      ariaLabel={`${item.id} 积木形态`}
                      value={item.kind}
                      size="xs"
                      fullWidth
                      options={[
                        { value: 'value', label: '表达式' },
                        { value: 'statement', label: '语句块' },
                      ]}
                      onChange={(k) =>
                        setRescanPlan((prev) =>
                          prev
                            ? {
                                ...prev,
                                added: prev.added.map((a, i) =>
                                  i === idx ? { ...a, kind: k } : a,
                                ),
                              }
                            : null,
                        )
                      }
                    />
                  </div>
                </div>
              ))}

              {rescanPlan.changed.map((item, idx) => (
                <div key={`chg-${item.id}`} className="pack-rescan-item tone-chg">
                  <button
                    type="button"
                    className="pack-rescan-check"
                    onClick={() =>
                      setRescanPlan((prev) =>
                        prev
                          ? {
                              ...prev,
                              changed: prev.changed.map((c, i) =>
                                i === idx ? { ...c, selected: !c.selected } : c,
                              ),
                            }
                          : null,
                      )
                    }
                  >
                    {item.selected ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                  <span className="pack-rescan-badge chg">更新</span>
                  <span style={{ fontSize: 12, flex: 1 }}>
                    <code>{item.id}</code>：
                    {item.paramsChanged
                      ? `参数 ${item.prevParamCount} → ${item.nextParams.length} 个 (${item.nextParams.join(', ') || '无参'})`
                      : ''}
                    {item.paramsChanged && item.addedLanguages.length > 0 ? '，' : ''}
                    {item.addedLanguages.length > 0
                      ? `补齐语言模板 ${item.addedLanguages.join(', ')}`
                      : ''}
                    （保留中文文案「{item.currentLabel}」）
                  </span>
                </div>
              ))}

              {rescanPlan.removed.map((item, idx) => (
                <div key={`rem-${item.id}`} className="pack-rescan-item tone-rem">
                  <button
                    type="button"
                    className="pack-rescan-check"
                    onClick={() =>
                      setRescanPlan((prev) =>
                        prev
                          ? {
                              ...prev,
                              removed: prev.removed.map((r, i) =>
                                i === idx ? { ...r, selected: !r.selected } : r,
                              ),
                            }
                          : null,
                      )
                    }
                  >
                    {item.selected ? <CheckSquare size={14} /> : <Square size={14} />}
                  </button>
                  <span className="pack-rescan-badge rem">源码已删</span>
                  <span style={{ fontSize: 12, flex: 1 }}>
                    <code>{item.id}</code>（原积木「{item.currentMessage}」· 默认保留防破坏已有画布）
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="pack-studio-card">
          {isMockSelected ? (
            <>
              <div className="pack-studio-card-head">
                <label style={{ display: 'inline-flex', alignItems: 'center', gap: 8, fontWeight: 600, fontSize: 12.5 }}>
                  <input
                    type="checkbox"
                    checked={Boolean(draft.sandboxMock)}
                    onChange={(e) => handleToggleMock(e.target.checked)}
                  />
                  <span>启用浏览器沙箱假桩（sandboxMock · 真机导出自动剥离）</span>
                </label>
                {draft.sandboxMock && (
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ fontSize: 11.5, padding: '3px 8px' }}
                      title="按当前包内积木与模拟控件自动生成 Lua / Python / JS 假桩骨架"
                      onClick={handleRegenerateMockScaffold}
                    >
                      <Wand2 size={11} />
                      <span>按控件生成骨架</span>
                    </button>
                    <button
                      type="button"
                      className="btn-outline"
                      style={{ fontSize: 11.5, padding: '3px 8px' }}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={11} />
                      <span>从文件加载</span>
                    </button>
                  </div>
                )}
              </div>

              {draft.sandboxMock ? (
                <>
                  <label className="pack-studio-field" style={{ maxWidth: 280, marginBottom: 10 }}>
                    <span>模块名 (moduleName，需与 imports 一致)</span>
                    <input
                      type="text"
                      className="settings-input pack-studio-mono"
                      value={draft.sandboxMock.moduleName}
                      placeholder="my_device"
                      onChange={(e) =>
                        onChangeDraft((prev) =>
                          prev.sandboxMock
                            ? {
                                ...prev,
                                sandboxMock: {
                                  ...prev.sandboxMock,
                                  moduleName: filterModuleNameInput(e.target.value),
                                },
                              }
                            : prev,
                        )
                      }
                    />
                  </label>

                  {(draft.simWidgets?.length ?? 0) > 0 && (
                    <div
                      style={{
                        display: 'flex',
                        gap: 5,
                        flexWrap: 'wrap',
                        alignItems: 'center',
                        marginBottom: 8,
                      }}
                    >
                      <span className="pack-studio-subtle" style={{ fontSize: 11.5 }}>
                        点击插入本包模拟控件键：
                      </span>
                      {draft.simWidgets!.map((w) => (
                        <button
                          key={w.key}
                          type="button"
                          className="pack-token-chip"
                          title={`在末尾插入操作 "${w.key}" (${w.label}) 的 sim_set 示例`}
                          onClick={() => handleInsertSimSnippet(w.key)}
                        >
                          <Sparkles size={10} />
                          <span>{w.key}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="pack-studio-lang-tabs">
                    {dialects.map((d) => {
                      const hasCode = Boolean(
                        draft.sandboxMock?.sources[d.id]?.trim(),
                      );
                      return (
                        <button
                          key={d.id}
                          type="button"
                          className={`pack-studio-lang-tab ${activeLang === d.id ? 'active' : ''}`}
                          onClick={() => setActiveLang(d.id)}
                        >
                          <FileCode2 size={12} />
                          <span>
                            mock/{draft.sandboxMock?.moduleName || 'mod'}.{d.extension}
                          </span>
                          {hasCode && <span className="pack-dot-filled" />}
                        </button>
                      );
                    })}
                  </div>

                  <textarea
                    className="settings-input pack-studio-code-area"
                    rows={12}
                    spellCheck={false}
                    value={currentSource}
                    placeholder={`在此编写 ${activeLang} 沙箱假桩脚本（可用宿主原语 __poly_log / _poly.log / __poly_sim_set / _poly.sim_set）...`}
                    onChange={(e) => handleSourceChange(e.target.value)}
                  />
                </>
              ) : (
                <div className="pack-studio-subtle">
                  勾选上方开关后可为真机固件 API 编写离线浏览器沙箱假桩；纯脚本算法库请使用左侧 <code>libs[]</code>。
                </div>
              )}
            </>
          ) : selectedLib ? (
            <>
              <div className="pack-studio-card-head">
                <div className="pack-studio-card-title">
                  真实脚本库模块：{selectedLib.moduleName || '(未填模块名)'}
                </div>
                <div style={{ display: 'flex', gap: 6 }}>
                  <button
                    type="button"
                    className="btn-outline"
                    style={{ fontSize: 11.5, padding: '3px 8px' }}
                    onClick={() => fileInputRef.current?.click()}
                  >
                    <Upload size={11} />
                    <span>从文件加载</span>
                  </button>
                  <button
                    type="button"
                    className="btn-ghost"
                    style={{ color: 'var(--danger)', fontSize: 11.5, padding: '3px 7px' }}
                    onClick={() => handleDeleteLibModule(safeLibIdx)}
                  >
                    <Trash2 size={12} />
                    <span>删除模块</span>
                  </button>
                </div>
              </div>

              <div className="pack-studio-grid-2" style={{ marginBottom: 10 }}>
                <label className="pack-studio-field">
                  <span>模块名 (moduleName)</span>
                  <input
                    type="text"
                    className="settings-input pack-studio-mono"
                    value={selectedLib.moduleName}
                    placeholder="crc16"
                    onChange={(e) => {
                      const nextName = filterModuleNameInput(e.target.value);
                      onChangeDraft((prev) => ({
                        ...prev,
                        libs: (prev.libs ?? []).map((l, idx) =>
                          idx === safeLibIdx ? { ...l, moduleName: nextName } : l,
                        ),
                      }));
                    }}
                  />
                </label>
                <div className="pack-studio-field">
                  <span>模块角色 (role)</span>
                  <PolySelect<'entry' | 'helper'>
                    ariaLabel="脚本库角色"
                    value={selectedLib.role === 'helper' ? 'helper' : 'entry'}
                    options={ROLE_OPTIONS}
                    size="sm"
                    fullWidth
                    onChange={(nextRole) =>
                      onChangeDraft((prev) => ({
                        ...prev,
                        libs: (prev.libs ?? []).map((l, idx) =>
                          idx === safeLibIdx ? { ...l, role: nextRole } : l,
                        ),
                      }))
                    }
                  />
                </div>
              </div>

              <div className="pack-studio-lang-tabs">
                {dialects.map((d) => {
                  const hasCode = Boolean(selectedLib.sources[d.id]?.trim());
                  return (
                    <button
                      key={d.id}
                      type="button"
                      className={`pack-studio-lang-tab ${activeLang === d.id ? 'active' : ''}`}
                      onClick={() => setActiveLang(d.id)}
                    >
                      <FileCode2 size={12} />
                      <span>
                        libs/{selectedLib.moduleName || 'lib'}.{d.extension}
                      </span>
                      {hasCode && <span className="pack-dot-filled" />}
                    </button>
                  );
                })}
              </div>

              <textarea
                className="settings-input pack-studio-code-area"
                rows={12}
                spellCheck={false}
                value={currentSource}
                placeholder={`在此编写 ${activeLang} 真实算法库源码（修改后点击左侧「重扫 libs[] 同步积木」可自动增量同步积木）...`}
                onChange={(e) => handleSourceChange(e.target.value)}
              />
            </>
          ) : null}

          <input
            ref={fileInputRef}
            type="file"
            accept={supportedAccept}
            multiple={!isMockSelected}
            style={{ display: 'none' }}
            onChange={handleUploadScriptFiles}
          />
        </div>
      </div>
    </div>
  );
}
