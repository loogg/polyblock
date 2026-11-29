import packsManifest from '../../packs/manifest.json';
import sampleExtensionManifestRaw from '../../templates/sample-extension/pack.polyext.json';
import {
  applyAssetManifest,
  type AssetManifest,
} from '../assets/manifestLoader';
import { hydratePackFromManifestAndFiles } from '../export/packArchive';
import type { PolyExtensionPack } from './types';

const rawPackManifests = import.meta.glob<unknown>(
  '../../packs/*/pack.polyext.json',
  {
    eager: true,
    import: 'default',
  },
);

const rawPackScriptFiles = import.meta.glob<string>(
  '../../packs/*/{mock,libs}/**/*',
  {
    eager: true,
    query: '?raw',
    import: 'default',
  },
);

const rawSampleScriptFiles = import.meta.glob<string>(
  '../../templates/sample-extension/{mock,libs}/**/*',
  {
    eager: true,
    query: '?raw',
    import: 'default',
  },
);

function normalizeGlobPath(p: string): string {
  return p.replace(/\\/g, '/');
}

function buildPackDirFileLookup(
  globMap: Record<string, string>,
  dirPrefix: string,
): (relPath: string) => string | undefined {
  const byRelLower = new Map<string, string>();
  const normPrefix = normalizeGlobPath(dirPrefix);
  for (const [rawPath, text] of Object.entries(globMap)) {
    const norm = normalizeGlobPath(rawPath);
    if (!norm.startsWith(normPrefix)) continue;
    const rel = norm.slice(normPrefix.length).replace(/^\/+/, '');
    byRelLower.set(rel.toLowerCase(), text);
  }
  return (relPath: string) => byRelLower.get(relPath.toLowerCase());
}

const allDiscoveredPacks: PolyExtensionPack[] = Object.entries(rawPackManifests)
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([manifestPath, rawManifest]) => {
    const norm = normalizeGlobPath(manifestPath);
    const dirPrefix = norm.slice(0, norm.lastIndexOf('/') + 1);
    return hydratePackFromManifestAndFiles(
      rawManifest,
      buildPackDirFileLookup(rawPackScriptFiles, dirPrefix),
    );
  });

export const PACKS_MANIFEST: AssetManifest = packsManifest as AssetManifest;

export const DISCOVERED_PACK_IDS: string[] = allDiscoveredPacks.map((p) => p.id);

/**
 * Default seed extension packs auto-discovered from `src/packs/<id>/pack.polyext.json`
 * + sibling standalone `mock/` & `libs/` script files, hydrated through the exact same
 * `hydratePackFromManifestAndFiles` pipeline as imported `.polyext.zip` archives,
 * and deterministically ordered via `src/packs/manifest.json`.
 */
export const DEFAULT_EXTENSION_PACKS: PolyExtensionPack[] = applyAssetManifest(
  allDiscoveredPacks,
  (p) => p.id,
  PACKS_MANIFEST,
);

/** Clean downloadable starter template for authoring custom extension packs (`.polyext.zip`). */
export const SAMPLE_CUSTOM_EXTENSION_TEMPLATE: PolyExtensionPack =
  hydratePackFromManifestAndFiles(
    sampleExtensionManifestRaw,
    buildPackDirFileLookup(
      rawSampleScriptFiles,
      '../../templates/sample-extension/',
    ),
  );
