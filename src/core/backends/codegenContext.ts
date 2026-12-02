import type * as Blockly from 'blockly';
import { resolveRootWorkspace } from '../blocks/workspaceContextBridge';
import { sanitizeLocalIdent } from './scopeAnalysis';

/**
 * Shared language-agnostic transient codegen pass context bound per `Blockly.Workspace`
 * via a re-entrant `WeakMap` during Pass 1 (clean export) and Pass 2 (instrumented async sandbox debug).
 */
export interface CodegenPassContext {
  debugPass: boolean;
  /** True when compiling shared functions directly into the read-only `shared.<ext>` module. */
  compilingSharedModule: boolean;
  emittedDispatchEvents: Set<string>;
  /** Auto-generated cross-file shared state module name (e.g. 'shared'), empty when unused. */
  sharedModuleName: string;
  /** Map of current-workspace Blockly variable ID -> shared module attribute name. */
  sharedVarIdToAttr: Map<string, string>;
  /** Sanitized local Blockly identifiers belonging to the shared module. */
  sharedVarIdents: Set<string>;
  /** Single-file global variable identifiers in the current workspace (for languages needing `global` declarations). */
  globalVarIdents: string[];
  /** Sanitized identifiers of variables actively referenced by enabled blocks in the current workspace. */
  usedVarIdents: Set<string> | null;
  /** Non-shared variable identifiers used ONLY as `for`-loop counters (kept function/block-local in Python & JS). */
  loopOnlyVarIdents: Set<string>;
  /** Set of custom procedure raw names (private or shared) that transitively call `sleep_ms`. */
  asyncFnNames: Set<string>;
  /** Set to true during codegen whenever the compiled script references any shared variable or shared function. */
  usedSharedModule: boolean;
  /** Per-root-block `poly_local_set` idents hoisted to function top (when first assigned in nested branches/loops). */
  hoistedLocalsByRoot: Map<string, Set<string>>;
  /** Per-root-block `poly_local_set` idents already declared inline in this pass (replaces module-level Maps). */
  declaredLocalsByRoot: Map<string, Set<string>>;
}

export interface CodegenPassContextOptions {
  debugPass: boolean;
  compilingSharedModule?: boolean;
  sharedModuleName?: string;
  sharedVarIdToAttr?: Map<string, string>;
  sharedVarIdents?: Set<string>;
  globalVarIdents?: string[];
  usedVarIdents?: Set<string> | null;
  loopOnlyVarIdents?: Set<string>;
  asyncFnNames?: Set<string>;
}

export function createCodegenPassContext(
  opts: CodegenPassContextOptions,
): CodegenPassContext {
  return {
    debugPass: opts.debugPass,
    compilingSharedModule: Boolean(opts.compilingSharedModule),
    emittedDispatchEvents: new Set<string>(),
    sharedModuleName: opts.sharedModuleName ?? '',
    sharedVarIdToAttr: new Map(opts.sharedVarIdToAttr ?? []),
    sharedVarIdents: new Set(opts.sharedVarIdents ?? []),
    globalVarIdents: [...(opts.globalVarIdents ?? [])],
    usedVarIdents:
      opts.usedVarIdents !== undefined
        ? opts.usedVarIdents
          ? new Set(opts.usedVarIdents)
          : null
        : null,
    loopOnlyVarIdents: new Set(opts.loopOnlyVarIdents ?? []),
    asyncFnNames: new Set(opts.asyncFnNames ?? []),
    usedSharedModule: false,
    hoistedLocalsByRoot: new Map<string, Set<string>>(),
    declaredLocalsByRoot: new Map<string, Set<string>>(),
  };
}

/**
 * Re-entrant per-workspace codegen pass context store (`WeakMap` auto-GCs disposed workspaces
 * and guarantees nested or concurrent multi-workspace compilations never clobber each other).
 */
const workspaceCodegenContexts = new WeakMap<
  Blockly.Workspace,
  CodegenPassContext
>();

export function getCodegenPassContext(
  workspace?: Blockly.Workspace | null,
): CodegenPassContext {
  const root = resolveRootWorkspace(workspace);
  if (root) {
    const found = workspaceCodegenContexts.get(root);
    if (found) return found;
  }
  return createCodegenPassContext({ debugPass: false });
}

export function withCodegenPassContext<T>(
  workspace: Blockly.Workspace,
  opts: CodegenPassContextOptions,
  fn: (ctx: CodegenPassContext) => T,
): T {
  const root = resolveRootWorkspace(workspace) ?? workspace;
  const hadPrev = workspaceCodegenContexts.has(root);
  const prev = workspaceCodegenContexts.get(root);
  const ctx = createCodegenPassContext(opts);
  workspaceCodegenContexts.set(root, ctx);
  try {
    return fn(ctx);
  } finally {
    if (hadPrev && prev) {
      workspaceCodegenContexts.set(root, prev);
    } else {
      workspaceCodegenContexts.delete(root);
    }
  }
}

/**
 * Language-agnostic AST scanner identifying `poly_local_set` variables whose first assignments
 * occur inside nested control blocks (`if`/`for`/`while`) rather than directly in the function's
 * top statement chain. Optionally records per-root hoisted sets into `codegenContext.hoistedLocalsByRoot`.
 */
export function collectNestedPolyLocalIdents(
  rootBlocks: Blockly.Block[],
  bodyInputName = 'BODY',
  recordHoistedMap = false,
): string[] {
  const hoisted: string[] = [];
  const seen = new Set<string>();

  for (const root of rootBlocks) {
    const bodyRoot = root.getInputTargetBlock(bodyInputName);
    if (!bodyRoot) continue;

    const directAssignedBeforeNested = new Set<string>();
    const needsHoist = new Set<string>();

    const walkChain = (blk: Blockly.Block | null, nested: boolean) => {
      let cur = blk;
      while (cur) {
        if (!cur.isShadow() && cur.isEnabled()) {
          if (cur.type === 'poly_local_set') {
            const ident = sanitizeLocalIdent(
              String(cur.getFieldValue('NAME') || 'tmp'),
            );
            if (!nested && !needsHoist.has(ident)) {
              directAssignedBeforeNested.add(ident);
            } else if (nested && !directAssignedBeforeNested.has(ident)) {
              needsHoist.add(ident);
            }
          }
          for (const inp of cur.inputList) {
            if (inp.connection?.type === 3 /* NEXT_STATEMENT */) {
              const target = inp.connection.targetBlock();
              if (target) walkChain(target, true);
            }
          }
        }
        cur = cur.getNextBlock();
      }
    };
    walkChain(bodyRoot, false);

    if (needsHoist.size > 0) {
      if (recordHoistedMap) {
        const ctx = getCodegenPassContext(root.workspace);
        let rootSet = ctx.hoistedLocalsByRoot.get(root.id);
        if (!rootSet) {
          rootSet = new Set<string>();
          ctx.hoistedLocalsByRoot.set(root.id, rootSet);
        }
        for (const ident of needsHoist) rootSet.add(ident);
      }
      for (const ident of needsHoist) {
        if (!seen.has(ident)) {
          seen.add(ident);
          hoisted.push(ident);
        }
      }
    }
  }

  return hoisted;
}

export function isShadowedByProcedureParam(
  varId: string,
  block?: Blockly.Block,
): boolean {
  if (!block) return false;
  const model = block.workspace?.getVariableMap()?.getVariableById(varId);
  const rawName = model?.getName();
  if (!rawName) return false;
  let cur: Blockly.Block | null = block;
  while (cur) {
    if (
      cur.type === 'procedures_defnoreturn' ||
      cur.type === 'procedures_defreturn'
    ) {
      const proc = cur as Blockly.Block & {
        getProcedureDef?: () => [string, string[], boolean];
      };
      const def = proc.getProcedureDef?.();
      if (def && Array.isArray(def[1]) && def[1].includes(rawName)) {
        return true;
      }
    }
    cur = cur.getSurroundParent();
  }
  return false;
}

export const LOOP_SCOPED_FOR_TYPES = new Set([
  'poly_for_range',
  'controls_for',
  'controls_forEach',
]);

export function isShadowedByEnclosingForLoop(
  varId: string,
  block?: Blockly.Block,
): boolean {
  if (!block) return false;
  let prev: Blockly.Block = block;
  let cur: Blockly.Block | null = block.getParent();
  while (cur) {
    if (
      LOOP_SCOPED_FOR_TYPES.has(cur.type) &&
      String(cur.getFieldValue('VAR') || '') === varId &&
      cur.getInputWithBlock(prev)?.name === 'DO'
    ) {
      return true;
    }
    prev = cur;
    cur = cur.getParent();
  }
  return false;
}

/**
 * Language-agnostic variable reference resolver under Style A1:
 * - Shadowed by enclosing procedure formal param (or loop-scoped `for` var when enabled) -> bare local ident
 * - Cross-file shared variable:
 *   - Inside `shared.<ext>` (`compilingSharedModule`): returns bare `<attr>` when
 *     `bareAttrInSharedModule` is true (e.g. Python module-level globals), or `<mod>.<attr>`
 *     when false (e.g. Lua module table fields).
 *   - In normal scripts: returns `<mod>.<attr>` and marks `usedSharedModule = true`.
 * - Single-file global -> target generator's standard variable identifier.
 */
export function formatSharedVarRef(
  varId: string,
  generator: { getVariableName(id: string): string },
  block?: Blockly.Block,
  opts?: { bareAttrInSharedModule?: boolean; loopScopedForVars?: boolean },
): string {
  const ctx = getCodegenPassContext(block?.workspace);
  const sharedMod = ctx.sharedModuleName;
  const sharedAttr = sharedMod ? ctx.sharedVarIdToAttr.get(varId) : undefined;
  const shadowedByLoop =
    Boolean(opts?.loopScopedForVars) && isShadowedByEnclosingForLoop(varId, block);
  if (
    sharedMod &&
    sharedAttr &&
    !shadowedByLoop &&
    !isShadowedByProcedureParam(varId, block)
  ) {
    if (ctx.compilingSharedModule) {
      return opts?.bareAttrInSharedModule
        ? sharedAttr
        : `${sharedMod}.${sharedAttr}`;
    }
    ctx.usedSharedModule = true;
    return `${sharedMod}.${sharedAttr}`;
  }
  return generator.getVariableName(varId);
}

/**
 * Computes the fixed-point set of custom procedure raw names in `workspace` (plus any external
 * shared async functions) that directly or transitively call `poly_wait_ms` (`sleep_ms`).
 */
export function computeAsyncFunctionNames(
  workspace: Blockly.Workspace,
  externalAsyncFns: Iterable<string> = [],
): Set<string> {
  const asyncSet = new Set<string>(externalAsyncFns);
  const procs: Array<{ name: string; calls: Set<string>; directWait: boolean }> = [];

  for (const top of workspace.getTopBlocks(false)) {
    if (top.isShadow() || !top.isEnabled()) continue;
    if (
      top.type !== 'procedures_defnoreturn' &&
      top.type !== 'procedures_defreturn'
    ) {
      continue;
    }
    const name = String(top.getFieldValue('NAME') || '').trim();
    if (!name) continue;
    let directWait = false;
    const calls = new Set<string>();
    for (const blk of top.getDescendants(false)) {
      if (blk.isShadow() || !blk.isEnabled()) continue;
      if (blk.type === 'poly_wait_ms') {
        directWait = true;
      } else if (
        blk.type === 'procedures_callnoreturn' ||
        blk.type === 'procedures_callreturn'
      ) {
        const call = blk as Blockly.Block & { getProcedureCall?: () => string };
        const target = call.getProcedureCall?.()?.trim();
        if (target) calls.add(target);
      } else if (
        blk.type === 'poly_call_shared_noreturn' ||
        blk.type === 'poly_call_shared_return'
      ) {
        const meta = (
          blk as Blockly.Block & { sharedFnMeta_?: { fnName: string } }
        ).sharedFnMeta_;
        if (meta?.fnName) calls.add(meta.fnName.trim());
      }
    }
    if (directWait) asyncSet.add(name);
    procs.push({ name, calls, directWait });
  }

  let changed = true;
  while (changed) {
    changed = false;
    for (const p of procs) {
      if (asyncSet.has(p.name)) continue;
      for (const callee of p.calls) {
        if (asyncSet.has(callee)) {
          asyncSet.add(p.name);
          changed = true;
          break;
        }
      }
    }
  }

  return asyncSet;
}
