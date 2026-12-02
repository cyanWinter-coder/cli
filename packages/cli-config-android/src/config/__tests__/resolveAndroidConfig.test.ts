/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import fs from 'fs';
import os from 'os';
import path from 'path';

import {
  resolveAndroidConfig,
  clearAndroidConfigCache,
  projectConfig,
  dependencyConfig,
  findManifestCandidates,
  findPackageClassCandidates,
  findComponentDescriptors,
} from '../';

const MANIFEST = (
  pkg: string,
  activity = '.MainActivity',
) => `<?xml version="1.0" encoding="utf-8"?>
<manifest xmlns:android="http://schemas.android.com/apk/res/android" package="${pkg}">
  <application android:name=".MainApplication">
    <activity android:name="${activity}">
      <intent-filter>
        <action android:name="android.intent.action.MAIN" />
        <category android:name="android.intent.category.LAUNCHER" />
      </intent-filter>
    </activity>
  </application>
</manifest>
`;

const GRADLE_APP = (namespace: string, applicationId?: string) => `
android {
  namespace "${namespace}"
  defaultConfig {
${applicationId ? `    applicationId "${applicationId}"` : ''}
  }
}
`;

const JAVA_PACKAGE = (pkg: string, className: string) => `
package ${pkg};
import com.facebook.react.ReactPackage;
public class ${className} implements ReactPackage {
  public List<NativeModule> createNativeModules(ReactApplicationContext c) { return null; }
  public List<ViewManager> createViewManagers(ReactApplicationContext c) { return null; }
}
`;

const KOTLIN_PACKAGE = (pkg: string, className: string) => `
package ${pkg}
import com.facebook.react.ReactPackage
class ${className} : ReactPackage {
  override fun createNativeModules(reactContext: ReactApplicationContext) = emptyList<NativeModule>()
  override fun createViewManagers(reactContext: ReactApplicationContext) = emptyList<ViewManager<View, *>>()
}
`;

let tempRoot: string;

function writeTree(
  description: Record<string, string | Record<string, unknown>>,
  base: string = tempRoot,
): string {
  const root = fs.mkdtempSync(path.join(base, 'android-discovery-'));
  const write = (dir: string, desc: Record<string, unknown>) => {
    for (const [name, value] of Object.entries(desc)) {
      const target = path.join(dir, name);
      if (typeof value === 'string') {
        fs.mkdirSync(path.dirname(target), {recursive: true});
        fs.writeFileSync(target, value);
      } else {
        fs.mkdirSync(target, {recursive: true});
        write(target, value as Record<string, unknown>);
      }
    }
  };
  write(root, description);
  return root;
}

beforeEach(() => {
  clearAndroidConfigCache();
});

afterAll(() => {
  if (tempRoot && fs.existsSync(tempRoot)) {
    fs.rmSync(tempRoot, {recursive: true, force: true});
  }
});

describe('android::resolveAndroidConfig monorepo priority', () => {
  beforeAll(() => {
    tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'uid1092-android-'));
  });

  it('prefers the project app module main manifest over flavor and sibling modules', () => {
    const root = writeTree({
      'package.json': JSON.stringify({name: 'monorepo-app'}),
      android: {
        'build.gradle': '// root gradle\n',
        app: {
          'build.gradle': GRADLE_APP('com.monorepo.app', 'com.monorepo.app.id'),
          src: {
            main: {
              'AndroidManifest.xml': MANIFEST('com.monorepo.app'),
              java: {
                com: {
                  monorepo: {
                    app: {
                      'AppPackage.java': JAVA_PACKAGE(
                        'com.monorepo.app',
                        'AppPackage',
                      ),
                    },
                  },
                },
              },
            },
            e2e: {
              'AndroidManifest.xml': MANIFEST('com.monorepo.e2e'),
            },
          },
        },
        shared: {
          'build.gradle': GRADLE_APP('com.monorepo.shared'),
          src: {
            main: {
              'AndroidManifest.xml': MANIFEST('com.monorepo.shared'),
              java: {
                com: {
                  monorepo: {
                    shared: {
                      'SharedPackage.java': JAVA_PACKAGE(
                        'com.monorepo.shared',
                        'SharedPackage',
                      ),
                    },
                  },
                },
              },
            },
          },
        },
        'legacy-lib': {
          src: {
            'AndroidManifest.xml': MANIFEST('com.monorepo.legacy'),
          },
        },
      },
    });

    const resolution = resolveAndroidConfig(root);

    expect(resolution.status).toBe('resolved');
    expect(resolution.conflicts).toEqual([]);
    expect(resolution.config).not.toBeNull();
    expect(resolution.config?.packageName).toBe('com.monorepo.app');
    expect(resolution.config?.applicationId).toBe('com.monorepo.app.id');
    expect(resolution.config?.mainActivity).toBe('.MainActivity');
    expect(resolution.config?.appName).toBe('app');
    expect(resolution.config?.manifestPath).toBe(
      path.join(root, 'android/app/src/main/AndroidManifest.xml'),
    );

    // Candidate paths are reported ranked best-first, siblings included.
    const manifestCandidates = resolution.candidates.filter(
      (candidate) => candidate.kind === 'manifest',
    );
    expect(manifestCandidates[0].path).toBe(
      path.join(root, 'android/app/src/main/AndroidManifest.xml'),
    );
    expect(resolution.candidatePaths).toContain(
      path.join(root, 'android/shared/src/main/AndroidManifest.xml'),
    );
    expect(resolution.candidatePaths).toContain(
      path.join(root, 'android/app/src/e2e/AndroidManifest.xml'),
    );

    // The legacy public entry point picks the same winner and keeps its shape.
    const project = projectConfig(root, {});
    expect(project).not.toBeNull();
    expect(project?.packageName).toBe('com.monorepo.app');
    expect(project?.applicationId).toBe('com.monorepo.app.id');
    expect(project?.mainActivity).toBe('.MainActivity');
    expect(project?.appName).toBe('app');

    // The finder itself ranks the app main manifest first.
    const candidates = findManifestCandidates(path.join(root, 'android'));
    expect(candidates[0].path).toBe(
      path.join(root, 'android/app/src/main/AndroidManifest.xml'),
    );
  });

  it('returns candidate paths on a package-name conflict between equal-priority modules', () => {
    const root = writeTree({
      android: {
        alpha: {
          'build.gradle': GRADLE_APP('com.example.alpha'),
          src: {main: {'AndroidManifest.xml': MANIFEST('com.example.alpha')}},
        },
        beta: {
          'build.gradle': GRADLE_APP('com.example.beta'),
          src: {main: {'AndroidManifest.xml': MANIFEST('com.example.beta')}},
        },
      },
    });

    const resolution = resolveAndroidConfig(root);

    expect(resolution.status).toBe('conflict');
    expect(resolution.conflicts).toHaveLength(1);
    expect(resolution.conflicts[0].dimension).toBe('package-name');
    const conflictPaths = resolution.conflicts[0].candidates
      .map((c) => c.path)
      .sort();
    expect(conflictPaths).toEqual([
      path.join(root, 'android/alpha/src/main/AndroidManifest.xml'),
      path.join(root, 'android/beta/src/main/AndroidManifest.xml'),
    ]);
    expect(resolution.candidatePaths.sort()).toEqual(
      expect.arrayContaining(conflictPaths),
    );

    // Best-effort config still carries the deterministic top pick.
    expect(resolution.config?.packageName).toBe('com.example.alpha');
  });

  it('reports mixed Kotlin/Java package-class candidates on an equal-priority tie', () => {
    const root = writeTree({
      'package.json': JSON.stringify({name: 'mixed-lib'}),
      android: {
        'build.gradle': `libraryName = "mixed-lib"\n${GRADLE_APP(
          'com.example.mixed',
        )}`,
        src: {
          main: {
            'AndroidManifest.xml': MANIFEST('com.example.mixed'),
            java: {
              com: {
                example: {
                  'MixedJavaPackage.java': JAVA_PACKAGE(
                    'com.example.mixed',
                    'MixedJavaPackage',
                  ),
                },
              },
            },
            kotlin: {
              com: {
                example: {
                  'MixedKtPackage.kt': KOTLIN_PACKAGE(
                    'com.example.mixed',
                    'MixedKotlinPackage',
                  ),
                },
              },
            },
          },
        },
      },
      src: {
        'MixedComponent.tsx':
          "import {codegenNativeComponent} from 'react-native';\nexport default codegenNativeComponent('Mixed');",
      },
    });

    const resolution = resolveAndroidConfig(root, {}, {mode: 'dependency'});

    expect(resolution.status).toBe('conflict');
    const classConflict = resolution.conflicts.find(
      (conflict) => conflict.dimension === 'package-class',
    );
    expect(classConflict).toBeDefined();
    const classPaths = classConflict!.candidates
      .map((candidate) => candidate.path)
      .sort();
    expect(classPaths).toEqual([
      path.join(
        root,
        'android/src/main/java/com/example/MixedJavaPackage.java',
      ),
      path.join(root, 'android/src/main/kotlin/com/example/MixedKtPackage.kt'),
    ]);

    // The compatibility finder/entry point deterministically picks one class
    // and still produces a valid dependency config.
    const classCandidates = findPackageClassCandidates(
      path.join(root, 'android'),
    );
    expect(classCandidates[0].className).toBe('MixedJavaPackage');

    const dependency = dependencyConfig(root, {});
    expect(dependency).not.toBeNull();
    expect(dependency?.packageImportPath).toBe(
      'import com.example.mixed.MixedJavaPackage;',
    );
    expect(dependency?.packageInstance).toBe('new MixedJavaPackage()');
    expect(dependency?.componentDescriptors).toEqual([
      'MixedComponentDescriptor',
    ]);
  });

  it('keeps legacy Gradle (manifest package, no namespace) discovery compatible', () => {
    const root = writeTree({
      android: {
        app: {
          'build.gradle': `
android {
  defaultConfig {
    applicationId "com.legacy.app"
  }
}
`,
          src: {
            main: {
              'AndroidManifest.xml': MANIFEST(
                'com.legacy.manifest',
                '.LegacyActivity',
              ),
            },
          },
        },
      },
    });

    const project = projectConfig(root, {});
    expect(project).toMatchObject({
      appName: 'app',
      packageName: 'com.legacy.manifest',
      applicationId: 'com.legacy.app',
      mainActivity: '.LegacyActivity',
    });

    const resolution = resolveAndroidConfig(root);
    expect(resolution.status).toBe('resolved');
    expect(resolution.config?.packageName).toBe('com.legacy.manifest');
    expect(resolution.config?.applicationId).toBe('com.legacy.app');
  });

  it('does not cache incomplete resolutions but caches resolved ones', () => {
    const root = writeTree({
      android: {},
    });

    const first = resolveAndroidConfig(root);
    expect(first.status).toBe('incomplete');
    const second = resolveAndroidConfig(root);
    // Incomplete results are recomputed (not memoized).
    expect(second).not.toBe(first);
    expect(second.status).toBe('incomplete');

    // The tree becomes complete after discovery was first attempted.
    const mainManifestDir = path.join(root, 'android/app/src/main');
    fs.mkdirSync(mainManifestDir, {recursive: true});
    fs.writeFileSync(
      path.join(mainManifestDir, 'AndroidManifest.xml'),
      MANIFEST('com.cacheable.app'),
    );
    fs.writeFileSync(
      path.join(root, 'android/app/build.gradle'),
      GRADLE_APP('com.cacheable.app', 'com.cacheable.app'),
    );

    const resolved = resolveAndroidConfig(root);
    expect(resolved.status).toBe('resolved');
    expect(resolved.config?.packageName).toBe('com.cacheable.app');

    // Complete resolutions are memoized for the same inputs.
    expect(resolveAndroidConfig(root)).toBe(resolved);
  });

  it('respects user manifestPath/packageName overrides and reports no conflict', () => {
    const root = writeTree({
      android: {
        app: {
          'build.gradle': GRADLE_APP('com.override.app'),
          src: {
            main: {'AndroidManifest.xml': MANIFEST('com.override.main')},
            flavor: {'AndroidManifest.xml': MANIFEST('com.override.flavor')},
          },
        },
      },
    });

    const resolution = resolveAndroidConfig(root, {
      manifestPath: 'app/src/flavor/AndroidManifest.xml',
    });
    expect(resolution.status).toBe('resolved');
    expect(resolution.config?.manifestPath).toBe(
      path.join(root, 'android/app/src/flavor/AndroidManifest.xml'),
    );
    expect(resolution.config?.packageName).toBe('com.override.flavor');

    const forced = resolveAndroidConfig(root, {
      packageName: 'com.forced.package',
    });
    expect(forced.config?.packageName).toBe('com.forced.package');
  });

  it('returns incomplete for a root without an android directory', () => {
    const root = writeTree({
      'package.json': '{}',
    });

    const resolution = resolveAndroidConfig(root);
    expect(resolution.status).toBe('incomplete');
    expect(resolution.config).toBeNull();
    expect(resolution.reason).toContain('Android directory');
  });

  it('keeps codegen descriptor discovery results compatible', () => {
    const root = writeTree({
      'package.json': JSON.stringify({
        name: 'codegen-lib',
        codegenConfig: {jsSrcsDir: 'src'},
      }),
      src: {
        'CompA.tsx': "export default codegenNativeComponent<{}>('CompA');",
        'CompB.js':
          "export default codegenNativeComponent('CompB', {interfaceOnly: true});",
      },
      legacy: {
        'OldComp.js': "export default codegenNativeComponent('OldComp');",
      },
    });

    // Configured jsSrcsDir scopes the scan exactly as before.
    expect(findComponentDescriptors(root)).toEqual([
      'CompAComponentDescriptor',
    ]);

    const sources =
      require('../findComponentDescriptors').findComponentDescriptorSources(
        root,
      );
    expect(sources).toHaveLength(2);
    expect(sources[0].relativePath).toBe('src/CompA.tsx');
    expect(sources[0].rank).toBe(0);
    expect(sources[1].descriptors).toEqual([]);

    // Without jsSrcsDir the whole package is scanned, order and dedup preserved.
    const flatRoot = writeTree({
      'package.json': JSON.stringify({name: 'flat-codegen'}),
      'src/A.ts': "export default codegenNativeComponent('Dup');",
      'other/B.ts': "export default codegenNativeComponent('Dup');",
      'src/C.tsx': "export default codegenNativeComponent('C');",
    });
    expect(findComponentDescriptors(flatRoot)).toEqual([
      'DupComponentDescriptor',
      'CComponentDescriptor',
    ]);
  });
});
