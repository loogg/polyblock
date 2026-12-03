import * as Blockly from 'blockly';
import { isShadowedByProcedureParam } from '../backends/codegenContext';
import { validateSharedVariableName } from '../projects/handleVariables';
import { getActiveHandleSharedVariables } from './workspaceContextBridge';

export const LOCAL_VAR_FIELD_TYPE = 'field_local_var';
export const NEW_LOCAL_VAR_SENTINEL = '__POLY_NEW_LOCAL_VAR__';
export const RENAME_LOCAL_VAR_SENTINEL = '__POLY_RENAME_LOCAL_VAR__';

/**
 * Forces a repaint of every `Blockly.FieldVariable` inside `root` and its descendants.
 * Used when blocks move into/out of a procedure or when a procedure's formal parameters mutate
 * so `shared.<name>` badges update immediately without stale canvas labels.
 */
export function repaintScopedVariableFieldsInSubtree(
  root: Blockly.Block | null | undefined,
): void {
  if (!root || root.isDeadOrDying()) return;
  for (const blk of root.getDescendants(false)) {
    let touched = false;
    for (const input of blk.inputList) {
      for (const field of input.fieldRow) {
        if (field instanceof ScopedFieldVariable) {
          field.refreshScopedDisplay();
          touched = true;
        } else if (field instanceof Blockly.FieldVariable) {
          field.forceRerender();
          touched = true;
        }
      }
    }
    if (touched) {
      (blk as Blockly.Block & { recomputeAriaContext?: () => void }).recomputeAriaContext?.();
    }
  }
}

/** Forces a repaint of every `Blockly.FieldVariable` across `workspace`. */
export function repaintScopedVariableFields(
  workspace: Blockly.Workspace | null | undefined,
): void {
  if (!workspace) return;
  for (const blk of workspace.getAllBlocks(false)) {
    let touched = false;
    for (const input of blk.inputList) {
      for (const field of input.fieldRow) {
        if (field instanceof ScopedFieldVariable) {
          field.refreshScopedDisplay();
          touched = true;
        } else if (field instanceof Blockly.FieldVariable) {
          field.forceRerender();
          touched = true;
        }
      }
    }
    if (touched) {
      (blk as Blockly.Block & { recomputeAriaContext?: () => void }).recomputeAriaContext?.();
    }
  }
}

/**
 * Scope-aware subclass of Blockly's official `FieldVariable`, registered via
 * `Blockly.fieldRegistry.register('field_variable', ScopedFieldVariable)`.
 *
 * - Preserves 100% identical variable IDs, raw names (`getText()`), and Blockly JSON serialization.
 * - Visually badges cross-file shared variables as `shared.<name>` directly on canvas & flyout pills
 *   (automatically suppressed when shadowed by an enclosing procedure formal parameter).
 * - Groups the dropdown menu cleanly into `跨文件 (shared)` vs `本文件` entries while keeping
 *   Blockly's built-in rename & delete actions intact.
 */
export class ScopedFieldVariable extends Blockly.FieldVariable {
  static override fromJson(
    options: Blockly.FieldVariableFromJsonConfig,
  ): ScopedFieldVariable {
    const varName = Blockly.utils.parsing.replaceMessageReferences(
      options.variable,
    );
    return new ScopedFieldVariable(varName, undefined, undefined, undefined, options);
  }

  static scopedDropdownCreate(this: Blockly.FieldDropdown): Blockly.MenuOption[] {
    const self = this as ScopedFieldVariable;
    const rawOptions = Blockly.FieldVariable.dropdownCreate.call(self);
    const blk = self.getSourceBlock();
    const sharedList = getActiveHandleSharedVariables(blk?.workspace);
    if (sharedList === null) {
      return rawOptions;
    }

    const sharedSet = new Set(sharedList);
    const sharedOpts: Blockly.MenuOption[] = [];
    const fileOpts: Blockly.MenuOption[] = [];
    const actionOpts: Blockly.MenuOption[] = [];

    for (const opt of rawOptions) {
      if (!Array.isArray(opt) || typeof opt[0] !== 'string') {
        actionOpts.push(opt);
        continue;
      }
      const [label, val] = opt;
      if (val === 'RENAME_VARIABLE_ID' || val === 'DELETE_VARIABLE_ID') {
        actionOpts.push(opt);
      } else if (blk && typeof val === 'string' && isShadowedByProcedureParam(val, blk)) {
        fileOpts.push([`${label} · 函数形参`, val]);
      } else if (sharedSet.has(label)) {
        sharedOpts.push([`shared.${label} · 跨文件`, val]);
      } else {
        fileOpts.push([`${label} · 本文件`, val]);
      }
    }

    return [...sharedOpts, ...fileOpts, ...actionOpts];
  }

  constructor(
    varName: string | null | typeof Blockly.Field.SKIP_SETUP,
    validator?: Blockly.FieldVariableValidator,
    variableTypes?: string[],
    defaultType?: string,
    config?: Blockly.FieldVariableConfig,
  ) {
    super(varName, validator, variableTypes, defaultType, config);
    this.menuGenerator_ = ScopedFieldVariable.scopedDropdownCreate;
  }

  /**
   * Refreshes cached dropdown option label + ARIA context + SVG pill text when enclosing
   * scope (procedure param shadowing or handle `sharedVariables`) changes dynamically.
   */
  refreshScopedDisplay(): void {
    const val = this.getValue();
    if (typeof val === 'string' && val) {
      this.getOptions(false);
      this.doValueUpdate_(val);
    }
    this.forceRerender();
  }

  protected override getDisplayText_(): string {
    const rawName = this.getVariable()?.getName();
    const blk = this.getSourceBlock();
    if (!rawName || !blk) {
      return super.getDisplayText_();
    }
    const varId = this.getValue();
    if (varId && isShadowedByProcedureParam(varId, blk)) {
      return super.getDisplayText_();
    }
    const sharedList = getActiveHandleSharedVariables(blk.workspace);
    if (sharedList && sharedList.includes(rawName)) {
      const prefixed = `shared.${rawName}`;
      const truncated =
        prefixed.length > this.maxDisplayLength
          ? `${prefixed.substring(0, this.maxDisplayLength - 2)}\u2026`
          : prefixed;
      return truncated.replace(/\s/g, '\u00a0');
    }
    return super.getDisplayText_();
  }
}

/**
 * Collects all distinct local variable names referenced by `poly_local_set` / `poly_local_get`
 * inside the enclosing top-level scope (`block.getRootBlock()`).
 */
export function collectEnclosingScopeLocalNames(
  block: Blockly.Block | null | undefined,
): string[] {
  if (!block || block.isInFlyout) return [];
  const root = block.getRootBlock();
  if (!root) return [];
  const names: string[] = [];
  const seen = new Set<string>();
  for (const desc of root.getDescendants(false)) {
    if (desc.isShadow()) continue;
    if (desc.type !== 'poly_local_set' && desc.type !== 'poly_local_get') continue;
    const raw = String(desc.getFieldValue('NAME') ?? '').trim();
    if (raw && !seen.has(raw)) {
      seen.add(raw);
      names.push(raw);
    }
  }
  return names;
}

/**
 * Renames every `poly_local_set` / `poly_local_get` block matching `oldName` inside the
 * enclosing top-level scope (`block.getRootBlock()`) inside a single undoable Blockly event group.
 * Returns the number of updated blocks.
 */
export function renameLocalVarInEnclosingScope(
  block: Blockly.Block | null | undefined,
  oldName: string,
  newName: string,
): number {
  if (!block || block.isDeadOrDying() || block.isInFlyout) return 0;
  const from = oldName.trim();
  const to = newName.trim();
  if (!from || !to || from === to) return 0;
  const root = block.getRootBlock();
  if (!root) return 0;

  let updated = 0;
  const prevGroup = Blockly.Events.getGroup();
  if (!prevGroup) Blockly.Events.setGroup(true);
  try {
    for (const desc of root.getDescendants(false)) {
      if (desc.isShadow() || desc.isDeadOrDying()) continue;
      if (desc.type !== 'poly_local_set' && desc.type !== 'poly_local_get') continue;
      const cur = String(desc.getFieldValue('NAME') ?? '').trim();
      if (cur !== from) continue;
      const field = desc.getField('NAME');
      if (field) {
        field.setValue(to);
        updated += 1;
      }
    }
  } finally {
    if (!prevGroup) Blockly.Events.setGroup(false);
  }
  return updated;
}

/**
 * Scope-aware Blockly FieldDropdown for `poly_local_set` / `poly_local_get` (`field_local_var`).
 *
 * - Dynamically lists all local variable names already declared/read in the enclosing callback
 *   or procedure scope (`getRootBlock()`), preventing typos and making reuse 1-click.
 * - Offers `＋ 新建 / 命名局部变量...` (updates this block) and `✎ 重命名本作用域「<cur>」...`
 *   (atomically renames all matching local blocks in the same callback/function with 1-step Undo),
 *   powered by `Blockly.dialog.prompt` with cross-language identifier validation and disposed-block guards.
 * - Preserves 100% backwards-compatible `fields: { NAME: "..." }` JSON serialization.
 */
export class LocalVarFieldDropdown extends Blockly.FieldDropdown {
  private readonly defaultName: string;
  private pendingValue: string | null = null;

  static override fromJson(
    options: Record<string, unknown>,
  ): LocalVarFieldDropdown {
    const def =
      typeof options.text === 'string' && options.text.trim()
        ? options.text.trim()
        : 'tmp';
    return new LocalVarFieldDropdown(def);
  }

  constructor(defaultName = 'tmp') {
    const safeDefault = defaultName.trim() || 'tmp';
    super(function (this: Blockly.FieldDropdown) {
      const self = this as LocalVarFieldDropdown;
      const blk = self.getSourceBlock();
      const cur = (
        self.pendingValue ??
        self.getValue() ??
        self.defaultName ??
        safeDefault
      ).trim();

      const names = collectEnclosingScopeLocalNames(blk);
      if (cur && !names.includes(cur)) {
        names.unshift(cur);
      }
      if (names.length === 0) {
        names.push(self.defaultName || safeDefault);
      }

      const opts: Array<[string, string]> = names.map((n) => [n, n]);
      if (blk && !blk.isInFlyout) {
        opts.push(['＋ 新建 / 命名局部变量...', NEW_LOCAL_VAR_SENTINEL]);
        if (cur) {
          opts.push([`✎ 重命名本作用域「${cur}」...`, RENAME_LOCAL_VAR_SENTINEL]);
        }
      }
      return opts;
    });
    this.defaultName = safeDefault;
  }

  override setSourceBlock(block: Blockly.Block): void {
    super.setSourceBlock(block);
    this.refreshFromScope();
  }

  refreshFromScope(): void {
    this.getOptions(false);
    const cur = this.getValue();
    if (typeof cur === 'string' && cur) {
      this.doValueUpdate_(cur);
    }
    this.forceRerender();
  }

  protected override doValueUpdate_(newValue: string): void {
    super.doValueUpdate_(newValue);
    const blk = this.getSourceBlock() as
      | (Blockly.Block & { recomputeAriaContext?: () => void })
      | null;
    blk?.recomputeAriaContext?.();
  }

  protected override doClassValidation_(newValue?: string): string | null {
    if (newValue === NEW_LOCAL_VAR_SENTINEL) {
      const current = String(this.getValue() ?? this.defaultName).trim() || this.defaultName;
      setTimeout(() => {
        const blkBefore = this.getSourceBlock();
        if (!blkBefore || blkBefore.isDeadOrDying()) return;
        Blockly.dialog.prompt(
          '请输入局部变量名称（仅当前回调/函数内有效）',
          current,
          (input) => {
            if (input === null) return;
            const blkAfter = this.getSourceBlock();
            if (!blkAfter || blkAfter.isDeadOrDying()) return;
            const check = validateSharedVariableName(input, [], undefined, '局部变量');
            if (!check.valid) {
              Blockly.dialog.alert(check.error);
              return;
            }
            this.setValue(check.trimmed);
          },
        );
      }, 0);
      return null;
    }
    if (newValue === RENAME_LOCAL_VAR_SENTINEL) {
      const current = String(this.getValue() ?? this.defaultName).trim() || this.defaultName;
      setTimeout(() => {
        const blkBefore = this.getSourceBlock();
        if (!blkBefore || blkBefore.isDeadOrDying()) return;
        Blockly.dialog.prompt(
          `请输入重命名后的局部变量名称（同步更新当前回调/函数内所有「${current}」引用）`,
          current,
          (input) => {
            if (input === null) return;
            const blkAfter = this.getSourceBlock();
            if (!blkAfter || blkAfter.isDeadOrDying()) return;
            const check = validateSharedVariableName(input, [], undefined, '局部变量');
            if (!check.valid) {
              Blockly.dialog.alert(check.error);
              return;
            }
            const renamed = renameLocalVarInEnclosingScope(
              blkAfter,
              current,
              check.trimmed,
            );
            if (renamed === 0) {
              this.setValue(check.trimmed);
            }
          },
        );
      }, 0);
      return null;
    }
    const cleaned = String(newValue ?? '').trim();
    if (cleaned) {
      this.pendingValue = cleaned;
      this.getOptions(false);
    }
    const res = super.doClassValidation_(cleaned || undefined);
    this.pendingValue = null;
    return res;
  }
}

let scopedFieldsRegistered = false;

/**
 * Registers `ScopedFieldVariable` (overriding standard `field_variable`) and `LocalVarFieldDropdown`
 * (`field_local_var`) via official `Blockly.fieldRegistry`.
 */
export function registerScopedFields(): void {
  if (scopedFieldsRegistered) return;
  if (Blockly.registry.hasItem(Blockly.registry.Type.FIELD, 'field_variable')) {
    Blockly.fieldRegistry.unregister('field_variable');
  }
  Blockly.fieldRegistry.register(
    'field_variable',
    ScopedFieldVariable as unknown as Blockly.fieldRegistry.RegistrableField,
  );

  if (Blockly.registry.hasItem(Blockly.registry.Type.FIELD, LOCAL_VAR_FIELD_TYPE)) {
    Blockly.fieldRegistry.unregister(LOCAL_VAR_FIELD_TYPE);
  }
  Blockly.fieldRegistry.register(
    LOCAL_VAR_FIELD_TYPE,
    LocalVarFieldDropdown as unknown as Blockly.fieldRegistry.RegistrableField,
  );
  scopedFieldsRegistered = true;
}
