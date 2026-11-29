/**
 * Standard PolyBlock project directory serializer & archive codec.
 *
 * Canonical directory / `.polyblock.zip` layout (100% isomorphic with `src/demos/<demoId>/`):
 *   - `project.polyblock.json`                   Pure project file (ZERO embedded packs or board specs!)
 *   - `extensions/<id>/pack.polyext.json`        Pure pack manifest (ZERO inline code strings!)
 *   - `extensions/<id>/mock/<module>.<ext>`      Standalone sandboxMock script files
 *   - `extensions/<id>/libs/<module>.<ext>`      Standalone script library files
 *   - `boards/<id>.polyboard.json`               Standalone target board spec file
 *
 * Import Strict Version Pinning:
 *   Importing `.polyblock.zip` retains every bundled extension pack and matching board profile
 *   inside the imported project's local scope (never mutates global libraries and remains immune
 *   to future global upgrades).
 */
import type { ProjectModel, TargetProfile } from '../../types/project';
import {
  targetProfileRegistry,
  validateTargetProfile,
} from '../capabilities/registry';
import { extensionRegistry } from '../extensions/registry';
import type { PolyExtensionPack } from '../extensions/types';
import { parseImportedProject } from '../projects/store';
import {
  buildPackDirectoryEntries,
  hydratePackFromManifestAndFiles,
  normalizeDirectoryTextEntries,
  type TextPathEntry,
} from './packArchive';
import { decodeZipEntryText, readZipBytes } from './zipReader';
import { buildZipBytes, type ZipEntryInput } from './zipWriter';

/**
 * Pure serialized `.polyblock.json` file format:
 * strictly references `targetProfileId` and `enabledCapabilities` by ID with ZERO inline packs/boards.
 */
export type PureProjectFileJson = Omit<
  ProjectModel,
  'localExtensions' | 'localTargetProfile'
>;

export interface ProjectArchiveBundleResult {
  fileName: string;
  entries: ZipEntryInput[];
  zipBytes: Uint8Array;
  includedPackIds: string[];
  includedBoardId: string;
}

export interface ImportedProjectResult {
  project: ProjectModel;
  /** Pack display names strictly locked into this project's local scope (from `.polyblock.zip`). */
  lockedPackNames: string[];
  /** Target board display name locked into this project (from `.polyblock.zip`), if present. */
  lockedBoardName?: string;
  /** Referenced capability pack IDs that are missing from both project scope and global library. */
  missingPackIds: string[];
}

function cloneJson<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function getBasePackId(capId: string): string {
  const dotIdx = capId.indexOf('.');
  return dotIdx > 0 ? capId.slice(0, dotIdx) : capId;
}

/**
 * Produces a 100% pure `.polyblock.json` payload with ZERO embedded extension packs or board specs.
 */
export function buildPureProjectJson(project: ProjectModel): PureProjectFileJson {
  const copy = cloneJson(project) as unknown as Record<string, unknown>;
  delete copy.localExtensions;
  delete copy.localTargetProfile;
  return copy as unknown as PureProjectFileJson;
}

/**
 * Finds capability pack IDs referenced by `project.enabledCapabilities` that cannot be resolved
 * from either the project's local extensions or the current global extension registry.
 */
export function findMissingProjectPackIds(
  project: ProjectModel,
  globalPacks: PolyExtensionPack[] = extensionRegistry.listAll(),
): string[] {
  const availableIds = new Set<string>([
    ...globalPacks.map((p) => p.id),
    ...(project.localExtensions ?? []).map((p) => p.id),
  ]);
  const missing: string[] = [];
  const seen = new Set<string>();
  for (const capId of project.enabledCapabilities) {
    const packId = getBasePackId(capId);
    if (!packId || seen.has(packId)) continue;
    seen.add(packId);
    if (!availableIds.has(packId)) {
      missing.push(packId);
    }
  }
  return missing;
}

/**
 * Exports a 100% self-contained, reproducible `.polyblock.zip` project archive:
 * - `project.polyblock.json` (pure project config + blocks, zero inline pack bodies)
 * - `extensions/<id>/{pack.polyext.json, mock/, libs/}` for EVERY pack referenced in `enabledCapabilities`
 *   (project-scoped override wins over global; ALL referenced packs included regardless of origin)
 *   plus any remaining project-scoped packs attached to this project
 * - `boards/<id>.polyboard.json` for the project's resolved target board profile
 */
export function buildProjectArchiveBundle(
  project: ProjectModel,
  globalPacks: PolyExtensionPack[] = extensionRegistry.listAll(),
): ProjectArchiveBundleResult {
  const pureProject = buildPureProjectJson(project);
  const entries: ZipEntryInput[] = [
    {
      path: 'project.polyblock.json',
      content: `${JSON.stringify(pureProject, null, 2)}\n`,
    },
  ];

  const localById = new Map<string, PolyExtensionPack>();
  for (const pack of project.localExtensions ?? []) {
    localById.set(pack.id, pack);
  }
  const globalById = new Map<string, PolyExtensionPack>();
  for (const pack of globalPacks) {
    globalById.set(pack.id, pack);
  }

  const collectedPacks = new Map<string, PolyExtensionPack>();
  // 1. All packs referenced in enabledCapabilities (project scope first, else global library)
  for (const capId of project.enabledCapabilities) {
    const packId = getBasePackId(capId);
    if (!packId || collectedPacks.has(packId)) continue;
    const resolved = localById.get(packId) ?? globalById.get(packId);
    if (resolved) {
      collectedPacks.set(packId, cloneJson(resolved));
    }
  }
  // 2. Any additional project-scoped packs attached to this project (even if temporarily toggled off)
  for (const [packId, pack] of localById.entries()) {
    if (!collectedPacks.has(packId)) {
      collectedPacks.set(packId, cloneJson(pack));
    }
  }

  const includedPackIds = Array.from(collectedPacks.keys()).sort((a, b) =>
    a.localeCompare(b),
  );
  for (const packId of includedPackIds) {
    const pack = collectedPacks.get(packId)!;
    const { entries: packEntries } = buildPackDirectoryEntries(
      pack,
      '../../schemas/polyext.schema.json',
    );
    for (const pe of packEntries) {
      entries.push({
        path: `extensions/${pack.id}/${pe.path}`,
        content: pe.content,
      });
    }
  }

  const resolvedProfile =
    project.localTargetProfile &&
    project.localTargetProfile.id === project.targetProfileId
      ? project.localTargetProfile
      : targetProfileRegistry.tryGet(project.targetProfileId);
  if (resolvedProfile) {
    entries.push({
      path: `boards/${resolvedProfile.id}.polyboard.json`,
      content: `${JSON.stringify(resolvedProfile, null, 2)}\n`,
    });
  }

  const safeProj = project.name.replace(/[\\/:*?"<>|]+/g, '_').trim() || 'project';
  return {
    fileName: `${safeProj}.polyblock.zip`,
    entries,
    zipBytes: buildZipBytes(entries),
    includedPackIds,
    includedBoardId: resolvedProfile?.id ?? '',
  };
}

/**
 * Parses a pure `.polyblock.json` file (no inline packs) and reports any missing pack IDs.
 */
export function parseImportedPureProjectFile(
  raw: unknown,
  fallbackName: string,
  existingProjectNames: string[] = [],
): ImportedProjectResult {
  const project = parseImportedProject(raw, fallbackName, existingProjectNames);
  return {
    project,
    lockedPackNames: [],
    missingPackIds: findMissingProjectPackIds(project),
  };
}

/**
 * Imports a standard PolyBlock project directory from relative-path text entries
 * (shared by BOTH `.polyblock.zip` archives and direct browser folder selection `<input webkitdirectory>`).
 * Uses Strategy 1 (Strict Version Pinning): locks all bundled `extensions/` and `boards/`
 * into the imported project's local scope without polluting global registries.
 */
export function parseImportedProjectFiles(
  rawEntries: TextPathEntry[],
  fallbackName: string,
  existingProjectNames: string[] = [],
): ImportedProjectResult {
  const entries = normalizeDirectoryTextEntries(rawEntries);
  const projectEntry =
    entries.find((e) => e.path.toLowerCase() === 'project.polyblock.json') ??
    entries.find(
      (e) =>
        !e.path.includes('/') && e.path.toLowerCase().endsWith('.polyblock.json'),
    );
  if (!projectEntry) {
    throw new Error('工程目录中未找到 project.polyblock.json');
  }

  let rawProject: unknown;
  try {
    rawProject = JSON.parse(projectEntry.text);
  } catch (err) {
    throw new Error(
      `project.polyblock.json 解析失败：${err instanceof Error ? err.message : String(err)}`,
    );
  }

  const baseProject = parseImportedProject(
    rawProject,
    fallbackName,
    existingProjectNames,
  );

  // Validate and strictly lock every `extensions/<packDir>/pack.polyext.json` (+ sibling `mock/` & `libs/`)
  // as well as any pure template-only `extensions/<name>.polyext.json`
  const lockedPacksMap = new Map<string, PolyExtensionPack>();
  const dirManifestEntries = entries
    .filter((e) => /^extensions\/[^/]+\/pack\.polyext\.json$/i.test(e.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const manifestEntry of dirManifestEntries) {
    const dirPrefix = manifestEntry.path.slice(
      0,
      manifestEntry.path.lastIndexOf('/') + 1,
    );
    let rawManifest: unknown;
    try {
      rawManifest = JSON.parse(manifestEntry.text);
    } catch (err) {
      throw new Error(
        `${manifestEntry.path} 解析失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const siblingFiles = new Map<string, string>();
    const lowerPrefix = dirPrefix.toLowerCase();
    for (const e of entries) {
      if (e === manifestEntry) continue;
      if (e.path.toLowerCase().startsWith(lowerPrefix)) {
        const rel = e.path.slice(dirPrefix.length).replace(/^\/+/, '');
        siblingFiles.set(rel.toLowerCase(), e.text);
      }
    }
    const validated = hydratePackFromManifestAndFiles(rawManifest, (relPath) =>
      siblingFiles.get(relPath.toLowerCase()),
    );
    lockedPacksMap.set(validated.id, validated);
  }

  // Also support pure template-only `extensions/<id>.polyext.json` (zero scripts)
  const flatExtEntries = entries
    .filter((e) => /^extensions\/[^/]+\.polyext\.json$/i.test(e.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  for (const extEntry of flatExtEntries) {
    let rawPack: unknown;
    try {
      rawPack = JSON.parse(extEntry.text);
    } catch (err) {
      throw new Error(
        `${extEntry.path} 解析失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    const validated = hydratePackFromManifestAndFiles(rawPack, null);
    lockedPacksMap.set(validated.id, validated);
  }
  const lockedPacks = Array.from(lockedPacksMap.values());

  // Strategy 1: validate and lock matching `boards/*.polyboard.json` to this project
  let lockedBoard: TargetProfile | undefined;
  const boardEntries = entries
    .filter((e) => /^boards\/[^/]+\.polyboard\.json$/i.test(e.path))
    .sort((a, b) => a.path.localeCompare(b.path));
  const parsedBoards: TargetProfile[] = [];
  for (const boardEntry of boardEntries) {
    let rawBoard: unknown;
    try {
      rawBoard = JSON.parse(boardEntry.text);
    } catch (err) {
      throw new Error(
        `${boardEntry.path} 解析失败：${err instanceof Error ? err.message : String(err)}`,
      );
    }
    parsedBoards.push(validateTargetProfile(rawBoard));
  }
  if (parsedBoards.length > 0) {
    lockedBoard =
      parsedBoards.find((b) => b.id === baseProject.targetProfileId) ??
      parsedBoards[0];
  }

  const finalProject: ProjectModel = {
    ...baseProject,
    localExtensions: lockedPacks,
    ...(lockedBoard
      ? {
          targetProfileId: lockedBoard.id,
          localTargetProfile: lockedBoard,
        }
      : {}),
  };

  // Ensure registry knows about default profiles before missing checks
  targetProfileRegistry.ensureInitialized();

  return {
    project: finalProject,
    lockedPackNames: lockedPacks.map((p) => p.name),
    lockedBoardName: lockedBoard?.name,
    missingPackIds: findMissingProjectPackIds(finalProject),
  };
}

/**
 * Imports a standard `.polyblock.zip` project archive using Strategy 1 (Strict Version Pinning).
 */
export async function parseImportedProjectArchive(
  zipBytes: Uint8Array,
  fallbackName: string,
  existingProjectNames: string[] = [],
): Promise<ImportedProjectResult> {
  const entries = await readZipBytes(zipBytes);
  return parseImportedProjectFiles(
    entries.map((e) => ({ path: e.path, text: decodeZipEntryText(e) })),
    fallbackName,
    existingProjectNames,
  );
}
