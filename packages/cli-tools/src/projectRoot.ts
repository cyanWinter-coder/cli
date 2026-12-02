/**
 * The `/status` endpoint reports the project root encoded as a URL path
 * (e.g. spaces become `%20`), while the CLI knows the project by its literal
 * filesystem path. On Windows the header also uses forward slashes. Both
 * representations are normalized before they are compared so a dev server
 * belonging to the project is not mistaken for a foreign process.
 */
const decode = (value: string): string => {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
};

export const normalizeProjectRoot = (root: string): string =>
  decode(root).replace(/\\/g, '/').replace(/\/+$/, '');

/**
 * Compares the root reported by a dev server's `/status` endpoint against the
 * project root known to the CLI.
 */
export const isSameProjectRoot = (
  reportedRoot: string,
  projectRoot: string,
): boolean => {
  if (reportedRoot === projectRoot) {
    return true;
  }

  return (
    normalizeProjectRoot(reportedRoot) === normalizeProjectRoot(projectRoot)
  );
};

export default isSameProjectRoot;
