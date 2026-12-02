import net from 'net';
import getNextPort from '../getNextPort';

jest.mock('../isPackagerRunning');

const mockedIsPackagerRunning = require('../isPackagerRunning')
  .default as jest.Mock;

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

const listen = (port: number): Promise<net.Server> =>
  new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const close = (server: net.Server) =>
  new Promise<void>((resolve) => server.close(() => resolve()));

describe('getNextPort', () => {
  afterEach(() => {
    mockedIsPackagerRunning.mockReset();
  });

  test('returns the next free port', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning.mockResolvedValue('not_running');

    expect(await getNextPort(port, '/project')).toEqual({
      start: true,
      nextPort: port + 1,
    });
  });

  test('skips ports occupied by unrecognized processes', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning
      .mockResolvedValueOnce('unrecognized')
      .mockResolvedValueOnce('not_running');

    expect(await getNextPort(port, '/project')).toEqual({
      start: true,
      nextPort: port + 2,
    });
  });

  test('skips a port that another process claimed since it was checked', async () => {
    const port = await getFreePort();
    const claimedPort = port + 1;
    const server = await listen(claimedPort);

    mockedIsPackagerRunning.mockResolvedValue('not_running');

    try {
      expect(await getNextPort(port, '/project')).toEqual({
        start: true,
        nextPort: port + 2,
      });
    } finally {
      await close(server);
    }
  });

  test('reuses a dev server already running for this project', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning.mockResolvedValue({
      status: 'running',
      root: '/project',
    });

    expect(await getNextPort(port, '/project')).toEqual({
      start: false,
      nextPort: port + 1,
    });
  });

  test('skips a dev server running for another project', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning
      .mockResolvedValueOnce({status: 'running', root: '/other'})
      .mockResolvedValueOnce('not_running');

    expect(await getNextPort(port, '/project')).toEqual({
      start: true,
      nextPort: port + 2,
    });
  });

  test('matches the encoded project root reported by the status endpoint', async () => {
    const port = await getFreePort();
    mockedIsPackagerRunning.mockResolvedValue({
      status: 'running',
      root: '/some%20project',
    });

    expect(await getNextPort(port, '/some project')).toEqual({
      start: false,
      nextPort: port + 1,
    });
  });

  test('gives up after a bounded number of ports', async () => {
    mockedIsPackagerRunning.mockResolvedValue('unrecognized');

    await expect(getNextPort(8081, '/project')).rejects.toThrow(
      /Could not find an available port/,
    );
    expect(mockedIsPackagerRunning).toHaveBeenCalledTimes(20);
  });
});
