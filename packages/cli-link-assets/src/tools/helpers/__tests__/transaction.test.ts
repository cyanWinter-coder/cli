import type FS from 'fs';
import os from 'os';
import type Path from 'path';
import {cleanup, getTempDirectory} from '../../../../../../jest/helpers';
import Transaction from '../transaction';

const fs = jest.requireActual<typeof FS>('fs');
const path = jest.requireActual<typeof Path>('path');

const DIR = getTempDirectory('temp-transaction');

beforeEach(() => {
  cleanup(DIR);
  fs.mkdirSync(DIR, {recursive: true});
});

afterEach(() => cleanup(DIR));

describe('Transaction', () => {
  it('restores a modified file to its captured content on rollback', () => {
    const filePath = path.resolve(DIR, 'existing.txt');
    fs.writeFileSync(filePath, 'original');

    const transaction = new Transaction();
    transaction.capture(filePath);

    fs.writeFileSync(filePath, 'modified');
    expect(fs.readFileSync(filePath, 'utf8')).toBe('modified');

    transaction.rollback();
    transaction.cleanup();

    expect(fs.readFileSync(filePath, 'utf8')).toBe('original');
  });

  it('removes a file that did not exist when it was captured', () => {
    const filePath = path.resolve(DIR, 'created.txt');

    const transaction = new Transaction();
    transaction.capture(filePath);

    fs.writeFileSync(filePath, 'new content');
    expect(fs.existsSync(filePath)).toBe(true);

    transaction.rollback();
    transaction.cleanup();

    expect(fs.existsSync(filePath)).toBe(false);
  });

  it('restores a captured directory on rollback', () => {
    const dirPath = path.resolve(DIR, 'folder');
    fs.mkdirSync(path.resolve(dirPath, 'nested'), {recursive: true});
    fs.writeFileSync(path.resolve(dirPath, 'nested/file.txt'), 'original');

    const transaction = new Transaction();
    transaction.capture(dirPath);

    fs.writeFileSync(path.resolve(dirPath, 'nested/file.txt'), 'modified');
    fs.writeFileSync(path.resolve(dirPath, 'added.txt'), 'added');

    transaction.rollback();
    transaction.cleanup();

    expect(
      fs.readFileSync(path.resolve(dirPath, 'nested/file.txt'), 'utf8'),
    ).toBe('original');
    expect(fs.existsSync(path.resolve(dirPath, 'added.txt'))).toBe(false);
  });

  it('keeps the first capture when the same path is captured repeatedly', () => {
    const filePath = path.resolve(DIR, 'captured.txt');
    fs.writeFileSync(filePath, 'original');

    const transaction = new Transaction();
    transaction.capture(filePath);
    fs.writeFileSync(filePath, 'second-state');
    // A later capture must not overwrite the original backup.
    transaction.capture(filePath);

    transaction.rollback();
    transaction.cleanup();

    expect(fs.readFileSync(filePath, 'utf8')).toBe('original');
  });

  it('does not leave its temporary directory behind after cleanup', () => {
    const transaction = new Transaction();
    transaction.capture(path.resolve(DIR, 'file.txt'));

    transaction.cleanup();

    const remainingTempDirs = fs
      .readdirSync(path.resolve(os.tmpdir()))
      .filter((entry: string) => entry.startsWith('rn-link-assets-'));
    expect(remainingTempDirs).toHaveLength(0);
  });
});
