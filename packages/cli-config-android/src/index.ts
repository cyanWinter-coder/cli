/**
 * Android platform files
 */

export {projectConfig, dependencyConfig} from './config';
export {getAndroidProject, getPackageName} from './config/getAndroidProject';
export {default as isProjectUsingKotlin} from './config/isProjectUsingKotlin';

export {
  default as findManifest,
  findManifestCandidates,
} from './config/findManifest';
export type {
  ManifestCandidate,
  FindManifestOptions,
} from './config/findManifest';
export {
  default as findPackageClassName,
  findPackageClassCandidates,
  matchClassName,
} from './config/findPackageClassName';
export type {PackageClassCandidate} from './config/findPackageClassName';
export {
  findComponentDescriptors,
  findComponentDescriptorSources,
} from './config/findComponentDescriptors';
export type {ComponentDescriptorSource} from './config/findComponentDescriptors';
export {
  resolveAndroidConfig,
  clearAndroidConfigCache,
  resolveAppName,
  rankAndroidPaths,
  classifyAndroidPath,
} from './config';
export type {
  AndroidConfigResolution,
  AndroidConfigResolutionStatus,
  AndroidConfigCandidate,
  AndroidConfigConflict,
  ResolvedAndroidConfig,
  ResolveAndroidConfigOptions,
  RankedCandidate,
  ClassifiedAndroidPath,
  SourceSetKind,
} from './config';
