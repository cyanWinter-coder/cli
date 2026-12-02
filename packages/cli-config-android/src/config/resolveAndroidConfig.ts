/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import fs from 'fs';
import path from 'path';
import {
  AndroidDependencyParams,
  AndroidProjectParams,
} from '@react-native-community/cli-types';
import findAndroidDir from './findAndroidDir';
import {findManifestCandidates, type ManifestCandidate} from './findManifest';
import {
  findPackageClassCandidates,
  type PackageClassCandidate,
} from './findPackageClassName';
import {findComponentDescriptorSources} from './findComponentDescriptors';
import {findBuildGradle} from './findBuildGradle';
import getMainActivity from './getMainActivity';
import {resolveAppName} from './resolveAppName';
import {getTopRankCandidates} from './discoveryPriority';
import {
  parseNamespaceFromBuildGradleFile,
  parseApplicationIdFromBuildGradleFile,
  parsePackageNameFromAndroidManifestFile,
} from './getAndroidProject';

/**
 * A single path considered while resolving Android configuration. On a
 * conflict, the competing top-priority candidates are returned as these
 * objects so callers can surface (or let the user disambiguate via
 * `manifestPath` / `packageName`) the exact candidate paths.
 */
export interface AndroidConfigCandidate {
  kind:
    | 'android-dir'
    | 'manifest'
    | 'build-gradle'
    | 'package-class'
    | 'component-source';
  /** Absolute path of the candidate file or directory. */
  path: string;
  /** Parsed value associated with the candidate (package/class/descriptor). */
  value?: string | null;
  /** Lower-is-better priority assigned by the root/source-set ranking. */
  priority: number;
  detail?: string;
}

export interface AndroidConfigConflict {
  /** Discovery dimension where equally-priority candidates disagree. */
  dimension: 'package-name' | 'package-class';
  /** The tied, best-priority candidate paths. */
  candidates: AndroidConfigCandidate[];
}

/**
 * The complete, usable Android identity resolved from the filesystem. This
 * mirrors the fields produced by `projectConfig`/`dependencyConfig` discovery
 * and additionally carries the selected package-class/descriptor locations.
 */
export interface ResolvedAndroidConfig {
  root: string;
  sourceDir: string;
  appName: string;
  manifestPath: string | null;
  buildGradlePath: string | null;
  packageName: string;
  applicationId: string;
  mainActivity: string | null;
  packageClassName: string | null;
  packageClassPath: string | null;
  componentDescriptors: string[];
}

export type AndroidConfigResolutionStatus =
  | 'resolved'
  | 'conflict'
  | 'incomplete';

export interface AndroidConfigResolution {
  status: AndroidConfigResolutionStatus;
  /** Best-effort resolved config. `null` when resolution is incomplete. */
  config: ResolvedAndroidConfig | null;
  /** Every candidate considered, ranked best-first. */
  candidates: AndroidConfigCandidate[];
  /** Convenience list of absolute candidate paths (ranked best-first). */
  candidatePaths: string[];
  /** Non-empty when top-priority candidates disagree. */
  conflicts: AndroidConfigConflict[];
  /** Human-readable reason when `status === 'incomplete'`. */
  reason?: string;
}

export interface ResolveAndroidConfigOptions {
  /**
   * `project` (the RN application) requires a package name; `dependency`
   * (a linked library) additionally requires a ReactPackage class.
   */
  mode?: 'project' | 'dependency';
}

type ResolveParams = AndroidProjectParams | AndroidDependencyParams;

/**
 * Process-local cache of *complete* resolutions keyed by the inputs that
 * affect discovery. Conflict and incomplete resolutions are deliberately not
 * stored: after the filesystem is fixed (e.g. a missing manifest/source set is
 * added) the next call re-runs discovery instead of returning a stale
 * partial result.
 */
const resolutionCache = new Map<string, AndroidConfigResolution>();

/** Clears the resolution cache (mainly useful for tests). */
export function clearAndroidConfigCache(): void {
  resolutionCache.clear();
}

function getCacheKey(
  root: string,
  params: ResolveParams,
  mode: 'project' | 'dependency',
): string {
  return JSON.stringify({
    root,
    mode,
    sourceDir: params.sourceDir ?? null,
    appName: 'appName' in params ? params.appName ?? null : null,
    manifestPath: params.manifestPath ?? null,
    packageName: params.packageName ?? null,
  });
}

/**
 * Priority-aware Android configuration discovery for monorepos and mixed
 * Kotlin/Java trees.
 *
 * Resolution order:
 * 1. The Android source directory (`sourceDir` user config or `<root>/android`).
 * 2. The primary Gradle module: the configured `appName`, the conventional
 *    `app` module, or the source directory itself for flat/library layouts.
 * 3. Manifests ranked by module locality (project root module first) and
 *    source set (`src/main`/legacy before flavors and test sets).
 * 4. Package name from the winning manifest's `package=` or its module's
 *    Gradle `namespace`; user `packageName` always overrides.
 * 5. ReactPackage class candidates ranked across modules and `java`/`kotlin`
 *    source roots; codegen component descriptors via the unchanged scan.
 *
 * When the best priority tier contains disagreeing values, the result is
 * `conflict` and carries the competing `candidatePaths`. When required data
 * cannot be found, the result is `incomplete` and is not cached.
 */
export function resolveAndroidConfig(
  root: string,
  userConfig: ResolveParams = {},
  options: ResolveAndroidConfigOptions = {},
): AndroidConfigResolution {
  const mode = options.mode ?? 'project';
  const cacheKey = getCacheKey(root, userConfig, mode);
  const cached = resolutionCache.get(cacheKey);
  if (cached) {
    return cached;
  }

  const resolution = computeAndroidConfigResolution(root, userConfig, mode);

  // Only complete, unambiguous resolutions are memoized.
  if (resolution.status === 'resolved') {
    resolutionCache.set(cacheKey, resolution);
  }

  return resolution;
}

function incomplete(
  sourceDir: string | null,
  reason: string,
  candidates: AndroidConfigCandidate[] = [],
): AndroidConfigResolution {
  return {
    status: 'incomplete',
    config: null,
    candidates,
    candidatePaths: candidates.map((candidate) => candidate.path),
    conflicts: [],
    reason: sourceDir ? `${reason} (${sourceDir})` : reason,
  };
}

function toManifestCandidate(
  candidate: ManifestCandidate,
): AndroidConfigCandidate {
  const sourceSetLabel =
    candidate.sourceSet ||
    (candidate.sourceSetKind === 'main' ? 'main(legacy)' : '');
  return {
    kind: 'manifest',
    path: candidate.path,
    value: candidate.packageName,
    priority: candidate.rank,
    detail: `${
      candidate.module ? `${candidate.module}/` : ''
    }src/${sourceSetLabel}/AndroidManifest.xml`,
  };
}

function toPackageClassCandidate(
  candidate: PackageClassCandidate,
): AndroidConfigCandidate {
  return {
    kind: 'package-class',
    path: candidate.path,
    value: candidate.className,
    priority: candidate.rank,
    detail: `${candidate.language} · ${candidate.pass} · ${
      candidate.module ? `${candidate.module}/` : ''
    }src/${candidate.sourceSet}`,
  };
}

/**
 * Resolves the effective package name for a manifest candidate: the manifest
 * `package=` attribute first, then the `namespace` of the Gradle module that
 * owns the manifest (handles modern projects where the manifest omits
 * `package`).
 */
function resolveCandidatePackageName(
  candidate: ManifestCandidate,
  sourceDir: string,
): string | null {
  if (candidate.packageName) {
    return candidate.packageName;
  }

  const moduleDir = candidate.module
    ? path.join(sourceDir, candidate.module)
    : sourceDir;
  const moduleGradlePath = findBuildGradle(moduleDir, '');
  if (!moduleGradlePath) {
    return null;
  }

  try {
    const buildGradle = fs.readFileSync(moduleGradlePath, 'utf8');
    return parseNamespaceFromBuildGradleFile(buildGradle);
  } catch {
    return null;
  }
}

function readManifestPackage(manifestPath: string | null): string | null {
  if (!manifestPath) {
    return null;
  }
  try {
    return parsePackageNameFromAndroidManifestFile(
      fs.readFileSync(manifestPath, 'utf8'),
    );
  } catch {
    return null;
  }
}

function computeAndroidConfigResolution(
  root: string,
  userConfig: ResolveParams,
  mode: 'project' | 'dependency',
): AndroidConfigResolution {
  const candidates: AndroidConfigCandidate[] = [];

  const sourceRelativeDir = userConfig.sourceDir || findAndroidDir(root);
  if (!sourceRelativeDir) {
    return incomplete(
      null,
      `No Android directory found under ${root}. Set \`project.android.sourceDir\` if your Android files live elsewhere.`,
    );
  }

  const sourceDir = path.join(root, sourceRelativeDir);
  const userAppName = 'appName' in userConfig ? userConfig.appName : undefined;
  const appName = resolveAppName(sourceDir, userAppName);
  // Only an explicit app module is used as the locality hint. In the flat /
  // library layout the source directory itself is the module and candidates
  // starting with `src/` already get top module rank structurally; passing
  // sourceDir here would make every sibling module look local.
  const preferredModuleDir = appName ? path.join(sourceDir, appName) : null;

  candidates.push({
    kind: 'android-dir',
    path: sourceDir,
    priority: -1,
    detail: appName ? `primary module: ${appName}` : 'root/flat module',
  });

  // ---- Manifests (priority by module root, then source set) ----
  let manifestPath: string | null = null;
  let manifestCandidates: ManifestCandidate[] = [];

  if (userConfig.manifestPath) {
    manifestPath = path.join(sourceDir, userConfig.manifestPath);
    candidates.push({
      kind: 'manifest',
      path: manifestPath,
      priority: -2,
      detail: 'user-configured manifestPath',
      value: readManifestPackage(manifestPath),
    });
  } else {
    manifestCandidates = findManifestCandidates(sourceDir, {
      preferredModuleDir,
    });
    candidates.push(...manifestCandidates.map(toManifestCandidate));
    manifestPath =
      manifestCandidates.length > 0 ? manifestCandidates[0].path : null;
  }

  // ---- Gradle build file of the primary module ----
  const buildGradlePath = findBuildGradle(sourceDir, appName);
  if (buildGradlePath) {
    candidates.push({
      kind: 'build-gradle',
      path: buildGradlePath,
      priority: 0,
      detail: appName ? `module ${appName}` : 'root module',
    });
  }

  // ---- Package name / namespace with conflict detection ----
  const conflicts: AndroidConfigConflict[] = [];
  let packageName: string | null = userConfig.packageName ?? null;

  if (!packageName) {
    if (userConfig.manifestPath) {
      packageName = readManifestPackage(manifestPath);
      if (!packageName && buildGradlePath) {
        packageName = readGradleNamespace(buildGradlePath);
      }
    } else if (manifestCandidates.length > 0) {
      const topManifests = getTopRankCandidates(manifestCandidates);
      const resolved = topManifests.map((candidate) => ({
        candidate,
        packageName: resolveCandidatePackageName(candidate, sourceDir),
      }));
      const distinctPackageNames = new Set(
        resolved
          .map((entry) => entry.packageName)
          .filter((name): name is string => Boolean(name)),
      );

      if (distinctPackageNames.size > 1) {
        conflicts.push({
          dimension: 'package-name',
          candidates: resolved.map((entry) => ({
            kind: 'manifest' as const,
            path: entry.candidate.path,
            value: entry.packageName,
            priority: entry.candidate.rank,
            detail: `conflicting package: ${entry.packageName ?? 'unknown'}`,
          })),
        });
      }

      // Best-effort winner for the config payload (top rank, path tie-break).
      packageName =
        resolved[0]?.packageName ??
        resolveCandidatePackageName(manifestCandidates[0], sourceDir);

      // Fall back to the primary module's Gradle namespace when the ranked
      // manifests carried no package identity at all.
      if (!packageName && buildGradlePath) {
        packageName = readGradleNamespace(buildGradlePath);
      }
    } else if (buildGradlePath) {
      packageName = readGradleNamespace(buildGradlePath);
    }
  }

  // ---- applicationId (Gradle applicationId overrides the package name) ----
  let applicationId = packageName;
  if (buildGradlePath) {
    const parsedApplicationId =
      parseApplicationIdFromBuildGradleFile(buildGradlePath);
    if (parsedApplicationId) {
      applicationId = parsedApplicationId;
    }
  }

  // ---- Main/launcher activity ----
  const mainActivity = manifestPath ? getMainActivity(manifestPath) : null;

  // ---- ReactPackage class candidates (mixed Kotlin/Java + multi-module) ----
  const packageClassCandidates = findPackageClassCandidates(sourceDir, {
    preferredModuleDir,
  });
  candidates.push(...packageClassCandidates.map(toPackageClassCandidate));

  const topClasses = getTopRankCandidates(packageClassCandidates);
  const distinctClassNames = new Set(
    topClasses.map((candidate) => candidate.className),
  );
  if (topClasses.length > 1 && distinctClassNames.size > 1) {
    conflicts.push({
      dimension: 'package-class',
      candidates: topClasses.map(toPackageClassCandidate),
    });
  }

  const packageClassName =
    packageClassCandidates.length > 0
      ? packageClassCandidates[0].className
      : null;
  const packageClassPath =
    packageClassCandidates.length > 0 ? packageClassCandidates[0].path : null;

  // ---- Codegen component descriptors (scan scope/order unchanged) ----
  const descriptorSources = findComponentDescriptorSources(root);
  const componentDescriptors = Array.from(
    new Set(descriptorSources.flatMap((source) => source.descriptors)),
  );
  candidates.push(
    ...descriptorSources
      .filter((source) => source.descriptors.length > 0)
      .map((source) => ({
        kind: 'component-source' as const,
        path: source.path,
        value: source.descriptors.join(','),
        priority: source.rank,
      })),
  );

  const hasManifestOrGradle = Boolean(manifestPath || buildGradlePath);
  if (!hasManifestOrGradle) {
    return incomplete(
      sourceDir,
      'Neither AndroidManifest.xml nor build.gradle[.kts] was found.',
      candidates,
    );
  }

  if (!packageName) {
    return incomplete(
      sourceDir,
      'Package name not found in any ranked AndroidManifest.xml or build.gradle namespace.',
      candidates,
    );
  }

  if (mode === 'dependency' && !packageClassName) {
    return incomplete(
      sourceDir,
      'No ReactPackage/TurboReactPackage class was found for the Android dependency.',
      candidates,
    );
  }

  const config: ResolvedAndroidConfig = {
    root,
    sourceDir,
    appName,
    manifestPath,
    buildGradlePath,
    packageName,
    applicationId: applicationId ?? packageName,
    mainActivity,
    packageClassName,
    packageClassPath,
    componentDescriptors,
  };

  const candidatePaths = candidates.map((candidate) => candidate.path);

  if (conflicts.length > 0) {
    return {
      status: 'conflict',
      config,
      candidates,
      candidatePaths,
      conflicts,
    };
  }

  return {
    status: 'resolved',
    config,
    candidates,
    candidatePaths,
    conflicts: [],
  };
}

function readGradleNamespace(buildGradlePath: string): string | null {
  try {
    return parseNamespaceFromBuildGradleFile(
      fs.readFileSync(buildGradlePath, 'utf8'),
    );
  } catch {
    return null;
  }
}
