import getNextPort from './getNextPort';
import {
  askForPortChange,
  logAlreadyRunningBundler,
  logChangePortInstructions,
} from './port';

const handlePortUnavailable = async (
  initialPort: number,
  projectRoot: string,
): Promise<{
  port: number;
  packager: boolean;
}> => {
  const {nextPort, start} = await getNextPort(initialPort, projectRoot);
  let packager = true;
  let port = initialPort;

  if (!start) {
    packager = false;
    port = nextPort;
    logAlreadyRunningBundler(nextPort);
  } else {
    const {change} = await askForPortChange(port, nextPort);

    // `prompts` resolves with an empty object when the prompt is cancelled or
    // cannot run (e.g. on CI without a TTY). Default to the available port
    // instead of leaving the CLI without one.
    if (change !== false) {
      port = nextPort;
    } else {
      packager = false;
      logChangePortInstructions();
    }
  }

  return {
    port,
    packager,
  };
};

export default handlePortUnavailable;
