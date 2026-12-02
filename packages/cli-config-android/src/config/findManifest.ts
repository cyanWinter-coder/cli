/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import glob from 'fast-glob';
import fs from 'fs';
import {unixifyPaths} from '@react-native-community/cli-tools';
import {rankAndroidPaths, type RankedCandidate} from './discoveryPriority';
import {parsePackageNameFromAndroidManifestFile} from './getAndroidProject';

export const MANIFEST_GLOB_PATTERN = '**/AndroidManifest.xml';

export const MANIFEST_IGNORE_PATTERNS = [
  '**/build/**',
  '**/debug/**',
  'Examples/**',
  'examples/**',
  '**/sdks/hermes/android/**',
  '**/src/androidTest/**',
  '**/src/test/**',
  '**/.cxx/**',
] as const;

export interface ManifestCandidate extends RankedCandidate {
  /** Package declared via `package="..."`, or `null` when absent/unparseable. */
  packageName: string | null;
}

export interface FindManifestOptions {
  /**
   * Absolute path of the primary Gradle module (usually the resolved `app`
   * module or the library root). Manifests inside it get top module priority.
   */
  preferredModuleDir?: string | null;
}

/**
 * Finds every AndroidManifest.xml under `folder` (excluding build outputs,
 * test sources and example projects) and ranks them by project-root/module
 * locality followed by source-set priority (`src/main` before flavor/debug
 * overlays). The returned list is deterministic, best candidate first.
 */
export function findManifestCandidates(
  folder: string,
  options: FindManifestOptions = {},
): ManifestCandidate[] {
  const manifestPaths = glob.sync(MANIFEST_GLOB_PATTERN, {
    cwd: unixifyPaths(folder),
    ignore: [...MANIFEST_IGNORE_PATTERNS],
  });

  const ranked = rankAndroidPaths(
    manifestPaths.map((relativePath) => ({relativePath})),
    folder,
    {preferredModuleDir: options.preferredModuleDir},
  );

  return ranked.map((candidate) => {
    let packageName: string | null = null;
    try {
      const manifestContents = fs.readFileSync(candidate.path, 'utf8');
      packageName = parsePackageNameFromAndroidManifestFile(manifestContents);
    } catch {
      // An unreadable manifest is still a candidate path; package resolution
      // falls back to the Gradle namespace elsewhere.
      packageName = null;
    }

    return {...candidate, packageName};
  });
}

/**
 * Finds the highest-priority AndroidManifest.xml under `folder`.
 *
 * This is the compatibility entry point: single-module projects, the legacy
 * `src/AndroidManifest.xml` layout and flavor source sets all resolve to the
 * same manifest as before. When several manifests tie at the top priority
 * (e.g. a monorepo with multiple application modules), use
 * {@link findManifestCandidates} to inspect the competing paths instead.
 */
export default function findManifest(
  folder: string,
  options?: FindManifestOptions,
): string | null {
  const candidates = findManifestCandidates(folder, options);
  return candidates.length > 0 ? candidates[0].path : null;
}
