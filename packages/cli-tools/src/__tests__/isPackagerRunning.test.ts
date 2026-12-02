import http from 'http';
import net from 'net';
import {CLIError} from '../errors';
import isPackagerRunning from '../isPackagerRunning';

type MockResponse = {
  status: number;
  data: string;
  headers: {get: (name: string) => string | null};
};

/**
 * Minimal stand-in for the shared fetch helper, mirroring its contract: it
 * throws a `CLIError` for HTTP error statuses and returns the decoded body and
 * headers otherwise.
 */
function mockRealFetch(url: string): Promise<MockResponse> {
  return new Promise((resolve, reject) => {
    http
      .get(url, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () => {
          const status = res.statusCode ?? 0;
          if (status >= 400) {
            reject(new CLIError(`Fetch request failed with status ${status}`));
            return;
          }
          resolve({
            status,
            data: body,
            headers: {
              get: (name) => {
                const value = res.headers[name.toLowerCase()];
                return Array.isArray(value) ? value[0] : value ?? null;
              },
            },
          });
        });
      })
      .on('error', reject);
  });
}

jest.mock('../fetch', () => ({
  fetch: (url: string) => mockRealFetch(url),
}));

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

const listen = (
  port: number,
  handler?: http.RequestListener,
): Promise<http.Server> =>
  new Promise((resolve, reject) => {
    const server = http.createServer(handler);
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => resolve(server));
  });

const close = (server: http.Server) =>
  new Promise<void>((resolve) => server.close(() => resolve()));

const FAST_RETRIES = {retries: 1, retryDelayMs: 10, timeoutMs: 500};

describe('isPackagerRunning', () => {
  test('reports a healthy packager and its project root', async () => {
    const port = await getFreePort();
    const server = await listen(port, (_req, res) => {
      res.setHeader('X-React-Native-Project-Root', '/some/root');
      res.end('packager-status:running');
    });

    try {
      expect(await isPackagerRunning(port)).toEqual({
        status: 'running',
        root: '/some/root',
      });
    } finally {
      await close(server);
    }
  });

  test('reports not_running when nothing listens on the port', async () => {
    const port = await getFreePort();

    expect(await isPackagerRunning(port)).toBe('not_running');
  });

  test('reports an HTTP error response as unrecognized', async () => {
    const port = await getFreePort();
    const server = await listen(port, (_req, res) => {
      res.statusCode = 500;
      res.end('boom');
    });

    try {
      expect(await isPackagerRunning(port)).toBe('unrecognized');
    } finally {
      await close(server);
    }
  });

  test('reports a non-packager response as unrecognized', async () => {
    const port = await getFreePort();
    const server = await listen(port, (_req, res) => {
      res.end('hello');
    });

    try {
      expect(await isPackagerRunning(port)).toBe('unrecognized');
    } finally {
      await close(server);
    }
  });

  test('does not report a port held by a half-started server as free', async () => {
    const port = await getFreePort();
    // Accepts connections but never answers, like a dev server that is still
    // booting up.
    const sockets: net.Socket[] = [];
    const server = await listen(port, () => {});
    server.on('connection', (socket) => sockets.push(socket));

    try {
      expect(await isPackagerRunning(port, FAST_RETRIES)).toBe('unrecognized');
    } finally {
      sockets.forEach((socket) => socket.destroy());
      await close(server);
    }
  });
});
