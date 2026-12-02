import * as Blockly from 'blockly';
import {
  buildChannelDropdownOptions,
  DEFAULT_CHANNEL_COUNT,
  EDIT_CHANNEL_ALIAS_SENTINEL,
  MAX_CHANNEL_COUNT,
  triggerChannelAliasPrompt,
} from './workspaceContextBridge';

export const CHANNEL_ID_FIELD_TYPE = 'field_channel_id';

export interface ChannelFieldOptions {
  configKey?: string;
  prefix?: string;
  label?: string;
  defaultCount?: number;
  maxCount?: number;
}

/**
 * Dynamic Blockly FieldDropdown for per-handle integer channel pools (0..N-1).
 * Strictly isolated by `configKey` so multiple channel-pool packs (e.g. timers, PWM, CAN)
 * never collide in counts, prefixes, or handle-local aliases.
 * Registered via official `Blockly.fieldRegistry.register('field_channel_id', ...)` so
 * declarative extension JSON blocks use `Blockly.defineBlocksWithJsonArray` natively.
 */
export class ChannelIdFieldDropdown extends Blockly.FieldDropdown {
  readonly configKey: string;
  readonly prefix: string;
  readonly poolLabel: string;
  readonly defaultCount: number;
  readonly maxCount: number;
  private pendingValue: string | null = null;

  static override fromJson(
    options: Record<string, unknown>,
  ): ChannelIdFieldDropdown {
    return new ChannelIdFieldDropdown({
      configKey: typeof options.configKey === 'string' ? options.configKey : undefined,
      prefix: typeof options.prefix === 'string' ? options.prefix : undefined,
      label: typeof options.label === 'string' ? options.label : undefined,
      defaultCount:
        typeof options.defaultCount === 'number' ? options.defaultCount : undefined,
      maxCount: typeof options.maxCount === 'number' ? options.maxCount : undefined,
    });
  }

  constructor(opts: ChannelFieldOptions = {}) {
    const configKey = opts.configKey || 'default';
    const prefix = opts.prefix || 'CH';
    const poolLabel = opts.label || '通道';
    const defaultCount = opts.defaultCount ?? DEFAULT_CHANNEL_COUNT;
    const maxCount = opts.maxCount ?? MAX_CHANNEL_COUNT;

    super(function (this: Blockly.FieldDropdown) {
      const self = this as ChannelIdFieldDropdown;
      return buildChannelDropdownOptions(
        self.configKey,
        self.prefix,
        self.pendingValue ?? self.getValue(),
        self.defaultCount,
        self.maxCount,
        true,
        self.getSourceBlock()?.workspace ?? null,
      );
    });

    this.configKey = configKey;
    this.prefix = prefix;
    this.poolLabel = poolLabel;
    this.defaultCount = defaultCount;
    this.maxCount = maxCount;
  }

  override setSourceBlock(block: Blockly.Block): void {
    super.setSourceBlock(block);
    this.refreshFromWorkspace();
  }

  /**
   * Re-reads options & display label from the owning workspace's `WeakMap` context
   * (automatically unwrapping Flyout `targetWorkspace` when inside the toolbox drawer).
   */
  refreshFromWorkspace(): void {
    this.getOptions(false);
    const cur = this.getValue();
    if (typeof cur === 'string') {
      this.doValueUpdate_(cur);
    }
    this.forceRerender();
  }

  protected override doClassValidation_(newValue?: string): string | null {
    if (newValue === EDIT_CHANNEL_ALIAS_SENTINEL) {
      const curRaw = this.getValue();
      const curId = curRaw && /^\d+$/.test(curRaw) ? Number(curRaw) : 0;
      const req = {
        configKey: this.configKey,
        channelId: curId,
        prefix: this.prefix,
        label: this.poolLabel,
      };
      const ws = this.getSourceBlock()?.workspace ?? null;
      setTimeout(() => triggerChannelAliasPrompt(req, ws), 0);
      return null;
    }
    if (typeof newValue === 'string' && /^\d+$/.test(newValue)) {
      const n = Number(newValue);
      if (Number.isInteger(n) && n >= 0 && n < this.maxCount) {
        this.pendingValue = newValue;
        this.getOptions(false);
      }
    }
    const res = super.doClassValidation_(newValue);
    this.pendingValue = null;
    return res;
  }
}

let channelFieldRegistered = false;

export function registerChannelIdField(): void {
  if (channelFieldRegistered) return;
  if (Blockly.registry.hasItem(Blockly.registry.Type.FIELD, CHANNEL_ID_FIELD_TYPE)) {
    Blockly.fieldRegistry.unregister(CHANNEL_ID_FIELD_TYPE);
  }
  Blockly.fieldRegistry.register(
    CHANNEL_ID_FIELD_TYPE,
    ChannelIdFieldDropdown as unknown as Blockly.fieldRegistry.RegistrableField,
  );
  channelFieldRegistered = true;
}

export function createChannelIdField(
  opts: ChannelFieldOptions = {},
): Blockly.FieldDropdown {
  return new ChannelIdFieldDropdown(opts);
}
