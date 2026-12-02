import type FS from 'fs';
import type Path from 'path';
import {cleanup, getTempDirectory} from '../../../../../../jest/helpers';
import getManifest from '../index';

const fs = jest.requireActual<typeof FS>('fs');
const path = jest.requireActual<typeof Path>('path');

const DIR = getTempDirectory('temp-manifest');

const writeManifestFile = (data: unknown) => {
  fs.mkdirSync(DIR, {recursive: true});
  fs.writeFileSync(
    path.resolve(DIR, 'link-assets-manifest.json'),
    JSON.stringify(data, null, 2),
  );
};

const readManifestFile = () =>
  JSON.parse(
    fs.readFileSync(path.resolve(DIR, 'link-assets-manifest.json'), 'utf8'),
  );

beforeEach(() => {
  cleanup(DIR);
  jest.resetModules();
});

afterEach(() => cleanup(DIR));

describe('getManifest', () => {
  it('migrates the oldest plain-array manifest through every migration', () => {
    const fontPath = path.resolve(
      __dirname,
      '../../../__fixtures__/files/Lato-Regular.ttf',
    );

    // The oldest manifest version is a plain array of asset paths.
    writeManifestFile([fontPath]);

    const manifest = getManifest(DIR, 'android');

    const result = manifest.read();

    expect(result).toHaveLength(1);
    // Migration 1 prefixes stored paths with "./".
    expect(result[0].path).toBe(`./${fontPath}`);
    expect(typeof result[0].sha1).toBe('string');
    expect(result[0].sha1).toHaveLength(40);
    // Migration 2 flags Android fonts for XML resources relinking.
    expect(result[0].shouldRelinkAndroidFonts).toBe(true);
  });

  it('only runs migrations newer than the stored migIndex', () => {
    const fontPath = path.resolve(
      __dirname,
      '../../../__fixtures__/files/Lato-Regular.ttf',
    );
    const sha1 = '1234567890abcdef1234567890abcdef12345678';

    // Manifest already migrated up to migration 1.
    writeManifestFile({
      migIndex: 1,
      data: [{path: fontPath, sha1}],
    });

    const result = getManifest(DIR, 'android').read();

    expect(result).toEqual([
      {
        path: fontPath,
        sha1,
        shouldRelinkAndroidFonts: true,
      },
    ]);
  });

  it('does not re-run already applied migrations on repeated reads', () => {
    const fontPath = path.resolve(
      __dirname,
      '../../../__fixtures__/files/Lato-Regular.ttf',
    );
    const sha1 = '1234567890abcdef1234567890abcdef12345678';

    writeManifestFile({
      migIndex: 1,
      data: [{path: fontPath, sha1}],
    });

    const manifest = getManifest(DIR, 'ios');

    // Reading twice must produce identical results: the second read must not
    // re-apply migration 1, which would otherwise rewrite the stored paths.
    expect(manifest.read()).toEqual(manifest.read());
    expect(manifest.read()[0].path).toBe(fontPath);
  });

  it('writes the manifest with the latest migration index', () => {
    fs.mkdirSync(DIR, {recursive: true});

    const manifest = getManifest(DIR, 'android');
    manifest.write([{path: 'assets/image.png', sha1: 'sha'}]);

    const written = readManifestFile();
    expect(written.migIndex).toBe(2);
    expect(written.data).toEqual([{path: 'assets/image.png', sha1: 'sha'}]);
  });
});
