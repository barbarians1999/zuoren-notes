export interface FolderRootItem {
  path: string;
  name: string;
  duplicate: boolean;
  parentHint: string;
  lastSubfolderName: string;
}

export function folderBaseName(folderPath: string): string;
export function folderParentHint(folderPath: string): string;
export function buildFolderItems(roots: string[], rootDirectories?: Record<string, string>): FolderRootItem[];
export function mergeFolderRoot(roots: string[], nextRoot: string, limit?: number): string[];
export function removeFolderRoot(roots: string[], activeRoot: string, targetRoot: string): { roots: string[]; nextActiveRoot: string };
export function rememberRootDirectory(map: Record<string, string>, root: string, directory: string): Record<string, string>;
export function resolveRootDirectory(map: Record<string, string>, root: string): string;
export function pruneRootDirectories(map: Record<string, string>, roots: string[]): Record<string, string>;
export function remapFolderRoots(
  roots: string[],
  rootDirectories: Record<string, string>,
  oldPath: string,
  newPath: string,
): { roots: string[]; rootDirectories: Record<string, string> };
