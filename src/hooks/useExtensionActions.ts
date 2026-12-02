import type * as Blockly from 'blockly';
import {
  useCallback,
  useLayoutEffect,
  useMemo,
  useState,
  type Dispatch,
  type RefObject,
  type SetStateAction,
} from 'react';
import type { BlocklyWorkbenchHandle } from '../components/BlocklyWorkbench';
import { buildHandleScriptsMeta } from '../core/backends/eventMode';
import { buildHandleSharedModule } from '../core/backends/sharedModule';
import type { GeneratedCodeResult } from '../core/backends/types';
import {
  patchWorkspaceContext,
  type CompileContext,
} from '../core/blocks/workspaceContextBridge';
import { targetProfileRegistry } from '../core/capabilities/registry';
import {
  computePackLibRescanPlan,
  type LibRescanDiffPlan,
} from '../core/extensions/libRescan';
import { resolveProjectModules } from '../core/extensions/moduleResolver';
import {
  extensionRegistry,
  getAllPackBlocks,
  togglePackOrSectionCapability,
} from '../core/extensions/registry';
import {
  mergeAttachedScriptFilesToPack,
  type UploadedScriptLibFile,
} from '../core/extensions/scriptLibScanner';
import type { PolyExtensionPack } from '../core/extensions/types';
import { collectHandleSharedVariableNames } from '../core/projects/handleVariables';
import {
  applyTargetProfileToProject,
  getActiveHandle,
  getActiveProject,
  getAllHandleChannelPoolConfigs,
  updateProjectById,
} from '../core/projects/store';
import type {
  ProjectModel,
  ProjectScript,
  RuntimeHandle,
  ScriptLanguageId,
  TargetProfile,
  WorkspaceStoreState,
} from '../types/project';

export interface UseExtensionActionsOptions {
  activeProject: ProjectModel;
  activeHandle: RuntimeHandle;
  activeScript: ProjectScript;
  language: ScriptLanguageId;
  storeRef: RefObject<WorkspaceStoreState>;
  setStore: Dispatch<SetStateAction<WorkspaceStoreState>>;
  activeProjectIdRef: RefObject<string>;
  languageRef: RefObject<ScriptLanguageId>;
  workbenchRef: RefObject<BlocklyWorkbenchHandle | null>;
  regenerateFromWorkspace: (
    ws: Blockly.WorkspaceSvg,
    lang: ScriptLanguageId,
  ) => GeneratedCodeResult;
  onLibRescanAvailable?: (req: {
    pack: PolyExtensionPack;
    scope: 'global' | 'project';
    projectId?: string;
    plan: LibRescanDiffPlan;
  }) => void;
  notify: (msg: string) => void;
}

export function useExtensionActions({
  activeProject,
  activeHandle,
  activeScript,
  language,
  storeRef,
  setStore,
  activeProjectIdRef,
  languageRef,
  workbenchRef,
  regenerateFromWorkspace,
  onLibRescanAvailable,
  notify,
}: UseExtensionActionsOptions) {
  const [extRevision, setExtRevision] = useState<number>(0);
  const [profileRevision, setProfileRevision] = useState<number>(0);

  const activeChannelPools = useMemo(
    () =>
      extensionRegistry
        .getChannelPools(
          activeProject.enabledCapabilities,
          activeProject.localExtensions,
        )
        .map((entry) => entry.pool),
    [activeProject.enabledCapabilities, activeProject.localExtensions, extRevision],
  );

  const activeChannelPoolConfigs = useMemo(
    () => getAllHandleChannelPoolConfigs(activeHandle, activeChannelPools),
    [activeHandle, activeChannelPools],
  );

  const activeModuleResolution = useMemo(
    () =>
      resolveProjectModules({
        enabledCapabilities: activeProject.enabledCapabilities,
        localExtensions: activeProject.localExtensions,
        handleScripts: activeHandle.scripts.map((s) => ({
          scriptId: s.id,
          scriptName: s.name,
        })),
      }),
    [
      activeProject.enabledCapabilities,
      activeProject.localExtensions,
      activeHandle.scripts,
      extRevision,
    ],
  );

  const activeHandleSharedVarNames = useMemo(
    () => collectHandleSharedVariableNames(activeHandle),
    [activeHandle],
  );
  const activeHandleScriptMetas = useMemo(
    () => buildHandleScriptsMeta(activeHandle),
    [activeHandle],
  );

  const liveCompileContext = useMemo<CompileContext>(
    () => ({
      channelPoolConfigs: activeChannelPoolConfigs,
      enabledCapabilities: activeProject.enabledCapabilities,
      handleScripts: activeHandleScriptMetas,
      currentScriptId: activeScript.id,
      sharedVariables: activeHandleSharedVarNames,
      scriptVarInitials: activeScript.variableInitialValues ?? {},
      sharedFunctions: activeHandle.sharedFunctions ?? [],
      moduleConflicts: activeModuleResolution.conflicts,
    }),
    [
      activeChannelPoolConfigs,
      activeProject.enabledCapabilities,
      activeHandleScriptMetas,
      activeScript.id,
      activeHandleSharedVarNames,
      activeScript.variableInitialValues,
      activeHandle.sharedFunctions,
      activeModuleResolution.conflicts,
    ],
  );

  // Synchronize project-local extension overrides outside render (StrictMode pure).
  useLayoutEffect(() => {
    const changed = extensionRegistry.setActiveProjectLocalPacks(
      activeProject.localExtensions ?? [],
    );
    if (changed) {
      setExtRevision((r) => r + 1);
    }
  }, [activeProject.localExtensions]);

  const activeSharedModule = useMemo(
    () =>
      buildHandleSharedModule(
        activeHandle,
        language,
        activeChannelPoolConfigs,
      ),
    [
      activeHandle,
      language,
      activeChannelPoolConfigs,
      extRevision,
      activeProject.localExtensions,
    ],
  );

  const allExtensionPacks = useMemo(
    () => extensionRegistry.listAll(),
    [extRevision],
  );

  const allTargetProfiles = useMemo(
    () => targetProfileRegistry.listAll(),
    [profileRevision],
  );

  const extraCategories = useMemo(
    () =>
      extensionRegistry.toCategorySpecs(
        activeProject.enabledCapabilities,
        activeProject.localExtensions,
      ),
    [activeProject.enabledCapabilities, activeProject.localExtensions, extRevision],
  );

  const activeSimPacks = useMemo(
    () =>
      extensionRegistry.getActiveSimPacks(
        activeProject.enabledCapabilities,
        activeProject.localExtensions,
      ),
    [activeProject.enabledCapabilities, activeProject.localExtensions, extRevision],
  );

  const runtimeMonitorSummary = useMemo(
    () =>
      extensionRegistry.getRuntimeMonitorSummary(
        activeProject.enabledCapabilities,
        activeProject.localExtensions,
      ),
    [activeProject.enabledCapabilities, activeProject.localExtensions, extRevision],
  );

  const syncModuleConflictsAndRegenerate = useCallback(
    (
      proj: ProjectModel,
      enabledCapabilities: string[],
      localExtensions: PolyExtensionPack[] | undefined,
      extraPatch?: Partial<CompileContext>,
    ) => {
      const curHandle = getActiveHandle(proj);
      const modRes = resolveProjectModules({
        enabledCapabilities,
        localExtensions,
        handleScripts: curHandle.scripts.map((s) => ({
          scriptId: s.id,
          scriptName: s.name,
        })),
      });
      const ws = workbenchRef.current?.getWorkspace();
      if (ws) {
        patchWorkspaceContext(ws, {
          ...extraPatch,
          enabledCapabilities,
          moduleConflicts: modRes.conflicts,
        });
        regenerateFromWorkspace(ws, languageRef.current);
      }
    },
    [languageRef, regenerateFromWorkspace, workbenchRef],
  );

  const handleToggleCapabilityForProject = useCallback(
    (projectId: string, capId: string) => {
      const curProj = storeRef.current.projects.find((p) => p.id === projectId);
      if (!curProj) return;
      const { nextCapabilities, action, displayName } =
        togglePackOrSectionCapability(
          capId,
          curProj.enabledCapabilities,
          curProj.localExtensions,
        );

      setStore((prev) =>
        updateProjectById(prev, projectId, (p) => ({
          ...p,
          enabledCapabilities: nextCapabilities,
          updatedAt: new Date().toISOString(),
        })),
      );

      if (projectId === activeProjectIdRef.current) {
        syncModuleConflictsAndRegenerate(
          curProj,
          nextCapabilities,
          curProj.localExtensions,
        );
      }

      notify(
        action === 'disabled'
          ? `已从「${curProj.name}」停用「${displayName}」`
          : `已为「${curProj.name}」启用「${displayName}」`,
      );
    },
    [
      activeProjectIdRef,
      notify,
      setStore,
      storeRef,
      syncModuleConflictsAndRegenerate,
    ],
  );

  const handleImportProjectLocalExtension = useCallback(
    (projectId: string, raw: unknown) => {
      try {
        const pack = extensionRegistry.validateProjectLocalPack(raw);
        const curProj = storeRef.current.projects.find((p) => p.id === projectId);
        if (!curProj) return;

        const existingLocal = curProj.localExtensions ?? [];
        const replaced = existingLocal.some((p) => p.id === pack.id);
        const nextLocal = replaced
          ? existingLocal.map((p) => (p.id === pack.id ? pack : p))
          : [...existingLocal, pack];
        const nextCaps = curProj.enabledCapabilities.includes(pack.id)
          ? curProj.enabledCapabilities
          : [...curProj.enabledCapabilities, pack.id];

        setStore((prev) =>
          updateProjectById(prev, projectId, (p) => ({
            ...p,
            localExtensions: nextLocal,
            enabledCapabilities: nextCaps,
            updatedAt: new Date().toISOString(),
          })),
        );

        if (projectId === activeProjectIdRef.current) {
          extensionRegistry.setActiveProjectLocalPacks(nextLocal);
          syncModuleConflictsAndRegenerate(curProj, nextCaps, nextLocal);
        }

        notify(
          replaced
            ? `已热更新项目「${curProj.name}」的私有扩展包「${pack.name}」（仅本项目生效，不污染全局库）`
            : `已将「${pack.name}」添加到项目「${curProj.name}」私有扩展（仅本项目生效，不污染全局扩展库）`,
        );
      } catch (err) {
        notify(
          `项目私有扩展包校验失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [
      activeProjectIdRef,
      notify,
      setStore,
      storeRef,
      syncModuleConflictsAndRegenerate,
    ],
  );

  const handleRemoveProjectLocalExtension = useCallback(
    (projectId: string, packId: string) => {
      const curProj = storeRef.current.projects.find((p) => p.id === projectId);
      if (!curProj) return;
      const nextLocal = (curProj.localExtensions ?? []).filter((p) => p.id !== packId);
      const hasGlobalFallback = Boolean(extensionRegistry.get(packId));
      const nextCaps = hasGlobalFallback
        ? curProj.enabledCapabilities
        : curProj.enabledCapabilities.filter(
            (id) => id !== packId && !id.startsWith(`${packId}.`),
          );

      setStore((prev) =>
        updateProjectById(prev, projectId, (p) => ({
          ...p,
          localExtensions: nextLocal,
          enabledCapabilities: nextCaps,
          updatedAt: new Date().toISOString(),
        })),
      );

      if (projectId === activeProjectIdRef.current) {
        extensionRegistry.setActiveProjectLocalPacks(nextLocal);
        syncModuleConflictsAndRegenerate(curProj, nextCaps, nextLocal);
      }

      notify(
        hasGlobalFallback
          ? '已移出项目锁定扩展包，自动回退使用全局扩展库版本'
          : '已从当前项目移除私有扩展包',
      );
    },
    [
      activeProjectIdRef,
      notify,
      setStore,
      storeRef,
      syncModuleConflictsAndRegenerate,
    ],
  );

  const handlePromoteLocalExtensionToGlobal = useCallback(
    (pack: PolyExtensionPack) => {
      try {
        extensionRegistry.importPack(pack);
        setExtRevision((r) => r + 1);
        notify(`已将「${pack.name}」保存到全局扩展库，其他项目现可直接启用`);
      } catch (err) {
        notify(
          `保存到全局库失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [notify],
  );

  const handleAttachLibsToProjectPack = useCallback(
    (projectId: string, packId: string, files: UploadedScriptLibFile[]) => {
      const curProj = storeRef.current.projects.find((p) => p.id === projectId);
      if (!curProj) return;
      const target = (curProj.localExtensions ?? []).find((p) => p.id === packId);
      if (!target) return;
      try {
        const merged = mergeAttachedScriptFilesToPack(
          target,
          files.map((f) => ({
            moduleName: f.moduleName,
            language: f.language,
            source: f.source,
            role: f.scanForBlocks ? 'entry' : 'helper',
          })),
        );
        const validated = extensionRegistry.validateProjectLocalPack(
          merged.nextPack,
        );
        const nextLocal = (curProj.localExtensions ?? []).map((p) =>
          p.id === packId ? validated : p,
        );
        setStore((prev) =>
          updateProjectById(prev, projectId, (p) => ({
            ...p,
            localExtensions: nextLocal,
            updatedAt: new Date().toISOString(),
          })),
        );
        if (projectId === activeProjectIdRef.current) {
          extensionRegistry.setActiveProjectLocalPacks(nextLocal);
          syncModuleConflictsAndRegenerate(
            curProj,
            curProj.enabledCapabilities,
            nextLocal,
          );
        }
        const parts: string[] = [];
        if (merged.updatedMockModules.length > 0) {
          parts.push(`mock 假桩 ${merged.updatedMockModules.join(', ')}`);
        }
        if (merged.updatedLibModules.length > 0) {
          parts.push(`libs 脚本库 ${merged.updatedLibModules.join(', ')}`);
        }
        notify(
          `已热更新项目私有包「${validated.name}」的 ${parts.join(' 与 ') || '脚本源码'}`,
        );
        if (merged.updatedLibModules.length > 0 && onLibRescanAvailable) {
          const plan = computePackLibRescanPlan(validated, {
            targetModules: merged.updatedLibModules,
          });
          if (plan.hasChanges) {
            onLibRescanAvailable({
              pack: validated,
              scope: 'project',
              projectId,
              plan,
            });
          }
        }
      } catch (err) {
        notify(
          `更新脚本源码失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [
      activeProjectIdRef,
      notify,
      onLibRescanAvailable,
      setStore,
      storeRef,
      syncModuleConflictsAndRegenerate,
    ],
  );

  const handleAttachLibsToGlobalPack = useCallback(
    (packId: string, files: UploadedScriptLibFile[]) => {
      if (extensionRegistry.isSeedPackId(packId)) {
        notify(
          `出厂默认扩展包「${packId}」为只读，无法热覆盖；请克隆为新包或在单个项目内定制`,
        );
        return;
      }
      const target = extensionRegistry.get(packId);
      if (!target) return;
      try {
        const merged = mergeAttachedScriptFilesToPack(
          target,
          files.map((f) => ({
            moduleName: f.moduleName,
            language: f.language,
            source: f.source,
            role: f.scanForBlocks ? 'entry' : 'helper',
          })),
        );
        const updated = extensionRegistry.importPack(merged.nextPack);
        setExtRevision((r) => r + 1);
        const curProj = getActiveProject(storeRef.current);
        syncModuleConflictsAndRegenerate(
          curProj,
          curProj.enabledCapabilities,
          curProj.localExtensions,
        );
        const parts: string[] = [];
        if (merged.updatedMockModules.length > 0) {
          parts.push(`mock 假桩 ${merged.updatedMockModules.join(', ')}`);
        }
        if (merged.updatedLibModules.length > 0) {
          parts.push(`libs 脚本库 ${merged.updatedLibModules.join(', ')}`);
        }
        notify(
          `已热更新全局扩展包「${updated.name}」的 ${parts.join(' 与 ') || '脚本源码'}`,
        );
        if (merged.updatedLibModules.length > 0 && onLibRescanAvailable) {
          const plan = computePackLibRescanPlan(updated, {
            targetModules: merged.updatedLibModules,
          });
          if (plan.hasChanges) {
            onLibRescanAvailable({
              pack: updated,
              scope: 'global',
              plan,
            });
          }
        }
      } catch (err) {
        notify(
          `更新脚本源码失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [notify, onLibRescanAvailable, storeRef, syncModuleConflictsAndRegenerate],
  );

  const handleApplyTargetProfile = useCallback(
    (projectId: string, profileId: string) => {
      const globalMatch = targetProfileRegistry
        .listAll()
        .find((p) => p.id === profileId);
      if (!globalMatch) {
        // Strategy 1 guard: never overwrite a project-locked board absent from global registry with a fallback board
        return;
      }
      const profile = globalMatch;
      const curProj = storeRef.current.projects.find((p) => p.id === projectId);
      if (!curProj) return;

      setStore((prev) =>
        updateProjectById(prev, projectId, (p) =>
          applyTargetProfileToProject(p, profile),
        ),
      );

      if (projectId === activeProjectIdRef.current) {
        const nextPools = extensionRegistry
          .getChannelPools(profile.capabilities, curProj.localExtensions)
          .map((entry) => entry.pool);
        const nextPoolConfigs = getAllHandleChannelPoolConfigs(
          getActiveHandle(curProj),
          nextPools,
        );
        syncModuleConflictsAndRegenerate(
          curProj,
          profile.capabilities,
          curProj.localExtensions,
          { channelPoolConfigs: nextPoolConfigs },
        );
      }

      if (curProj.handles.length > profile.maxHandles) {
        notify(
          `已为「${curProj.name}」应用板型规格「${profile.name}」（注意：当前工程已有 ${curProj.handles.length} 个句柄，超出板型上限 ${profile.maxHandles}，已有句柄已完整保留，建议精简或改选高上限板型）`,
        );
      } else {
        notify(`已为「${curProj.name}」应用板型规格「${profile.name}」`);
      }
    },
    [
      activeProjectIdRef,
      notify,
      setStore,
      storeRef,
      syncModuleConflictsAndRegenerate,
    ],
  );

  const handleImportBoardProfileJson = useCallback(
    (raw: unknown): TargetProfile | null => {
      try {
        const imported = targetProfileRegistry.importProfile(raw);
        setProfileRevision((r) => r + 1);
        notify(`已导入目标板型规格「${imported.name}」`);
        return imported;
      } catch (err) {
        notify(
          `板型规格校验失败：${err instanceof Error ? err.message : String(err)}`,
        );
        return null;
      }
    },
    [notify],
  );

  const handleRemoveProfile = useCallback(
    (profileId: string) => {
      const ok = targetProfileRegistry.removeProfile(profileId);
      if (!ok) {
        notify('至少需保留 1 个目标板型规格');
        return;
      }
      const fallbackProfileId = targetProfileRegistry.getDefaultProfileId();
      setProfileRevision((r) => r + 1);
      setStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.targetProfileId === profileId &&
          p.localTargetProfile?.id !== profileId
            ? { ...p, targetProfileId: fallbackProfileId }
            : p,
        ),
      }));
      notify('已移除目标板型规格');
    },
    [notify, setStore],
  );

  const handleImportExtensionJson = useCallback(
    (raw: unknown) => {
      try {
        const rawId =
          raw && typeof raw === 'object' && 'id' in raw
            ? String((raw as { id?: unknown }).id ?? '')
            : '';
        const replaced = Boolean(rawId && extensionRegistry.get(rawId));
        const imported = extensionRegistry.importPack(raw);
        setExtRevision((r) => r + 1);
        const curProj = getActiveProject(storeRef.current);
        const nextCaps = curProj.enabledCapabilities.includes(imported.id)
          ? curProj.enabledCapabilities
          : [...curProj.enabledCapabilities, imported.id];
        setStore((prev) =>
          updateProjectById(prev, curProj.id, (p) => ({
            ...p,
            enabledCapabilities: p.enabledCapabilities.includes(imported.id)
              ? p.enabledCapabilities
              : [...p.enabledCapabilities, imported.id],
            updatedAt: new Date().toISOString(),
          })),
        );
        syncModuleConflictsAndRegenerate(
          curProj,
          nextCaps,
          curProj.localExtensions,
        );
        notify(
          replaced
            ? `已热更新全局扩展包「${imported.name}」（${getAllPackBlocks(imported).length} 个积木）`
            : `已导入并启用全局扩展包「${imported.name}」（${getAllPackBlocks(imported).length} 个积木）`,
        );
      } catch (err) {
        notify(
          `扩展包校验失败：${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
    [notify, setStore, storeRef, syncModuleConflictsAndRegenerate],
  );

  const handleRemoveGlobalPack = useCallback(
    (packId: string) => {
      if (extensionRegistry.isSeedPackId(packId)) {
        notify(`出厂默认扩展包「${packId}」为只读，无法从全局库移除`);
        return;
      }
      const ok = extensionRegistry.removePack(packId);
      if (!ok) return;
      setExtRevision((r) => r + 1);
      const curProj = getActiveProject(storeRef.current);
      const curHasLocked = Boolean(
        curProj.localExtensions?.some((lp) => lp.id === packId),
      );
      const nextCaps = curHasLocked
        ? curProj.enabledCapabilities
        : curProj.enabledCapabilities.filter(
            (id) => id !== packId && !id.startsWith(`${packId}.`),
          );
      setStore((prev) => ({
        ...prev,
        projects: prev.projects.map((p) =>
          p.localExtensions?.some((lp) => lp.id === packId)
            ? p
            : {
                ...p,
                enabledCapabilities: p.enabledCapabilities.filter(
                  (id) => id !== packId && !id.startsWith(`${packId}.`),
                ),
              },
        ),
      }));
      syncModuleConflictsAndRegenerate(
        curProj,
        nextCaps,
        curProj.localExtensions,
      );
      notify('已从全局库移除该扩展包');
    },
    [notify, setStore, storeRef, syncModuleConflictsAndRegenerate],
  );

  const handleResetDefaultCatalog = useCallback(() => {
    extensionRegistry.resetToDefaults();
    targetProfileRegistry.resetToDefaults();
    const validGlobalPackIds = new Set(
      extensionRegistry.listAll().map((p) => p.id),
    );
    const validGlobalProfileIds = new Set(
      targetProfileRegistry.listAll().map((p) => p.id),
    );
    const fallbackProfileId = targetProfileRegistry.getDefaultProfileId();

    let nextActiveCaps: string[] = [];
    setStore((prev) => ({
      ...prev,
      projects: prev.projects.map((p) => {
        const localPackIds = new Set((p.localExtensions ?? []).map((lp) => lp.id));
        const prunedCaps = p.enabledCapabilities.filter((c) => {
          const baseId = c.includes('.') ? c.slice(0, c.indexOf('.')) : c;
          return validGlobalPackIds.has(baseId) || localPackIds.has(baseId);
        });
        const hasValidBoard =
          validGlobalProfileIds.has(p.targetProfileId) ||
          p.localTargetProfile?.id === p.targetProfileId;
        const nextBoardId = hasValidBoard ? p.targetProfileId : fallbackProfileId;
        if (p.id === prev.activeProjectId) {
          nextActiveCaps = prunedCaps;
        }
        return {
          ...p,
          targetProfileId: nextBoardId,
          enabledCapabilities: prunedCaps,
        };
      }),
    }));

    setExtRevision((r) => r + 1);
    setProfileRevision((r) => r + 1);
    const curProj = getActiveProject(storeRef.current);
    const effectiveCaps =
      nextActiveCaps.length > 0 || curProj.enabledCapabilities.length === 0
        ? nextActiveCaps
        : curProj.enabledCapabilities;
    syncModuleConflictsAndRegenerate(
      curProj,
      effectiveCaps,
      curProj.localExtensions,
    );
    notify('已恢复出厂默认扩展包与目标板型列表');
  }, [notify, setStore, storeRef, syncModuleConflictsAndRegenerate]);

  return {
    extRevision,
    profileRevision,
    liveCompileContext,
    allExtensionPacks,
    allTargetProfiles,
    extraCategories,
    activeSimPacks,
    runtimeMonitorSummary,
    activeChannelPools,
    activeChannelPoolConfigs,
    activeModuleResolution,
    activeSharedModule,
    handleToggleCapabilityForProject,
    handleImportProjectLocalExtension,
    handleRemoveProjectLocalExtension,
    handlePromoteLocalExtensionToGlobal,
    handleAttachLibsToProjectPack,
    handleAttachLibsToGlobalPack,
    handleApplyTargetProfile,
    handleImportBoardProfileJson,
    handleRemoveProfile,
    handleImportExtensionJson,
    handleRemoveGlobalPack,
    handleResetDefaultCatalog,
  };
}
