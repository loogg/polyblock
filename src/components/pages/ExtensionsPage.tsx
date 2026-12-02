import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckSquare,
  Copy,
  Cpu,
  Download,
  Eye,
  FileCode2,
  FolderUp,
  Lock,
  Paperclip,
  Pencil,
  Plus,
  RotateCcw,
  Square,
  Trash2,
  Upload,
} from 'lucide-react';
import { useRef, useState, type CSSProperties } from 'react';
import {
  backendRegistry,
  formatSupportedExtensionsLabel,
  getSupportedScriptAcceptAttr,
} from '../../core/backends/registry';
import {
  CORE_TOOLBOX_ORDERS,
  DEFAULT_EXTENSION_TOOLBOX_ORDER,
} from '../../core/blocks/catalog';
import {
  hasCapability,
  SAMPLE_CUSTOM_BOARD_TEMPLATE,
  targetProfileRegistry,
} from '../../core/capabilities/registry';
import {
  parseImportedExtensionPackFile,
  parseImportedExtensionPackFiles,
} from '../../core/export/packArchive';
import { SAMPLE_CUSTOM_EXTENSION_TEMPLATE } from '../../core/extensions/defaultPacks';
import { inspectPackImportSourceMatch } from '../../core/extensions/moduleResolver';
import {
  derivePackBadges,
  extensionRegistry,
  formatExtensionBlockLabel,
  formatPackPlacementSummary,
  formatSectionPlacement,
  getAllPackBlocks,
  getPackEnableState,
  getPackSupportedLanguages,
  parseExtensionBlockMessage,
  resolvePackSections,
} from '../../core/extensions/registry';
import {
  scanScriptLibraryFile,
  type UploadedScriptLibFile,
} from '../../core/extensions/scriptLibScanner';
import type { PolyExtensionPack } from '../../core/extensions/types';
import {
  readDirectoryFileList,
  triggerExtensionPackDownload,
  triggerJsonDownload,
} from '../../hooks/fileDownload';
import { useLanguagePluginsRevision } from '../../hooks/useLanguagePlugins';
import type { ScriptLanguageId, TargetProfile } from '../../types/project';
import { ExtensionSourceModal } from '../ExtensionSourceModal';
import { ExtensionSpecModal } from '../ExtensionSpecModal';

interface ExtensionsPageProps {
  activeProjectName: string;
  activeProjectLanguage: ScriptLanguageId;
  activeProfileId: string;
  editingLocked?: boolean;
  allPacks: PolyExtensionPack[];
  allTargetProfiles: TargetProfile[];
  enabledCapabilityIds: string[];
  onToggleCapability: (capId: string) => void;
  onApplyTargetProfile: (profileId: string) => void;
  onImportExtensionJson: (raw: unknown) => void;
  onOpenPackStudioCreate: () => void;
  onOpenPackStudioEdit: (pack: PolyExtensionPack) => void;
  onOpenPackStudioClone: (pack: PolyExtensionPack) => void;
  onOpenScriptLibImportModal: () => void;
  onAttachLibsToGlobalPack: (
    packId: string,
    files: UploadedScriptLibFile[],
  ) => void;
  onRemoveGlobalPack: (packId: string) => void;
  onImportBoardProfileJson: (raw: unknown) => void;
  onRemoveProfile: (profileId: string) => void;
  onResetDefaultCatalog: () => void;
  onReturnToBlocks: () => void;
  onNotify: (msg: string) => void;
}

export function ExtensionsPage({
  activeProjectName,
  activeProjectLanguage,
  activeProfileId,
  editingLocked = false,
  allPacks,
  allTargetProfiles,
  enabledCapabilityIds,
  onToggleCapability,
  onApplyTargetProfile,
  onImportExtensionJson,
  onOpenPackStudioCreate,
  onOpenPackStudioEdit,
  onOpenPackStudioClone,
  onOpenScriptLibImportModal,
  onAttachLibsToGlobalPack,
  onRemoveGlobalPack,
  onImportBoardProfileJson,
  onRemoveProfile,
  onResetDefaultCatalog,
  onReturnToBlocks,
  onNotify,
}: ExtensionsPageProps) {
  const [showSpecModal, setShowSpecModal] = useState(false);
  const [viewingPack, setViewingPack] = useState<{
    pack: PolyExtensionPack;
    scopeLabel: string;
  } | null>(null);
  const extFileInputRef = useRef<HTMLInputElement | null>(null);
  const extFolderInputRef = useRef<HTMLInputElement | null>(null);
  const boardFileInputRef = useRef<HTMLInputElement | null>(null);
  const attachLibsInputRef = useRef<HTMLInputElement | null>(null);
  const [attachTargetPackId, setAttachTargetPackId] = useState<string | null>(null);
  const hasCatalogChanges =
    extensionRegistry.hasCatalogChanges() ||
    targetProfileRegistry.hasCatalogChanges();
  useLanguagePluginsRevision();
  const backends = backendRegistry.list();
  const supportedExtAccept = getSupportedScriptAcceptAttr();
  const supportedExtLabel = formatSupportedExtensionsLabel();

  const handleImportExtFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const pack = await parseImportedExtensionPackFile(bytes, {
        findExistingPack: (id) => extensionRegistry.get(id),
      });
      onImportExtensionJson(pack);
    } catch (err) {
      onNotify(
        `导入扩展包失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
  };

  const handleImportExtFolder = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    try {
      const { entries } = await readDirectoryFileList(files);
      const pack = parseImportedExtensionPackFiles(entries);
      onImportExtensionJson(pack);
    } catch (err) {
      onNotify(
        `导入扩展包文件夹失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      e.target.value = '';
    }
  };

  const handleImportBoardFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result)) as unknown;
        onImportBoardProfileJson(parsed);
      } catch (err) {
        onNotify(
          `导入目标板型规格失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    };
    reader.readAsText(file, 'utf-8');
    e.target.value = '';
  };

  const handleAttachLibsInput = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(e.target.files ?? []);
    e.target.value = '';
    if (picked.length === 0 || !attachTargetPackId) return;
    try {
      const scanned: UploadedScriptLibFile[] = [];
      for (const file of picked) {
        const text = await file.text();
        scanned.push(scanScriptLibraryFile(file.name, text, activeProjectLanguage));
      }
      onAttachLibsToGlobalPack(attachTargetPackId, scanned);
    } catch (err) {
      onNotify(
        `读取或解析脚本库文件失败：${err instanceof Error ? err.message : String(err)}`,
      );
    } finally {
      setAttachTargetPackId(null);
    }
  };

  const renderPackCard = (pack: PolyExtensionPack) => {
    const enableState = getPackEnableState(pack, enabledCapabilityIds);
    const isAnyEnabled = enableState.status !== 'none';
    const badges = derivePackBadges(pack);
    const sections = resolvePackSections(pack);
    const allBlocks = getAllPackBlocks(pack);
    const placementLabel = formatPackPlacementSummary(pack);
    const importMatch = inspectPackImportSourceMatch(pack);
    const toggleBtnClass =
      enableState.status === 'full'
        ? 'enabled'
        : enableState.status === 'partial'
          ? 'partial'
          : 'disabled';
    const toggleBtnText =
      enableState.status === 'full'
        ? '已启用'
        : enableState.status === 'partial'
          ? `部分启用 (${enableState.enabledCount}/${enableState.totalCount})`
          : '+ 启用';

    const isSeedPack = extensionRegistry.isSeedPackId(pack.id);

    return (
      <div
        key={pack.id}
        className="ui-card"
        style={
          isAnyEnabled
            ? {
                borderColor: pack.color,
                boxShadow: `0 0 0 1px ${pack.color}33`,
              }
            : undefined
        }
      >
        <div className="card-top">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div
              className="card-icon"
              style={{ background: pack.color, fontSize: 11.5 }}
            >
              {pack.iconLabel}
            </div>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
                <span style={{ fontWeight: 700, fontSize: 13.5 }}>{pack.name}</span>
                {isSeedPack && (
                  <span
                    className="count-badge"
                    style={{ display: 'inline-flex', alignItems: 'center', gap: 3, fontSize: 10.5 }}
                    title="出厂种子扩展包严格只读（要修改请改源码仓库）；可克隆为新包或在单个项目内私有定制"
                  >
                    <Lock size={9} />
                    <span>出厂只读</span>
                  </span>
                )}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                v{pack.packVersion} · {allBlocks.length} 个积木 · {placementLabel}
              </div>
            </div>
          </div>
          <span className={`status-pill ${isAnyEnabled ? 'ok' : 'idle'}`}>
            {isAnyEnabled ? '已装配' : isSeedPack ? '出厂包' : '自定义'}
          </span>
        </div>

        {(badges.length > 0 || (pack.libs && pack.libs.length > 0) || (importMatch && importMatch.unmatchedImports.length > 0)) && (
          <div className="pack-attr-row">
            {badges.map((badge) => (
              <span
                key={badge.id}
                className={`pack-attr-badge tone-${badge.tone}`}
              >
                {badge.label}
              </span>
            ))}
            {(pack.libs ?? []).map((lib) => (
              <span
                key={lib.moduleName}
                className="lib-file-chip"
                title={`真实库模块 moduleName="${lib.moduleName}"（沙箱运行 + 真机导出随行）`}
              >
                {lib.moduleName}
                {lib.role === 'helper' ? '·辅' : ''}
              </span>
            ))}
            {importMatch && importMatch.unmatchedImports.length > 0 && (
              <span
                className="lib-warn-chip"
                title={`imports 引用了 ${importMatch.unmatchedImports.join(', ')}，包内未附带对应 libs[]/sandboxMock（若由真机 C 固件提供则导出正常）`}
              >
                <AlertTriangle size={10} />
                <span>无本地源码: {importMatch.unmatchedImports.join(', ')}</span>
              </span>
            )}
          </div>
        )}

        <p className="card-desc">{pack.description}</p>

        {sections.length > 1 && (
          <div
            className="pack-sections-bar"
            role="group"
            aria-label={`${pack.name} 按组件勾选启用`}
          >
            <span className="pack-sections-title">按组件勾选：</span>
            {sections.map((sec) => {
              const secOn = hasCapability(enabledCapabilityIds, sec.capId);
              const posText = formatSectionPlacement(sec);
              return (
                <button
                  key={sec.capId}
                  type="button"
                  aria-pressed={secOn}
                  disabled={editingLocked}
                  className={`pack-section-chip ${secOn ? 'active' : ''}`}
                  style={
                    secOn
                      ? ({ '--chip-accent': sec.color } as CSSProperties)
                      : undefined
                  }
                  title={
                    editingLocked
                      ? '请先停止当前运行再修改启用组件'
                      : `${sec.label}（${posText}）${sec.description ? `：${sec.description}` : ''} · 点击单独${secOn ? '取消勾选' : '勾选启用'}`
                  }
                  onClick={() => onToggleCapability(sec.capId)}
                >
                  {secOn ? (
                    <CheckSquare size={12} style={{ flexShrink: 0 }} />
                  ) : (
                    <Square size={12} style={{ flexShrink: 0, opacity: 0.7 }} />
                  )}
                  <span>{sec.label}</span>
                  <span className="pack-section-pos">{posText}</span>
                </button>
              );
            })}
          </div>
        )}

        <div className="pack-block-chips">
          {(() => {
            const entries = sections.flatMap((sec) =>
              sec.blocks.map((block) => ({ block, section: sec })),
            );
            return (
              <>
                {entries.slice(0, 4).map(({ block: b, section: sec }) => {
                  const segments = parseExtensionBlockMessage(b, sec);
                  const plainLabel = formatExtensionBlockLabel(b, sec);
                  return (
                    <span
                      key={b.type}
                      className="pack-block-chip"
                      style={{ '--chip-accent': sec.color || pack.color } as CSSProperties}
                      title={b.tooltip ? `${plainLabel} — ${b.tooltip}` : plainLabel}
                    >
                      {segments.map((seg, idx) =>
                        seg.kind === 'arg' ? (
                          <span
                            key={`arg-${seg.index}-${idx}`}
                            className="pack-block-arg"
                          >
                            {seg.label}
                          </span>
                        ) : (
                          <span key={`txt-${idx}`}>{seg.text}</span>
                        ),
                      )}
                    </span>
                  );
                })}
                {entries.length > 4 && (
                  <span
                    className="pack-block-chip more"
                    title={`其余 ${entries.length - 4} 个积木：${entries
                      .slice(4)
                      .map(({ block, section }) =>
                        formatExtensionBlockLabel(block, section),
                      )
                      .join('、')}`}
                  >
                    +{entries.length - 4} 个积木
                  </span>
                )}
              </>
            );
          })()}
        </div>

        <div className="card-footer">
          <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            ID: {pack.id} · {getPackSupportedLanguages(pack).label}
          </span>

          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '4px 6px' }}
              title="只读查看扩展包 pack.polyext.json 与脚本源码"
              aria-label={`查看 ${pack.name} 源码`}
              onClick={() =>
                setViewingPack({
                  pack,
                  scopeLabel: isSeedPack ? '出厂只读扩展包' : '自定义全局扩展包',
                })
              }
            >
              <Eye size={13} />
            </button>
            {!isSeedPack && (
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '4px 6px' }}
                disabled={editingLocked}
                title={
                  editingLocked
                    ? '请先停止当前运行再编辑扩展包'
                    : '在可视化工作台中编辑此扩展包（积木、多语言模板、脚本源码与增量重扫）'
                }
                aria-label={`编辑扩展包 ${pack.name}`}
                onClick={() => onOpenPackStudioEdit(pack)}
              >
                <Pencil size={13} />
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '4px 6px' }}
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再克隆扩展包'
                  : '基于此扩展包克隆为新 ID 的自定义全局包进行修改'
              }
              aria-label={`克隆扩展包 ${pack.name}`}
              onClick={() => onOpenPackStudioClone(pack)}
            >
              <Copy size={13} />
            </button>
            {!isSeedPack && (
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '4px 6px' }}
                disabled={editingLocked}
                title={
                  editingLocked
                    ? '请先停止当前运行再更新脚本源码'
                    : `热更新单个 mock / libs 脚本源码 (${supportedExtLabel}，更新 libs[] 后自动检测增量重扫)`
                }
                aria-label={`热更新 ${pack.name} 脚本源码`}
                onClick={() => {
                  setAttachTargetPackId(pack.id);
                  attachLibsInputRef.current?.click();
                }}
              >
                <Paperclip size={13} />
              </button>
            )}
            <button
              type="button"
              className="btn-ghost"
              style={{ padding: '4px 6px' }}
              title="导出此扩展包 (.polyext.zip / .json) 分享或归档"
              aria-label={`导出扩展包 ${pack.name}`}
              onClick={() => {
                const fileName = triggerExtensionPackDownload(pack);
                onNotify(`已导出全局扩展包 ${fileName}`);
              }}
            >
              <Download size={13} />
            </button>
            {!isSeedPack && (
              <button
                type="button"
                className="btn-ghost"
                style={{ padding: '4px 6px', color: 'var(--danger)' }}
                disabled={editingLocked}
                title={
                  editingLocked
                    ? '请先停止当前运行再移除扩展包'
                    : '从全局库移除此自定义扩展包'
                }
                aria-label={`移除全局扩展包 ${pack.name}`}
                onClick={() => onRemoveGlobalPack(pack.id)}
              >
                <Trash2 size={13} />
              </button>
            )}
            <button
              type="button"
              className={`ext-toggle-btn ${toggleBtnClass}`}
              style={{ whiteSpace: 'nowrap', flexShrink: 0 }}
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再切换扩展开关'
                  : enableState.status === 'full'
                    ? '点击从当前项目停用整个扩展包'
                    : '点击为当前项目启用整个扩展包'
              }
              onClick={() => onToggleCapability(pack.id)}
            >
              {toggleBtnText}
            </button>
          </div>
        </div>
      </div>
    );
  };

  return (
    <div className="subpage-wrap">
      <div className="subpage-inner">
        <div className="subpage-header">
          <div>
            <h1 className="subpage-title">全局扩展库、能力模块与板型预设</h1>
            <p className="subpage-sub">
              此处管理<strong>跨项目共享的全局扩展库</strong>（可为当前项目{' '}
              <strong>{activeProjectName}</strong> 整包开关，或直接点击多组件卡片中的勾选框按组件部分启用）。若扩展包仅归属单个项目，请在「项目配置 → 能力与外设」导入为
              <strong>项目私有包</strong>，不会污染此页。
            </p>
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-primary"
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再新建扩展包'
                  : '打开可视化工作台从零创建自定义全局扩展包'
              }
              onClick={onOpenPackStudioCreate}
            >
              <Plus size={14} />
              <span>新建扩展包</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={editingLocked}
              title={editingLocked ? '请先停止当前运行再导入脚本库' : undefined}
              onClick={onOpenScriptLibImportModal}
            >
              <FileCode2 size={14} />
              <span>导入脚本库 ({supportedExtLabel})</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再导入扩展包'
                  : '导入 .polyext.zip、纯模板 .polyext.json，或同 ID 单独修改后的 pack.polyext.json'
              }
              onClick={() => extFileInputRef.current?.click()}
            >
              <Upload size={14} />
              <span>导入扩展包 (.zip/.json)</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再导入扩展包目录'
                  : '直接选择本地扩展包文件夹（免压缩 .zip，同 ID 自动热覆盖）'
              }
              onClick={() => extFolderInputRef.current?.click()}
            >
              <FolderUp size={14} />
              <span>导入文件夹</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={editingLocked}
              title={editingLocked ? '请先停止当前运行再导入板型' : undefined}
              onClick={() => boardFileInputRef.current?.click()}
            >
              <Cpu size={14} />
              <span>导入板型 (.polyboard.json)</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => setShowSpecModal(true)}
            >
              <BookOpen size={14} />
              <span>扩展包规范</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => {
                const fileName = triggerExtensionPackDownload(
                  SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
                  'my-robot-api',
                );
                onNotify(`已下载自定义外设包示例模板 ${fileName}`);
              }}
            >
              <Download size={14} />
              <span>外设模板</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={() => {
                triggerJsonDownload(
                  `${SAMPLE_CUSTOM_BOARD_TEMPLATE.id}.polyboard.json`,
                  SAMPLE_CUSTOM_BOARD_TEMPLATE,
                );
                onNotify(
                  `已下载自定义板型示例模板 ${SAMPLE_CUSTOM_BOARD_TEMPLATE.id}.polyboard.json`,
                );
              }}
            >
              <Download size={14} />
              <span>板型模板</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              disabled={editingLocked}
              title={
                editingLocked
                  ? '请先停止当前运行再恢复默认库'
                  : '恢复出厂默认的扩展包与目标板型清单'
              }
              onClick={onResetDefaultCatalog}
            >
              <RotateCcw size={14} />
              <span>{hasCatalogChanges ? '恢复默认 *' : '恢复默认'}</span>
            </button>
            <button
              type="button"
              className="btn-outline"
              onClick={onReturnToBlocks}
            >
              <ArrowLeft size={14} />
              <span>返回画布</span>
            </button>
            <input
              ref={extFileInputRef}
              type="file"
              accept=".polyext.zip,.zip,.polyext.json,.json"
              style={{ display: 'none' }}
              onChange={handleImportExtFile}
            />
            <input
              ref={extFolderInputRef}
              type="file"
              multiple
              {...({
                webkitdirectory: '',
                directory: '',
              } as React.InputHTMLAttributes<HTMLInputElement>)}
              style={{ display: 'none' }}
              onChange={handleImportExtFolder}
            />
            <input
              ref={boardFileInputRef}
              type="file"
              accept=".json,.polyboard.json"
              style={{ display: 'none' }}
              onChange={handleImportBoardFile}
            />
            <input
              ref={attachLibsInputRef}
              type="file"
              accept={supportedExtAccept}
              multiple
              style={{ display: 'none' }}
              onChange={handleAttachLibsInput}
            />
          </div>
        </div>

        <div className="toolbox-order-legend" aria-label="工具箱分类序号参考">
          <span className="toolbox-order-legend-title">工具箱默认分类序：</span>
          {CORE_TOOLBOX_ORDERS.map((c) => (
            <span key={c.id} className="toolbox-order-chip">
              {c.label} <code>#{c.order}</code>
            </span>
          ))}
          <span className="toolbox-order-chip ext">
            扩展包默认 <code>#{DEFAULT_EXTENSION_TOOLBOX_ORDER}+</code>
          </span>
        </div>

        <h2 className="section-heading">
          全局扩展包（跨项目共享 · 当前项目启用{' '}
          {
            allPacks.filter(
              (p) => getPackEnableState(p, enabledCapabilityIds).status !== 'none',
            ).length
          }{' '}
          / {allPacks.length}）
        </h2>
        {allPacks.length === 0 ? (
          <div className="ui-card" style={{ borderStyle: 'dashed', opacity: 0.9 }}>
            <div
              style={{
                fontSize: 12.5,
                color: 'var(--text-secondary)',
                lineHeight: 1.6,
              }}
            >
              全局扩展库当前为空。可点击右上角{' '}
              <strong>「导入 .polyext.json」</strong> / <strong>「导入脚本库」</strong>{' '}
              添加扩展包，或点击 <strong>「恢复默认」</strong> 恢复出厂包清单。
            </div>
          </div>
        ) : (
          <div className="card-grid">
            {allPacks.map((pack) => renderPackCard(pack))}
          </div>
        )}

        <h2 className="section-heading">
          目标板型规格（.polyboard.json · 共 {allTargetProfiles.length} 种）
        </h2>
        <div className="card-grid">
          {allTargetProfiles.map((prof) => {
            const isActive = prof.id === activeProfileId;
            return (
              <div
                key={prof.id}
                className="ui-card"
                style={
                  isActive
                    ? {
                        borderColor: 'var(--accent)',
                        boxShadow: '0 0 0 1px var(--accent-soft)',
                      }
                    : undefined
                }
              >
                <div className="card-top">
                  <div style={{ fontWeight: 700, fontSize: 13.5 }}>{prof.name}</div>
                  <span className={`status-pill ${isActive ? 'ok' : 'idle'}`}>
                    {isActive ? '当前板型' : '板型规格'}
                  </span>
                </div>
                <p className="card-desc">{prof.description}</p>
                <div className="meta-chip-list">
                  <span className="meta-chip">
                    上限 {prof.maxHandles} 句柄
                  </span>
                  {prof.capabilities.length === 0 ? (
                    <span className="meta-chip">
                      零附加能力（纯语言）
                    </span>
                  ) : (
                    prof.capabilities.map((cid) => (
                      <span key={cid} className="meta-chip code-id">
                        {cid}
                      </span>
                    ))
                  )}
                </div>
                <div className="card-footer">
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    ID: {prof.id}
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '4px 6px' }}
                      title="导出此目标板型规格 (.polyboard.json)"
                      aria-label={`导出板型规格 ${prof.name}`}
                      onClick={() => {
                        triggerJsonDownload(`${prof.id}.polyboard.json`, prof);
                        onNotify(`已导出板型规格 ${prof.id}.polyboard.json`);
                      }}
                    >
                      <Download size={13} />
                    </button>
                    <button
                      type="button"
                      className="btn-ghost"
                      style={{ padding: '4px 6px', color: 'var(--danger)' }}
                      disabled={editingLocked || allTargetProfiles.length <= 1}
                      title={
                        editingLocked
                          ? '请先停止当前运行再移除板型'
                          : allTargetProfiles.length <= 1
                            ? '至少需保留 1 个目标板型'
                            : '移除此目标板型（可随时恢复出厂默认）'
                      }
                      aria-label={`移除板型 ${prof.name}`}
                      onClick={() => onRemoveProfile(prof.id)}
                    >
                      <Trash2 size={13} />
                    </button>
                    <button
                      type="button"
                      className={isActive ? 'btn-primary' : 'btn-outline'}
                      style={{ padding: '4px 10px', fontSize: 11.5 }}
                      disabled={editingLocked}
                      title={
                        editingLocked ? '请先停止当前运行再应用板型' : undefined
                      }
                      onClick={() => onApplyTargetProfile(prof.id)}
                    >
                      {isActive ? '重新应用此板型' : '应用到当前项目'}
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        <h2 className="section-heading">已注册脚本生成后端（BackendRegistry）</h2>
        <div className="card-grid">
          {backends.map((b) => (
            <div key={b.id} className="ui-card">
              <div className="card-top">
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div className="card-icon" style={{ background: b.accentColor }}>
                    .{b.extension.toUpperCase()}
                  </div>
                  <div>
                    <div style={{ fontWeight: 700 }}>
                      {b.name} {b.version}
                    </div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                      默认导出：{b.fileName}
                      {b.dialect.exportToolchain
                        ? ` · 工具链：${b.dialect.exportToolchain.label}`
                        : ''}
                    </div>
                  </div>
                </div>
                <span className="status-pill ok">已启用</span>
              </div>
              <p className="card-desc">{b.description}</p>
            </div>
          ))}
        </div>
      </div>

      {showSpecModal && (
        <ExtensionSpecModal onClose={() => setShowSpecModal(false)} />
      )}

      {viewingPack && (
        <ExtensionSourceModal
          pack={viewingPack.pack}
          scopeLabel={viewingPack.scopeLabel}
          onClose={() => setViewingPack(null)}
          onNotify={onNotify}
        />
      )}
    </div>
  );
}
