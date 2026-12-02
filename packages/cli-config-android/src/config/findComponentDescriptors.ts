import fs from 'fs';
import path from 'path';
import glob from 'fast-glob';
import {extractComponentDescriptors} from './extractComponentDescriptors';
import {unixifyPaths} from '@react-native-community/cli-tools';
import {classifyAndroidPath} from './discoveryPriority';

export interface ComponentDescriptorSource {
  /** Absolute path of the JavaScript/TypeScript source file. */
  path: string;
  /** Path relative to the package root, as returned by fast-glob. */
  relativePath: string;
  /** Descriptors extracted from this file (at most one per file today). */
  descriptors: string[];
  /**
   * Priority of the source root: files inside the configured
   * `codegenConfig.jsSrcsDir` (or the conventional `src` tree when no
   * `jsSrcsDir` is configured) rank first.
   */
  rank: number;
}

interface CodegenConfig {
  codegenConfig?: {
    jsSrcsDir?: string;
  };
}

function readJsSrcsDir(packageRoot: string): string | null {
  try {
    const packageJson = fs.readFileSync(
      path.join(packageRoot, 'package.json'),
      'utf8',
    );
    const {codegenConfig} = JSON.parse(packageJson) as CodegenConfig;
    return codegenConfig?.jsSrcsDir ?? null;
  } catch {
    // no jsSrcsDir, continue with default glob pattern
    return null;
  }
}

/**
 * Scans the package's JavaScript/TypeScript sources for codegen native
 * component descriptors and returns the contributing files with their
 * extracted descriptors and source-root priority, in glob order.
 *
 * The scan scope and extraction are identical to
 * {@link findComponentDescriptors}; the per-source breakdown lets callers
 * attribute descriptors to a concrete path when a monorepo package root
 * contains several candidate source roots.
 */
export function findComponentDescriptorSources(
  packageRoot: string,
): ComponentDescriptorSource[] {
  const jsSrcsDir = readJsSrcsDir(packageRoot);
  const globPattern = jsSrcsDir
    ? `${jsSrcsDir}/**/*{.js,.jsx,.ts,.tsx}`
    : '**/*{.js,.jsx,.ts,.tsx}';
  const files = glob.sync(globPattern, {
    cwd: unixifyPaths(packageRoot),
    onlyFiles: true,
    ignore: ['**/node_modules/**'],
  });

  return files.map((filePath) => {
    const contents = fs.readFileSync(path.join(packageRoot, filePath), 'utf8');
    const descriptor = extractComponentDescriptors(contents);
    const classified = classifyAndroidPath(filePath);
    const insideConfiguredSrcsDir = jsSrcsDir
      ? filePath === jsSrcsDir || filePath.startsWith(`${jsSrcsDir}/`)
      : classified.module === '' &&
        (filePath.startsWith('src/') || filePath === 'src');

    return {
      path: path.join(packageRoot, filePath),
      relativePath: filePath,
      descriptors: descriptor ? [descriptor] : [],
      rank: insideConfiguredSrcsDir ? 0 : 1,
    };
  });
}

export function findComponentDescriptors(packageRoot: string) {
  const sources = findComponentDescriptorSources(packageRoot);
  const codegenComponent = sources.flatMap((source) => source.descriptors);

  // Filter out duplicates as it happens that libraries contain multiple outputs due to package publishing.
  // TODO: consider using "codegenConfig" to avoid this.
  return Array.from(new Set(codegenComponent as string[]));
}
