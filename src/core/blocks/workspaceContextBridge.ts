import type * as Blockly from 'blockly';
import type {
  ChannelPoolConfig,
  ScriptLanguageId,
  VariableInitialValue,
} from '../../types/project';
import type { ModuleConflictItem } from '../extensions/moduleResolver';

export const DEFAULT_CHANNEL_COUNT = 8;
export const MIN_CHANNEL_COUNT = 1;
export const MAX_CHANNEL_COUNT = 64;
export const EDIT_CHANNEL_ALIAS_SENTINEL = '__EDIT_CHANNEL_ALIAS__';

export interface ChannelAliasPromptRequest {
  configKey: string;
  channelId: number;
  prefix: string;
  label: string;
}

export interface DispatchBranchMeta {
  blockType: string;
  eventName: string;
  fnPrefix: string;
  fnName: string;
  dupKey: string;
  params: string[];
  /** True when the branch function accepts the dispatch event's formal parameters (e.g. `on_button(key, pressed)`). */
  passParams?: boolean;
  /** True when this hat declares an explicit `extractBranchFnPrefix` (always routes via branch fns, e.g. `on_timer`). */
  alwaysExtract?: boolean;
  /** Per-language rendered dispatch branch condition keyed by ScriptLanguageId. */
  condition: Partial<Record<ScriptLanguageId, string>>;
  /** Per-language rendered inline branch comment keyed by ScriptLanguageId. */
  comment: Partial<Record<ScriptLanguageId, string>>;
  scriptId: string;
  scriptName: string;
}

export interface DeclaredFunctionMeta {
  name: string;
  params: string[];
  hasReturn: boolean;
  /** True when the function body directly or transitively calls `poly_wait_ms` (`sleep_ms`). */
  usesSleep?: boolean;
  /** Raw procedure names called directly by this procedure body (used for handle-wide async closure). */
  calledProcedures?: string[];
  scriptId: string;
  scriptName: string;
}

export interface ActiveHandleScriptMeta {
  id: string;
  name: string;
  isEntry: boolean;
  /** Top-level global callback event names declared in this script (e.g. 'on_start', 'on_timer'). */
  declaredEvents: string[];
  /** Sibling script names explicitly loaded via `poly_require_script` inside this script. */
  requiredScripts: string[];
  /** True when this script declares any hat whose `hat.keepsAlive` is true (e.g. external IRQ callbacks). */
  hasExternalKeepAliveHat?: boolean;
  /** Extracted dispatch branches (e.g. `on_timer_0`, `on_button_A_press`) routed centrally by the entry script. */
  dispatchBranches?: DispatchBranchMeta[];
  /** Non-parameter workspace variable names actively referenced by enabled blocks in this script. */
  declaredVariables?: string[];
  /** Top-level custom procedures (`procedures_defnoreturn` / `procedures_defreturn`) defined in this script. */
  declaredFunctions?: DeclaredFunctionMeta[];
}

/**
 * Explicit immutable compile & UI context bound per `Blockly.Workspace` instance via `WeakMap`
 * or passed to `ScriptBackendAdapter.generate(workspace, ctx)`.
 * Eliminates cross-canvas contamination and React render-time global side effects.
 */
export interface CompileContext {
  channelPoolConfigs?: Record<string, Partial<ChannelPoolConfig> | undefined>;
  enabledCapabilities?: string[] | null;
  handleScripts?: ActiveHandleScriptMeta[];
  currentScriptId?: string | null;
  sharedVariables?: string[] | null;
  scriptVarInitials?: Record<string, VariableInitialValue> | null;
  sharedFunctions?: string[] | null;
  moduleConflicts?: ModuleConflictItem[];
}

interface ResolvedWorkspaceContext {
  channelPools: Map<string, ChannelPoolConfig>;
  enabledCapabilities: string[] | null;
  handleScripts: ActiveHandleScriptMeta[];
  currentScriptId: string | null;
  sharedVariables: string[] | null;
  scriptVarInitials: Record<string, VariableInitialValue>;
  sharedFunctions: string[] | null;
  moduleConflicts: ModuleConflictItem[];
}

export function normalizeChannelPoolConfig(
  raw?: Partial<ChannelPoolConfig> | null,
  fallbackCount = DEFAULT_CHANNEL_COUNT,
  minCount = MIN_CHANNEL_COUNT,
  maxCount = MAX_CHANNEL_COUNT,
): ChannelPoolConfig {
  const safeMin = Math.max(1, Math.trunc(minCount));
  const safeMax = Math.max(safeMin, Math.min(64, Math.trunc(maxCount)));
  const countNum = Number(raw?.count);
  const count = Number.isFinite(countNum)
    ? Math.max(safeMin, Math.min(safeMax, Math.trunc(countNum)))
    : Math.max(safeMin, Math.min(safeMax, Math.trunc(fallbackCount)));

  const aliases: Record<string, string> = {};
  if (raw?.aliases && typeof raw.aliases === 'object') {
    for (const [k, v] of Object.entries(raw.aliases)) {
      const idx = Number(k);
      if (
        Number.isInteger(idx) &&
        idx >= 0 &&
        idx < safeMax &&
        typeof v === 'string' &&
        v.trim()
      ) {
        aliases[String(idx)] = v.trim().slice(0, 16);
      }
    }
  }

  return { count, aliases };
}

function cloneHandleScripts(
  scripts: ActiveHandleScriptMeta[],
): ActiveHandleScriptMeta[] {
  return scripts.map((s) => ({
    ...s,
    declaredEvents: [...s.declaredEvents],
    requiredScripts: [...s.requiredScripts],
    dispatchBranches: s.dispatchBranches
      ? s.dispatchBranches.map((b) => ({
          ...b,
          params: [...b.params],
          condition: { ...b.condition },
          comment: { ...b.comment },
        }))
      : [],
    declaredVariables: s.declaredVariables ? [...s.declaredVariables] : [],
    declaredFunctions: s.declaredFunctions
      ? s.declaredFunctions.map((f) => ({ ...f, params: [...f.params] }))
      : [],
  }));
}

function createEmptyResolvedContext(): ResolvedWorkspaceContext {
  return {
    channelPools: new Map<string, ChannelPoolConfig>(),
    enabledCapabilities: null,
    handleScripts: [],
    currentScriptId: null,
    sharedVariables: null,
    scriptVarInitials: {},
    sharedFunctions: null,
    moduleConflicts: [],
  };
}

function cloneResolvedContext(
  src: ResolvedWorkspaceContext,
): ResolvedWorkspaceContext {
  const pools = new Map<string, ChannelPoolConfig>();
  for (const [k, v] of src.channelPools.entries()) {
    pools.set(k, { count: v.count, aliases: { ...v.aliases } });
  }
  return {
    channelPools: pools,
    enabledCapabilities: src.enabledCapabilities
      ? [...src.enabledCapabilities]
      : null,
    handleScripts: cloneHandleScripts(src.handleScripts),
    currentScriptId: src.currentScriptId,
    sharedVariables: src.sharedVariables ? [...src.sharedVariables] : null,
    scriptVarInitials: { ...src.scriptVarInitials },
    sharedFunctions: src.sharedFunctions ? [...src.sharedFunctions] : null,
    moduleConflicts: [...src.moduleConflicts],
  };
}

function applyCompileContextInto(
  base: ResolvedWorkspaceContext,
  ctx: CompileContext,
): ResolvedWorkspaceContext {
  const next = cloneResolvedContext(base);
  if (ctx.channelPoolConfigs !== undefined) {
    next.channelPools.clear();
    for (const [key, rawCfg] of Object.entries(ctx.channelPoolConfigs)) {
      next.channelPools.set(key, normalizeChannelPoolConfig(rawCfg));
    }
  }
  if (ctx.enabledCapabilities !== undefined) {
    next.enabledCapabilities = ctx.enabledCapabilities
      ? [...ctx.enabledCapabilities]
      : null;
  }
  if (ctx.handleScripts !== undefined) {
    next.handleScripts = cloneHandleScripts(ctx.handleScripts);
  }
  if (ctx.currentScriptId !== undefined) {
    next.currentScriptId = ctx.currentScriptId;
  }
  if (ctx.sharedVariables !== undefined) {
    next.sharedVariables = ctx.sharedVariables ? [...ctx.sharedVariables] : null;
  }
  if (ctx.scriptVarInitials !== undefined) {
    next.scriptVarInitials = ctx.scriptVarInitials
      ? { ...ctx.scriptVarInitials }
      : {};
  }
  if (ctx.sharedFunctions !== undefined) {
    next.sharedFunctions = ctx.sharedFunctions ? [...ctx.sharedFunctions] : null;
  }
  if (ctx.moduleConflicts !== undefined) {
    next.moduleConflicts = [...ctx.moduleConflicts];
  }
  return next;
}

/**
 * Primary per-workspace context store: binds each `Blockly.Workspace` instance (live canvas,
 * headless export workspace, or multiple concurrent canvases) to its own isolated context.
 * Automatically garbage-collected when a workspace is disposed.
 */
const workspaceContexts = new WeakMap<
  Blockly.Workspace,
  ResolvedWorkspaceContext
>();

/** Ambient fallback used ONLY for unbound workspaces (e.g. detached dropdown constructor or legacy unit tests). */
const ambientContext: ResolvedWorkspaceContext = createEmptyResolvedContext();

/**
 * Resolves the owning root workspace (automatically unwrapping Blockly Flyout workspaces
 * via `targetWorkspace` so toolbox drawer blocks inherit their parent canvas context).
 */
export function resolveRootWorkspace(
  workspace?: Blockly.Workspace | null,
): Blockly.Workspace | null {
  if (!workspace) return null;
  const target = (
    workspace as { targetWorkspace?: Blockly.Workspace | null }
  ).targetWorkspace;
  return target ?? workspace;
}

function resolveContextFor(
  workspace?: Blockly.Workspace | null,
): ResolvedWorkspaceContext {
  const root = resolveRootWorkspace(workspace);
  if (root) {
    const bound = workspaceContexts.get(root);
    if (bound) return bound;
  }
  return ambientContext;
}

/**
 * Binds a complete `CompileContext` directly to a specific `Blockly.Workspace` instance
 * inside the internal `WeakMap` (zero global state mutation).
 */
export function bindWorkspaceContext(
  workspace: Blockly.Workspace,
  ctx: CompileContext,
): void {
  const root = resolveRootWorkspace(workspace);
  if (!root) return;
  workspaceContexts.set(
    root,
    applyCompileContextInto(createEmptyResolvedContext(), ctx),
  );
}

/**
 * Partially updates an already-bound `Blockly.Workspace` context inside the `WeakMap`
 * without affecting any other workspace or ambient state.
 */
export function patchWorkspaceContext(
  workspace: Blockly.Workspace,
  patch: Partial<CompileContext>,
): void {
  const root = resolveRootWorkspace(workspace);
  if (!root) return;
  const current = workspaceContexts.get(root) ?? createEmptyResolvedContext();
  workspaceContexts.set(root, applyCompileContextInto(current, patch));
}

/**
 * Updates a single channel-pool entry on a specific `Blockly.Workspace`'s `WeakMap` context
 * without disturbing other pools or workspaces.
 */
export function patchWorkspaceChannelPoolConfig(
  workspace: Blockly.Workspace,
  configKey: string,
  config?: Partial<ChannelPoolConfig> | null,
  fallbackCount = DEFAULT_CHANNEL_COUNT,
  minCount = MIN_CHANNEL_COUNT,
  maxCount = MAX_CHANNEL_COUNT,
): void {
  const root = resolveRootWorkspace(workspace);
  if (!root) return;
  const current = workspaceContexts.get(root) ?? createEmptyResolvedContext();
  const next = cloneResolvedContext(current);
  next.channelPools.set(
    configKey,
    normalizeChannelPoolConfig(config, fallbackCount, minCount, maxCount),
  );
  workspaceContexts.set(root, next);
}

/**
 * Executes `fn` with an explicit `CompileContext` scoped strictly to `workspace`'s `WeakMap`
 * entry (unconditionally restoring `workspace`'s previous binding in `finally`, never touching
 * any other workspace or global ambient state).
 */
export function withWorkspaceCompileContext<T>(
  workspace: Blockly.Workspace,
  ctx: CompileContext | undefined,
  fn: () => T,
): T {
  if (!ctx) return fn();
  const root = resolveRootWorkspace(workspace);
  if (!root) return fn();

  const hadPrev = workspaceContexts.has(root);
  const prev = workspaceContexts.get(root);
  const base = prev ?? createEmptyResolvedContext();
  workspaceContexts.set(root, applyCompileContextInto(base, ctx));
  try {
    return fn();
  } finally {
    if (hadPrev && prev) {
      workspaceContexts.set(root, prev);
    } else {
      workspaceContexts.delete(root);
    }
  }
}

/**
 * Legacy ambient scoped context wrapper kept for headless callers that have no `Blockly.Workspace`
 * reference (restores ambient state unconditionally in `finally`).
 */
export function withCompileContext<T>(
  ctx: CompileContext | undefined,
  fn: () => T,
): T {
  if (!ctx) return fn();
  const prev = cloneResolvedContext(ambientContext);
  const next = applyCompileContextInto(ambientContext, ctx);
  Object.assign(ambientContext, next);
  try {
    return fn();
  } finally {
    Object.assign(ambientContext, prev);
  }
}

export function setActiveHandleSharedVariables(names: string[] | null): void {
  ambientContext.sharedVariables = names ? [...names] : null;
}

export function getActiveHandleSharedVariables(
  workspace?: Blockly.Workspace | null,
): string[] | null {
  return resolveContextFor(workspace).sharedVariables;
}

export function setActiveScriptVarInitials(
  initials?: Record<string, VariableInitialValue> | null,
): void {
  ambientContext.scriptVarInitials = initials ? { ...initials } : {};
}

export function getActiveScriptVarInitials(
  workspace?: Blockly.Workspace | null,
): Record<string, VariableInitialValue> {
  return resolveContextFor(workspace).scriptVarInitials;
}

export function setActiveHandleSharedFunctions(names: string[] | null): void {
  ambientContext.sharedFunctions = names ? [...names] : null;
}

export function getActiveHandleSharedFunctions(
  workspace?: Blockly.Workspace | null,
): string[] | null {
  return resolveContextFor(workspace).sharedFunctions;
}

export function setActiveModuleConflicts(conflicts: ModuleConflictItem[]): void {
  ambientContext.moduleConflicts = [...conflicts];
}

export function getActiveModuleConflicts(
  workspace?: Blockly.Workspace | null,
): ModuleConflictItem[] {
  return resolveContextFor(workspace).moduleConflicts;
}

export function setActiveProjectCapabilities(caps: string[] | null): void {
  ambientContext.enabledCapabilities = caps ? [...caps] : null;
}

export function getActiveProjectCapabilities(
  workspace?: Blockly.Workspace | null,
): string[] | null {
  return resolveContextFor(workspace).enabledCapabilities;
}

export function setActiveHandleScripts(
  scripts: ActiveHandleScriptMeta[],
  currentScriptId: string | null,
): void {
  ambientContext.handleScripts = cloneHandleScripts(scripts);
  ambientContext.currentScriptId = currentScriptId;
}

export function getActiveHandleScripts(
  workspace?: Blockly.Workspace | null,
): ActiveHandleScriptMeta[] {
  return resolveContextFor(workspace).handleScripts;
}

export function getActiveHandleScriptId(
  workspace?: Blockly.Workspace | null,
): string | null {
  return resolveContextFor(workspace).currentScriptId;
}

/** Returns true when compiling the handle's entry script (or standalone without handle metadata). */
export function isCurrentHandleScriptEntry(
  workspace?: Blockly.Workspace | null,
): boolean {
  const ctx = resolveContextFor(workspace);
  if (ctx.handleScripts.length === 0 || !ctx.currentScriptId) return true;
  const cur = ctx.handleScripts.find((s) => s.id === ctx.currentScriptId);
  return cur ? cur.isEntry : true;
}

/** Dynamic Blockly dropdown options listing sibling scripts in the workspace's handle. */
export function getSiblingScriptDropdownOptions(
  fallbackName?: string,
  workspace?: Blockly.Workspace | null,
): Array<[string, string]> {
  const ctx = resolveContextFor(workspace);
  const siblings = ctx.handleScripts.filter(
    (s) => s.id !== ctx.currentScriptId,
  );
  const options: Array<[string, string]> = siblings.map((s) => [s.name, s.name]);
  const fb = (fallbackName ?? '').trim();
  if (fb && !options.some(([, v]) => v === fb)) {
    options.push([`${fb} (未找到)`, fb]);
  }
  if (options.length === 0) {
    options.push(['（无其他脚本）', '']);
  }
  return options;
}

const workspaceChannelAliasHandlers = new WeakMap<
  Blockly.Workspace,
  (req: ChannelAliasPromptRequest) => void
>();

/**
 * Binds an inline channel-alias editor callback strictly to a specific `Blockly.Workspace`
 * instance via `WeakMap` (zero module-level global callback).
 */
export function bindWorkspaceChannelAliasPromptHandler(
  workspace: Blockly.Workspace,
  handler: ((req: ChannelAliasPromptRequest) => void) | null,
): void {
  const root = resolveRootWorkspace(workspace);
  if (!root) return;
  if (handler) {
    workspaceChannelAliasHandlers.set(root, handler);
  } else {
    workspaceChannelAliasHandlers.delete(root);
  }
}

export function triggerChannelAliasPrompt(
  req: ChannelAliasPromptRequest,
  workspace?: Blockly.Workspace | null,
): void {
  const root = resolveRootWorkspace(workspace);
  if (!root) return;
  workspaceChannelAliasHandlers.get(root)?.(req);
}

export function setActiveChannelPoolConfigs(
  configs: Record<string, Partial<ChannelPoolConfig> | undefined>,
): void {
  ambientContext.channelPools.clear();
  for (const [key, rawCfg] of Object.entries(configs)) {
    ambientContext.channelPools.set(key, normalizeChannelPoolConfig(rawCfg));
  }
}

export function setActiveChannelPoolConfig(
  configKey: string,
  cfg?: Partial<ChannelPoolConfig> | null,
  fallbackCount = DEFAULT_CHANNEL_COUNT,
  minCount = MIN_CHANNEL_COUNT,
  maxCount = MAX_CHANNEL_COUNT,
): void {
  ambientContext.channelPools.set(
    configKey,
    normalizeChannelPoolConfig(cfg, fallbackCount, minCount, maxCount),
  );
}

export function getActiveChannelPoolConfig(
  configKey: string,
  fallbackCount = DEFAULT_CHANNEL_COUNT,
  workspace?: Blockly.Workspace | null,
): ChannelPoolConfig {
  const found = resolveContextFor(workspace).channelPools.get(configKey);
  if (found) return found;
  return { count: fallbackCount, aliases: {} };
}

export function formatChannelLabel(
  id: number,
  cfg: ChannelPoolConfig,
  prefix = 'CH',
): string {
  const alias = cfg.aliases[String(id)];
  if (id >= cfg.count) {
    return alias ? `${prefix}${id} · ${alias} (越界)` : `${prefix}${id} (越界)`;
  }
  return alias ? `${prefix}${id} · ${alias}` : `${prefix}${id}`;
}

/**
 * Dynamic Blockly FieldDropdown option generator scoped to a specific channel-pool `configKey`
 * and `workspace` instance.
 */
export function buildChannelDropdownOptions(
  configKey: string,
  prefix = 'CH',
  currentValue?: string | null,
  defaultCount = DEFAULT_CHANNEL_COUNT,
  maxCount = MAX_CHANNEL_COUNT,
  includeEditShortcut = true,
  workspace?: Blockly.Workspace | null,
): Array<[string, string]> {
  const cfg = getActiveChannelPoolConfig(configKey, defaultCount, workspace);
  const options: Array<[string, string]> = [];

  for (let i = 0; i < cfg.count; i++) {
    options.push([formatChannelLabel(i, cfg, prefix), String(i)]);
  }

  if (currentValue !== undefined && currentValue !== null && currentValue !== '') {
    const parsed = Number(currentValue);
    if (
      Number.isInteger(parsed) &&
      parsed >= cfg.count &&
      parsed < maxCount
    ) {
      options.push([formatChannelLabel(parsed, cfg, prefix), String(parsed)]);
    }
  }

  if (includeEditShortcut) {
    options.push(['✎ 修改本通道别名...', EDIT_CHANNEL_ALIAS_SENTINEL]);
  }
  return options;
}
