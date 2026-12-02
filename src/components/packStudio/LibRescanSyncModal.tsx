import { CheckSquare, RefreshCw, Square, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import {
  applyPackLibRescanPlan,
  type LibRescanDiffPlan,
} from '../../core/extensions/libRescan';
import type { PolyExtensionPack } from '../../core/extensions/types';
import { useModalFocusTrap } from '../../hooks/useModalFocusTrap';
import { PolySelect } from '../PolySelect';

export interface LibRescanSyncRequest {
  pack: PolyExtensionPack;
  scope: 'global' | 'project';
  projectId?: string;
  plan: LibRescanDiffPlan;
}

interface LibRescanSyncModalProps {
  request: LibRescanSyncRequest;
  onApplySyncedPack: (nextPack: PolyExtensionPack, summary: string) => void;
  onClose: () => void;
}

/**
 * Lightweight confirmation modal popped automatically after hot-updating a pack's `libs[]`
 * scripts via the paperclip button whenever added/changed/removed entry functions are detected.
 */
export function LibRescanSyncModal({
  request,
  onApplySyncedPack,
  onClose,
}: LibRescanSyncModalProps) {
  const modalRef = useRef<HTMLDivElement | null>(null);
  const [plan, setPlan] = useState<LibRescanDiffPlan>(() => request.plan);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useModalFocusTrap(modalRef, true);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  const selectedTotal =
    plan.added.filter((a) => a.selected).length +
    plan.changed.filter((c) => c.selected).length +
    plan.removed.filter((r) => r.selected).length;

  const handleConfirm = () => {
    setErrorMsg(null);
    if (selectedTotal === 0) {
      onClose();
      return;
    }
    try {
      const nextPack = applyPackLibRescanPlan(request.pack, plan);
      const addedCount = plan.added.filter((a) => a.selected).length;
      const changedCount = plan.changed.filter((c) => c.selected).length;
      const removedCount = plan.removed.filter((r) => r.selected).length;
      const parts: string[] = [];
      if (addedCount > 0) parts.push(`新增 ${addedCount} 块`);
      if (changedCount > 0) parts.push(`更新 ${changedCount} 块`);
      if (removedCount > 0) parts.push(`移除 ${removedCount} 块`);
      onApplySyncedPack(nextPack, parts.join('、'));
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : String(err));
    }
  };

  return (
    <div
      className="modal-backdrop"
      style={{ zIndex: 175 }}
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="脚本库增量重扫同步积木"
    >
      <div
        ref={modalRef}
        className="modal-shell pack-rescan-modal"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="modal-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <RefreshCw size={15} />
            <span className="modal-title">
              检测到脚本库函数变更 · {request.pack.name}
            </span>
          </div>
          <button
            type="button"
            className="btn-ghost"
            onClick={onClose}
            aria-label="关闭同步弹窗"
          >
            <X size={15} />
          </button>
        </div>

        <div className="pack-rescan-modal-body">
          <p className="settings-hint">
            已更新 <code>{plan.entryModules.join(', ')}</code> 源码，重扫发现以下函数签名变化（保留您手工修改的积木中文文案与 ID）：
          </p>

          <div className="pack-rescan-list">
            {plan.added.map((item, idx) => (
              <div key={`m-add-${item.id}`} className="pack-rescan-item tone-add">
                <button
                  type="button"
                  className="pack-rescan-check"
                  onClick={() =>
                    setPlan((prev) => ({
                      ...prev,
                      added: prev.added.map((a, i) =>
                        i === idx ? { ...a, selected: !a.selected } : a,
                      ),
                    }))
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
                  style={{ width: 150, padding: '2px 6px', fontSize: 11.5 }}
                  value={item.label}
                  onChange={(e) =>
                    setPlan((prev) => ({
                      ...prev,
                      added: prev.added.map((a, i) =>
                        i === idx ? { ...a, label: e.target.value } : a,
                      ),
                    }))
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
                      setPlan((prev) => ({
                        ...prev,
                        added: prev.added.map((a, i) =>
                          i === idx ? { ...a, kind: k } : a,
                        ),
                      }))
                    }
                  />
                </div>
              </div>
            ))}

            {plan.changed.map((item, idx) => (
              <div key={`m-chg-${item.id}`} className="pack-rescan-item tone-chg">
                <button
                  type="button"
                  className="pack-rescan-check"
                  onClick={() =>
                    setPlan((prev) => ({
                      ...prev,
                      changed: prev.changed.map((c, i) =>
                        i === idx ? { ...c, selected: !c.selected } : c,
                      ),
                    }))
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
                    ? `补齐语言 ${item.addedLanguages.join(', ')}`
                    : ''}
                  （保留文案「{item.currentLabel}」）
                </span>
              </div>
            ))}

            {plan.removed.map((item, idx) => (
              <div key={`m-rem-${item.id}`} className="pack-rescan-item tone-rem">
                <button
                  type="button"
                  className="pack-rescan-check"
                  onClick={() =>
                    setPlan((prev) => ({
                      ...prev,
                      removed: prev.removed.map((r, i) =>
                        i === idx ? { ...r, selected: !r.selected } : r,
                      ),
                    }))
                  }
                >
                  {item.selected ? <CheckSquare size={14} /> : <Square size={14} />}
                </button>
                <span className="pack-rescan-badge rem">源码已删</span>
                <span style={{ fontSize: 12, flex: 1 }}>
                  <code>{item.id}</code>（原积木「{item.currentMessage}」· 默认不删除防破坏旧画布）
                </span>
              </div>
            ))}
          </div>

          {errorMsg && (
            <div className="pack-studio-error-banner">{errorMsg}</div>
          )}
        </div>

        <div className="pack-studio-footer">
          <span className="pack-studio-subtle">
            未变化函数：{plan.unchangedCount} 个
          </span>
          <div style={{ display: 'flex', gap: 8 }}>
            <button type="button" className="btn-outline" onClick={onClose}>
              仅保留源码更新
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={selectedTotal === 0}
              onClick={handleConfirm}
            >
              同步选中积木 ({selectedTotal})
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
