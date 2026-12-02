import {
  AlertCircle,
  Blocks,
  CheckCircle2,
  Cpu,
  Download,
  FileCode2,
  Sliders,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { packHasExternalScripts } from '../../core/export/packArchive';
import { extensionRegistry } from '../../core/extensions/registry';
import type { PolyExtensionPack } from '../../core/extensions/types';
import { validateExtensionPack } from '../../core/extensions/validator';
import { triggerExtensionPackDownload } from '../../hooks/fileDownload';
import { useLanguagePluginsRevision } from '../../hooks/useLanguagePlugins';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap';
import { PackStudioBlocksTab } from './PackStudioBlocksTab';
import { PackStudioHardwareTab } from './PackStudioHardwareTab';
import { PackStudioMetaTab } from './PackStudioMetaTab';
import { PackStudioScriptsTab } from './PackStudioScriptsTab';
import {
  clonePackForStudio,
  createBlankPackDraft,
  deepClonePack,
  renamePackIdWithSmartSyncResult,
  sanitizeIdentifier,
  type PackStudioRequest,
} from './packStudioTypes';

type StudioTabId = 'meta' | 'blocks' | 'scripts' | 'hardware';

interface PackStudioModalProps {
  request: PackStudioRequest;
  projectName?: string;
  existingGlobalIds: Set<string>;
  existingProjectLocalIds: Set<string>;
  onSavePack: (pack: PolyExtensionPack) => void;
  onNotify: (msg: string) => void;
  onClose: () => void;
}

export function PackStudioModal({
  request,
  projectName,
  existingGlobalIds,
  existingProjectLocalIds,
  onSavePack,
  onNotify,
  onClose,
}: PackStudioModalProps) {
  useLanguagePluginsRevision();
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [tab, setTab] = useState<StudioTabId>('meta');
  const [draft, setDraft] = useState<PolyExtensionPack>(() => {
    const allExisting = new Set([
      ...existingGlobalIds,
      ...existingProjectLocalIds,
    ]);
    if (request.mode === 'create' || !request.sourcePack) {
      return createBlankPackDraft(allExisting);
    }
    if (request.mode === 'edit') {
      return deepClonePack(request.sourcePack);
    }
    return clonePackForStudio(
      request.sourcePack,
      allExisting,
      Boolean(request.preserveIdForProjectOverride),
    );
  });

  /** Tracks the untouched auto-generated placeholder module name across keystrokes & empty clears in create mode. */
  const trackedPlaceholderModRef = useRef<string>(
    sanitizeIdentifier(draft.id.replace(/-/g, '_'), 'my_device'),
  );

  useModalFocusTrap(modalRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const handleRenamePackId = (rawNextId: string) => {
    setDraft((prev) => {
      const res = renamePackIdWithSmartSyncResult(
        prev,
        rawNextId,
        request.mode === 'create',
        trackedPlaceholderModRef.current,
      );
      trackedPlaceholderModRef.current = res.nextPlaceholderMod;
      return res.pack;
    });
  };

  const validation = useMemo<{
    ok: boolean;
    pack?: PolyExtensionPack;
    error?: string;
  }>(() => {
    try {
      const valid = validateExtensionPack(draft);
      if (
        request.scope === 'global' &&
        extensionRegistry.isSeedPackId(valid.id)
      ) {
        return {
          ok: false,
          error: `ID「${valid.id}」属于只读出厂默认扩展包，请改用新的自定义 ID，或保存为单个项目的私有包。`,
        };
      }
      return { ok: true, pack: valid };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  }, [draft, request.scope]);

  const totalBlocks = draft.sections.reduce(
    (acc, s) => acc + s.blocks.length,
    0,
  );
  const totalScripts =
    (draft.sandboxMock ? 1 : 0) + (draft.libs?.length ?? 0);
  const totalHardware =
    (draft.simWidgets?.length ?? 0) +
    draft.sections.reduce((acc, s) => acc + (s.handleConfigs?.length ?? 0), 0);
  const hasExternalScripts = packHasExternalScripts(draft);

  const modeTitle =
    request.mode === 'create'
      ? '新建扩展包'
      : request.mode === 'edit'
        ? '编辑扩展包'
        : request.preserveIdForProjectOverride
          ? '复制到当前项目定制'
          : '克隆为新扩展包';

  const scopeBadge =
    request.scope === 'project'
      ? `项目私有包 · ${projectName ?? '当前项目'}`
      : '自定义全局扩展包';

  const handleExport = () => {
    if (!validation.ok || !validation.pack) {
      onNotify(`无法导出：${validation.error ?? '配置未通过校验'}`);
      return;
    }
    const fileName = triggerExtensionPackDownload(validation.pack);
    onNotify(`已导出标准扩展包 ${fileName}`);
  };

  const handleSave = () => {
    if (!validation.ok || !validation.pack) return;
    onSavePack(validation.pack);
    onClose();
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 170 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={`扩展包可视化工作台 - ${modeTitle}`}
    >
      <div
        ref={modalRef}
        className="modal-shell pack-studio-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, minWidth: 0 }}>
            <span
              className="card-icon"
              style={{
                background: draft.color,
                width: 26,
                height: 22,
                fontSize: 10,
                borderRadius: 6,
                flexShrink: 0,
              }}
            >
              {draft.iconLabel || '包'}
            </span>
            <span className="modal-title">
              {modeTitle}：{draft.name || draft.id || '(未命名)'}
            </span>
            <span className="count-badge">{scopeBadge}</span>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            aria-label="关闭扩展包工作台"
          >
            <X size={15} />
          </button>
        </div>

        <div className="pack-studio-tabbar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'meta'}
            className={`pack-studio-tab ${tab === 'meta' ? 'active' : ''}`}
            onClick={() => setTab('meta')}
          >
            <Sliders size={13} />
            <span>1. 基本信息与分类</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'blocks'}
            className={`pack-studio-tab ${tab === 'blocks' ? 'active' : ''}`}
            onClick={() => setTab('blocks')}
          >
            <Blocks size={13} />
            <span>2. 积木与多语言模板</span>
            <span className="count-badge">{totalBlocks}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'scripts'}
            className={`pack-studio-tab ${tab === 'scripts' ? 'active' : ''}`}
            onClick={() => setTab('scripts')}
          >
            <FileCode2 size={13} />
            <span>3. 脚本源码与增量重扫</span>
            <span className="count-badge">{totalScripts}</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'hardware'}
            className={`pack-studio-tab ${tab === 'hardware' ? 'active' : ''}`}
            onClick={() => setTab('hardware')}
          >
            <Cpu size={13} />
            <span>4. 模拟控件与通道池</span>
            <span className="count-badge">{totalHardware}</span>
          </button>
        </div>

        <div className="pack-studio-body">
          {tab === 'meta' && (
            <PackStudioMetaTab
              draft={draft}
              idLocked={request.mode === 'edit'}
              onRenamePackId={handleRenamePackId}
              onChangeDraft={setDraft}
            />
          )}
          {tab === 'blocks' && (
            <PackStudioBlocksTab
              draft={draft}
              onChangeDraft={setDraft}
              onJumpToHardwareTab={() => setTab('hardware')}
            />
          )}
          {tab === 'scripts' && (
            <PackStudioScriptsTab
              draft={draft}
              onChangeDraft={setDraft}
              onRescanApplied={(msg) => onNotify(msg)}
            />
          )}
          {tab === 'hardware' && (
            <PackStudioHardwareTab
              draft={draft}
              onChangeDraft={setDraft}
              onNotify={onNotify}
              onJumpToScriptsTab={() => setTab('scripts')}
            />
          )}
        </div>

        <div className="pack-studio-footer">
          <div className="pack-studio-validation">
            {validation.ok ? (
              <span className="pack-val-ok">
                <CheckCircle2 size={13} />
                <span>
                  {hasExternalScripts
                    ? 'Schema 校验通过 · 标准目录包 (.polyext.zip：pack.polyext.json + mock/libs)'
                    : 'Schema 校验通过 · 纯模板包 (.polyext.json，无外部脚本)'}
                </span>
              </span>
            ) : (
              <span className="pack-val-err">
                <AlertCircle size={13} />
                <span>{validation.error}</span>
              </span>
            )}
          </div>

          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              type="button"
              className="btn-outline"
              disabled={!validation.ok}
              title={
                hasExternalScripts
                  ? '打包导出为标准目录归档 .polyext.zip（含 pack.polyext.json + mock/libs）'
                  : '导出为单文件纯模板扩展包 .polyext.json'
              }
              onClick={handleExport}
            >
              <Download size={13} />
              <span>{hasExternalScripts ? '导出 .polyext.zip' : '导出 .polyext.json'}</span>
            </button>
            <button type="button" className="btn-ghost" onClick={onClose}>
              取消
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={!validation.ok}
              onClick={handleSave}
            >
              保存并生效
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
