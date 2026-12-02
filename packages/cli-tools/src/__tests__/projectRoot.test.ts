import {isSameProjectRoot, normalizeProjectRoot} from '../projectRoot';

describe('normalizeProjectRoot', () => {
  test('leaves a plain POSIX path unchanged', () => {
    expect(normalizeProjectRoot('/Users/me/project')).toBe('/Users/me/project');
  });

  test('decodes the URL encoding used by the status header', () => {
    expect(normalizeProjectRoot('/Users/me/some%20project')).toBe(
      '/Users/me/some project',
    );
  });

  test('normalizes Windows separators and a trailing slash', () => {
    expect(normalizeProjectRoot('C:\\Users\\me\\project\\')).toBe(
      'C:/Users/me/project',
    );
  });
});

describe('isSameProjectRoot', () => {
  test('matches an identical root', () => {
    expect(isSameProjectRoot('/Users/me/project', '/Users/me/project')).toBe(
      true,
    );
  });

  test('matches the root encoded by the status endpoint', () => {
    expect(
      isSameProjectRoot('/Users/me/some%20project', '/Users/me/some project'),
    ).toBe(true);
  });

  test('matches a Windows path reported with forward slashes', () => {
    expect(
      isSameProjectRoot('C:/Users/me/project', 'C:\\Users\\me\\project'),
    ).toBe(true);
  });

  test('does not match a different project', () => {
    expect(isSameProjectRoot('/Users/me/other', '/Users/me/project')).toBe(
      false,
    );
  });
});
