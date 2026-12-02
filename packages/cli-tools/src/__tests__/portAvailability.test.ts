import net from 'net';
import isPortAvailable, {probePort} from '../portAvailability';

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

describe('portAvailability', () => {
  test('reports a free port as available', async () => {
    const port = await getFreePort();

    expect(await probePort(port, '127.0.0.1')).toBe('available');
    expect(await isPortAvailable(port, '127.0.0.1')).toBe(true);
  });

  test('reports a port held by another process as in use', async () => {
    const port = await getFreePort();
    const server = await listen(port);

    try {
      expect(await probePort(port, '127.0.0.1')).toBe('in_use');
      expect(await isPortAvailable(port, '127.0.0.1')).toBe(false);
    } finally {
      await close(server);
    }
  });

  test('releases the port after probing it', async () => {
    const port = await getFreePort();

    expect(await probePort(port, '127.0.0.1')).toBe('available');

    // The probe must not keep holding the port: a listener can bind it now.
    const server = await listen(port);
    await close(server);
  });
});
