import net from 'net';
import findDevServerPort from '../findDevServerPort';
import handlePortUnavailable from '../handlePortUnavailable';
import isPackagerRunning from '../isPackagerRunning';
import {logAlreadyRunningBundler} from '../port';

jest.mock('../isPackagerRunning');
jest.mock('../handlePortUnavailable');
jest.mock('../port', () => ({
  ...jest.requireActual('../port'),
  logAlreadyRunningBundler: jest.fn(),
}));

const mockedIsPackagerRunning = isPackagerRunning as jest.Mock;
const mockedHandlePortUnavailable = handlePortUnavailable as jest.Mock;
const mockedLogAlreadyRunning = logAlreadyRunningBundler as jest.Mock;

const ROOT = '/project';

const listen = (port: number): Promise<net.Server> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const close = (server: net.Server) =>
  new Promise<void>((resolve) => server.close(() => resolve()));

/**
 * Returns a port number that is guaranteed to be free at the time of the call.
 * Keeping it free is what the tests rely on.
 */
const getFreePort = (): Promise<number> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });

describe('findDevServerPort', () => {
  beforeEach(() => {
    mockedIsPackagerRunning.mockReset();
    mockedHandlePortUnavailable.mockReset();
    mockedLogAlreadyRunning.mockReset();
  });

  test('starts a packager on a free initial port', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning.mockResolvedValue('not_running');

    expect(await findDevServerPort(port, ROOT)).toEqual({
      port,
      startPackager: true,
    });
    expect(mockedHandlePortUnavailable).not.toHaveBeenCalled();
  });

  test('reuses the dev server already running for this project', async () => {
    mockedIsPackagerRunning.mockResolvedValue({
      status: 'running',
      root: ROOT,
    });

    expect(await findDevServerPort(8081, ROOT)).toEqual({
      port: 8081,
      startPackager: false,
    });
    expect(mockedLogAlreadyRunning).toHaveBeenCalledWith(8081);
  });

  test('asks before switching to another port when it is occupied', async () => {
    const port = await getFreePort();
    const occupied = await listen(port);
    let isFirstPort = true;

    mockedIsPackagerRunning.mockImplementation(async () => {
      const first = isFirstPort;
      isFirstPort = false;
      return first ? 'unrecognized' : 'not_running';
    });
    mockedHandlePortUnavailable.mockResolvedValue({
      port: port + 1,
      packager: true,
    });

    try {
      expect(await findDevServerPort(port, ROOT)).toEqual({
        port: port + 1,
        startPackager: true,
      });
      expect(mockedHandlePortUnavailable).toHaveBeenCalledTimes(1);
    } finally {
      await close(occupied);
    }
  });

  test('does not start a packager when the user declines the port change', async () => {
    mockedIsPackagerRunning.mockResolvedValue('unrecognized');
    mockedHandlePortUnavailable.mockResolvedValue({
      port: 8081,
      packager: false,
    });

    expect(await findDevServerPort(8081, ROOT)).toEqual({
      port: 8081,
      startPackager: false,
    });
  });

  test('retries with the next port when the initial port is claimed after the check', async () => {
    const port = await getFreePort();

    // The dev server reports the port as free, but by the time we try to use
    // it another process already listens on it: the atomic probe must catch
    // this and retry instead of starting a second packager on that port.
    mockedIsPackagerRunning.mockResolvedValue('not_running');
    const claimed = await listen(port);

    try {
      const result = await findDevServerPort(port, ROOT);

      expect(result.startPackager).toBe(true);
      expect(result.port).not.toBe(port);
      expect(result.port).toBeGreaterThan(port);
      expect(mockedHandlePortUnavailable).not.toHaveBeenCalled();
    } finally {
      await close(claimed);
    }
  });

  test('reuses a dev server discovered while retrying a conflict', async () => {
    const port = await getFreePort();
    const claimed = await listen(port);

    mockedIsPackagerRunning.mockImplementation(async (candidate: number) => {
      if (candidate === port) {
        return 'not_running';
      }
      return {status: 'running', root: ROOT};
    });

    try {
      expect(await findDevServerPort(port, ROOT)).toEqual({
        port: port + 1,
        startPackager: false,
      });
    } finally {
      await close(claimed);
    }
  });

  test('stops after scanning a bounded number of ports', async () => {
    // Every candidate port is held by some unrecognized process. Port
    // selection must give up after a bounded scan instead of looping forever.
    mockedIsPackagerRunning.mockResolvedValue('unrecognized');
    mockedHandlePortUnavailable.mockResolvedValue({
      port: 8082,
      packager: true,
    });

    await expect(findDevServerPort(8081, ROOT)).rejects.toThrow(
      /Could not find an available port/,
    );
    // The initial port, the port offered by the prompt, and the 20-port scan
    // started after that one.
    expect(mockedIsPackagerRunning).toHaveBeenCalledTimes(1 + 1 + 20);
  });
});
