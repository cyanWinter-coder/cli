/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import fs from 'fs';
import glob from 'fast-glob';
import path from 'path';
import {unixifyPaths} from '@react-native-community/cli-tools';
import {rankAndroidPaths, type RankedCandidate} from './discoveryPriority';

export function getMainActivityFiles(
  folder: string,
  includePackage: boolean = true,
) {
  let patternArray = [];

  if (includePackage) {
    patternArray.push('Package.java', 'Package.kt');
  } else {
    patternArray.push('.java', '.kt');
  }

  return glob.sync(`**/*{${patternArray.join(',')}}`, {
    cwd: unixifyPaths(folder),
    onlyFiles: true,
    ignore: ['**/.cxx/**'],
  });
}

export interface PackageClassCandidate extends RankedCandidate {
  /** The class name captured by the ReactPackage regex. */
  className: string;
  /** `java` or `kotlin`, derived from the file extension. */
  language: 'java' | 'kotlin';
  /**
   * Scan pass that produced the match: `package-named` covers files named
   * `*Package.java`/`*Package.kt`; `all-sources` is the fallback that scans
   * every Java/Kotlin source file.
   */
  pass: 'package-named' | 'all-sources';
}

/**
 * Scans `folder` for ReactPackage/TurboReactPackage implementations and
 * returns every match ranked by project-root/module locality and source-set
 * priority. The two-pass strategy is preserved: files named like
 * `*Package.{java,kt}` are scanned first, and the all-sources fallback only
 * runs when that pass found nothing. The Expo module config short-circuit is
 * preserved as well.
 */
export function findPackageClassCandidates(
  folder: string,
  options: {preferredModuleDir?: string | null} = {},
): PackageClassCandidate[] {
  const packageNamedFiles = getMainActivityFiles(folder);
  const packageNamedMatches = collectPackageClassMatches(
    packageNamedFiles,
    folder,
    'package-named',
    options.preferredModuleDir,
  );

  if (packageNamedMatches.length > 0) {
    return packageNamedMatches;
  }

  /*
    When module contains `expo-module.config.json` we return an empty list
    because expo modules follow other practices and don't implement
    ReactPackage/TurboReactPackage directly, so it doesn't make sense
    to scan and read hundreds of files to get package class name.

    Exception is `expo` package itself which contains `expo-module.config.json`
    and implements `ReactPackage/TurboReactPackage`.

    Following logic is done due to performance optimization.
  */

  if (fs.existsSync(path.join(folder, '..', 'expo-module.config.json'))) {
    return [];
  }

  const allSourceFiles = getMainActivityFiles(folder, false);
  return collectPackageClassMatches(
    allSourceFiles,
    folder,
    'all-sources',
    options.preferredModuleDir,
  );
}

/**
 * Returns the class name of the highest-priority ReactPackage implementation
 * under `folder`. This is the compatibility entry point used by dependency
 * config discovery; use {@link findPackageClassCandidates} to inspect
 * competing Kotlin/Java or multi-module candidates on conflict.
 */
export default function getPackageClassName(folder: string): string | null {
  const candidates = findPackageClassCandidates(folder);
  return candidates.length > 0 ? candidates[0].className : null;
}

function collectPackageClassMatches(
  files: string[],
  folder: string,
  pass: PackageClassCandidate['pass'],
  preferredModuleDir?: string | null,
): PackageClassCandidate[] {
  const matches = files
    .map((filePath) => ({
      relativePath: filePath,
      contents: fs.readFileSync(path.join(folder, filePath), 'utf8'),
    }))
    .map(({relativePath, contents}) => ({
      relativePath,
      match: matchClassName(contents),
    }))
    .filter(
      (entry): entry is {relativePath: string; match: RegExpMatchArray} =>
        entry.match != null,
    );

  const ranked = rankAndroidPaths(
    matches.map((entry) => ({relativePath: entry.relativePath})),
    folder,
    {preferredModuleDir},
  );

  const matchByPath = new Map(
    matches.map((entry) => [entry.relativePath, entry.match]),
  );

  return ranked.map((candidate) => {
    const match = matchByPath.get(candidate.relativePath)!;
    return {
      ...candidate,
      className: match[1],
      language: candidate.relativePath.endsWith('.kt') ? 'kotlin' : 'java',
      pass,
    };
  });
}

export function matchClassName(file: string) {
  const nativeModuleMatch = file.match(
    /class\s+(\w+[^(\s]*)[\s\w():]*(\s+implements\s+|:)[\s\w():,]*[^{]*ReactPackage/,
  );
  // We first check for implementation of ReactPackage to find native
  // modules and then for subclasses of TurboReactPackage to find turbo modules.
  if (nativeModuleMatch) {
    return nativeModuleMatch;
  } else {
    return file.match(
      /class\s+(\w+[^(\s]*)[\s\w():]*(\s+extends\s+|:)[\s\w():,]*[^{]*(Turbo|Base)ReactPackage/,
    );
  }
}
