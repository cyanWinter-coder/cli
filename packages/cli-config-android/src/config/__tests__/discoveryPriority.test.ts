/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import {
  classifyAndroidPath,
  rankAndroidPaths,
  getTopRankCandidates,
} from '../discoveryPriority';

describe('android::discoveryPriority', () => {
  describe('classifyAndroidPath', () => {
    it('classifies the standard main source set of the app module', () => {
      expect(
        classifyAndroidPath('app/src/main/AndroidManifest.xml'),
      ).toMatchObject({
        sourceSet: 'main',
        sourceSetKind: 'main',
        module: 'app',
      });
    });

    it('classifies the legacy manifest directly under src as main', () => {
      expect(classifyAndroidPath('src/AndroidManifest.xml')).toMatchObject({
        sourceSet: 'main',
        sourceSetKind: 'main',
        module: '',
      });
      expect(
        classifyAndroidPath('android/app/src/AndroidManifest.xml'),
      ).toMatchObject({sourceSetKind: 'main', module: 'app'});
    });

    it('classifies flavor and build-type source sets below main', () => {
      expect(
        classifyAndroidPath('app/src/e2e/AndroidManifest.xml'),
      ).toMatchObject({
        sourceSet: 'e2e',
        sourceSetKind: 'build-type',
        module: 'app',
      });
      expect(
        classifyAndroidPath('shared/src/debug/AndroidManifest.xml'),
      ).toMatchObject({sourceSetKind: 'build-type', module: 'shared'});
    });

    it('classifies test source sets as test', () => {
      expect(
        classifyAndroidPath('app/src/androidTest/AndroidManifest.xml'),
      ).toMatchObject({sourceSetKind: 'test'});
      expect(
        classifyAndroidPath('lib/src/test/AndroidManifest.xml'),
      ).toMatchObject({
        sourceSetKind: 'test',
      });
    });

    it('handles deep Java/Kotlin source roots', () => {
      expect(
        classifyAndroidPath('app/src/main/kotlin/com/example/AppPackage.kt'),
      ).toMatchObject({sourceSet: 'main', module: 'app'});
      expect(
        classifyAndroidPath('core/src/main/java/com/example/Pkg.java'),
      ).toMatchObject({sourceSet: 'main', module: 'core'});
    });
  });

  describe('rankAndroidPaths', () => {
    const folder = '/repo/android';
    const paths = [
      'shared/src/main/AndroidManifest.xml',
      'app/src/e2e/AndroidManifest.xml',
      'app/src/main/AndroidManifest.xml',
      'legacy/src/AndroidManifest.xml',
    ];

    it('ranks the project app module main manifest first', () => {
      const ranked = rankAndroidPaths(
        paths.map((relativePath) => ({relativePath})),
        folder,
        {preferredModuleDir: '/repo/android/app'},
      );

      expect(ranked[0].relativePath).toBe('app/src/main/AndroidManifest.xml');
      expect(ranked[0].rank).toBe(0);
      expect(ranked.map((candidate) => candidate.relativePath)).toEqual([
        'app/src/main/AndroidManifest.xml',
        'app/src/e2e/AndroidManifest.xml',
        'legacy/src/AndroidManifest.xml',
        'shared/src/main/AndroidManifest.xml',
      ]);
    });

    it('falls back to the conventional app module without a hint', () => {
      const ranked = rankAndroidPaths(
        [
          'packages/shared/src/main/AndroidManifest.xml',
          'app/src/main/AndroidManifest.xml',
          'core/src/main/AndroidManifest.xml',
        ].map((relativePath) => ({relativePath})),
        folder,
      );

      expect(ranked[0].relativePath).toBe('app/src/main/AndroidManifest.xml');
    });

    it('treats the glob root module src tree as top locality', () => {
      const ranked = rankAndroidPaths(
        [
          'core/src/main/AndroidManifest.xml',
          'src/main/AndroidManifest.xml',
        ].map((relativePath) => ({relativePath})),
        folder,
      );

      expect(ranked[0].relativePath).toBe('src/main/AndroidManifest.xml');
    });

    it('breaks equal ranks with a deterministic path order', () => {
      const ranked = rankAndroidPaths(
        [
          'beta/src/main/AndroidManifest.xml',
          'alpha/src/main/AndroidManifest.xml',
        ].map((relativePath) => ({relativePath})),
        folder,
      );

      expect(ranked[0].relativePath).toBe('alpha/src/main/AndroidManifest.xml');
      expect(getTopRankCandidates(ranked)).toHaveLength(2);
    });
  });
});
