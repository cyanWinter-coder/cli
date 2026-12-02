import {CLIError} from './errors';
import getNextPort from './getNextPort';
import handlePortUnavailable from './handlePortUnavailable';
import isPackagerRunning from './isPackagerRunning';
import {probePort} from './portAvailability';
import logger from './logger';
import {logAlreadyRunningBundler} from './port';
import isSameProjectRoot from './projectRoot';

/**
 * How many times we move to the next port after the port we selected was
 * claimed by another process before it could be started.
 */
const MAX_CONFLICT_RETRIES = 3;

type Resolution = {
  port: number;
  startPackager: boolean;
};

/**
 * Resolves the port the dev server should use and whether the CLI has to start
 * it.
 *
 * A port that looks free is bound atomically before being returned, so a
 * process claiming it between the check and the actual start cannot make the
 * CLI launch a packager on top of it. Such conflicts are retried automatically
 * a limited number of times. The user is asked at most once, for the initially
 * requested port.
 */
const findDevServerPort = async (
  initialPort: number,
  root: string,
): Promise<Resolution> => {
  let port = initialPort;
  let askedUser = false;

  for (let attempt = 0; attempt <= MAX_CONFLICT_RETRIES; attempt++) {
    const packagerStatus = await isPackagerRunning(port);

    if (
      typeof packagerStatus === 'object' &&
      isSameProjectRoot(packagerStatus.root, root)
    ) {
      logAlreadyRunningBundler(port);
      return {port, startPackager: false};
    }

    if (packagerStatus === 'not_running') {
      // Verify the port is still free right before handing it over: another
      // process may have started listening after the health check. Binding is
      // atomic, so a successful probe guarantees it was free at that moment.
      // An `unknown` probe result (e.g. a privileged port) is not a conflict:
      // nothing is listening, we just cannot verify it by binding.
      if ((await probePort(port)) !== 'in_use') {
        return {port, startPackager: true};
      }

      logger.debug(
        `Port ${port} was claimed by another process while it was being selected, retrying with the next port.`,
      );
    } else if (!askedUser) {
      // Another process holds the port, or a dev server for a different
      // project does. Ask the user once; any further conflict is resolved
      // automatically so we can't prompt in a loop.
      askedUser = true;

      const result = await handlePortUnavailable(port, root);

      if (!result.packager) {
        return {port: result.port, startPackager: false};
      }

      port = result.port;
      continue;
    }

    // The port is occupied. Pick the next one that is either free or already
    // served by this project's dev server.
    const {nextPort, start} = await getNextPort(port, root);

    if (!start) {
      logAlreadyRunningBundler(nextPort);
      return {port: nextPort, startPackager: false};
    }

    port = nextPort;
  }

  throw new CLIError(
    `Could not find an available dev server port after ${MAX_CONFLICT_RETRIES} retries. Try using a different port with "--port".`,
  );
};

export default findDevServerPort;
