import * as Blockly from 'blockly';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { buildHandleScriptsMeta } from '../backends/eventMode';
import { backendRegistry } from '../backends/registry';
import { analyzeWorkspaceDiagnostics } from '../backends/sourceMap';
import {
  CORE_TOOLBOX_ORDERS,
  getOrderedToolboxCategories,
} from '../blocks/catalog';
import { ChannelIdFieldDropdown } from '../blocks/channelField';
import {
  POLY_LOOP_BLOCK_TYPES,
  registerPolyBlocks,
  ScriptNameFieldDropdown,
} from '../blocks/definitions';
import {
  bindWorkspaceChannelAliasPromptHandler,
  buildChannelDropdownOptions,
  setActiveChannelPoolConfig,
  setActiveChannelPoolConfigs,
  setActiveHandleScripts,
  setActiveHandleSharedFunctions,
  setActiveHandleSharedVariables,
  setActiveProjectCapabilities,
  triggerChannelAliasPrompt,
} from '../blocks/workspaceContextBridge';
import {
  applyAssetManifest,
  findUnknownManifestIds,
} from '../assets/manifestLoader';
import {
  BOARDS_MANIFEST,
  DEFAULT_TARGET_PROFILES,
  DISCOVERED_BOARD_IDS,
  SAMPLE_CUSTOM_BOARD_TEMPLATE,
  targetProfileRegistry,
  validateTargetProfile,
} from '../capabilities/registry';
import {
  DEFAULT_EXTENSION_PACKS,
  DISCOVERED_PACK_IDS,
  PACKS_MANIFEST,
  SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
} from '../extensions/defaultPacks';
import {
  DEMOS_MANIFEST,
  DISCOVERED_DEMO_IDS,
} from '../projects/defaultDemos';
import {
  resolveProjectModules,
} from '../extensions/moduleResolver';
import {
  derivePackBadges,
  extensionRegistry,
  getAllPackBlocks,
  getPackEnableState,
  OPEN_HANDLE_CHANNEL_CONFIG_CALLBACK,
  resolvePackSections,
  togglePackOrSectionCapability,
  validateExtensionPack,
} from '../extensions/registry';
import {
  applySimDeviceEvent,
  buildDefaultSimState,
  buildPackResetPatch,
  qualifySimKey,
  readPackWidgetValue,
  resolveTricolorState,
  resolveWidgetEventArgs,
} from '../extensions/simState';
import {
  buildExtensionPackExportArtifact,
  buildPurePackManifestJson,
  hydratePackFromManifestAndFiles,
  packHasExternalScripts,
  parseImportedExtensionPackFile,
  parseImportedExtensionPackFiles,
} from '../export/packArchive';
import {
  buildProjectArchiveBundle,
  buildPureProjectJson,
  parseImportedProjectArchive,
  parseImportedProjectFiles,
  parseImportedPureProjectFile,
} from '../export/projectArchive';
import {
  applyPackLibRescanPlan,
  computePackLibRescanPlan,
} from '../extensions/libRescan';
import {
  buildExtensionPackFromScriptLibs,
  mergeAttachedScriptFilesToPack,
  scanScriptLibraryFile,
} from '../extensions/scriptLibScanner';
import type { PolyExtensionPack, SimWidgetSpec } from '../extensions/types';
import {
  buildDefaultHatConditions,
  buildDefaultImportsForModule,
  buildSandboxMockScaffoldForPack,
  clonePackForStudio,
  convertBlockKind,
  convertSimWidgetKind,
  createBlankPackDraft,
  createDefaultChannelPool,
  createDefaultSimWidget,
  createNewBlockInSection,
  removeSimWidgetInPack,
  renameBlockArgWithSync,
  renamePackIdWithSmartSync,
  renamePackIdWithSmartSyncResult,
  renameSimWidgetKeyInPack,
  renderBlockPreviewCode,
  resolvePreferredModuleName,
} from '../../components/packStudio/packStudioTypes';
import { parseExtensionBlockMessage } from '../extensions/registry';
import { buildZipBytes } from '../export/zipWriter';
import {
  DEMO_PROJECTS,
  getAllHandleChannelPoolConfigs,
  instantiateProjectFromTemplate,
  resolveProjectTargetProfile,
} from '../projects/store';

describe('Declarative Extension Pack & Capability-Driven Target Profile System', () => {
  const RT_PACK_ID = 'rt';
  const RT_LIFECYCLE_ID = 'rt.lifecycle';
  const RT_TIMERS_ID = 'rt.timers';
  const RT_TICK_ID = 'rt.tick';
  const VB_PACK_ID = 'virtual-board';
  const getRtPack = () => extensionRegistry.get(RT_PACK_ID)!;
  const getVbPack = () => extensionRegistry.get(VB_PACK_ID)!;

  beforeAll(() => {
    registerPolyBlocks();
    extensionRegistry.ensureInitialized();
    targetProfileRegistry.ensureInitialized();
  });

  it('strictly gates core toolbox categories & hardware button hats by enabledCapabilities', () => {
    const pureCats = getOrderedToolboxCategories([]);
    expect(pureCats.some((c) => c.id === 'ext_rt_timers')).toBe(false);
    expect(pureCats.some((c) => c.id === 'ext_rt_tick')).toBe(false);
    const pureEventBlocks =
      pureCats.find((c) => c.id === 'event')?.blocks.map((b) => b.type) ?? [];
    expect(pureEventBlocks).toEqual([
      'poly_on_start',
      'poly_require_script',
      'poly_comment',
    ]);

    const purePrintBlocks =
      pureCats.find((c) => c.id === 'print')?.blocks.map((b) => b.type) ?? [];
    expect(purePrintBlocks).toEqual(['poly_print', 'poly_print_kv']);
    expect(pureCats.some((c) => c.id === 'ext_logger')).toBe(false);

    const loggerCats = getOrderedToolboxCategories(['logger']);
    // Core print stays 100% pure print; logger gets its own standalone category (#25) between print (#20) and control (#30)
    expect(
      loggerCats.find((c) => c.id === 'print')?.blocks.map((b) => b.type),
    ).toEqual(['poly_print', 'poly_print_kv']);
    const loggerCat = loggerCats.find((c) => c.id === 'ext_logger');
    expect(loggerCat?.label).toBe('日志');
    expect(loggerCat?.order).toBe(25);
    expect(loggerCat?.blocks.map((b) => b.type)).toEqual([
      'ext_logger_log',
      'ext_logger_tag',
      'ext_logger_set_level',
    ]);
    const loggerCatIds = loggerCats.map((c) => c.id);
    expect(loggerCatIds.indexOf('print')).toBeLessThan(
      loggerCatIds.indexOf('ext_logger'),
    );
    expect(loggerCatIds.indexOf('ext_logger')).toBeLessThan(
      loggerCatIds.indexOf('control'),
    );

    const rtCats = getOrderedToolboxCategories([RT_PACK_ID]);
    const timersCat = rtCats.find((c) => c.id === 'ext_rt_timers');
    expect(timersCat).toBeDefined();
    // Auto-derived flyout button directly from `handleConfigs[kind='channel-pool']`
    expect(timersCat?.flyoutButton).toEqual({
      text: '⚙ 配置本句柄定时器通道',
      callbackKey: OPEN_HANDLE_CHANNEL_CONFIG_CALLBACK,
    });
    expect(rtCats.some((c) => c.id === 'ext_rt_tick')).toBe(true);
    const rtEventBlocks =
      rtCats.find((c) => c.id === 'event')?.blocks.map((b) => b.type) ?? [];
    expect(rtEventBlocks).toContain('poly_on_start');
    expect(rtEventBlocks).toContain('poly_require_script');
    expect(rtEventBlocks).toContain('poly_comment');
    expect(rtEventBlocks).toContain('poly_on_run');
    expect(rtEventBlocks).toContain('poly_on_stop');
    expect(rtEventBlocks).not.toContain('poly_on_button');

    const vbCats = extensionRegistry.toCategorySpecs([VB_PACK_ID]);
    expect(vbCats[0].blocks.some((b) => b.type === 'poly_on_button')).toBe(true);
  });

  it('treats all .polyboard.json target profiles with equal rights (import, override default, remove except last, and reset)', () => {
    expect(() => validateTargetProfile({})).toThrow();
    try {
      // Equal rights: importing a profile with an existing default ID cleanly upgrades/overrides it
      const overridden = targetProfileRegistry.importProfile({
        ...SAMPLE_CUSTOM_BOARD_TEMPLATE,
        id: 'generic-script',
        name: '自定义纯脚本环境',
      });
      expect(overridden.name).toBe('自定义纯脚本环境');
      expect(targetProfileRegistry.get('generic-script').name).toBe('自定义纯脚本环境');
      expect(targetProfileRegistry.hasCatalogChanges()).toBe(true);

      // Equal rights: removing a default profile succeeds as long as >= 1 board remains
      expect(targetProfileRegistry.removeProfile('generic-script')).toBe(true);
      expect(
        targetProfileRegistry.listAll().some((p) => p.id === 'generic-script'),
      ).toBe(false);

      // Removing profiles stops ONLY at the last remaining board (never by ID privilege)
      for (const p of targetProfileRegistry.listAll().slice(1)) {
        expect(targetProfileRegistry.removeProfile(p.id)).toBe(true);
      }
      expect(targetProfileRegistry.listAll()).toHaveLength(1);
      const lastId = targetProfileRegistry.listAll()[0].id;
      expect(targetProfileRegistry.removeProfile(lastId)).toBe(false);
      expect(targetProfileRegistry.getDefaultProfileId()).toBe(lastId);

      // Reset restores all factory default boards cleanly
      targetProfileRegistry.resetToDefaults();
      expect(targetProfileRegistry.hasCatalogChanges()).toBe(false);
      expect(targetProfileRegistry.listAll()).toHaveLength(DEFAULT_TARGET_PROFILES.length);
      expect(targetProfileRegistry.getDefaultProfileId()).toBe('generic-script');

      // Standard custom board import & remove
      const imported = targetProfileRegistry.importProfile(
        SAMPLE_CUSTOM_BOARD_TEMPLATE,
      );
      expect(imported.id).toBe('my-industrial-controller');
      expect('builtin' in imported).toBe(false);
      expect(targetProfileRegistry.get(imported.id).defaultChannelCounts?.[RT_TIMERS_ID]).toBe(16);
      expect(targetProfileRegistry.removeProfile(imported.id)).toBe(true);
    } finally {
      targetProfileRegistry.resetToDefaults();
    }
  });

  it('registers all 4 default pure-module packs (rt, logger, virtual-board, clock-timer), derives badges, and sorts toolbox categories by numeric toolboxOrder', () => {
    const all = extensionRegistry.listAll();
    expect(all.map((p) => p.id)).toEqual(
      expect.arrayContaining([
        'rt',
        'logger',
        'virtual-board',
        'clock-timer',
      ]),
    );
    expect(DEFAULT_EXTENSION_PACKS).toHaveLength(4);
    expect(resolvePackSections(getRtPack()).map((s) => s.capId)).toEqual([
      RT_LIFECYCLE_ID,
      RT_TIMERS_ID,
      RT_TICK_ID,
    ]);
    expect(CORE_TOOLBOX_ORDERS.map((c) => c.order)).toEqual([
      10, 20, 30, 40, 50, 60, 70, 80, 85, 90,
    ]);

    const rtBadges = derivePackBadges(getRtPack()).map((b) => b.label);
    expect(rtBadges).toContain('3 组件');
    expect(rtBadges).toContain('沙箱模拟');
    expect(rtBadges).toContain('事件回调');
    expect(rtBadges).toContain('通道池 T0~31');

    const vbBadges = derivePackBadges(getVbPack()).map((b) => b.label);
    expect(vbBadges).toContain('外设模拟 · 6控件');
    expect(vbBadges).toContain('事件回调');

    const midPack = extensionRegistry.validateProjectLocalPack({
      ...SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
      id: 'mid-order-pack',
      name: '中间序号测试包',
      iconLabel: '中序',
      tags: ['算法', '外设'],
      sections: [
        {
          id: 'main',
          label: '中序',
          toolboxOrder: 35,
          blocks: [
            {
              type: 'ext_mid_noop',
              kind: 'statement',
              message0: '空操作',
              code: {
                lua: { template: '-- noop', imports: [] },
                python: { template: 'pass', imports: [] },
              },
            },
          ],
        },
      ],
    });
    expect(derivePackBadges(midPack).map((b) => b.label)).toEqual(
      expect.arrayContaining(['外设模拟 · 5控件', '算法', '外设']),
    );
    extensionRegistry.setActiveProjectLocalPacks([midPack]);
    const ordered = getOrderedToolboxCategories([
      RT_PACK_ID,
      'mid-order-pack',
      VB_PACK_ID,
    ]);
    const orderedIds = ordered.map((c) => c.id);
    expect(orderedIds.indexOf('event')).toBeLessThan(
      orderedIds.indexOf('ext_rt_timers'),
    );
    expect(orderedIds.indexOf('ext_rt_timers')).toBeLessThan(
      orderedIds.indexOf('ext_rt_tick'),
    );
    expect(orderedIds.indexOf('ext_rt_tick')).toBeLessThan(
      orderedIds.indexOf('print'),
    );
    expect(orderedIds.indexOf('control')).toBeLessThan(
      orderedIds.indexOf('ext_mid-order-pack'),
    );
    expect(orderedIds.indexOf('ext_mid-order-pack')).toBeLessThan(
      orderedIds.indexOf('variables'),
    );
    expect(orderedIds.indexOf('functions')).toBeLessThan(
      orderedIds.indexOf('ext_virtual-board'),
    );
    extensionRegistry.setActiveProjectLocalPacks([]);

    const cats = extensionRegistry.toCategorySpecs(['virtual-board', 'clock-timer']);
    expect(cats).toHaveLength(2);
    expect(cats[0].label).toBe('硬件');
    expect(cats[0].order).toBe(100);
    expect(cats[0].blocks.length).toBeGreaterThanOrEqual(7);
    expect(cats[1].label).toBe('计时');
    expect(cats[1].order).toBe(120);

    const resolved = resolveProjectModules({
      handleScripts: [],
      enabledCapabilities: ['virtual-board', 'clock-timer'],
      localExtensions: [],
    });
    expect(resolved.sandboxMountOrder).toHaveLength(2);
    expect(resolved.sandboxMountOrder.map((m) => m.moduleName)).toEqual([
      'board',
      'poly_clock',
    ]);
    expect(resolved.sandboxMountOrder[0].packId).toBe('virtual-board');
  });

  it('generates clean deduplicated Lua & Python board code for virtual_board_demo project', () => {
    const proj = instantiateProjectFromTemplate('virtual_board_demo');
    expect(proj.enabledCapabilities).toContain('virtual-board');
    expect(proj.handles.map((h) => h.name)).toEqual([
      'board_vm',
      'temp_guard_vm',
      'dict_config_vm',
    ]);

    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(proj.handles[1].scripts[0].workspace, ws);

    const luaRes = backendRegistry.get('lua').generate(ws);
    expect(luaRes.code).toContain('local board = require("board")');
    expect(luaRes.code.match(/require\("board"\)/g)?.length).toBe(1);
    expect(luaRes.code).toContain('board.read_temp()');
    expect(luaRes.code).toContain('board.rgb("#ef4444")');
    expect(luaRes.code).toContain('board.led(true)');
    expect(luaRes.code).not.toContain('__poly_step');

    const pyRes = backendRegistry.get('python').generate(ws);
    expect(pyRes.code).toContain('import board');
    expect(pyRes.code.match(/^import board$/gm)?.length).toBe(1);
    expect(pyRes.code).toContain('board.read_temp()');
    expect(pyRes.code).toContain('board.rgb("#ef4444")');
    expect(pyRes.code).toContain('board.led(True)');
    expect(pyRes.code).not.toContain('_poly.step');

    ws.dispose();
  });

  it('enforces read-only protection on factory seed packs in global catalog, allows project-local overrides & .polyblock.zip locking, and supports full CRUD on custom global packs', async () => {
    expect(() => validateExtensionPack({})).toThrow();
    try {
      // Factory seed packs (`src/packs/`) are strictly read-only in the global catalog (zero `builtin` JSON field)
      const originalVb = getVbPack();
      expect(extensionRegistry.isSeedPackId(originalVb.id)).toBe(true);
      expect(extensionRegistry.isSameAsDefault(originalVb)).toBe(true);
      expect(() =>
        extensionRegistry.importPack({
          ...originalVb,
          packVersion: '2.5.0',
          description: '试图覆盖全局出厂默认包',
        }),
      ).toThrow(/只读/);
      expect(extensionRegistry.removePack('virtual-board')).toBe(false);
      expect(extensionRegistry.get('virtual-board')?.packVersion).toBe(
        originalVb.packVersion,
      );
      expect(extensionRegistry.hasCatalogChanges()).toBe(false);

      // Project-local overrides MAY still lock/customize same-ID packs inside a single project without mutating global
      const vbProj = instantiateProjectFromTemplate('virtual_board_demo');
      const customLocalVb = extensionRegistry.validateProjectLocalPack({
        ...originalVb,
        packVersion: '2.5.0',
        description: '项目级定制虚拟硬件板',
      });
      const vbProjWithLocalOverride = {
        ...vbProj,
        localExtensions: [customLocalVb],
      };

      // Pure .polyblock.json MUST stay 100% reference-only (ZERO inline packs/boards)
      const pureJson = buildPureProjectJson(vbProjWithLocalOverride);
      expect('localExtensions' in pureJson).toBe(false);
      expect('localTargetProfile' in pureJson).toBe(false);

      // Self-contained .polyblock.zip snapshots ALL referenced packs (incl. project-overridden virtual-board@2.5.0) + board
      const archive = buildProjectArchiveBundle(
        vbProjWithLocalOverride,
        extensionRegistry.listAll(),
      );
      expect(archive.includedPackIds).toEqual(['clock-timer', 'logger', 'virtual-board']);
      expect(archive.includedBoardId).toBe('virtual-board-basic');
      const reimported = await parseImportedProjectArchive(
        archive.zipBytes,
        'vb_archive',
        [],
      );
      expect(
        reimported.project.localExtensions?.map((p) => `${p.id}@${p.packVersion}`),
      ).toEqual(['clock-timer@1.0.0', 'logger@1.0.0', 'virtual-board@2.5.0']);
      expect(reimported.lockedBoardName).toBeTruthy();

      // Standard custom global pack: import, edit/hot-update, codegen, remove & resetToDefaults
      const imported = extensionRegistry.importPack(
        SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
      );
      expect(imported.id).toBe('my-robot-api');
      expect(extensionRegistry.isSeedPackId(imported.id)).toBe(false);
      expect(extensionRegistry.hasCatalogChanges()).toBe(true);
      expect('builtin' in imported).toBe(false);

      const updatedCustom = extensionRegistry.importPack({
        ...imported,
        packVersion: '1.2.0',
      });
      expect(updatedCustom.packVersion).toBe('1.2.0');

      const ws = new Blockly.Workspace();
      Blockly.serialization.workspaces.load(
        {
          blocks: {
            languageVersion: 0,
            blocks: [
              {
                type: 'poly_on_start',
                id: 'r_start',
                inputs: {
                  BODY: {
                    block: {
                      type: 'ext_robot_move',
                      id: 'r_move',
                      fields: { DIR: 'forward' },
                      inputs: {
                        SPEED: {
                          block: {
                            type: 'math_number',
                            id: 'r_spd',
                            fields: { NUM: 75 },
                          },
                        },
                      },
                    },
                  },
                },
              },
            ],
          },
        },
        ws,
      );

      const luaRes = backendRegistry.get('lua').generate(ws);
      expect(luaRes.code).toContain('local robot = require("robot")');
      expect(luaRes.code).toContain('robot.move("forward", 75)');

      const pyRes = backendRegistry.get('python').generate(ws);
      expect(pyRes.code).toContain('import robot');
      expect(pyRes.code).toContain('robot.move("forward", 75)');

      ws.dispose();

      expect(extensionRegistry.removePack('my-robot-api')).toBe(true);
      expect(extensionRegistry.get('my-robot-api')).toBeUndefined();
    } finally {
      extensionRegistry.resetToDefaults();
    }
  });

  it('isolates project-local packs from global library, exports pure .polyblock.json, and round-trips .polyblock.zip with Strategy 1 strict version locking', async () => {
    const baseSec = SAMPLE_CUSTOM_EXTENSION_TEMPLATE.sections[0];
    const globalV2 = extensionRegistry.importPack({
      ...SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
      packVersion: '2.0.0',
      imports: {
        lua: ['local robot = require("robot_v2")'],
        python: ['import robot'],
      },
      sections: [
        {
          ...baseSec,
          blocks: [
            {
              ...baseSec.blocks[0],
              code: {
                ...baseSec.blocks[0].code,
                lua: { template: 'robot.move_v2({{DIR:json}}, {{SPEED}})' },
              },
            },
          ],
        },
      ],
    });
    expect(extensionRegistry.listAll().some((p) => p.id === globalV2.id)).toBe(true);

    const localV1 = extensionRegistry.validateProjectLocalPack({
      ...SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
      packVersion: '1.0.0',
      imports: {
        lua: ['local robot = require("robot_v1")'],
        python: ['import robot'],
      },
      sections: [
        {
          ...baseSec,
          blocks: [
            {
              ...baseSec.blocks[0],
              code: {
                ...baseSec.blocks[0].code,
                lua: { template: 'robot.move_v1({{DIR:json}}, {{SPEED}})' },
              },
            },
          ],
        },
      ],
    });
    const privatePack = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'proj-only-servo',
      name: '项目专属舵机包',
      packVersion: '1.0.0',
      iconLabel: '舵机',
      color: '#14b8a6',
      description: '项目内嵌舵机包',
      imports: {
        lua: ['local servo = require("servo")'],
        python: ['import servo'],
      },
      sections: [
        {
          id: 'main',
          label: '舵机',
          blocks: [
            {
              type: 'ext_servo_angle',
              kind: 'statement',
              message0: '设置舵机角度 %1',
              args0: [{ type: 'field_number', name: 'DEG', value: 90 }],
              code: {
                lua: { template: 'servo.angle({{DEG}})' },
                python: { template: 'servo.angle({{DEG}})' },
              },
            },
          ],
        },
      ],
    });

    extensionRegistry.setActiveProjectLocalPacks([localV1, privatePack]);
    expect(extensionRegistry.listAll().some((p) => p.id === 'proj-only-servo')).toBe(
      false,
    );
    expect(
      extensionRegistry
        .toCategorySpecs(['my-robot-api', 'proj-only-servo'], [localV1, privatePack])
        .map((c) => c.label),
    ).toEqual(['机器人', '舵机']);

    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'poly_on_start',
              id: 's_ovr',
              inputs: {
                BODY: {
                  block: {
                    type: 'ext_robot_move',
                    id: 'm_ovr',
                    fields: { DIR: 'forward' },
                    inputs: {
                      SPEED: {
                        block: {
                          type: 'math_number',
                          id: 'sp_ovr',
                          fields: { NUM: 50 },
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      ws,
    );
    expect(backendRegistry.get('lua').generate(ws).code).toContain(
      'robot.move_v1("forward", 50)',
    );

    extensionRegistry.setActiveProjectLocalPacks([]);
    expect(backendRegistry.get('lua').generate(ws).code).toContain(
      'robot.move_v2("forward", 50)',
    );
    ws.dispose();

    const projUsingGlobal = {
      ...instantiateProjectFromTemplate('blank_project'),
      enabledCapabilities: [RT_PACK_ID, globalV2.id],
      localExtensions: [],
    };
    // 1. Pure .polyblock.json never embeds packs
    const pureExport = buildPureProjectJson(projUsingGlobal);
    expect('localExtensions' in pureExport).toBe(false);
    expect(pureExport.enabledCapabilities).toEqual([RT_PACK_ID, globalV2.id]);

    // 2. .polyblock.zip bundles ALL referenced packs in standard directory layout (`extensions/<id>/pack.polyext.json` + `mock/` + `libs/`) + board
    const archiveGlobal = buildProjectArchiveBundle(
      projUsingGlobal,
      extensionRegistry.listAll(),
    );
    expect(archiveGlobal.entries.map((e) => e.path)).toEqual([
      'project.polyblock.json',
      'extensions/my-robot-api/pack.polyext.json',
      'extensions/my-robot-api/mock/robot.js',
      'extensions/my-robot-api/mock/robot.lua',
      'extensions/my-robot-api/mock/robot.py',
      'extensions/rt/pack.polyext.json',
      'extensions/rt/mock/rt.js',
      'extensions/rt/mock/rt.lua',
      'extensions/rt/mock/rt.py',
      'boards/generic-script.polyboard.json',
    ]);
    const rtArchiveManifest = JSON.parse(
      String(
        archiveGlobal.entries.find(
          (e) => e.path === 'extensions/rt/pack.polyext.json',
        )!.content,
      ),
    ) as { sandboxMock?: Record<string, unknown> };
    expect('sources' in (rtArchiveManifest.sandboxMock ?? {})).toBe(false);
    expect(rtArchiveManifest.sandboxMock?.files).toEqual({
      js: 'mock/rt.js',
      lua: 'mock/rt.lua',
      python: 'mock/rt.py',
    });

    // Strategy 1: importing .polyblock.zip strictly locks ALL bundled packs + board into the project
    // without mutating global registries, and survives subsequent removal/upgrade of global packs!
    const importedArchive = await parseImportedProjectArchive(
      archiveGlobal.zipBytes,
      'fallback',
      [],
    );
    expect(importedArchive.project.localExtensions?.map((p) => `${p.id}@${p.packVersion}`)).toEqual([
      'my-robot-api@2.0.0',
      'rt@1.0.0',
    ]);
    expect(resolveProjectTargetProfile(importedArchive.project).id).toBe('generic-script');
    expect(importedArchive.missingPackIds).toEqual([]);

    // Wrapper-directory ZIP (as created by OS Finder/Explorer "Compress Folder") also unwraps cleanly!
    const wrappedZip = buildZipBytes(
      archiveGlobal.entries.map((e) => ({
        path: `my_robot_folder/${e.path}`,
        content: e.content,
      })),
    );
    const unwrappedImport = await parseImportedProjectArchive(wrappedZip, 'wrapped', []);
    expect(unwrappedImport.project.localExtensions?.map((p) => p.id)).toEqual([
      'my-robot-api',
      'rt',
    ]);

    // Project-local pack wins over global when exporting .polyblock.zip
    const projWithLocal = {
      ...instantiateProjectFromTemplate('blank_project'),
      enabledCapabilities: [localV1.id],
      localExtensions: [localV1],
    };
    const archiveLocal = buildProjectArchiveBundle(
      projWithLocal,
      extensionRegistry.listAll(),
    );
    const importedLocal = await parseImportedProjectArchive(
      archiveLocal.zipBytes,
      'fallback',
      [],
    );
    expect(importedLocal.project.localExtensions?.map((p) => p.packVersion)).toEqual(['1.0.0']);

    // Pure .polyblock.json import flags missing packs cleanly once global pack is removed
    extensionRegistry.removePack(globalV2.id);
    const importedPureMissing = parseImportedPureProjectFile(pureExport, 'pure_missing', []);
    expect(importedPureMissing.project.localExtensions).toEqual([]);
    expect(importedPureMissing.missingPackIds).toEqual([globalV2.id]);

    extensionRegistry.setActiveProjectLocalPacks([]);
  });

  it('round-trips .polyext.zip (with standalone mock/ & libs/) and pure template-only .polyext.json, rejecting bare files JSON & legacy inline sources', async () => {
    const dualPack = validateExtensionPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'dual-script-pack',
      name: '双目录测试包',
      packVersion: '1.0.0',
      iconLabel: 'DUAL',
      color: '#10b981',
      description: '同时含 sandboxMock 与 libs[] 的标准扩展包',
      sections: [
        {
          id: 'main',
          label: '双测',
          blocks: [
            {
              type: 'ext_dual_ping',
              kind: 'value',
              outputType: 'Number',
              message0: '双测 ping',
              code: {
                lua: { template: 'dual_lib.ping()' },
                python: { template: 'dual_lib.ping()' },
                js: { template: 'dual_lib.ping()' },
              },
            },
          ],
        },
      ],
      sandboxMock: {
        moduleName: 'dual_hw',
        sources: {
          lua: 'return { read = function() return 7 end }',
          python: 'def read():\n    return 7',
          js: 'exports.read = () => 7;',
        },
      },
      libs: [
        {
          moduleName: 'dual_lib',
          role: 'entry',
          sources: {
            lua: 'local hw = require("dual_hw"); return { ping = function() return hw.read() * 2 end }',
            python: 'import dual_hw\ndef ping():\n    return dual_hw.read() * 2',
            js: 'const hw = require("dual_hw"); exports.ping = () => hw.read() * 2;',
          },
        },
      ],
    });

    expect(packHasExternalScripts(dualPack)).toBe(true);
    const zipArtifact = buildExtensionPackExportArtifact(dualPack);
    expect(zipArtifact.kind).toBe('zip');
    expect(zipArtifact.fileName).toBe('dual-script-pack.polyext.zip');
    expect(zipArtifact.zipBytes).toBeInstanceOf(Uint8Array);
    expect(zipArtifact.entries.map((e) => e.path)).toEqual([
      'pack.polyext.json',
      'mock/dual_hw.js',
      'mock/dual_hw.lua',
      'mock/dual_hw.py',
      'libs/dual_lib.js',
      'libs/dual_lib.lua',
      'libs/dual_lib.py',
    ]);
    const manifestJson = zipArtifact.manifestJson as {
      sandboxMock?: Record<string, unknown>;
      libs?: Array<Record<string, unknown>>;
    };
    expect('sources' in (manifestJson.sandboxMock ?? {})).toBe(false);
    expect(manifestJson.sandboxMock?.files).toEqual({
      js: 'mock/dual_hw.js',
      lua: 'mock/dual_hw.lua',
      python: 'mock/dual_hw.py',
    });
    expect('sources' in (manifestJson.libs?.[0] ?? {})).toBe(false);
    expect(manifestJson.libs?.[0]?.files).toEqual({
      js: 'libs/dual_lib.js',
      lua: 'libs/dual_lib.lua',
      python: 'libs/dual_lib.py',
    });

    // Round-trip direct .polyext.zip
    const rehydrated = await parseImportedExtensionPackFile(zipArtifact.zipBytes!);
    expect(rehydrated.id).toBe('dual-script-pack');
    expect(rehydrated.sandboxMock?.sources.lua).toContain('return 7');
    expect(rehydrated.libs?.[0]?.sources.python).toContain('dual_hw.read() * 2');
    expect(rehydrated.libs?.[0]?.role).toBe('entry');

    // Round-trip OS-Explorer wrapped folder .polyext.zip (`dual-script-pack/pack.polyext.json`, ...)
    const wrappedPackZip = buildZipBytes(
      zipArtifact.entries.map((e) => ({
        path: `dual-script-pack/${e.path}`,
        content: e.content,
      })),
    );
    const rehydratedWrapped = await parseImportedExtensionPackFile(wrappedPackZip);
    expect(rehydratedWrapped.id).toBe('dual-script-pack');
    expect(rehydratedWrapped.libs?.[0]?.sources.js).toContain('hw.read() * 2');

    // Pure template-only pack (no mock, no libs) exports & imports as single `.polyext.json`
    const templateOnlyPack = validateExtensionPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'pure-template-pack',
      name: '纯模板包',
      packVersion: '1.0.0',
      sections: [
        {
          id: 'main',
          label: '纯模板',
          blocks: [
            {
              type: 'ext_pure_noop',
              kind: 'statement',
              message0: '空操作',
              code: { lua: { template: '-- noop' } },
            },
          ],
        },
      ],
    });
    expect(packHasExternalScripts(templateOnlyPack)).toBe(false);
    const jsonArtifact = buildExtensionPackExportArtifact(templateOnlyPack);
    expect(jsonArtifact.kind).toBe('json');
    expect(jsonArtifact.fileName).toBe('pure-template-pack.polyext.json');
    const jsonBytes = new TextEncoder().encode(JSON.stringify(jsonArtifact.manifestJson));
    const rehydratedPure = await parseImportedExtensionPackFile(jsonBytes);
    expect(rehydratedPure.id).toBe('pure-template-pack');

    // Bare `pack.polyext.json` referencing `files` without zipping scripts must fail cleanly
    const bareManifestBytes = new TextEncoder().encode(
      JSON.stringify(zipArtifact.manifestJson),
    );
    await expect(parseImportedExtensionPackFile(bareManifestBytes)).rejects.toThrow(
      /打包为 \.polyext\.zip/,
    );

    // Legacy JSON embedding inline `sources` must be strictly rejected
    const legacyInlineBytes = new TextEncoder().encode(JSON.stringify(dualPack));
    await expect(parseImportedExtensionPackFile(legacyInlineBytes)).rejects.toThrow(
      /禁止在 JSON 中内嵌 sources/,
    );

    // Single-file hot-update: mock script matches sandboxMock, other scripts merge into libs[]
    const hotMock = mergeAttachedScriptFilesToPack(dualPack, [
      {
        moduleName: 'dual_hw',
        language: 'lua',
        source: 'return { read = function() return 99 end }',
      },
      {
        moduleName: 'dual_lib',
        language: 'python',
        source: 'import dual_hw\ndef ping():\n    return dual_hw.read() * 10',
      },
      {
        moduleName: 'extra_helper',
        language: 'js',
        source: 'exports.k = 3;',
        role: 'helper',
      },
    ]);
    expect(hotMock.updatedMockModules).toEqual(['dual_hw']);
    expect(hotMock.updatedLibModules).toEqual(['dual_lib', 'extra_helper']);
    const validatedHot = validateExtensionPack(hotMock.nextPack);
    expect(validatedHot.sandboxMock?.sources.lua).toContain('return 99');
    expect(validatedHot.sandboxMock?.sources.python).toContain('return 7'); // untouched lang preserved
    expect(validatedHot.libs?.find((l) => l.moduleName === 'dual_lib')?.sources.python).toContain('* 10');
    expect(validatedHot.libs?.find((l) => l.moduleName === 'extra_helper')?.sources.js).toContain('exports.k = 3');

    // Same-id standalone `pack.polyext.json` hot-update reuses existing mock/libs scripts cleanly without zipping
    const editedManifest = {
      ...zipArtifact.manifestJson,
      name: '双目录测试包-热更新',
      packVersion: '1.1.0',
    };
    const hotManifestBytes = new TextEncoder().encode(JSON.stringify(editedManifest));
    const rehydratedFromManifest = await parseImportedExtensionPackFile(
      hotManifestBytes,
      { findExistingPack: (id) => (id === dualPack.id ? dualPack : undefined) },
    );
    expect(rehydratedFromManifest.name).toBe('双目录测试包-热更新');
    expect(rehydratedFromManifest.packVersion).toBe('1.1.0');
    expect(rehydratedFromManifest.sandboxMock?.sources.lua).toContain('return 7');
    expect(rehydratedFromManifest.libs?.[0]?.sources.js).toContain('hw.read() * 2');

    // Adding a brand-new language script file in standalone `pack.polyext.json` not present in existing pack rejects cleanly
    const manifestWithNewLang = JSON.parse(JSON.stringify(zipArtifact.manifestJson)) as {
      sandboxMock: { files: Record<string, string> };
    };
    manifestWithNewLang.sandboxMock.files.ruby = 'mock/dual_hw.rb';
    await expect(
      parseImportedExtensionPackFile(
        new TextEncoder().encode(JSON.stringify(manifestWithNewLang)),
        { findExistingPack: (id) => (id === dualPack.id ? dualPack : undefined) },
      ),
    ).rejects.toThrow(/导入文件夹/);

    // Direct browser folder import (`<input webkitdirectory>`) unwraps folder name & ignores OS metadata
    const fromFolder = parseImportedExtensionPackFiles([
      { path: 'dual-script-pack/.DS_Store', text: 'junk' },
      ...zipArtifact.entries.map((e) => ({
        path: `dual-script-pack/${e.path}`,
        text: String(e.content),
      })),
    ]);
    expect(fromFolder.id).toBe('dual-script-pack');
    expect(fromFolder.sandboxMock?.sources.lua).toContain('return 7');
    expect(fromFolder.libs?.[0]?.sources.python).toContain('dual_hw.read() * 2');

    // Direct browser folder import for a full standard project directory
    const projForFolder = {
      ...instantiateProjectFromTemplate('blank_project'),
      enabledCapabilities: [dualPack.id],
      localExtensions: [dualPack],
    };
    const projArchive = buildProjectArchiveBundle(projForFolder, extensionRegistry.listAll());
    const fromProjFolder = parseImportedProjectFiles(
      [
        { path: 'my_robot_proj/.DS_Store', text: '' },
        ...projArchive.entries.map((e) => ({
          path: `my_robot_proj/${e.path}`,
          text: String(e.content),
        })),
      ],
      'my_robot_proj',
      [],
    );
    expect(fromProjFolder.project.localExtensions?.map((p) => p.id)).toEqual([
      'dual-script-pack',
    ]);
    expect(fromProjFolder.project.localExtensions?.[0]?.sandboxMock?.sources.lua).toContain(
      'return 7',
    );
    expect(fromProjFolder.missingPackIds).toEqual([]);
  });

  it('validates declarative simWidgets, isolates pack-scoped keys across colliding packs, and handles append/clear/reset', () => {
    expect(() =>
      validateExtensionPack({
        ...SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
        simWidgets: [{ kind: 'invalid_widget', key: 'x', label: 'bad' }],
      }),
    ).toThrow(/无效的模拟控件类型/);

    const validatedSample = validateExtensionPack(SAMPLE_CUSTOM_EXTENSION_TEMPLATE);
    expect(validatedSample.simWidgets).toHaveLength(5);

    const packs = [getVbPack(), validatedSample];
    let state = buildDefaultSimState(packs);
    expect(state['virtual-board::led']).toBe(false);
    expect(state['virtual-board::temp']).toBe(28);
    expect(state['my-robot-api::battery']).toBe(88);
    expect(state['my-robot-api::estop']).toBe(false);

    const r1 = applySimDeviceEvent(state, 'my-robot-api::speed', 75, packs);
    state = r1.next;
    expect(state['my-robot-api::speed']).toBe(75);
    expect(r1.broadcastPatch).toEqual({ 'my-robot-api::speed': 75 });

    state = applySimDeviceEvent(state, 'my-robot-api::log:clear', true, packs).next;
    expect(state['my-robot-api::log']).toEqual([]);
    state = applySimDeviceEvent(state, 'my-robot-api::log:append', 'L1', packs).next;
    state = applySimDeviceEvent(state, 'my-robot-api::log:append', 'L2', packs).next;
    state = applySimDeviceEvent(state, 'my-robot-api::log:append', 'L3', packs).next;
    state = applySimDeviceEvent(state, 'my-robot-api::log:append', 'L4', packs).next;
    expect(state['my-robot-api::log']).toEqual(['L2', 'L3', 'L4']);

    state = applySimDeviceEvent(state, 'virtual-board::oled:clear', true, packs).next;
    state = applySimDeviceEvent(state, 'virtual-board::oled:append', 'Hello OLED', packs).next;
    expect(state['virtual-board::oled']).toEqual(['Hello OLED']);

    const resetRobot = buildPackResetPatch(validatedSample);
    expect(resetRobot['my-robot-api::speed']).toBe(0);
    expect(resetRobot['my-robot-api::battery']).toBe(88);
    expect(resetRobot).not.toHaveProperty('virtual-board::temp');

    const motorA = validateExtensionPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'motor-a',
      name: '左轮电机包',
      packVersion: '1.0.0',
      iconLabel: '左轮',
      color: '#0ea5e9',
      description: '左轮电机',
      sections: [
        {
          id: 'main',
          label: '左轮',
          blocks: [
            {
              type: 'ext_motor_a_set',
              kind: 'statement',
              message0: '左轮速度 %1',
              args0: [{ type: 'field_number', name: 'V', value: 30 }],
              code: {
                lua: { template: 'motor_a.set({{V}})' },
                python: { template: 'motor_a.set({{V}})' },
              },
            },
          ],
        },
      ],
      simWidgets: [
        { kind: 'bar', key: 'speed', label: '当前转速', default: 30 },
        { kind: 'slider', key: 'global:vbus', label: '共享总线电压', default: 12 },
      ],
    });
    const motorB = validateExtensionPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'motor-b',
      name: '右轮电机包',
      packVersion: '1.0.0',
      iconLabel: '右轮',
      color: '#ec4899',
      description: '右轮电机',
      sections: [
        {
          id: 'main',
          label: '右轮',
          blocks: [
            {
              type: 'ext_motor_b_set',
              kind: 'statement',
              message0: '右轮速度 %1',
              args0: [{ type: 'field_number', name: 'V', value: 80 }],
              code: {
                lua: { template: 'motor_b.set({{V}})' },
                python: { template: 'motor_b.set({{V}})' },
              },
            },
          ],
        },
      ],
      simWidgets: [
        { kind: 'bar', key: 'speed', label: '当前转速', default: 80 },
        { kind: 'bar', key: 'global:vbus', label: '总线电压监测', default: 12 },
      ],
    });

    expect(qualifySimKey('motor-a', 'speed')).toBe('motor-a::speed');
    expect(qualifySimKey('motor-b', 'speed')).toBe('motor-b::speed');
    expect(qualifySimKey('motor-a', 'global:vbus')).toBe('global:vbus');

    let dualState = buildDefaultSimState([motorA, motorB]);
    expect(readPackWidgetValue(dualState, 'motor-a', motorA.simWidgets![0])).toBe(30);
    expect(readPackWidgetValue(dualState, 'motor-b', motorB.simWidgets![0])).toBe(80);
    expect(dualState['global:vbus']).toBe(12);

    dualState = applySimDeviceEvent(dualState, 'motor-a::speed', 95, [motorA, motorB]).next;
    expect(readPackWidgetValue(dualState, 'motor-a', motorA.simWidgets![0])).toBe(95);
    expect(readPackWidgetValue(dualState, 'motor-b', motorB.simWidgets![0])).toBe(80);

    dualState = applySimDeviceEvent(dualState, 'global:vbus', 24, [motorA, motorB]).next;
    expect(readPackWidgetValue(dualState, 'motor-a', motorA.simWidgets![1])).toBe(24);
    expect(readPackWidgetValue(dualState, 'motor-b', motorB.simWidgets![1])).toBe(24);

    const boardLampBlock = getAllPackBlocks(getVbPack()).find(
      (b) => b.type === 'ext_board_rgb',
    )!;
    const colorOptions = (boardLampBlock.args0![0].options as Array<[string, string]>).map(
      ([, val]) => val,
    );
    expect(colorOptions).toEqual(['#ef4444', '#10b981', '#3b82f6', '#1e293b']);
    expect(getVbPack().simWidgets!.find((w) => w.key === 'rgb')?.kind).toBe(
      'tricolor',
    );
    expect(resolveTricolorState('#ef4444')).toMatchObject({ color: 'red', active: true });
    expect(resolveTricolorState('green')).toMatchObject({ color: 'green', active: true });
    expect(resolveTricolorState('blue')).toMatchObject({ color: 'blue', active: true });
    expect(resolveTricolorState('#8b5cf6')).toMatchObject({ color: 'off', active: false });
    expect(resolveTricolorState('#f59e0b')).toMatchObject({ color: 'off', active: false });
  });

  it('supports declarative kind:"hat" callbacks in custom .polyext.json packs with codegen, scope tree, duplicate diagnostics, and emitEvent arg resolution', () => {
    const imported = extensionRegistry.importPack(SAMPLE_CUSTOM_EXTENSION_TEMPLATE);
    const estopWidget = imported.simWidgets!.find((w) => w.key === 'estop')!;
    expect(resolveWidgetEventArgs(imported.id, estopWidget, true, {})).toEqual([true]);

    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'ext_robot_on_estop',
              id: 'estop_press_1',
              fields: { STATE: 'press' },
              inputs: {
                BODY: {
                  block: {
                    type: 'poly_print',
                    id: 'estop_p1',
                    inputs: {
                      VALUE: {
                        block: {
                          type: 'text',
                          id: 'estop_t1',
                          fields: { TEXT: 'E-STOP ENGAGED' },
                        },
                      },
                    },
                  },
                },
              },
            },
            {
              type: 'ext_robot_on_estop',
              id: 'estop_release',
              fields: { STATE: 'release' },
              inputs: {
                BODY: {
                  block: {
                    type: 'poly_print',
                    id: 'estop_p2',
                    inputs: {
                      VALUE: {
                        block: {
                          type: 'text',
                          id: 'estop_t2',
                          fields: { TEXT: 'E-STOP CLEARED' },
                        },
                      },
                    },
                  },
                },
              },
            },
            {
              type: 'ext_robot_on_estop',
              id: 'estop_press_dup',
              fields: { STATE: 'press' },
            },
          ],
        },
      },
      ws,
    );

    const luaRes = backendRegistry.get('lua').generate(ws);
    expect(luaRes.isEventDriven).toBe(true);
    expect(luaRes.code).toContain('function on_robot_estop(active)');
    expect(luaRes.code).toContain('if active then');
    expect(luaRes.code).toContain('elseif not active then');
    expect(luaRes.code).toContain("print('E-STOP ENGAGED')");
    expect(luaRes.code).toContain("print('E-STOP CLEARED')");
    expect(luaRes.debugCode).toContain('_ev:sub(1, 6) == "event:"');
    expect(luaRes.debugCode).toContain('__poly_last_event_name()');
    expect(luaRes.diagnostics.some((d) => d.id.startsWith('floating-'))).toBe(false);
    expect(
      luaRes.diagnostics.some((d) =>
        d.id.startsWith('dup-hat-ext_robot_on_estop-press-'),
      ),
    ).toBe(true);
    expect(
      luaRes.variableScopes?.some((s) => s.label.includes('on_robot_estop')),
    ).toBe(true);

    const pyRes = backendRegistry.get('python').generate(ws);
    expect(pyRes.isEventDriven).toBe(true);
    expect(pyRes.code).toContain('def on_robot_estop(active):');
    expect(pyRes.code).toContain('if active:');
    expect(pyRes.code).toContain('elif not active:');
    expect(pyRes.debugCode).toContain('async def on_robot_estop(active):');
    expect(pyRes.debugCode).toContain("_ev.startswith('event:')");

    ws.dispose();
    extensionRegistry.removePack(imported.id);
  });

  it('flags static error diagnostics when workspace uses blocks from a disabled or removed extension pack', () => {
    const localPack = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'diag-servo-pack',
      name: '诊断测试舵机包',
      packVersion: '1.0.0',
      iconLabel: '舵机',
      color: '#14b8a6',
      description: '诊断测试',
      imports: {
        lua: ['local servo = require("servo")'],
        python: ['import servo'],
      },
      sections: [
        {
          id: 'main',
          label: '舵机',
          blocks: [
            {
              type: 'ext_diag_servo_run',
              kind: 'statement',
              message0: '启动测试舵机 %1',
              args0: [{ type: 'field_number', name: 'POS', value: 45 }],
              code: {
                lua: { template: 'servo.run({{POS}})' },
                python: { template: 'servo.run({{POS}})' },
              },
            },
          ],
        },
      ],
    });
    extensionRegistry.setActiveProjectLocalPacks([localPack]);

    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'poly_on_start',
              id: 'diag_start',
              inputs: {
                BODY: {
                  block: {
                    type: 'ext_diag_servo_run',
                    id: 'diag_blk_1',
                    fields: { POS: 90 },
                  },
                },
              },
            },
          ],
        },
      },
      ws,
    );

    setActiveProjectCapabilities(['diag-servo-pack']);
    expect(backendRegistry.get('lua').generate(ws).diagnostics).toHaveLength(0);

    setActiveProjectCapabilities([]);
    const resDisabled = backendRegistry.get('lua').generate(ws);
    expect(
      resDisabled.diagnostics.some(
        (d) =>
          d.severity === 'error' &&
          d.id.startsWith('cap-missing-diag-servo-pack-') &&
          d.message.includes('诊断测试舵机包'),
      ),
    ).toBe(true);

    extensionRegistry.setActiveProjectLocalPacks([]);
    const resRemoved = backendRegistry.get('lua').generate(ws);
    expect(
      resRemoved.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('cap-missing-ext-unknown'),
      ),
    ).toBe(true);

    ws.dispose();
    setActiveProjectCapabilities(null);
  });

  it('strictly isolates multiple handleConfigs(channel-pool) packs with auto-derived configKey, auto-detected field_channel_id, and auto flyout buttons', () => {
    const pwmPack = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'pwm-driver',
      name: 'PWM 驱动通道包',
      packVersion: '1.0.0',
      iconLabel: 'PWM',
      color: '#14b8a6',
      description: '每句柄独立 4 路 PWM 通道池。',
      imports: {
        lua: ['local pwm = require("pwm")'],
        python: ['import pwm'],
      },
      sections: [
        {
          id: 'main',
          label: 'PWM',
          toolboxOrder: 105,
          handleConfigs: [
            {
              kind: 'channel-pool',
              label: 'PWM 通道',
              prefix: 'PWM',
              min: 1,
              max: 8,
              defaultCount: 4,
              presets: [2, 4, 8],
            },
          ],
          blocks: [
            {
              type: 'ext_pwm_duty',
              kind: 'statement',
              message0: '设置 PWM %1 占空比 %2 %%',
              args0: [
                { type: 'field_channel_id', name: 'PWM_ID' },
                { type: 'field_number', name: 'DUTY', value: 50 },
              ],
              code: {
                lua: {
                  template: 'pwm.duty({{PWM_ID:int}}, {{DUTY}}){{PWM_ID:channel_comment}}',
                },
                python: {
                  template: 'pwm.duty({{PWM_ID:int}}, {{DUTY}}){{PWM_ID:channel_comment}}',
                },
              },
            },
          ],
        },
      ],
    });
    extensionRegistry.setActiveProjectLocalPacks([pwmPack]);

    // Auto-derived flyout button for custom channel-pool pack (zero manual flyoutButton field!)
    const pwmCat = extensionRegistry
      .toCategorySpecs(['pwm-driver'], [pwmPack])
      .find((c) => c.id === 'ext_pwm-driver');
    expect(pwmCat?.flyoutButton).toEqual({
      text: '⚙ 配置本句柄PWM 通道',
      callbackKey: OPEN_HANDLE_CHANNEL_CONFIG_CALLBACK,
    });

    setActiveChannelPoolConfigs({
      [RT_TIMERS_ID]: { count: 8, aliases: { '0': '心跳灯' } },
      'pwm-driver': { count: 4, aliases: { '0': '左轮油门' } },
    });

    const timerOpts = buildChannelDropdownOptions(RT_TIMERS_ID, 'T', '0', 8, 32, false);
    const pwmOpts = buildChannelDropdownOptions('pwm-driver', 'PWM', '0', 4, 8, false);
    expect(timerOpts).toHaveLength(8);
    expect(timerOpts[0]).toEqual(['T0 · 心跳灯', '0']);
    expect(pwmOpts).toHaveLength(4);
    expect(pwmOpts[0]).toEqual(['PWM0 · 左轮油门', '0']);

    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'poly_on_start',
              id: 'pwm_s',
              inputs: {
                BODY: {
                  block: {
                    type: 'ext_pwm_duty',
                    id: 'pwm_ok',
                    fields: { PWM_ID: '0', DUTY: 60 },
                    next: {
                      block: {
                        type: 'ext_pwm_duty',
                        id: 'pwm_oob',
                        fields: { PWM_ID: '5', DUTY: 20 },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      ws,
    );

    setActiveProjectCapabilities([RT_TIMERS_ID, 'pwm-driver']);
    const luaRes = backendRegistry.get('lua').generate(ws);
    expect(luaRes.code).toContain('pwm.duty(0, 60) -- PWM0: 左轮油门');
    expect(luaRes.code).not.toContain('心跳灯');
    // OOB detected automatically by scanning `args0` for `field_channel_id` (zero manual fieldName!)
    expect(
      luaRes.diagnostics.some(
        (d) => d.severity === 'error' && d.id.startsWith('pool-pwm-driver-oob-5-'),
      ),
    ).toBe(true);

    setActiveChannelPoolConfig(
      'pwm-driver',
      { count: 6, aliases: { '0': '左轮油门' } },
      4,
      1,
      8,
    );
    expect(backendRegistry.get('lua').generate(ws).diagnostics).toHaveLength(0);

    ws.dispose();
    setActiveProjectCapabilities(null);
    setActiveChannelPoolConfigs({ [RT_TIMERS_ID]: { count: 8, aliases: {} } });
    extensionRegistry.setActiveProjectLocalPacks([]);
  });

  it('supports fine-grained Scheme 1 section pruning, generic core-category merging (control), block-driven simWidgetKeys filtering, libs[] vs sandboxMock separation, and generic content-based import deduplication', () => {
    let caps = [RT_PACK_ID];
    expect(getPackEnableState(getRtPack(), caps)).toMatchObject({
      status: 'full',
      enabledCount: 3,
      totalCount: 3,
    });

    const step1 = togglePackOrSectionCapability(RT_TIMERS_ID, caps);
    expect(step1.action).toBe('disabled');
    expect(step1.nextCapabilities).toEqual([RT_LIFECYCLE_ID, RT_TICK_ID]);
    caps = step1.nextCapabilities;
    expect(getPackEnableState(getRtPack(), caps)).toMatchObject({
      status: 'partial',
      enabledCount: 2,
      totalCount: 3,
    });

    const partialCats = getOrderedToolboxCategories(caps);
    expect(partialCats.some((c) => c.id === 'ext_rt_timers')).toBe(false);
    expect(partialCats.some((c) => c.id === 'ext_rt_tick')).toBe(true);
    expect(
      partialCats
        .find((c) => c.id === 'event')
        ?.blocks.some((b) => b.type === 'poly_on_run'),
    ).toBe(true);

    const step2 = togglePackOrSectionCapability(RT_TIMERS_ID, caps);
    expect(step2.action).toBe('enabled');
    expect(step2.nextCapabilities).toEqual([RT_PACK_ID]);

    const step3 = togglePackOrSectionCapability(RT_PACK_ID, step2.nextCapabilities);
    expect(step3.action).toBe('disabled');
    expect(step3.nextCapabilities).toEqual([]);

    // Multi-section SDK pack verifying:
    // - section 1 merges into core `'control'`
    // - section 2 is hidden (`visible: false`)
    // - section 3 has `simWidgetKeys: ['led_a']` + an export-only `sandboxRunnable: false` block
    // - section 4 has `simWidgetKeys: ['bar_b']`
    const sdkPackA = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'custom-mcu-sdk',
      name: '自定义 MCU SDK',
      packVersion: '1.0.0',
      iconLabel: 'MCU',
      color: '#ec4899',
      description: '验证单轨 sections[]、控制分类注入、按积木聚合 simWidgetKeys 与 sandboxRunnable。',
      imports: {
        lua: ['local my_sdk = require("my_sdk")'],
        python: ['import my_sdk'],
      },
      sections: [
        {
          id: 'ctrl_ext',
          label: '流程控制扩展',
          visible: true,
          categoryTarget: 'control',
          blocks: [
            {
              type: 'ext_mcu_yield',
              kind: 'statement',
              message0: 'MCU 让出控制权',
              code: {
                lua: { template: 'my_sdk.yield()' },
                python: { template: 'my_sdk.yield_now()' },
              },
            },
          ],
        },
        {
          id: 'internal',
          label: '内部隐藏',
          visible: false,
          toolboxOrder: 34,
          blocks: [
            {
              type: 'ext_mcu_hidden',
              kind: 'statement',
              message0: '内部调试调用',
              code: {
                lua: { template: '-- hidden', imports: [] },
                python: { template: 'pass', imports: [] },
              },
            },
          ],
        },
        {
          id: 'io',
          label: '板级IO',
          visible: true,
          toolboxOrder: 35,
          color: '#06b6d4',
          blocks: [
            {
              type: 'ext_mcu_gpio',
              kind: 'statement',
              message0: '设置 GPIO %1',
              args0: [{ type: 'field_number', name: 'PIN', value: 1 }],
              simWidgetKeys: ['led_a'],
              code: {
                lua: { template: 'my_sdk.gpio({{PIN}})' },
                python: { template: 'my_sdk.gpio({{PIN}})' },
              },
            },
            {
              type: 'ext_mcu_chip_uid',
              kind: 'value',
              outputType: 'String',
              message0: '读取芯片唯一 ID',
              sandboxRunnable: false,
              code: {
                lua: { template: 'my_sdk.chip_uid()' },
                python: { template: 'my_sdk.chip_uid()' },
              },
            },
          ],
        },
        {
          id: 'meter',
          label: '功率计',
          visible: true,
          toolboxOrder: 36,
          blocks: [
            {
              type: 'ext_mcu_power',
              kind: 'value',
              outputType: 'Number',
              message0: '读取功率',
              simWidgetKeys: ['bar_b'],
              code: {
                lua: { template: 'my_sdk.power()' },
                python: { template: 'my_sdk.power()' },
              },
            },
          ],
        },
      ],
      sandboxMock: {
        moduleName: 'my_sdk',
        sources: {
          lua: 'return { yield=function() end, gpio=function() end, power=function() return 10 end }',
        },
      },
      simWidgets: [
        { kind: 'led', key: 'led_a', label: 'IO 指示灯', default: false },
        { kind: 'bar', key: 'bar_b', label: '实时功率', min: 0, max: 100, default: 10 },
      ],
    });

    // Real pure-script library pack (`libs[]`, e.g. crc16.lua) + no sandboxMock
    const crcPack = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'crc16-lib',
      name: 'CRC16 算法库',
      packVersion: '1.0.0',
      iconLabel: 'CRC',
      color: '#10b981',
      description: '纯 Lua 库，既在沙箱运行又随真机打包导出',
      imports: {
        lua: ['local my_sdk = require("my_sdk")'],
        python: ['import my_sdk'],
      },
      sections: [
        {
          id: 'main',
          label: '校验',
          blocks: [
            {
              type: 'ext_mcu_addon_ping',
              kind: 'statement',
              message0: 'MCU Ping',
              code: {
                lua: { template: 'my_sdk.ping()' },
                python: { template: 'my_sdk.ping()' },
              },
            },
          ],
        },
      ],
      libs: [
        {
          moduleName: 'crc16',
          role: 'entry',
          sources: {
            lua: 'local M = {}; function M.calc() return 0x1234 end; return M',
          },
        },
      ],
    });

    // Export-only pack with simWidgets but NO sandboxMock/libs -> must NOT show fake sim card!
    const noDriverPack = extensionRegistry.validateProjectLocalPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'no-driver-pack',
      name: '无驱动仅导出包',
      packVersion: '1.0.0',
      iconLabel: '硬件',
      color: '#64748b',
      description: '验证没有 sandboxMock/libs 时不渲染模拟面板',
      sections: [
        {
          id: 'main',
          label: '无驱动',
          blocks: [
            {
              type: 'ext_nodrv_op',
              kind: 'statement',
              message0: '仅导出操作',
              simWidgetKeys: ['ghost_led'],
              code: {
                lua: { template: 'hw.op()' },
                python: { template: 'hw.op()' },
              },
            },
          ],
        },
      ],
      simWidgets: [{ kind: 'led', key: 'ghost_led', label: '幽灵灯', default: false }],
    });

    extensionRegistry.setActiveProjectLocalPacks([sdkPackA, crcPack, noDriverPack]);
    const sdkCats = getOrderedToolboxCategories(['custom-mcu-sdk', 'crc16-lib']);
    expect(
      sdkCats
        .find((c) => c.id === 'control')
        ?.blocks.some((b) => b.type === 'ext_mcu_yield'),
    ).toBe(true);
    expect(sdkCats.some((c) => c.id === 'ext_custom-mcu-sdk_internal')).toBe(false);
    const ids = sdkCats.map((c) => c.id);
    expect(ids.indexOf('control')).toBeLessThan(ids.indexOf('ext_custom-mcu-sdk_io'));
    expect(ids.indexOf('ext_custom-mcu-sdk_io')).toBeLessThan(ids.indexOf('variables'));

    // Selective block-driven simWidgets aggregation:
    // Enabling ONLY `custom-mcu-sdk.io` shows ONLY `led_a` (NOT `bar_b`)!
    const ioSim = extensionRegistry.getActiveSimPacks(
      ['custom-mcu-sdk.io'],
      [sdkPackA],
    );
    expect(ioSim).toHaveLength(1);
    expect(ioSim[0].simWidgets?.map((w) => w.key)).toEqual(['led_a']);

    // Enabling ONLY `custom-mcu-sdk.ctrl_ext` (which has 0 simWidgetKeys) shows 0 sim cards!
    expect(
      extensionRegistry.getActiveSimPacks(['custom-mcu-sdk.ctrl_ext'], [sdkPackA]),
    ).toHaveLength(0);

    // Pack with simWidgets but NO sandboxMock/libs shows 0 sim cards!
    expect(
      extensionRegistry.getActiveSimPacks(['no-driver-pack'], [noDriverPack]),
    ).toHaveLength(0);

    // Sandbox runs BOTH sandboxMock & libs[]; target export bundles ONLY libs[]!
    const resolvedSdk = resolveProjectModules({
      handleScripts: [],
      enabledCapabilities: ['custom-mcu-sdk', 'crc16-lib'],
      localExtensions: [sdkPackA, crcPack],
    });
    expect(resolvedSdk.sandboxMountOrder.map((m) => m.moduleName)).toEqual([
      'my_sdk',
      'crc16',
    ]);
    expect(resolvedSdk.exportLibs.map((m) => m.moduleName)).toEqual(['crc16']);

    // Scoped withLocalPacks restores prior local packs cleanly and shadows global packs in findOwnerForBlockType
    const shadowedVb = validateExtensionPack({
      ...getVbPack(),
      sections: [
        {
          id: 'main',
          label: '精简硬件',
          blocks: [getVbPack().sections[0].blocks[0]],
        },
      ],
    });
    extensionRegistry.withLocalPacks([shadowedVb], () => {
      // Block kept in local override resolves to local pack
      expect(
        extensionRegistry.findOwnerForBlockType(
          getVbPack().sections[0].blocks[0].type,
        )?.pack.id,
      ).toBe('virtual-board');
      // Block removed in local override must NOT leak from shadowed global pack
      const removedType = getVbPack().sections[0].blocks[1].type;
      expect(
        extensionRegistry.findOwnerForBlockType(removedType),
      ).toBeUndefined();
    });

    // Generic content-based import deduplication across two distinct packs
    const ws = new Blockly.Workspace();
    Blockly.serialization.workspaces.load(
      {
        blocks: {
          languageVersion: 0,
          blocks: [
            {
              type: 'poly_on_start',
              id: 'dedup_s',
              inputs: {
                BODY: {
                  block: {
                    type: 'ext_mcu_yield',
                    id: 'dedup_1',
                    next: {
                      block: {
                        type: 'ext_mcu_gpio',
                        id: 'dedup_2',
                        fields: { PIN: 4 },
                        next: {
                          block: {
                            type: 'ext_mcu_addon_ping',
                            id: 'dedup_3',
                          },
                        },
                      },
                    },
                  },
                },
              },
            },
          ],
        },
      },
      ws,
    );
    const luaDedup = backendRegistry.get('lua').generate(ws);
    expect(luaDedup.code.match(/local my_sdk = require\("my_sdk"\)/g)?.length).toBe(1);
    const pyDedup = backendRegistry.get('python').generate(ws);
    expect(pyDedup.code.match(/^import my_sdk$/gm)?.length).toBe(1);

    ws.dispose();
    extensionRegistry.setActiveProjectLocalPacks([]);
  });

  it('compiles every handle and script across all 4 built-in demo projects cleanly in ALL registered language backends with 0 diagnostics (including handle-wide uniqueness checks!)', () => {
    expect(DEMO_PROJECTS).toHaveLength(4);
    const allBackends = backendRegistry.list();
    expect(allBackends.length).toBeGreaterThanOrEqual(3);

    for (const demo of DEMO_PROJECTS) {
      const proj = instantiateProjectFromTemplate(demo.id);
      extensionRegistry.setActiveProjectLocalPacks(proj.localExtensions ?? []);
      setActiveProjectCapabilities(proj.enabledCapabilities);
      const pools = extensionRegistry
        .getChannelPools(proj.enabledCapabilities, proj.localExtensions)
        .map((entry) => entry.pool);

      for (const hdl of proj.handles) {
        const poolCfgs = getAllHandleChannelPoolConfigs(hdl, pools);
        setActiveChannelPoolConfigs(poolCfgs);
        setActiveHandleSharedVariables(hdl.sharedVariables ?? []);
        setActiveHandleSharedFunctions(hdl.sharedFunctions ?? []);
        const hdlScriptMetas = buildHandleScriptsMeta(hdl);

        for (const scr of hdl.scripts) {
          setActiveHandleScripts(hdlScriptMetas, scr.id);
          const ws = new Blockly.Workspace();
          Blockly.serialization.workspaces.load(scr.workspace, ws);

          for (const adapter of allBackends) {
            const res = adapter.generate(ws);
            expect(
              res.diagnostics,
              `${demo.id}/${hdl.name}/${scr.name} (${adapter.id}) diagnostics`,
            ).toHaveLength(0);

            if (
              demo.id === 'multi_handle_robot' &&
              hdl.name === 'drive_ctrl' &&
              scr.name === 'main'
            ) {
              expect(res.code).toContain('on_drive_estop(active)');
              expect(res.code).toContain('PWM0: 云台偏航');
              expect(res.code).toContain('T0: 云台扫描');
            }
          }

          ws.dispose();
        }
      }
    }

    setActiveHandleScripts([], null);
    setActiveHandleSharedVariables(null);
    setActiveHandleSharedFunctions(null);
    setActiveProjectCapabilities(null);
    setActiveChannelPoolConfigs({ [RT_TIMERS_ID]: { count: 8, aliases: {} } });
    extensionRegistry.setActiveProjectLocalPacks([]);
  });

  it('derives declarative runtime monitor summary from section runtimeMonitor metadata with zero pack-ID hardcoding', () => {
    expect(extensionRegistry.getRuntimeMonitorSummary([])).toEqual({
      hasSchedulerMonitor: false,
      hasTimerMonitor: false,
      timerPoolConfigKey: null,
    });

    expect(extensionRegistry.getRuntimeMonitorSummary([RT_PACK_ID])).toEqual({
      hasSchedulerMonitor: true,
      hasTimerMonitor: true,
      timerPoolConfigKey: RT_TIMERS_ID,
    });

    expect(extensionRegistry.getRuntimeMonitorSummary([RT_LIFECYCLE_ID])).toEqual({
      hasSchedulerMonitor: true,
      hasTimerMonitor: false,
      timerPoolConfigKey: null,
    });

    expect(extensionRegistry.getRuntimeMonitorSummary([RT_TIMERS_ID])).toEqual({
      hasSchedulerMonitor: false,
      hasTimerMonitor: true,
      timerPoolConfigKey: RT_TIMERS_ID,
    });

    expect(extensionRegistry.getRuntimeMonitorSummary([RT_TICK_ID])).toEqual({
      hasSchedulerMonitor: false,
      hasTimerMonitor: false,
      timerPoolConfigKey: null,
    });

    // Custom pack declaring runtimeMonitor: 'timers' + custom channel-pool configKey
    const customTimerPack = validateExtensionPack({
      format: 'polyblock-extension',
      version: 1,
      id: 'custom-rtos',
      name: '自定义 RTOS 扩展',
      packVersion: '1.0.0',
      iconLabel: 'RTOS',
      color: '#6366f1',
      description: '自定义定时器与调度监控',
      sections: [
        {
          id: 'sched',
          label: '调度',
          runtimeMonitor: 'scheduler',
          blocks: [
            {
              type: 'ext_custom_rtos_yield',
              kind: 'statement',
              message0: '让出调度',
              code: { lua: { template: 'rtos.yield()' } },
            },
          ],
        },
        {
          id: 'hw_timers',
          label: '硬定时',
          runtimeMonitor: 'timers',
          handleConfigs: [
            {
              kind: 'channel-pool',
              configKey: 'custom.hw_timers',
              label: '硬件定时通道',
              prefix: 'HT',
              min: 1,
              max: 16,
              defaultCount: 4,
            },
          ],
          blocks: [
            {
              type: 'ext_custom_rtos_timer',
              kind: 'statement',
              message0: '启动硬定时 %1',
              args0: [{ type: 'field_channel_id', name: 'TID' }],
              code: { lua: { template: 'rtos.timer({{TID:int}})' } },
            },
          ],
        },
      ],
    });

    expect(
      extensionRegistry.getRuntimeMonitorSummary(['custom-rtos'], [customTimerPack]),
    ).toEqual({
      hasSchedulerMonitor: true,
      hasTimerMonitor: true,
      timerPoolConfigKey: 'custom.hw_timers',
    });

    // Validator rejects invalid runtimeMonitor values
    expect(() =>
      validateExtensionPack({
        ...customTimerPack,
        sections: [
          {
            ...customTimerPack.sections[0],
            runtimeMonitor: 'invalid_kind',
          },
        ],
      }),
    ).toThrow(/runtimeMonitor/);
  });

  it('skips identical Blockly visual re-registrations and cleanly overrides modified blocks with zero overwrite warnings', () => {
    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const makePack = (label: string, tpl: string) =>
        extensionRegistry.validateProjectLocalPack({
          format: 'polyblock-extension',
          version: 1,
          id: 'dedup-warn-pack',
          name: '去重测试包',
          packVersion: '1.0.0',
          iconLabel: '去重',
          color: '#0ea5e9',
          description: '验证重复同步不产生 Blockly 覆写告警',
          sections: [
            {
              id: 'main',
              label: '去重',
              blocks: [
                {
                  type: 'ext_dedup_warn_ping',
                  kind: 'statement',
                  message0: label,
                  tooltip: `tip:${label}`,
                  code: {
                    lua: { template: tpl },
                    python: { template: tpl },
                  },
                },
              ],
            },
          ],
        });

      const v1 = makePack('发送心跳 v1', 'ping_v1()');
      const v2 = makePack('发送心跳 v2', 'ping_v2()');

      // Initial mount + repeated identical mounts (e.g. theme/project switches)
      extensionRegistry.setActiveProjectLocalPacks([v1]);
      const defRefAfterFirst = Blockly.Blocks['ext_dedup_warn_ping'];
      extensionRegistry.setActiveProjectLocalPacks([v1]);
      extensionRegistry.setActiveProjectLocalPacks([v1]);
      expect(Blockly.Blocks['ext_dedup_warn_ping']).toBe(defRefAfterFirst);

      // Genuine visual + codegen override replaces cleanly with 0 overwrite warnings
      extensionRegistry.setActiveProjectLocalPacks([v2]);
      expect(Blockly.Blocks['ext_dedup_warn_ping']).not.toBe(defRefAfterFirst);

      const ws = new Blockly.Workspace();
      try {
        const blk = ws.newBlock('ext_dedup_warn_ping');
        expect(blk.getTooltip()).toBe('tip:发送心跳 v2');
        const luaOut = backendRegistry.get('lua').generate(ws).code;
        expect(luaOut).toContain('ping_v2()');
      } finally {
        ws.dispose();
      }

      const overwriteWarns = warnSpy.mock.calls.filter((args) =>
        args.some((a) => String(a).includes('overwrites previous definition')),
      );
      expect(overwriteWarns).toHaveLength(0);
    } finally {
      warnSpy.mockRestore();
      extensionRegistry.setActiveProjectLocalPacks([]);
    }
  });

  it('keeps built-in packs, target profiles, and JSON schemas consistent and enforces zero UI/hook hardcoding', async () => {
    const fsMod = 'node:fs';
    const pathMod = 'node:path';
    const procMod = 'node:process';
    const fs = (await import(/* @vite-ignore */ fsMod)) as {
      existsSync(p: string): boolean;
      readFileSync(p: string, enc: string): string;
      readdirSync(p: string, opts: { withFileTypes: true }): Array<{
        name: string;
        isDirectory(): boolean;
        isFile(): boolean;
      }>;
    };
    const path = (await import(/* @vite-ignore */ pathMod)) as {
      join(...segments: string[]): string;
    };
    const proc = (await import(/* @vite-ignore */ procMod)) as {
      default?: { cwd(): string };
      cwd?: () => string;
    };

    const repoRoot = proc.cwd ? proc.cwd() : proc.default!.cwd();
    const polyextSchema = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'schemas/polyext.schema.json'), 'utf8'),
    ) as {
      properties: Record<string, unknown>;
      definitions: {
        ExtensionPackImports: { additionalProperties: unknown };
        ExtensionSectionSpec: {
          properties: {
            categoryTarget: { enum: string[] };
            runtimeMonitor: { enum: string[] };
          } & Record<string, unknown>;
        };
        ExtensionBlockDef: {
          properties: Record<string, unknown>;
        };
        ExtensionModuleSource: {
          required: string[];
          additionalProperties: boolean;
          properties: Record<string, unknown>;
        };
        SimWidgetSpec: {
          properties: { kind: { enum: string[] } } & Record<string, unknown>;
        };
      };
    };
    const polyboardSchema = JSON.parse(
      fs.readFileSync(path.join(repoRoot, 'schemas/polyboard.schema.json'), 'utf8'),
    ) as {
      properties: {
        defaultLanguage: { pattern?: string; enum?: unknown };
      } & Record<string, unknown>;
    };

    // 1. Verify schema stays open to future languages & covers all Layer 0 categories
    expect(polyextSchema.definitions.ExtensionPackImports.additionalProperties).not.toBe(
      false,
    );
    expect(polyboardSchema.properties.defaultLanguage.enum).toBeUndefined();
    expect(typeof polyboardSchema.properties.defaultLanguage.pattern).toBe('string');

    const schemaCategories =
      polyextSchema.definitions.ExtensionSectionSpec.properties.categoryTarget.enum;
    for (const coreCat of CORE_TOOLBOX_ORDERS) {
      expect(schemaCategories).toContain(coreCat.id);
    }

    const allowedPackKeys = new Set(Object.keys(polyextSchema.properties));
    const allowedSectionKeys = new Set(
      Object.keys(polyextSchema.definitions.ExtensionSectionSpec.properties),
    );
    const allowedBlockKeys = new Set(
      Object.keys(polyextSchema.definitions.ExtensionBlockDef.properties),
    );
    const allowedRuntimeMonitors = new Set(
      polyextSchema.definitions.ExtensionSectionSpec.properties.runtimeMonitor.enum,
    );
    const allowedWidgetKinds = new Set(
      polyextSchema.definitions.SimWidgetSpec.properties.kind.enum,
    );

    const allowedModuleKeys = new Set(
      Object.keys(polyextSchema.definitions.ExtensionModuleSource.properties),
    );
    expect(polyextSchema.definitions.ExtensionModuleSource.required).toEqual([
      'moduleName',
      'files',
    ]);
    expect(allowedModuleKeys.has('sources')).toBe(false);
    expect(polyextSchema.definitions.ExtensionModuleSource.additionalProperties).toBe(false);

    // 2. Verify all default packs + sample template conform to validator AND on-disk manifest schema keys
    for (const pack of [...DEFAULT_EXTENSION_PACKS, SAMPLE_CUSTOM_EXTENSION_TEMPLATE]) {
      const validated = validateExtensionPack(pack);
      const pureManifest = buildPurePackManifestJson(pack);
      for (const key of Object.keys(pureManifest)) {
        expect(allowedPackKeys.has(key), `unexpected pack key "${key}" in ${pack.id}`).toBe(
          true,
        );
      }
      if (pureManifest.sandboxMock && typeof pureManifest.sandboxMock === 'object') {
        for (const key of Object.keys(pureManifest.sandboxMock as Record<string, unknown>)) {
          expect(
            allowedModuleKeys.has(key),
            `unexpected sandboxMock key "${key}" in ${pack.id}`,
          ).toBe(true);
        }
      }
      if (Array.isArray(pureManifest.libs)) {
        for (const lib of pureManifest.libs as Array<Record<string, unknown>>) {
          for (const key of Object.keys(lib)) {
            expect(
              allowedModuleKeys.has(key),
              `unexpected lib key "${key}" in ${pack.id}`,
            ).toBe(true);
          }
        }
      }
      for (const sec of pack.sections) {
        for (const key of Object.keys(sec)) {
          expect(
            allowedSectionKeys.has(key),
            `unexpected section key "${key}" in ${pack.id}.${sec.id}`,
          ).toBe(true);
        }
        if (sec.runtimeMonitor) {
          expect(allowedRuntimeMonitors.has(sec.runtimeMonitor)).toBe(true);
        }
        for (const blk of sec.blocks) {
          for (const key of Object.keys(blk)) {
            expect(
              allowedBlockKeys.has(key),
              `unexpected block key "${key}" in ${pack.id}.${sec.id}.${blk.type}`,
            ).toBe(true);
          }
        }
      }
      for (const widget of validated.simWidgets ?? []) {
        expect(allowedWidgetKinds.has(widget.kind)).toBe(true);
      }
    }

    // 3. Verify all built-in target profiles + sample board template conform to schema keys
    const allowedBoardKeys = new Set(Object.keys(polyboardSchema.properties));
    for (const prof of [
      ...targetProfileRegistry.listAll(),
      SAMPLE_CUSTOM_BOARD_TEMPLATE,
    ]) {
      expect(() => validateTargetProfile(prof)).not.toThrow();
      for (const key of Object.keys(prof)) {
        expect(
          allowedBoardKeys.has(key),
          `unexpected board profile key "${key}" in ${prof.id}`,
        ).toBe(true);
      }
    }

    // 4. Architecture guardrail: zero CAP_RT_*, === 'lua'|'python', or getForLanguage in UI/hooks
    const collectSourceFiles = (dir: string): string[] => {
      const files: string[] = [];
      for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          files.push(...collectSourceFiles(full));
        } else if (entry.isFile() && /\.(ts|tsx)$/.test(entry.name)) {
          files.push(full);
        }
      }
      return files;
    };

    const uiFiles = [
      path.join(repoRoot, 'src/App.tsx'),
      ...collectSourceFiles(path.join(repoRoot, 'src/components')),
      ...collectSourceFiles(path.join(repoRoot, 'src/hooks')),
    ];
    for (const filePath of uiFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(src, `${filePath} must not hardcode CAP_RT_*`).not.toMatch(/\bCAP_RT_/);
      expect(src, `${filePath} must not branch on literal 'lua'/'python'/'js'`).not.toMatch(
        /(===|!==)\s*['"](lua|python|js)['"]/,
      );
      expect(
        src,
        `${filePath} must use runnerManager.findForLanguage/hasRunnerForLanguage`,
      ).not.toContain('runnerManager.getForLanguage');
    }

    // 5. Asset manifest integrity & zero `builtin` field across packs, boards, and demos
    expect(findUnknownManifestIds(DISCOVERED_PACK_IDS, PACKS_MANIFEST)).toEqual([]);
    expect(findUnknownManifestIds(DISCOVERED_BOARD_IDS, BOARDS_MANIFEST)).toEqual([]);
    expect(findUnknownManifestIds(DISCOVERED_DEMO_IDS, DEMOS_MANIFEST)).toEqual([]);

    // Unlisted items append deterministically in ASCII ID order; excluded items are skipped
    const orderedSample = applyAssetManifest(
      [{ id: 'zeta' }, { id: 'alpha' }, { id: 'beta' }, { id: 'hidden' }],
      (x) => x.id,
      { order: ['beta'], exclude: ['hidden'] },
    );
    expect(orderedSample.map((x) => x.id)).toEqual(['beta', 'alpha', 'zeta']);

    // Portable pack/board JSON never carries a `builtin` key, and any extraneous `builtin` field is stripped
    for (const p of DEFAULT_EXTENSION_PACKS) {
      expect('builtin' in p).toBe(false);
    }
    for (const b of DEFAULT_TARGET_PROFILES) {
      expect('builtin' in b).toBe(false);
    }
    const spoofedPack = extensionRegistry.importPack({
      ...SAMPLE_CUSTOM_EXTENSION_TEMPLATE,
      id: 'spoof-builtin-pack',
      builtin: true,
    });
    expect('builtin' in spoofedPack).toBe(false);
    extensionRegistry.removePack('spoof-builtin-pack');

    const spoofedBoard = targetProfileRegistry.importProfile({
      ...SAMPLE_CUSTOM_BOARD_TEMPLATE,
      id: 'spoof-builtin-board',
      builtin: true,
    });
    expect('builtin' in spoofedBoard).toBe(false);
    targetProfileRegistry.removeProfile('spoof-builtin-board');

    // 6. Zero native <select> elements in UI components (unified PolySelect portal)
    for (const filePath of collectSourceFiles(path.join(repoRoot, 'src/components'))) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath} must use <PolySelect> instead of native <select>`,
      ).not.toMatch(/<select\b/);
    }

    // 7. Non-`ext_`-prefixed removed extension block is detected via authoritative core block catalog
    setActiveProjectCapabilities([]);
    const orphanWs = new Blockly.Workspace();
    const orphanBlock = {
      type: 'custom_relay_set',
      id: 'orphan_relay_1',
      isShadow: () => false,
      isEnabled: () => true,
      getFieldValue: () => undefined,
      getInputTargetBlock: () => null,
      getNextBlock: () => null,
      getPreviousBlock: () => null,
      getOutputShape: () => null,
      getChildren: () => [],
      getRootBlock: function () {
        return this;
      },
      getParent: () => null,
    } as unknown as Blockly.Block;
    orphanWs.getTopBlocks = () => [orphanBlock];
    orphanWs.getAllBlocks = () => [orphanBlock];
    const orphanDiags = analyzeWorkspaceDiagnostics(orphanWs, 'lua');
    setActiveProjectCapabilities(null);
    expect(
      orphanDiags.some(
        (d) =>
          d.severity === 'error' &&
          d.id === 'cap-missing-ext-unknown-orphan_relay_1',
      ),
    ).toBe(true);
    orphanWs.dispose();

    // 8. Single-entry multi-language backend guardrail: zero hardcoded language tables outside concrete backend adapters
    const languageAgnosticCoreFiles = [
      'src/core/backends/types.ts',
      'src/core/highlight.ts',
      'src/core/extensions/scriptLibScanner.ts',
      'src/core/extensions/moduleResolver.ts',
      'src/core/export/packArchive.ts',
      'src/core/runners/logParser.ts',
    ];
    for (const relPath of languageAgnosticCoreFiles) {
      const src = fs.readFileSync(path.join(repoRoot, relPath), 'utf8');
      expect(
        src,
        `${relPath} must derive language dialects/scanners/extractors from backendRegistry instead of hardcoding lua/python/js`,
      ).not.toMatch(/\b(LANGUAGE_DIALECTS|SUPPORTED_LANGUAGE_IDS|ERROR_LINE_EXTRACTORS|IMPORT_MODULE_NAME_EXTRACTORS|LIB_LANGUAGE_BINDINGS|LIB_FUNCTION_SCANNERS)\b/);
      expect(
        src,
        `${relPath} must not contain hardcoded 'lua', 'python', or 'js' map keys`,
      ).not.toMatch(/^\s*(?:lua|python|js)\s*:/m);
    }

    // 9. Architecture purity guardrail: zero isBuiltin privileges, zero hardcoded pack/board IDs,
    //    zero legacy protocol aliases (emit_device/get_input), and zero single-language names in shared scheduler
    const nonTestSrcFiles = collectSourceFiles(path.join(repoRoot, 'src')).filter(
      (f) => !f.replace(/\\/g, '/').includes('/__tests__/'),
    );
    const runtimeCodeFiles = nonTestSrcFiles.filter(
      (f) => !f.replace(/\\/g, '/').endsWith('/types/project.ts'),
    );
    for (const filePath of runtimeCodeFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath} must not introduce privileged isBuiltin / listBySource / hardcoded default pack or board ID constants, legacy poly_log, or stdout log-prefix sniffing`,
      ).not.toMatch(
        /\b(isBuiltin|listBySource|RT_PACK|LOGGER_PACK|VIRTUAL_BOARD_PACK|CLOCK_TIMER_PACK|CAP_RT|CAP_RT_LIFECYCLE|CAP_RT_TIMERS|CAP_RT_TICK|CAP_LOGGER|CAP_VIRTUAL_BOARD|poly_log|parseStdoutLine|LEVEL_PREFIX_RE)\b|['"]generic-script['"]/,
      );
      expect(
        src,
        `${filePath} must not reintroduce legacy worker protocol aliases emit_device / get_input`,
      ).not.toMatch(/\b(emit_device|get_input)\b/);
    }
    const schedulerSrc = fs.readFileSync(
      path.join(repoRoot, 'src/workers/runtimeScheduler.ts'),
      'utf8',
    );
    expect(
      schedulerSrc,
      'src/workers/runtimeScheduler.ts must use language-agnostic async turn naming (no Python-specific names)',
    ).not.toMatch(/\b(waitPython|resumePython|pyTurn|pySlice|resolvePySlice)\b/);

    // 10. Standard project & extension-pack directory guardrails (zero nested JSON, zero inline script strings):
    //     - Zero flat `src/demos/*.polyblock.json`, `src/packs/*.polyext.json`, `src/demos/*/extensions/*.polyext.json`, or `src/templates/sample-extension.polyext.json`
    //     - Every `src/demos/<id>/project.polyblock.json` has ZERO inline `localExtensions`/`bundledExtensions`/`localTargetProfile`
    //     - Every extension pack directory (`src/packs/<id>/`, `src/demos/<id>/extensions/<packId>/`, `src/templates/sample-extension/`) has
    //       a pure `pack.polyext.json` with `files` references (ZERO inline `sources`), every referenced script exists on disk, and hydrates cleanly
    //     - Zero `bundledExtensions` references anywhere in runtime code
    const assertPackDirPure = (packDir: string, label: string) => {
      const manifestPath = path.join(packDir, 'pack.polyext.json');
      expect(fs.existsSync(manifestPath), `${label}: missing pack.polyext.json`).toBe(true);
      const rawExt = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as Record<string, unknown>;
      for (const key of Object.keys(rawExt)) {
        expect(
          allowedPackKeys.has(key),
          `unexpected pack key "${key}" in ${label}/pack.polyext.json`,
        ).toBe(true);
      }
      const checkModuleDisk = (modObj: unknown, field: string) => {
        if (!modObj || typeof modObj !== 'object' || Array.isArray(modObj)) return;
        const m = modObj as Record<string, unknown>;
        expect('sources' in m, `${label}/pack.polyext.json ${field} must NOT inline sources`).toBe(
          false,
        );
        for (const k of Object.keys(m)) {
          expect(allowedModuleKeys.has(k), `unexpected ${field} key "${k}" in ${label}`).toBe(
            true,
          );
        }
        const filesMap = (m.files ?? {}) as Record<string, string>;
        for (const [langKey, relFile] of Object.entries(filesMap)) {
          const absFile = path.join(packDir, relFile);
          expect(
            fs.existsSync(absFile),
            `${label}: ${field}.files.${langKey} target "${relFile}" must exist on disk`,
          ).toBe(true);
        }
      };
      if (rawExt.sandboxMock !== undefined) {
        checkModuleDisk(rawExt.sandboxMock, 'sandboxMock');
      }
      if (Array.isArray(rawExt.libs)) {
        rawExt.libs.forEach((lib, i) => checkModuleDisk(lib, `libs[${i}]`));
      }
      const hydrated = hydratePackFromManifestAndFiles(rawExt, (relPath) => {
        const abs = path.join(packDir, relPath);
        return fs.existsSync(abs) ? fs.readFileSync(abs, 'utf8') : undefined;
      });
      expect('builtin' in hydrated).toBe(false);
    };

    const packsDir = path.join(repoRoot, 'src/packs');
    for (const entry of fs.readdirSync(packsDir, { withFileTypes: true })) {
      if (entry.isFile()) {
        expect(
          entry.name,
          `src/packs/${entry.name} must not be a flat .polyext.json (use src/packs/<id>/pack.polyext.json)`,
        ).not.toMatch(/\.polyext\.json$/i);
      } else if (entry.isDirectory()) {
        assertPackDirPure(path.join(packsDir, entry.name), `src/packs/${entry.name}`);
      }
    }
    expect(
      fs.existsSync(path.join(repoRoot, 'src/templates/sample-extension.polyext.json')),
      'src/templates/sample-extension must be a directory, not a flat .polyext.json',
    ).toBe(false);
    assertPackDirPure(
      path.join(repoRoot, 'src/templates/sample-extension'),
      'src/templates/sample-extension',
    );

    const demosDir = path.join(repoRoot, 'src/demos');
    for (const entry of fs.readdirSync(demosDir, { withFileTypes: true })) {
      if (entry.isFile()) {
        expect(
          entry.name,
          `src/demos/${entry.name} must not be a flat .polyblock.json (use src/demos/<id>/project.polyblock.json)`,
        ).not.toMatch(/\.polyblock\.json$/i);
      } else if (entry.isDirectory()) {
        const demoSubDir = path.join(demosDir, entry.name);
        const subEntries = fs.readdirSync(demoSubDir, { withFileTypes: true });
        expect(
          subEntries.some((s) => s.isFile() && s.name === 'project.polyblock.json'),
          `${demoSubDir}/project.polyblock.json must exist`,
        ).toBe(true);
        const projPath = path.join(demoSubDir, 'project.polyblock.json');
        const projJson = JSON.parse(fs.readFileSync(projPath, 'utf8')) as Record<string, unknown>;
        expect('localExtensions' in projJson, `${projPath} must not inline localExtensions`).toBe(false);
        expect('bundledExtensions' in projJson, `${projPath} must not inline bundledExtensions`).toBe(false);
        expect('localTargetProfile' in projJson, `${projPath} must not inline localTargetProfile`).toBe(false);

        if (subEntries.some((s) => s.isDirectory() && s.name === 'extensions')) {
          const demoExtDir = path.join(demoSubDir, 'extensions');
          for (const extEntry of fs.readdirSync(demoExtDir, { withFileTypes: true })) {
            if (extEntry.isFile()) {
              expect(
                extEntry.name,
                `src/demos/${entry.name}/extensions/${extEntry.name} must not be a flat .polyext.json (use extensions/<id>/pack.polyext.json)`,
              ).not.toMatch(/\.polyext\.json$/i);
            } else if (extEntry.isDirectory()) {
              assertPackDirPure(
                path.join(demoExtDir, extEntry.name),
                `src/demos/${entry.name}/extensions/${extEntry.name}`,
              );
            }
          }
        }
      }
    }
    for (const filePath of nonTestSrcFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath} must not reintroduce legacy bundledExtensions inline snapshots`,
      ).not.toMatch(/\bbundledExtensions\b/);
    }

    // 11. Unified LanguagePlugin guardrail:
    //     - RunnerManager must NOT import concrete language runner files directly (syncs from backendRegistry)
    //     - scopeAnalysis.ts must NOT hardcode language keyword or hat-param tables
    //     - CodeInspector.tsx must NOT sniff target language syntax for breakpoints
    const runnerManagerSrc = fs.readFileSync(
      path.join(repoRoot, 'src/core/runners/manager.ts'),
      'utf8',
    );
    expect(
      runnerManagerSrc,
      'RunnerManager must sync runners from LanguagePlugins via backendRegistry instead of importing concrete language runners',
    ).not.toMatch(/wasmoonRunner|micropythonRunner|jsWorkerRunner/);

    const scopeAnalysisSrc = fs.readFileSync(
      path.join(repoRoot, 'src/core/backends/scopeAnalysis.ts'),
      'utf8',
    );
    expect(
      scopeAnalysisSrc,
      'scopeAnalysis.ts must derive reserved keywords dynamically from backendRegistry',
    ).not.toMatch(/\bRESERVED_IDENTS\b/);

    const codeInspectorSrc = fs.readFileSync(
      path.join(repoRoot, 'src/components/CodeInspector.tsx'),
      'utf8',
    );
    expect(
      codeInspectorSrc,
      'CodeInspector.tsx must use structural generated.breakpointableLines instead of syntax sniffing',
    ).not.toMatch(/function on_|def on_|elif id ==/);

    // 12. Strict physical detachment of concrete language plugins from `src/core/` & `src/workers/`:
    //     - `src/core/` (excluding `__tests__`) must contain ZERO concrete language files and ZERO imports from `src/plugins/`
    //     - `src/workers/` must contain ONLY shared Layer 0.5 host infrastructure (zero concrete language workers)
    const coreNonTestFiles = nonTestSrcFiles.filter((fp) =>
      fp.replace(/\\/g, '/').includes('/src/core/'),
    );
    for (const filePath of coreNonTestFiles) {
      const base = filePath.split(/[\\/]/).pop() ?? '';
      expect(
        base,
        `${filePath}: concrete language implementations belong under src/plugins/languages/, not src/core/`,
      ).not.toMatch(/^(lua|python|js)(Backend|Runner|Plugin)/i);
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath}: src/core/ must never depend on src/plugins/ (plugins register inward into core)`,
      ).not.toMatch(/from\s+['"][^'"]*plugins\//);
      expect(
        src,
        `${filePath}: src/core/ persistence must use pure IndexedDB (zero legacy localStorage)`,
      ).not.toMatch(/\blocalStorage\b/);
    }

    const workerFiles = nonTestSrcFiles.filter((fp) =>
      fp.replace(/\\/g, '/').includes('/src/workers/'),
    );
    for (const filePath of workerFiles) {
      const base = filePath.split(/[\\/]/).pop() ?? '';
      expect(
        base,
        `${filePath}: language-specific workers belong under src/plugins/languages/<lang>/, not src/workers/`,
      ).not.toMatch(/^(lua|python|js)(\.worker|Sandbox)/i);
    }

    // 13. Zero render-time or UI/hook writes to legacy global ambient workspaceContextBridge setters,
    //     module-level ContextMenu singletons, or instance-level MetricsManager monkey-patches:
    //     all live canvas contexts, UI callbacks & plugins must bind per-workspace via WeakMap / official plugins.
    const uiAndHookFiles = [
      ...collectSourceFiles(path.join(repoRoot, 'src/components')),
      ...collectSourceFiles(path.join(repoRoot, 'src/hooks')),
    ];
    for (const filePath of uiAndHookFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath}: UI/hooks must bind per-workspace WeakMap context instead of writing global ambient bridge setters`,
      ).not.toMatch(
        /\b(?:setActiveChannelPoolConfigs?|setActiveProjectCapabilities|setActiveHandleSharedVariables|setActiveHandleSharedFunctions|setActiveHandleScripts|setActiveScriptVarInitials|setActiveModuleConflicts|withCompileContext|registerChannelAliasPromptHandler|currentToggleBpHandler|currentEditAliasHandler|currentToggleSharedFnHandler|currentReadOnlyLocked)\b/,
      );
      expect(
        src,
        `${filePath}: inject official plugins.metricsManager instead of monkey-patching metricsMgr.getFlyoutMetrics`,
      ).not.toMatch(/metricsMgr\.getFlyoutMetrics\s*=/);
    }

    // 14. Re-entrant per-workspace codegenContext & dedicated Blockly Generator subclasses:
    //     zero `origInit` monkey-patches, zero regex scraping of `defs.variables`, and zero global `codegenContext` singleton.
    const codegenCtxSrc = fs.readFileSync(
      path.join(repoRoot, 'src/core/backends/codegenContext.ts'),
      'utf8',
    );
    expect(
      codegenCtxSrc,
      'codegenContext.ts must isolate CodegenPassContext per workspace via WeakMap (no global singleton)',
    ).not.toMatch(/\bexport\s+const\s+codegenContext\b/);
    const pluginLangFiles = collectSourceFiles(
      path.join(repoRoot, 'src/plugins/languages'),
    );
    for (const filePath of pluginLangFiles) {
      const src = fs.readFileSync(filePath, 'utf8');
      expect(
        src,
        `${filePath}: subclass Blockly generators cleanly instead of monkey-patching origInit`,
      ).not.toMatch(/\borigInit\b/);
      expect(
        src,
        `${filePath}: store per-root local declarations inside re-entrant CodegenPassContext instead of module-level Maps`,
      ).not.toMatch(/\b(?:lua|js)DeclaredLocalsByRoot\b/);
    }
  });

  it('performs incremental libs[] rescan preserving custom Chinese wording, adding new languages/functions, flagging removals safely, and supports Pack Studio create/clone helpers', () => {
    // 1. Initial single-language Lua library pack
    const initialLua = scanScriptLibraryFile(
      'crc16.lua',
      `local M = {}
function M.calc(data)
  return #data
end
function M.legacy_sum(a)
  return a
end
return M
`,
    );
    let pack = buildExtensionPackFromScriptLibs({
      packId: 'crc-demo',
      packName: 'CRC 算法库',
      iconLabel: 'CRC',
      color: '#10b981',
      toolboxOrder: 140,
      files: [initialLua],
      functions: initialLua.scannedFunctions,
    });

    // User manually customizes block Chinese label & tooltip
    const origCalcType = pack.sections[0].blocks[0].type;
    pack.sections[0].blocks[0].message0 = '计算校验和 data %1';
    pack.sections[0].blocks[0].tooltip = '自定义中文校验提示';

    // 2. Attach Python + JS implementations (same signature -> language backfill ONLY, 100% preserves custom wording)
    const pyFile = scanScriptLibraryFile(
      'crc16.py',
      `def calc(data):
    return len(data)
def legacy_sum(a):
    return a
`,
    );
    const jsFile = scanScriptLibraryFile(
      'crc16.js',
      `exports.calc = function(data) { return data.length; };
exports.legacy_sum = function(a) { return a; };
`,
    );
    const mergedLangs = mergeAttachedScriptFilesToPack(pack, [
      { moduleName: pyFile.moduleName, language: pyFile.language, source: pyFile.source, role: 'entry' },
      { moduleName: jsFile.moduleName, language: jsFile.language, source: jsFile.source, role: 'entry' },
    ]).nextPack;

    const langPlan = computePackLibRescanPlan(mergedLangs);
    expect(langPlan.hasChanges).toBe(true);
    expect(langPlan.added).toHaveLength(0);
    expect(langPlan.removed).toHaveLength(0);
    expect(langPlan.changed).toHaveLength(2);
    expect(langPlan.changed[0].paramsChanged).toBe(false);
    expect(langPlan.changed[0].addedLanguages).toEqual(['python', 'js']);

    pack = applyPackLibRescanPlan(mergedLangs, langPlan);
    expect(pack.sections[0].blocks[0].message0).toBe('计算校验和 data %1');
    expect(pack.sections[0].blocks[0].tooltip).toBe('自定义中文校验提示');
    expect(pack.sections[0].blocks[0].code?.python?.template).toBe('crc16.calc({{ARG1}})');
    expect(pack.sections[0].blocks[0].code?.js?.template).toBe('crc16.calc({{ARG1}})');
    expect(pack.imports?.python).toContain('import crc16');
    expect(pack.imports?.js).toContain('const crc16 = require("crc16");');

    // 3. Signature change (`calc` gains `init_val`) + new function (`verify`) + removed function (`legacy_sum`)
    const updatedLua = scanScriptLibraryFile(
      'crc16.lua',
      `local M = {}
function M.calc(data, init_val)
  return #data + init_val
end
function M.verify(data, expected)
  return #data == expected
end
return M
`,
    );
    const updatedPy = scanScriptLibraryFile(
      'crc16.py',
      `def calc(data, init_val):
    return len(data) + init_val
def verify(data, expected):
    return len(data) == expected
`,
    );
    const updatedJs = scanScriptLibraryFile(
      'crc16.js',
      `exports.calc = function(data, init_val) { return data.length + init_val; };
exports.verify = function(data, expected) { return data.length === expected; };
`,
    );
    const afterUpdate = mergeAttachedScriptFilesToPack(pack, [
      { moduleName: 'crc16', language: 'lua', source: updatedLua.source, role: 'entry' },
      { moduleName: 'crc16', language: 'python', source: updatedPy.source, role: 'entry' },
      { moduleName: 'crc16', language: 'js', source: updatedJs.source, role: 'entry' },
    ]).nextPack;

    const sigPlan = computePackLibRescanPlan(afterUpdate);
    expect(sigPlan.added.map((a) => a.id)).toEqual(['crc16.verify']);
    expect(sigPlan.added[0].selected).toBe(true);
    expect(sigPlan.changed.map((c) => c.id)).toEqual(['crc16.calc']);
    expect(sigPlan.changed[0].paramsChanged).toBe(true);
    expect(sigPlan.changed[0].prevParamCount).toBe(1);
    expect(sigPlan.changed[0].nextParams).toEqual(['data', 'init_val']);
    expect(sigPlan.changed[0].currentLabel).toBe('计算校验和');
    expect(sigPlan.removed.map((r) => r.id)).toEqual(['crc16.legacy_sum']);
    expect(sigPlan.removed[0].selected).toBe(false); // safe default: never auto-delete blocks

    const synced = applyPackLibRescanPlan(afterUpdate, sigPlan);
    // Original calc block keeps its exact type, custom Chinese prefix, and custom tooltip while upgrading params to 2
    const calcBlk = synced.sections[0].blocks.find((b) => b.type === origCalcType)!;
    expect(calcBlk.message0).toBe('计算校验和 data %1 init_val %2');
    expect(calcBlk.tooltip).toBe('自定义中文校验提示');
    expect(calcBlk.code?.lua?.template).toBe('crc16.calc({{ARG1}}, {{ARG2}})');
    // Unselected removed block stays intact; newly added verify block is appended
    expect(synced.sections[0].blocks.some((b) => b.type.endsWith('_legacy_sum'))).toBe(true);
    expect(synced.sections[0].blocks.some((b) => b.type.endsWith('_verify'))).toBe(true);

    // 4. Pack Studio helpers: createBlankPackDraft + clonePackForStudio (global clone vs project override) + preview
    const existingIds = new Set(extensionRegistry.listAll().map((p) => p.id));
    const blank = validateExtensionPack(createBlankPackDraft(existingIds));
    expect(extensionRegistry.isSeedPackId(blank.id)).toBe(false);
    expect(renderBlockPreviewCode(blank.sections[0].blocks[0], 'lua')).toContain('.action(1)');

    const loggerSeed = extensionRegistry.get('logger')!;
    const globalClone = validateExtensionPack(
      clonePackForStudio(loggerSeed, existingIds, false),
    );
    expect(globalClone.id).toBe('logger-custom');
    expect(extensionRegistry.isSeedPackId(globalClone.id)).toBe(false);
    expect(globalClone.sections[0].blocks[0].type).not.toBe(
      loggerSeed.sections[0].blocks[0].type,
    );

    const projectOverrideClone = validateExtensionPack(
      clonePackForStudio(loggerSeed, existingIds, true),
    );
    expect(projectOverrideClone.id).toBe('logger');
    expect(projectOverrideClone.sections[0].blocks[0].type).toBe(
      loggerSeed.sections[0].blocks[0].type,
    );

    // 5. Smart ID rename sync: create mode auto-updates untouched placeholder imports & starter block, preserves manual edits; clone mode never mutates imports
    const renamedCreate = renamePackIdWithSmartSync(blank, 'sensor-demo', true);
    expect(renamedCreate.id).toBe('sensor-demo');
    expect(renamedCreate.imports?.lua).toEqual(['local sensor_demo = require("sensor_demo")']);
    expect(renamedCreate.imports?.python).toEqual(['import sensor_demo']);
    expect(renamedCreate.imports?.js).toEqual(['const sensor_demo = require("sensor_demo");']);
    expect(renamedCreate.sections[0].blocks[0].type).toBe('ext_sensor_demo_action');
    expect(renamedCreate.sections[0].blocks[0].code?.lua?.template).toBe(
      'sensor_demo.action({{VALUE}})',
    );

    // User manually customizes Python import -> subsequent ID rename must NOT overwrite Python while still syncing untouched Lua/JS
    const withCustomPyImport = {
      ...renamedCreate,
      imports: { ...renamedCreate.imports, python: ['import custom_hw'] },
    };
    const renamedAgain = renamePackIdWithSmartSync(withCustomPyImport, 'imu-driver', true);
    expect(renamedAgain.imports?.lua).toEqual(['local imu_driver = require("imu_driver")']);
    expect(renamedAgain.imports?.python).toEqual(['import custom_hw']);
    expect(renamedAgain.imports?.js).toEqual(['const imu_driver = require("imu_driver");']);

    // Clone mode (`syncDefaultPlaceholders = false`) preserves original firmware module imports untouched
    const renamedClone = renamePackIdWithSmartSync(globalClone, 'my-brand-logger', false);
    expect(renamedClone.id).toBe('my-brand-logger');
    expect(renamedClone.imports?.lua).toEqual(['local logger = require("logger")']);
    expect(resolvePreferredModuleName(renamedClone)).toBe('logger');
    expect(buildDefaultImportsForModule('my_mod').python).toEqual(['import my_mod']);
  });

  it('validates Pack Studio v2 full matrix: keystroke-safe IDs, all 8 simWidgets + key propagation, hat/channel-pool editors, 3-language codegen, and .polyext.zip round-trip', async () => {
    const existingIds = new Set(extensionRegistry.listAll().map((p) => p.id));

    // 1. Keystroke-by-keystroke Pack ID clear & retype with hyphen preserves smart sync without eating '-'
    let draft = createBlankPackDraft(existingIds);
    let trackedMod = resolvePreferredModuleName(draft);
    const keystrokes = ['', 's', 'sm', 'sma', 'smar', 'smart', 'smart-', 'smart-p', 'smart-panel'];
    for (const ks of keystrokes) {
      const res = renamePackIdWithSmartSyncResult(draft, ks, true, trackedMod);
      draft = res.pack;
      trackedMod = res.nextPlaceholderMod;
      expect(draft.id).toBe(ks);
    }
    expect(draft.id).toBe('smart-panel');
    expect(draft.imports?.lua).toEqual(['local smart_panel = require("smart_panel")']);
    expect(draft.imports?.python).toEqual(['import smart_panel']);
    expect(draft.imports?.js).toEqual(['const smart_panel = require("smart_panel");']);
    expect(draft.sections[0].blocks[0].type).toBe('ext_smart_panel_action');

    // Empty ID must fail validator cleanly
    expect(() => validateExtensionPack({ ...draft, id: '' })).toThrow(/扩展包 id 必填/);

    // 2. All 8 simWidget kinds + duplicate key rejection + conversion + key rename propagation ($state + simWidgetKeys) + deletion pruning
    const allKinds = [
      'led',
      'tricolor',
      'rgb',
      'bar',
      'screen',
      'slider',
      'toggle',
      'button',
    ] as const;
    const widgets: SimWidgetSpec[] = [];
    const usedKeys = new Set<string>();
    for (const kind of allKinds) {
      const w = createDefaultSimWidget(kind, usedKeys);
      usedKeys.add(w.key);
      widgets.push(w);
    }
    expect(widgets).toHaveLength(8);
    expect(validateExtensionPack({ ...draft, simWidgets: widgets }).simWidgets).toHaveLength(8);

    // Duplicate simWidget key must be rejected by validator
    expect(() =>
      validateExtensionPack({
        ...draft,
        simWidgets: [widgets[0], { ...widgets[1], key: widgets[0].key }],
      }),
    ).toThrow(/重复的控件 key/);

    // Convert button <-> toggle preserves emitEvent cleanly
    const btnWidget = {
      ...createDefaultSimWidget('button', new Set()),
      key: 'btnA',
      label: '面板按键 A',
      emitEvent: {
        eventName: 'on_panel_btn',
        args: ['A', '$value', '$state:temp'] as Array<string | number | boolean>,
        trigger: 'change' as const,
      },
    };
    const convertedToggle = convertSimWidgetKind(btnWidget, 'toggle');
    expect(convertedToggle.kind).toBe('toggle');
    expect(convertedToggle.emitEvent?.eventName).toBe('on_panel_btn');
    const convertedLed = convertSimWidgetKind(btnWidget, 'led');
    expect(convertedLed.emitEvent).toBeUndefined();

    // Propagate widget key rename across BOTH block.simWidgetKeys AND sibling emitEvent $state:<key>
    const ledWidget = { ...createDefaultSimWidget('led', new Set()), key: 'led', label: '面板灯' };
    const tempWidget = { ...createDefaultSimWidget('slider', new Set()), key: 'temp', label: '温度', min: 0, max: 100, default: 25 };
    let hwPack: PolyExtensionPack = {
      ...draft,
      name: '智能外设面板',
      simWidgets: [ledWidget, tempWidget, btnWidget],
      sections: [
        {
          ...draft.sections[0],
          label: '面板',
          handleConfigs: [{ ...createDefaultChannelPool('PWM'), prefix: 'PWM', min: 1, max: 8, defaultCount: 4 }],
          blocks: [
            {
              ...draft.sections[0].blocks[0],
              type: 'ext_smart_panel_led',
              message0: '设置面板灯 %1',
              args0: [{ type: 'field_dropdown', name: 'STATE', options: [['点亮', 'true'], ['熄灭', 'false']] }],
              fields: { STATE: 'true' },
              shadows: undefined,
              simWidgetKeys: ['led'],
              code: {
                lua: { template: 'smart_panel.set_led({{STATE:bool}})' },
                python: { template: 'smart_panel.set_led({{STATE:bool}})' },
                js: { template: 'smart_panel.set_led({{STATE:bool}});' },
              },
            },
            {
              type: 'ext_smart_panel_pwm',
              kind: 'statement' as const,
              message0: '设置 PWM %1 占空比 %2',
              args0: [
                { type: 'field_channel_id', name: 'CH' },
                { type: 'input_value', name: 'DUTY' },
              ],
              fields: { CH: '0' },
              shadows: { DUTY: { type: 'math_number' as const, value: 50 } },
              code: {
                lua: { template: 'smart_panel.set_pwm({{CH:int}}, {{DUTY}}){{CH:channel_comment}}' },
                python: { template: 'smart_panel.set_pwm({{CH:int}}, {{DUTY}}){{CH:channel_comment}}' },
                js: { template: 'smart_panel.set_pwm({{CH:int}}, {{DUTY}});{{CH:channel_comment}}' },
              },
            },
            {
              type: 'ext_smart_panel_temp',
              kind: 'value' as const,
              outputType: 'Number',
              message0: '读取面板温度',
              simWidgetKeys: ['temp'],
              code: {
                lua: { template: 'smart_panel.read_temp()' },
                python: { template: 'smart_panel.read_temp()' },
                js: { template: 'smart_panel.read_temp()' },
              },
            },
          ],
        },
      ],
    };

    // Rename `temp` -> "" (select-all Backspace clear) -> char-by-char `amb_temp` updates BOTH block.simWidgetKeys and btnA emitEvent `$state:temp`
    let renamedWidgetPack = hwPack;
    let trackedWidgetKey = 'temp';
    for (const ks of ['', 'a', 'am', 'amb', 'amb_', 'amb_temp']) {
      renamedWidgetPack = renameSimWidgetKeyInPack(
        renamedWidgetPack,
        1,
        ks,
        trackedWidgetKey,
      );
      if (ks) trackedWidgetKey = ks;
    }
    expect(renamedWidgetPack.simWidgets?.[1].key).toBe('amb_temp');
    expect(renamedWidgetPack.sections[0].blocks[2].simWidgetKeys).toEqual(['amb_temp']);
    expect(renamedWidgetPack.simWidgets?.[2].emitEvent?.args).toEqual(['A', '$value', '$state:amb_temp']);

    // Deleting a widget prunes stale simWidgetKeys cleanly (leaving undefined instead of empty array)
    const afterRemoveLed = removeSimWidgetInPack(renamedWidgetPack, 0);
    expect(afterRemoveLed.sections[0].blocks[0].simWidgetKeys).toBeUndefined();
    expect(afterRemoveLed.simWidgets?.map((w) => w.key)).toEqual(['amb_temp', 'btnA']);

    // 3. Hat creation, kind conversion (statement <-> hat <-> value), arg rename across ALL 5 hat templates, and real channel-pool preview
    const stmtBlk = createNewBlockInSection(hwPack, 'statement', 0);
    const asHat = convertBlockKind(hwPack, stmtBlk, 'hat');
    expect(asHat.kind).toBe('hat');
    expect(asHat.code).toBeUndefined();
    expect(asHat.hat?.eventName).toBe('on_panel_btn');
    const asVal = convertBlockKind(hwPack, asHat, 'value');
    expect(asVal.kind).toBe('value');
    expect(asVal.hat).toBeUndefined();
    expect(asVal.code?.lua?.template).toBeTruthy();

    // Build real dispatch hat block and rename its arg via clear -> retype
    let hatBlk = createNewBlockInSection(hwPack, 'hat', 0);
    hatBlk = {
      ...hatBlk,
      type: 'ext_smart_panel_on_btn',
      message0: '当面板按键 %1 按下时',
      args0: [{ type: 'field_dropdown', name: 'KEY', options: [['按键 A', 'A'], ['按键 B', 'B']] }],
      fields: { KEY: 'A' },
      simWidgetKeys: ['btnA'],
      hat: {
        eventName: 'on_panel_btn',
        params: ['key', 'pressed'],
        mode: 'dispatch',
        condition: {},
        branchComment: { lua: ' -- {{KEY}}', python: ' # {{KEY}}', js: ' // {{KEY}}' },
        duplicateKeyTemplate: '{{KEY}}',
        scopeLabelTemplate: 'on_panel_btn · {{KEY}}',
        scopeShortTemplate: '键{{KEY}}',
        scopeCategory: 'event',
        keepsAlive: true,
      },
    };
    hatBlk.hat!.condition = buildDefaultHatConditions(hatBlk);
    expect(hatBlk.hat!.condition!.lua).toBe('key == {{KEY:json}}');
    expect(hatBlk.hat!.condition!.js).toBe('key === {{KEY:json}}');

    // Clear KEY -> "" then type BTN with trackedOldName="KEY" -> all 5 hat template fields sync
    const clearedArgHat = renameBlockArgWithSync(hatBlk, 0, '', 'KEY');
    expect(clearedArgHat.args0?.[0].name).toBe('');
    expect(() =>
      validateExtensionPack({
        ...hwPack,
        sections: [{ ...hwPack.sections[0], blocks: [clearedArgHat] }],
      }),
    ).toThrow(/缺少合法参数名/);
    hatBlk = renameBlockArgWithSync(clearedArgHat, 0, 'BTN', 'KEY');
    expect(hatBlk.args0?.[0].name).toBe('BTN');
    expect(hatBlk.fields?.BTN).toBe('A');
    expect(hatBlk.hat?.condition?.lua).toBe('key == {{BTN:json}}');
    expect(hatBlk.hat?.condition?.js).toBe('key === {{BTN:json}}');
    expect(hatBlk.hat?.branchComment?.python).toBe(' # {{BTN}}');
    expect(hatBlk.hat?.duplicateKeyTemplate).toBe('{{BTN}}');
    expect(hatBlk.hat?.scopeLabelTemplate).toBe('on_panel_btn · {{BTN}}');
    expect(hatBlk.hat?.scopeShortTemplate).toBe('键{{BTN}}');

    // Invalid hat.params & extractBranchFnPrefix rejected cleanly by validator
    expect(() =>
      validateExtensionPack({
        ...hwPack,
        sections: [
          {
            ...hwPack.sections[0],
            blocks: [{ ...hatBlk, hat: { ...hatBlk.hat!, params: ['123bad'] } }],
          },
        ],
      }),
    ).toThrow(/hat\.params 包含非法参数名/);
    expect(() =>
      validateExtensionPack({
        ...hwPack,
        sections: [
          {
            ...hwPack.sections[0],
            blocks: [{ ...hatBlk, hat: { ...hatBlk.hat!, extractBranchFnPrefix: '9bad' } }],
          },
        ],
      }),
    ).toThrow(/extractBranchFnPrefix/);

    // Channel-pool prefix (`PWM`) reflects in BOTH block chip preview and code preview
    hwPack = {
      ...hwPack,
      sections: [{ ...hwPack.sections[0], blocks: [...hwPack.sections[0].blocks, hatBlk] }],
    };
    const resolvedSec = resolvePackSections(hwPack)[0];
    const pwmPreviewSegs = parseExtensionBlockMessage(hwPack.sections[0].blocks[1], resolvedSec);
    expect(pwmPreviewSegs.some((s) => s.kind === 'arg' && s.label === 'PWM0')).toBe(true);
    expect(renderBlockPreviewCode(hatBlk, 'lua', resolvedSec)).toContain('function on_panel_btn(key, pressed)');
    expect(renderBlockPreviewCode(hatBlk, 'python', resolvedSec)).toContain('def on_panel_btn(key, pressed):');
    expect(renderBlockPreviewCode(hatBlk, 'js', resolvedSec)).toContain('function on_panel_btn(key, pressed)');

    // 4. One-click sandboxMock scaffold generation produces runnable Lua / Python / JS mocks & switches to .polyext.zip
    expect(packHasExternalScripts(hwPack)).toBe(false);
    const mockScaffold = buildSandboxMockScaffoldForPack(hwPack);
    expect(mockScaffold.moduleName).toBe('smart_panel');
    expect(mockScaffold.sources.lua).toContain('__poly_sim_set("led"');
    expect(mockScaffold.sources.lua).toContain('__poly_sim_get("temp")');
    expect(mockScaffold.sources.python).toContain('_poly.sim_set("led"');
    expect(mockScaffold.sources.js).toContain('_poly.sim_set("led"');
    hwPack = validateExtensionPack({ ...hwPack, sandboxMock: mockScaffold });
    expect(packHasExternalScripts(hwPack)).toBe(true);

    // 5. Full end-to-end: register -> enable -> real Blockly workspace -> 3-language codegen (0 diagnostics) -> .polyext.zip round-trip
    extensionRegistry.importPack(hwPack);
    try {
      const simPacks = extensionRegistry.getActiveSimPacks(['smart-panel']);
      expect(simPacks.map((p) => p.id)).toEqual(['smart-panel']);
      expect(simPacks[0].simWidgets?.map((w) => w.key)).toEqual(['led', 'temp', 'btnA']);

      const catSpecs = extensionRegistry.toCategorySpecs(['smart-panel']);
      const panelCat = catSpecs.find((c) => c.id === 'ext_smart-panel');
      expect(panelCat).toBeDefined();
      expect(panelCat?.flyoutButton?.text).toContain('PWM');
      expect(panelCat?.flyoutButton?.callbackKey).toBe(
        OPEN_HANDLE_CHANNEL_CONFIG_CALLBACK,
      );

      setActiveProjectCapabilities(['smart-panel']);
      setActiveChannelPoolConfigs({ 'smart-panel': { count: 4, aliases: { '0': '主电机' } } });

      const ws = new Blockly.Workspace();
      Blockly.serialization.workspaces.load(
        {
          blocks: {
            languageVersion: 0,
            blocks: [
              {
                type: 'poly_on_start',
                id: 'st1',
                inputs: {
                  BODY: {
                    block: {
                      type: 'ext_smart_panel_pwm',
                      id: 'pwm1',
                      fields: { CH: '0' },
                      inputs: {
                        DUTY: { block: { type: 'math_number', id: 'n1', fields: { NUM: 75 } } },
                      },
                      next: {
                        block: {
                          type: 'poly_print',
                          id: 'pr1',
                          inputs: {
                            VALUE: { block: { type: 'ext_smart_panel_temp', id: 'tmp1' } },
                          },
                        },
                      },
                    },
                  },
                },
              },
              {
                type: 'ext_smart_panel_on_btn',
                id: 'hat1',
                fields: { BTN: 'A' },
                inputs: {
                  BODY: {
                    block: {
                      type: 'ext_smart_panel_led',
                      id: 'led1',
                      fields: { STATE: 'true' },
                    },
                  },
                },
              },
            ],
          },
        },
        ws,
      );

      for (const lang of ['lua', 'python', 'js'] as const) {
        const res = backendRegistry.get(lang).generate(ws);
        expect(res.diagnostics, `${lang} diagnostics`).toEqual([]);
        expect(res.isEventDriven).toBe(true);
        expect(res.code).toContain('smart_panel.set_pwm(0, 75)');
        expect(res.code).toContain('PWM0: 主电机');
        expect(res.code).toContain('smart_panel.read_temp()');
        expect(res.code).toContain('on_panel_btn');
        expect(res.code).toContain('smart_panel.set_led(');
      }
      ws.dispose();

      // Export .polyext.zip & round-trip re-import
      const artifact = buildExtensionPackExportArtifact(hwPack);
      expect(artifact.kind).toBe('zip');
      expect(artifact.fileName).toBe('smart-panel.polyext.zip');
      expect(artifact.entries.map((e) => e.path)).toEqual([
        'pack.polyext.json',
        'mock/smart_panel.js',
        'mock/smart_panel.lua',
        'mock/smart_panel.py',
      ]);
      const reimported = await parseImportedExtensionPackFile(artifact.zipBytes!);
      expect(reimported.simWidgets).toEqual(hwPack.simWidgets);
      expect(reimported.sections[0].handleConfigs).toEqual(hwPack.sections[0].handleConfigs);
      expect(reimported.sections[0].blocks[3].hat).toEqual(hwPack.sections[0].blocks[3].hat);
      expect(reimported.sandboxMock?.sources.lua?.trim()).toBe(
        hwPack.sandboxMock?.sources.lua?.trim(),
      );
      expect(reimported.sandboxMock?.sources.python?.trim()).toBe(
        hwPack.sandboxMock?.sources.python?.trim(),
      );
      expect(reimported.sandboxMock?.sources.js?.trim()).toBe(
        hwPack.sandboxMock?.sources.js?.trim(),
      );
    } finally {
      extensionRegistry.removePack('smart-panel');
      setActiveProjectCapabilities([]);
      setActiveChannelPoolConfigs({});
    }
  });

  it('registers field_channel_id & field_script_name via official Blockly.fieldRegistry, isolates alias handlers via WeakMap, and uses official controls_flow_in_loop_check extension', () => {
    registerPolyBlocks();

    // 1. Declarative extension pack combining `field_channel_id` with standard Blockly fields
    //    (e.g. `field_checkbox`, `field_number`) registers cleanly through `defineBlocksWithJsonArray`
    const comboPack = {
      format: 'polyblock-extension',
      version: 1,
      id: 'field-reg-test',
      name: 'FieldRegistry 测试包',
      iconLabel: 'FR',
      color: '#0ea5e9',
      sections: [
        {
          id: 'io',
          label: 'IO 通道',
          handleConfigs: [
            {
              kind: 'channel-pool',
              configKey: 'field-reg-test.io',
              label: 'IO',
              prefix: 'IO',
              defaultCount: 4,
              min: 1,
              max: 16,
            },
          ],
          blocks: [
            {
              type: 'ext_fr_combo',
              kind: 'statement',
              message0: '设置通道 %1 反相 %2 延时 %3 ms',
              args0: [
                { type: 'field_channel_id', name: 'CH' },
                { type: 'field_checkbox', name: 'INV', checked: true },
                { type: 'field_number', name: 'DLY', value: 25, min: 0, max: 1000 },
              ],
              code: {
                lua: { template: 'io_set({{CH}}, {{INV}}, {{DLY}})' },
                python: { template: 'io_set({{CH}}, {{INV}}, {{DLY}})' },
                js: { template: 'io_set({{CH}}, {{INV}}, {{DLY}});' },
              },
            },
          ],
        },
      ],
    };

    extensionRegistry.importPack(comboPack);
    const wsA = new Blockly.Workspace();
    const wsB = new Blockly.Workspace();
    try {
      const blk = wsA.newBlock('ext_fr_combo');
      const chField = blk.getField('CH');
      expect(chField).toBeInstanceOf(ChannelIdFieldDropdown);
      const typedCh = chField as ChannelIdFieldDropdown;
      expect(typedCh.configKey).toBe('field-reg-test.io');
      expect(typedCh.prefix).toBe('IO');
      expect(typedCh.poolLabel).toBe('IO');
      expect(typedCh.defaultCount).toBe(4);
      expect(typedCh.maxCount).toBe(16);
      expect(blk.getFieldValue('INV')).toBe('TRUE');
      expect(Number(blk.getFieldValue('DLY'))).toBe(25);

      const reqBlk = wsA.newBlock('poly_require_script');
      expect(reqBlk.getField('SCRIPT')).toBeInstanceOf(ScriptNameFieldDropdown);

      // 2. Per-workspace channel alias prompt handler isolation (including Flyout targetWorkspace)
      const callsA: string[] = [];
      const callsB: string[] = [];
      bindWorkspaceChannelAliasPromptHandler(wsA, (req) => callsA.push(`${req.prefix}${req.channelId}`));
      bindWorkspaceChannelAliasPromptHandler(wsB, (req) => callsB.push(`${req.prefix}${req.channelId}`));
      const fakeFlyoutA = { targetWorkspace: wsA } as unknown as Blockly.Workspace;

      triggerChannelAliasPrompt({ configKey: 'field-reg-test.io', channelId: 1, prefix: 'IO', label: 'IO' }, fakeFlyoutA);
      triggerChannelAliasPrompt({ configKey: 'field-reg-test.io', channelId: 3, prefix: 'IO', label: 'IO' }, wsB);
      expect(callsA).toEqual(['IO1']);
      expect(callsB).toEqual(['IO3']);

      // 3. Official `controls_flow_in_loop_check` extension recognizes custom PolyBlock loops
      expect(POLY_LOOP_BLOCK_TYPES.has('poly_repeat_times')).toBe(true);
      expect(POLY_LOOP_BLOCK_TYPES.has('poly_for_range')).toBe(true);
      const loopBlk = wsB.newBlock('poly_repeat_times');
      const flowBlk = wsB.newBlock('controls_flow_statements') as Blockly.Block & {
        getSurroundLoop?: () => Blockly.Block | null;
      };
      expect(flowBlk.suppressPrefixSuffix).toBe(false);
      expect(flowBlk.getSurroundLoop?.()).toBeNull();
      loopBlk.getInput('DO')?.connection?.connect(flowBlk.previousConnection!);
      expect(flowBlk.getSurroundLoop?.()).toBe(loopBlk);

      // 4. Native theme styles (no redundant 23-block init monkey-patches)
      expect(wsB.newBlock('controls_if').getStyleName()).toBe('control_blocks');
      expect(wsB.newBlock('controls_whileUntil').getStyleName()).toBe('loop_blocks');
      expect(wsB.newBlock('controls_flow_statements').getStyleName()).toBe('loop_blocks');
      expect(wsB.newBlock('math_number').getStyleName()).toBe('math_blocks');
    } finally {
      wsA.dispose();
      wsB.dispose();
      extensionRegistry.removePack('field-reg-test');
    }
  });
});
