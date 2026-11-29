import {
  buildExtensionPackExportArtifact,
  type TextPathEntry,
} from '../core/export/packArchive';
import type { PolyExtensionPack } from '../core/extensions/types';

export function triggerFileDownload(
  filename: string,
  content: string,
  mime: string,
): void {
  const blob = new Blob([content], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function triggerJsonDownload(filename: string, data: unknown): void {
  triggerFileDownload(
    filename,
    JSON.stringify(data, null, 2),
    'application/json;charset=utf-8',
  );
}

export function triggerBinaryDownload(
  filename: string,
  bytes: Uint8Array,
  mime: string,
): void {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const blob = new Blob([copy], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

/**
 * Downloads an extension pack using its canonical standalone format:
 * - `.polyext.zip` (`pack.polyext.json` + standalone `mock/` & `libs/` scripts) when the pack carries scripts
 * - `.polyext.json` when the pack is a pure template-only pack without external script files
 */
export function triggerExtensionPackDownload(
  pack: PolyExtensionPack,
  overrideBaseName?: string,
): string {
  const artifact = buildExtensionPackExportArtifact(pack);
  const fileName = overrideBaseName
    ? `${overrideBaseName}.${artifact.kind === 'zip' ? 'polyext.zip' : 'polyext.json'}`
    : artifact.fileName;
  if (artifact.kind === 'zip' && artifact.zipBytes) {
    triggerBinaryDownload(fileName, artifact.zipBytes, 'application/zip');
  } else {
    triggerJsonDownload(fileName, artifact.manifestJson);
  }
  return fileName;
}

/**
 * Reads a browser `<input webkitdirectory>` FileList into relative-path UTF-8 text entries
 * consumable by `parseImportedExtensionPackFiles` and `parseImportedProjectFiles`.
 */
export async function readDirectoryFileList(
  fileList: FileList | File[],
): Promise<{ rootFolderName: string; entries: TextPathEntry[] }> {
  const files = Array.from(fileList);
  const entries: TextPathEntry[] = [];
  let rootFolderName = '';

  for (const file of files) {
    const relPath = (
      (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
      file.name
    ).replace(/\\/g, '/');
    if (!rootFolderName && relPath.includes('/')) {
      rootFolderName = relPath.split('/')[0];
    }
    const lower = relPath.toLowerCase();
    // Skip obvious binary / VCS / OS metadata files inside a user folder
    if (
      lower.includes('/.git/') ||
      lower.startsWith('.git/') ||
      lower.includes('/node_modules/') ||
      lower.endsWith('.ds_store') ||
      lower.endsWith('thumbs.db')
    ) {
      continue;
    }
    const text = await file.text();
    entries.push({ path: relPath, text });
  }

  return { rootFolderName, entries };
}
