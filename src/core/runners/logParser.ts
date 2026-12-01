import type { LogLevel, ScriptLanguageId } from '../../types/project';
import { backendRegistry } from '../backends/registry';

export type StructuredLogLevel = Extract<LogLevel, 'debug' | 'info' | 'warn' | 'error'>;

/**
 * Normalizes a structured log level emitted by a logger mock or host channel
 * (`dbg` / `debug` / `info` / `warn` / `error`) into a canonical `LogLevel`.
 */
export function normalizeStructuredLogLevel(raw: unknown): StructuredLogLevel {
  const key = String(raw ?? 'info').trim().toLowerCase();
  if (key === 'dbg' || key === 'debug') return 'debug';
  if (key === 'warn' || key === 'warning') return 'warn';
  if (key === 'err' || key === 'error') return 'error';
  return 'info';
}

export function extractErrorLine(
  message: string,
  language: ScriptLanguageId,
): number | undefined {
  return backendRegistry.tryGetDialect(language)?.extractErrorLine?.(message);
}
