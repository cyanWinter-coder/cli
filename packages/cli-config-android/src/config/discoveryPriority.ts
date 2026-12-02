/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import path from 'path';

/**
 * The Gradle source set a discovered file belongs to.
 *
 * `main` covers both the standard `src/main/...` location and the legacy
 * `src/AndroidManifest.xml` / `src/<File>.java` layout used by older React
 * Native libraries. `build-type` covers debug/release and product flavors
 * (e.g. `src/e2e`). `test` covers `src/test` and `src/androidTest`.
 */
export type SourceSetKind = 'main' | 'build-type' | 'test';

export interface ClassifiedAndroidPath {
  /** POSIX-style path relative to the glob root, as returned by fast-glob. */
  relativePath: string;
  /**
   * Name of the source set directory (`main`, `debug`, `release`, `e2e`,
   * `androidTest`, ...). Empty for legacy files placed directly under `src`.
   */
  sourceSet: string;
  sourceSetKind: SourceSetKind;
  /**
   * Gradle module directory the file belongs to (the path segment directly
   * before `src`, e.g. `app` for `android/app/src/main/...`). Empty when the
   * glob root itself is the module (`src/main/...`).
   */
  module: string;
}

export interface RankedCandidate {
  relativePath: string;
  /** Absolute path resolved against the discovery folder. */
  path: string;
  sourceSet: string;
  sourceSetKind: SourceSetKind;
  module: string;
  /**
   * Composite, lower-is-better rank. Module locality is the primary key
   * (the project's root application module wins over sibling modules),
   * followed by source-set priority (`main` before flavors/tests) and a
   * deterministic path tie-break.
   */
  rank: number;
}

const SOURCE_SET_RANK: Record<SourceSetKind, number> = {
  main: 0,
  'build-type': 1,
  test: 2,
};

/**
 * Splits a glob-returned relative path into Gradle module / source-set parts.
 * Glob results use forward slashes, so classification is done on `/` segments
 * independently of the host platform.
 */
export function classifyAndroidPath(
  relativePath: string,
): ClassifiedAndroidPath {
  const segments = relativePath.split('/').filter((segment) => segment !== '');
  const srcIndex = segments.indexOf('src');

  if (srcIndex === -1) {
    return {
      relativePath,
      sourceSet: '',
      sourceSetKind: 'build-type',
      module: '',
    };
  }

  const module = srcIndex > 0 ? segments[srcIndex - 1] : '';
  const afterSrc = segments.slice(srcIndex + 1);

  // Legacy layout: the file lives directly in `src` (e.g. `src/AndroidManifest.xml`).
  if (afterSrc.length <= 1) {
    return {
      relativePath,
      sourceSet: 'main',
      sourceSetKind: 'main',
      module,
    };
  }

  const sourceSet = afterSrc[0];
  let sourceSetKind: SourceSetKind;
  if (sourceSet === 'main') {
    sourceSetKind = 'main';
  } else if (sourceSet === 'test' || sourceSet === 'androidTest') {
    sourceSetKind = 'test';
  } else {
    sourceSetKind = 'build-type';
  }

  return {relativePath, sourceSet, sourceSetKind, module};
}

/**
 * Module locality rank. The module the caller pointed at explicitly
 * (`preferredModuleDir`, normally the resolved `app` module or the library
 * root) always wins; the glob root itself is a module in the flat/legacy
 * layout; a module conventionally named `app` is the project's application
 * module and beats other sibling modules in a monorepo; everything else is
 * a nested/library module.
 */
export function getModuleRank(
  classified: ClassifiedAndroidPath,
  folder: string,
  preferredModuleDir?: string | null,
): number {
  const absolutePath = path.join(folder, classified.relativePath);

  if (preferredModuleDir && isPathInside(absolutePath, preferredModuleDir)) {
    return 0;
  }

  if (classified.module === '') {
    // The glob folder itself is the Gradle module (paths start with `src/`).
    return 0;
  }

  if (classified.module === 'app') {
    return 1;
  }

  return 2;
}

export function isPathInside(childPath: string, parentPath: string): boolean {
  const relative = path.relative(parentPath, childPath);
  return (
    relative === '' ||
    (relative !== '..' &&
      !relative.startsWith(`..${path.sep}`) &&
      !path.isAbsolute(relative))
  );
}

/**
 * Ranks glob candidates by project-root/module locality first and source set
 * second, with a lexicographic path tie-break so resolution is deterministic
 * (and therefore cacheable / reproducible) across filesystems and glob orders.
 */
export function rankAndroidPaths<T extends {relativePath: string}>(
  candidates: T[],
  folder: string,
  options: {preferredModuleDir?: string | null} = {},
): Array<T & RankedCandidate> {
  return candidates
    .map((candidate) => {
      const classified = classifyAndroidPath(candidate.relativePath);
      const moduleRank = getModuleRank(
        classified,
        folder,
        options.preferredModuleDir,
      );
      const sourceSetRank = SOURCE_SET_RANK[classified.sourceSetKind];
      const rank = moduleRank * 100 + sourceSetRank * 10;

      return {
        ...candidate,
        ...classified,
        path: path.join(folder, candidate.relativePath),
        rank,
      };
    })
    .sort((a, b) => {
      if (a.rank !== b.rank) {
        return a.rank - b.rank;
      }
      return a.relativePath < b.relativePath
        ? -1
        : a.relativePath > b.relativePath
        ? 1
        : 0;
    });
}

/**
 * Returns the candidates sharing the best (lowest) rank. When this set contains
 * more than one distinct value for the dimension being resolved, the caller
 * has a genuine conflict and should surface the candidate paths instead of
 * silently picking one.
 */
export function getTopRankCandidates<T extends {rank: number}>(
  ranked: T[],
): T[] {
  if (ranked.length === 0) {
    return [];
  }
  const topRank = ranked[0].rank;
  return ranked.filter((candidate) => candidate.rank === topRank);
}
