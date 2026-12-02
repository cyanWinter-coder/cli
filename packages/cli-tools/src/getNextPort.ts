import {CLIError} from './errors';
import isPackagerRunning from './isPackagerRunning';
import {probePort} from './portAvailability';
import isSameProjectRoot from './projectRoot';

type Result = {
  start: boolean;
  nextPort: number;
};

/** Upper bound of the port range we are willing to scan. */
const MAX_PORT = 65535;

/**
 * Number of consecutive ports to try before giving up. Without a bound, a
 * hostile or very busy machine makes this function recurse until the stack
 * overflows.
 */
const MAX_PORT_SCAN = 20;

/**
 * Increases by one the port number until it finds an available port.
 *
 * A port is only reported as available once it has been bound atomically: a
 * port that another process claimed while it was being checked is skipped
 * instead of being handed to the dev server. A port held by another process,
 * or by a dev server that does not answer its health check, is skipped as
 * well.
 *
 * @param port Port number to start with.
 * @param root Root of the project.
 */

const getNextPort = async (port: number, root: string): Promise<Result> => {
  const lastPort = Math.min(port + MAX_PORT_SCAN, MAX_PORT);

  for (let nextPort = port + 1; nextPort <= lastPort; nextPort++) {
    const result = await isPackagerRunning(nextPort);

    if (typeof result === 'object') {
      if (isSameProjectRoot(result.root, root)) {
        // Found running bundler for this project, so we do not need to start
        // packager!
        return {start: false, nextPort};
      }
      continue;
    }

    if (result === 'unrecognized' || (await probePort(nextPort)) === 'in_use') {
      continue;
    }

    return {start: true, nextPort};
  }

  throw new CLIError(
    `Could not find an available port after checking ${MAX_PORT_SCAN} ports starting at ${port}. Use "--port" to choose a different port.`,
  );
};

export default getNextPort;
