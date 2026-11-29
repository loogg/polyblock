/**
 * Standard PolyBlock extension pack directory & `.polyext.zip` archive codec.
 *
 * Canonical directory / `.polyext.zip` layout (100% isomorphic across `src/packs/<id>/`,
 * `src/demos/<demo>/extensions/<id>/`, standalone `<id>.polyext.zip`, and `.polyblock.zip`'s `extensions/<id>/`):
 *   - `pack.polyext.json`          Pure declarative manifest (ZERO inline code strings!)
 *   - `mock/<module>.<ext>`        Optional standalone `sandboxMock` script files
 *   - `libs/<module>.<ext>`        Optional standalone `libs[]` script library files
 *
 * Pure template-only packs (no `sandboxMock` and no `libs`) have no external script files and
 * may also be exported/imported directly as a single `<id>.polyext.json` file.
 */
import type { ScriptLanguageId } from '../../types/project';
import { backendRegistry } from '../backends/registry';
import type {
  ExtensionModuleSource,
  PolyExtensionPack,
} from '../extensions/types';
import { validateExtensionPack } from '../extensions/validator';
import { decodeZipEntryText, isZipBuffer, readZipBytes } from './zipReader';
import { buildZipBytes, type ZipEntryInput } from './zipWriter';

export interface ExtensionPackExportArtifact {
  fileName: string;
  kind: 'zip' | 'json';
  manifestJson: Record<string, unknown>;
  entries: ZipEntryInput[];
  zipBytes?: Uint8Array;
}

function resolveExtensionForLang(lang: ScriptLanguageId): string {
  return backendRegistry.tryGetDialect(lang)?.extension ?? lang;
}

function normalizeScriptText(code: string): string {
  return `${code.replace(/\r\n/g, '\n').replace(/^\n+/, '').replace(/\n*$/, '')}\n`;
}

function sanitizeRelativePackPath(rawPath: string, contextLabel: string): string {
  const normalized = rawPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const parts = normalized.split('/').filter((seg) => seg.length > 0 && seg !== '.');
  if (parts.length === 0 || parts.some((seg) => seg === '..')) {
    throw new Error(`${contextLabel} 包含非法相对脚本路径 "${rawPath}"`);
  }
  return parts.join('/');
}

/** Returns true when the pack carries standalone script files (`sandboxMock` or `libs[]`). */
export function packHasExternalScripts(pack: PolyExtensionPack): boolean {
  return Boolean(pack.sandboxMock || (pack.libs && pack.libs.length > 0));
}

/** Computes the canonical relative file path for a module inside a pack directory (`mock/` or `libs/`). */
export function moduleToPackRelativePath(
  folder: 'mock' | 'libs',
  moduleName: string,
  language: ScriptLanguageId,
): string {
  const modPath = moduleName
    .trim()
    .replace(/\./g, '/')
    .replace(/^\/+|\/+$/g, '');
  const ext = resolveExtensionForLang(language);
  return `${folder}/${modPath}.${ext}`;
}

function serializeModuleToManifestAndEntries(
  mod: ExtensionModuleSource,
  folder: 'mock' | 'libs',
  entries: ZipEntryInput[],
): Record<string, unknown> {
  const files: Record<string, string> = {};
  const sortedLangs = Object.keys(mod.sources).sort((a, b) => a.localeCompare(b));
  for (const langKey of sortedLangs) {
    const src = mod.sources[langKey as ScriptLanguageId];
    if (typeof src !== 'string') continue;
    const relPath = moduleToPackRelativePath(
      folder,
      mod.moduleName,
      langKey as ScriptLanguageId,
    );
    files[langKey] = relPath;
    entries.push({
      path: relPath,
      content: normalizeScriptText(src),
    });
  }
  return {
    moduleName: mod.moduleName,
    ...(mod.role ? { role: mod.role } : {}),
    files,
  };
}

/**
 * Serializes a hydrated runtime `PolyExtensionPack` into clean on-disk directory entries:
 * `pack.polyext.json` (with `files` references, ZERO inline `sources` strings) plus
 * standalone `mock/*` and `libs/*` source files.
 */
export function buildPackDirectoryEntries(
  pack: PolyExtensionPack,
  schemaPath = './schemas/polyext.schema.json',
): { manifestJson: Record<string, unknown>; entries: ZipEntryInput[] } {
  const copy = JSON.parse(JSON.stringify(pack)) as Record<string, unknown>;
  copy.$schema = schemaPath;
  delete copy.builtin;

  const scriptEntries: ZipEntryInput[] = [];
  if (pack.sandboxMock) {
    copy.sandboxMock = serializeModuleToManifestAndEntries(
      pack.sandboxMock,
      'mock',
      scriptEntries,
    );
  } else {
    delete copy.sandboxMock;
  }

  if (pack.libs && pack.libs.length > 0) {
    copy.libs = pack.libs.map((lib) =>
      serializeModuleToManifestAndEntries(lib, 'libs', scriptEntries),
    );
  } else {
    delete copy.libs;
  }

  const manifestEntry: ZipEntryInput = {
    path: 'pack.polyext.json',
    content: `${JSON.stringify(copy, null, 2)}\n`,
  };
  return {
    manifestJson: copy,
    entries: [manifestEntry, ...scriptEntries],
  };
}

/** Returns the clean on-disk `pack.polyext.json` object (with `files` refs, ZERO inline `sources`). */
export function buildPurePackManifestJson(
  pack: PolyExtensionPack,
): Record<string, unknown> {
  return buildPackDirectoryEntries(pack).manifestJson;
}

/**
 * Builds the canonical downloadable artifact for an extension pack:
 * - Packs with `sandboxMock` or `libs[]` -> `<id>.polyext.zip` (`pack.polyext.json` + `mock/` + `libs/`)
 * - Pure template-only packs (no external scripts) -> `<id>.polyext.json`
 */
export function buildExtensionPackExportArtifact(
  pack: PolyExtensionPack,
): ExtensionPackExportArtifact {
  const { manifestJson, entries } = buildPackDirectoryEntries(pack);
  if (packHasExternalScripts(pack)) {
    return {
      fileName: `${pack.id}.polyext.zip`,
      kind: 'zip',
      manifestJson,
      entries,
      zipBytes: buildZipBytes(entries),
    };
  }
  return {
    fileName: `${pack.id}.polyext.json`,
    kind: 'json',
    manifestJson,
    entries,
  };
}

export interface TextPathEntry {
  path: string;
  text: string;
}

export interface ParseImportedExtensionPackOptions {
  /**
   * Optional lookup for an existing pack with the same `id` when importing a standalone edited
   * `pack.polyext.json` manifest: matching `(moduleName, language)` script sources are reused
   * seamlessly so editing only `pack.polyext.json` requires zero re-zipping.
   */
  findExistingPack?: (packId: string) => PolyExtensionPack | undefined;
}

/**
 * Normalizes directory / ZIP text entries:
 * - normalizes `\\` -> `/`, strips leading `./` and `/`
 * - filters OS metadata noise (`__MACOSX/`, `.DS_Store`, `Thumbs.db`)
 * - strips a single common wrapper root directory when all entries live under one folder
 */
export function normalizeDirectoryTextEntries(
  entries: TextPathEntry[],
): TextPathEntry[] {
  const cleaned: TextPathEntry[] = [];
  for (const item of entries) {
    const norm = item.path
      .replace(/\\/g, '/')
      .replace(/^(?:\.\/)+/, '')
      .replace(/^\/+/, '');
    if (!norm || norm.endsWith('/')) continue;
    const lower = norm.toLowerCase();
    const base = lower.split('/').pop() ?? '';
    if (
      lower.startsWith('__macosx/') ||
      lower.includes('/__macosx/') ||
      base === '.ds_store' ||
      base === 'thumbs.db'
    ) {
      continue;
    }
    cleaned.push({ path: norm, text: item.text });
  }
  if (cleaned.length === 0) return cleaned;

  const firstSegs = new Set(
    cleaned.map((e) => (e.path.includes('/') ? e.path.split('/')[0] : '')),
  );
  if (firstSegs.size === 1) {
    const sole = Array.from(firstSegs)[0];
    if (sole && cleaned.every((e) => e.path.startsWith(`${sole}/`))) {
      return cleaned.map((e) => ({
        path: e.path.slice(sole.length + 1),
        text: e.text,
      }));
    }
  }
  return cleaned;
}

function hydrateModuleFromFiles(
  rawMod: unknown,
  fieldLabel: string,
  readText: ((relPath: string) => string | undefined) | null,
  fallbackModule?: ExtensionModuleSource,
): Record<string, unknown> {
  if (!rawMod || typeof rawMod !== 'object' || Array.isArray(rawMod)) {
    throw new Error(`${fieldLabel} 必须是对象`);
  }
  const obj = rawMod as Record<string, unknown>;
  if ('sources' in obj && obj.sources !== undefined) {
    throw new Error(
      `${fieldLabel} 禁止在 JSON 中内嵌 sources 代码字符串；请将脚本独立存放在 mock/ 或 libs/ 目录，并通过 files 引用（支持导入文件夹或 .polyext.zip）。`,
    );
  }
  if (!obj.files || typeof obj.files !== 'object' || Array.isArray(obj.files)) {
    throw new Error(
      `${fieldLabel}.files 必填，须按语言 ID 映射相对脚本路径（如 { lua: "mock/mod.lua" }）`,
    );
  }
  const modName = typeof obj.moduleName === 'string' ? obj.moduleName.trim() : '';
  const canFallback =
    Boolean(fallbackModule) &&
    Boolean(modName) &&
    fallbackModule!.moduleName.trim() === modName;

  if (!readText && !canFallback) {
    throw new Error(
      `该扩展包在 ${fieldLabel}.files 中引用了外部脚本文件，请使用「导入文件夹」选择整个扩展包目录，或打包为 .polyext.zip 后导入。`,
    );
  }

  const rawFiles = obj.files as Record<string, unknown>;
  const sources: Record<string, string> = {};
  let count = 0;
  for (const [langKey, relVal] of Object.entries(rawFiles)) {
    if (typeof relVal !== 'string' || !relVal.trim()) {
      throw new Error(`${fieldLabel}.files.${langKey} 必须是非空相对路径字符串`);
    }
    const cleanRel = sanitizeRelativePackPath(
      relVal.trim(),
      `${fieldLabel}.files.${langKey}`,
    );
    let text = readText ? readText(cleanRel) : undefined;
    if (text === undefined && canFallback) {
      const reused = fallbackModule!.sources[langKey as ScriptLanguageId];
      if (typeof reused === 'string') {
        text = reused;
      }
    }
    if (text === undefined) {
      throw new Error(
        readText
          ? `扩展包缺少 ${fieldLabel}.files.${langKey} 引用的脚本文件：${cleanRel}`
          : `该扩展包新增了 ${fieldLabel}.files.${langKey} 引用的脚本（${cleanRel}），请使用「导入文件夹」或 .polyext.zip 导入完整包目录。`,
      );
    }
    sources[langKey] = text;
    count += 1;
  }
  if (count === 0) {
    throw new Error(`${fieldLabel}.files 至少需要映射一种语言的脚本文件`);
  }

  const hydrated: Record<string, unknown> = {
    moduleName: obj.moduleName,
    sources,
  };
  if (obj.role !== undefined) hydrated.role = obj.role;
  return hydrated;
}

/**
 * Hydrates a pure on-disk `pack.polyext.json` manifest + sibling script files into a
 * validated runtime `PolyExtensionPack` (strictly forbids inline `sources` in disk JSON).
 * When `readText` is `null` and `fallbackPack` is supplied (same-id hot-update), matching
 * `(moduleName, language)` script sources from `fallbackPack` are reused seamlessly.
 */
export function hydratePackFromManifestAndFiles(
  rawManifest: unknown,
  readText: ((relPath: string) => string | undefined) | null,
  fallbackPack?: PolyExtensionPack,
): PolyExtensionPack {
  if (!rawManifest || typeof rawManifest !== 'object' || Array.isArray(rawManifest)) {
    throw new Error('扩展包 JSON 必须是对象');
  }
  const obj = { ...(rawManifest as Record<string, unknown>) };

  if (obj.sandboxMock !== undefined && obj.sandboxMock !== null) {
    obj.sandboxMock = hydrateModuleFromFiles(
      obj.sandboxMock,
      'sandboxMock',
      readText,
      fallbackPack?.sandboxMock,
    );
  }

  if (obj.libs !== undefined && obj.libs !== null) {
    if (!Array.isArray(obj.libs)) {
      throw new Error('libs 必须是数组');
    }
    obj.libs = obj.libs.map((item, idx) => {
      const itemModName =
        item && typeof item === 'object' && !Array.isArray(item)
          ? String((item as Record<string, unknown>).moduleName ?? '').trim()
          : '';
      const fallbackLib = itemModName
        ? fallbackPack?.libs?.find((l) => l.moduleName.trim() === itemModName)
        : undefined;
      return hydrateModuleFromFiles(item, `libs[${idx}]`, readText, fallbackLib);
    });
  }

  return validateExtensionPack(obj);
}

/**
 * Parses an extension pack from a directory file list (`pack.polyext.json` + sibling `mock/` & `libs/`).
 * Automatically unwraps a single common root folder (e.g. from `<input webkitdirectory>` or OS zip).
 */
export function parseImportedExtensionPackFiles(
  entries: TextPathEntry[],
): PolyExtensionPack {
  const normalized = normalizeDirectoryTextEntries(entries);
  const manifestEntry =
    normalized.find((e) => e.path.toLowerCase() === 'pack.polyext.json') ??
    normalized.find(
      (e) =>
        !e.path.includes('/') && e.path.toLowerCase().endsWith('.polyext.json'),
    );
  if (!manifestEntry) {
    throw new Error('扩展包目录中未找到 pack.polyext.json');
  }
  let rawManifest: unknown;
  try {
    rawManifest = JSON.parse(manifestEntry.text);
  } catch (err) {
    throw new Error(
      `${manifestEntry.path} 解析失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const textByPath = new Map<string, string>();
  for (const entry of normalized) {
    if (entry === manifestEntry) continue;
    textByPath.set(entry.path.toLowerCase(), entry.text);
  }
  return hydratePackFromManifestAndFiles(rawManifest, (relPath) =>
    textByPath.get(relPath.toLowerCase()),
  );
}

/**
 * Parses an uploaded standalone extension pack file:
 * - `.polyext.zip` (or `.zip`): reads `pack.polyext.json` + sibling `mock/` & `libs/` script files
 * - Pure template-only `.polyext.json`: parses directly
 * - Standalone `pack.polyext.json` matching an existing pack `id` (via `opts.findExistingPack`):
 *   hot-updates the manifest while reusing existing hydrated script sources
 */
export async function parseImportedExtensionPackFile(
  bytes: Uint8Array,
  opts?: ParseImportedExtensionPackOptions,
): Promise<PolyExtensionPack> {
  if (isZipBuffer(bytes)) {
    const entries = await readZipBytes(bytes);
    return parseImportedExtensionPackFiles(
      entries.map((e) => ({ path: e.path, text: decodeZipEntryText(e) })),
    );
  }

  let rawJson: unknown;
  try {
    rawJson = JSON.parse(new TextDecoder('utf-8').decode(bytes));
  } catch (err) {
    throw new Error(
      `扩展包 JSON 解析失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }
  const rawId =
    rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)
      ? (rawJson as Record<string, unknown>).id
      : undefined;
  const fallbackPack =
    typeof rawId === 'string' && rawId.trim()
      ? opts?.findExistingPack?.(rawId.trim())
      : undefined;
  return hydratePackFromManifestAndFiles(rawJson, null, fallbackPack);
}
