import fs from 'fs';
import fsExtra from 'fs-extra';
import os from 'os';
import path from 'path';
import execa from 'execa';
import * as cliTools from '@react-native-community/cli-tools';
import {installPods} from '@react-native-community/cli-platform-apple';
import {
  findPodRunner,
  runCodegen,
} from '@react-native-community/cli-config-apple';
import {
  cleanup,
  getTempDirectory,
  writeFiles,
} from '../../../../../../jest/helpers';
import * as PackageManager from '../../../tools/packageManager';
import {npmResolveConcreteVersion} from '../../../tools/npm';
import {
  installTemplatePackage,
  getTemplateConfig,
  copyTemplate,
} from '../template';
import {createTemplateUri} from '../version';
import {
  checkGitInstallation,
  checkIfFolderIsGitRepo,
  createGitRepository,
} from '../git';
import printRunInstructions from '../printRunInstructions';
import initialize from '../init';
import type {Options} from '../types';

jest.mock('execa', () => jest.fn());
jest.mock('@react-native-community/cli-tools', () => ({
  ...jest.requireActual('@react-native-community/cli-tools'),
  logger: {
    log: jest.fn(),
    debug: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn(),
    isVerbose: jest.fn(),
  },
  prompt: jest.fn(),
  getLoader: jest.fn(),
  cacheManager: {removeProjectCache: jest.fn(), set: jest.fn()},
}));
jest.mock('@react-native-community/cli-platform-apple', () => ({
  installPods: jest.fn(),
}));
jest.mock('@react-native-community/cli-config-apple', () => ({
  runCodegen: jest.fn(),
  findPodRunner: jest.fn(),
  installCocoaPods: jest.fn(),
}));
jest.mock('../../../tools/npm', () => ({
  npmResolveConcreteVersion: jest.fn(),
}));
jest.mock('../version', () => ({
  createTemplateUri: jest.fn(),
}));
jest.mock('../git', () => ({
  checkGitInstallation: jest.fn(),
  checkIfFolderIsGitRepo: jest.fn(),
  createGitRepository: jest.fn(),
}));
jest.mock('../template');
jest.mock('../editTemplate');
jest.mock('../printRunInstructions');

const PROJECT_NAME = 'TestApp';
const POD_PROMPT = 'Do you want to install CocoaPods now?';

const originalPlatform = process.platform;
const originalCwd = process.cwd();

// A directory per test, because module resolution results are cached per path.
let rootCount = 0;
let ROOT: string;
let PROJECT_DIR: string;

function promptMessages() {
  return (cliTools.prompt as jest.Mock).mock.calls.map(([{message}]) =>
    String(message),
  );
}

function installReactNative({withSpmScript}: {withSpmScript: boolean}) {
  jest
    .spyOn(PackageManager, 'installAll')
    .mockImplementation(async ({root}) => {
      writeFiles(root, {
        'node_modules/react-native/package.json': JSON.stringify({
          name: 'react-native',
          main: './index.js',
          exports: {
            '.': './index.js',
            './scripts/*': './scripts/*.js',
            './package.json': './package.json',
          },
        }),
        'node_modules/react-native/index.js': '',
        ...(withSpmScript
          ? {'node_modules/react-native/scripts/setup-apple-spm.js': ''}
          : {}),
      });
      return undefined as unknown as execa.ExecaReturnValue;
    });
}

function init(options: Partial<Options> = {}) {
  return initialize([PROJECT_NAME], options as Options);
}

beforeEach(() => {
  jest.resetAllMocks();
  jest.restoreAllMocks();
  Object.defineProperty(process, 'platform', {value: 'darwin'});

  const directory = getTempDirectory(`init-wiring-${++rootCount}`);
  fs.mkdirSync(directory, {recursive: true});
  ROOT = fs.realpathSync(directory);
  PROJECT_DIR = path.join(ROOT, PROJECT_NAME);
  process.chdir(ROOT);

  (npmResolveConcreteVersion as jest.Mock).mockResolvedValue('0.88.0');
  (createTemplateUri as jest.Mock).mockResolvedValue('template-uri');
  (checkGitInstallation as jest.Mock).mockResolvedValue(false);
  (checkIfFolderIsGitRepo as jest.Mock).mockResolvedValue(false);
  (createGitRepository as jest.Mock).mockResolvedValue(undefined);
  (installTemplatePackage as jest.Mock).mockImplementation(
    async (_uri: string, templateSourceDir: string) => {
      writeFiles(templateSourceDir, {
        'package.json': JSON.stringify({dependencies: {template: '*'}}),
      });
    },
  );
  (getTemplateConfig as jest.Mock).mockReturnValue({
    placeholderName: 'HelloWorld',
    templateDir: 'template',
  });
  (execa as unknown as jest.Mock).mockResolvedValue({exitCode: 0});
  (findPodRunner as jest.Mock).mockResolvedValue('system');
  (cliTools.getLoader as jest.Mock).mockReturnValue(new cliTools.NoopLoader());
  (cliTools.prompt as jest.Mock).mockResolvedValue({installCocoapods: true});
});

afterEach(() => {
  process.chdir(originalCwd);
  cleanup(ROOT);
});

afterAll(() => {
  Object.defineProperty(process, 'platform', {value: originalPlatform});
});

describe('init on macOS', () => {
  it('sets up SwiftPM instead of CocoaPods when react-native ships the script', async () => {
    installReactNative({withSpmScript: true});

    await init();

    expect(execa).toHaveBeenCalledWith(
      process.execPath,
      [
        path.join(
          PROJECT_DIR,
          'node_modules/react-native/scripts/setup-apple-spm.js',
        ),
        'add',
        '--deintegrate',
        '--yes',
      ],
      expect.objectContaining({cwd: PROJECT_DIR}),
    );
    expect(installPods).not.toHaveBeenCalled();
    expect(runCodegen).not.toHaveBeenCalled();
    expect(promptMessages()).not.toContainEqual(
      expect.stringContaining(POD_PROMPT),
    );
    expect(printRunInstructions).toHaveBeenCalledWith(
      PROJECT_DIR,
      PROJECT_NAME,
      expect.objectContaining({spmSetup: 'done'}),
    );
  });

  it('asks the user to retry SwiftPM when the setup fails', async () => {
    installReactNative({withSpmScript: true});
    (execa as unknown as jest.Mock).mockImplementation(async (command) => {
      if (command === process.execPath) {
        throw new Error('Command failed with exit code 1');
      }
      return {exitCode: 0};
    });

    await init();

    expect(printRunInstructions).toHaveBeenCalledWith(
      PROJECT_DIR,
      PROJECT_NAME,
      expect.objectContaining({spmSetup: 'failed'}),
    );
  });

  it('leaves SwiftPM pending with --skip-install', async () => {
    installReactNative({withSpmScript: true});

    await init({skipInstall: true});

    expect(PackageManager.installAll).not.toHaveBeenCalled();
    expect(execa).not.toHaveBeenCalledWith(
      process.execPath,
      expect.anything(),
      expect.anything(),
    );
    expect(printRunInstructions).toHaveBeenCalledWith(
      PROJECT_DIR,
      PROJECT_NAME,
      expect.objectContaining({spmSetup: 'pending'}),
    );
  });

  it.each([
    ['react-native does not ship the script', false, {}],
    ['--skip-spm is given', true, {skipSpm: true}],
  ])(
    'offers CocoaPods when %s',
    async (_label, withSpmScript, options: Partial<Options>) => {
      installReactNative({withSpmScript});

      await init(options);

      expect(promptMessages()).toContainEqual(
        expect.stringContaining(POD_PROMPT),
      );
      expect(runCodegen).toHaveBeenCalled();
      expect(installPods).toHaveBeenCalled();
      expect(execa).not.toHaveBeenCalledWith(
        process.execPath,
        expect.anything(),
        expect.anything(),
      );
      expect(printRunInstructions).toHaveBeenCalledWith(
        PROJECT_DIR,
        PROJECT_NAME,
        expect.objectContaining({spmSetup: undefined}),
      );
    },
  );

  it.each([true, 'true'])(
    'rejects --install-pods %p for React Native 0.87+ before creating the project',
    async (installPodsFlag) => {
      installReactNative({withSpmScript: true});

      await expect(init({installPods: installPodsFlag})).rejects.toThrow(
        '--skip-spm',
      );

      expect(fs.existsSync(PROJECT_DIR)).toBe(false);
      expect(installTemplatePackage).not.toHaveBeenCalled();
      expect(PackageManager.installAll).not.toHaveBeenCalled();
    },
  );

  describe.each([
    ['--template', {template: 'my-template'}],
    ['an out-of-tree --platform-name', {platformName: 'react-native-macos'}],
  ])('with %s', (_label, versionUnknownOptions: Partial<Options>) => {
    it('keeps CocoaPods for --install-pods true', async () => {
      installReactNative({withSpmScript: true});

      await init({...versionUnknownOptions, installPods: true});

      expect(installPods).toHaveBeenCalled();
      expect(execa).not.toHaveBeenCalledWith(
        process.execPath,
        expect.anything(),
        expect.anything(),
      );
      expect(printRunInstructions).toHaveBeenCalledWith(
        PROJECT_DIR,
        PROJECT_NAME,
        expect.objectContaining({spmSetup: undefined}),
      );
    });

    it('sets up SwiftPM when react-native ships the script', async () => {
      installReactNative({withSpmScript: true});

      await init(versionUnknownOptions);

      expect(execa).toHaveBeenCalledWith(
        process.execPath,
        expect.arrayContaining(['add', '--deintegrate', '--yes']),
        expect.objectContaining({cwd: PROJECT_DIR}),
      );
      expect(installPods).not.toHaveBeenCalled();
      expect(printRunInstructions).toHaveBeenCalledWith(
        PROJECT_DIR,
        PROJECT_NAME,
        expect.objectContaining({spmSetup: 'done'}),
      );
    });
  });
});

describe('init failure handling', () => {
  it('rejects an invalid project name without creating anything', async () => {
    await expect(initialize(['1-invalid-name'], {} as Options)).rejects.toThrow(
      'not a valid name',
    );

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(installTemplatePackage).not.toHaveBeenCalled();
  });

  it('rejects the template/version conflict before creating the directory', async () => {
    (npmResolveConcreteVersion as jest.Mock).mockResolvedValue('0.74.0');

    await expect(
      init({template: 'my-template', version: '0.74.0'}),
    ).rejects.toThrow('only one of these');

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(installTemplatePackage).not.toHaveBeenCalled();
  });

  it('does not create the target directory when the template download fails', async () => {
    (installTemplatePackage as jest.Mock).mockRejectedValue(
      new Error('404 Not Found'),
    );

    await expect(init()).rejects.toThrow('404 Not Found');

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(copyTemplate).not.toHaveBeenCalled();
  });

  it('removes the temp directory when the template download fails', async () => {
    const mkdtempSpy = jest.spyOn(fsExtra, 'mkdtempSync');
    const removeSpy = jest.spyOn(fsExtra, 'removeSync');
    (installTemplatePackage as jest.Mock).mockRejectedValue(
      new Error('network down'),
    );

    await expect(init()).rejects.toThrow('network down');

    const tempDir = mkdtempSpy.mock.results[0]?.value as string;
    expect(
      tempDir.startsWith(path.join(os.tmpdir(), 'rncli-init-template-')),
    ).toBe(true);
    expect(removeSpy).toHaveBeenCalledWith(tempDir);
    expect(fs.existsSync(tempDir)).toBe(false);
  });

  it('does not create the target directory when the template is invalid', async () => {
    (getTemplateConfig as jest.Mock).mockImplementation(() => {
      throw new Error("Couldn't find the template config");
    });

    await expect(init()).rejects.toThrow('template config');

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(copyTemplate).not.toHaveBeenCalled();
  });

  it('cleans up the created directory when scaffolding fails afterwards', async () => {
    (copyTemplate as jest.Mock).mockRejectedValue(new Error('disk full'));

    await expect(init()).rejects.toThrow('disk full');

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(process.cwd()).toBe(ROOT);
  });

  it('keeps a pre-existing directory in place when scaffolding fails', async () => {
    fs.mkdirSync(PROJECT_DIR, {recursive: true});
    fs.writeFileSync(path.join(PROJECT_DIR, 'user-file.txt'), 'keep me');
    (copyTemplate as jest.Mock).mockRejectedValue(new Error('disk full'));

    await expect(init({replaceDirectory: 'true'})).rejects.toThrow('disk full');

    expect(fs.existsSync(PROJECT_DIR)).toBe(true);
    expect(process.cwd()).toBe(ROOT);
  });

  it('cleans up the project when git initialization fails', async () => {
    (checkGitInstallation as jest.Mock).mockResolvedValue(true);
    (createGitRepository as jest.Mock).mockRejectedValue(
      new Error('git failed'),
    );

    await expect(init()).rejects.toThrow('git failed');

    expect(fs.existsSync(PROJECT_DIR)).toBe(false);
    expect(printRunInstructions).not.toHaveBeenCalled();
  });

  it('initializes the git repository after a successful scaffolding', async () => {
    (checkGitInstallation as jest.Mock).mockResolvedValue(true);

    await init();

    expect(createGitRepository).toHaveBeenCalledWith(PROJECT_DIR);
    expect(printRunInstructions).toHaveBeenCalled();
  });
});
