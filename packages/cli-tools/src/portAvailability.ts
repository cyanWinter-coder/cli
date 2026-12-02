import net from 'net';

export type PortProbeResult = 'available' | 'in_use' | 'unknown';

/**
 * Determines whether a TCP port can be bound right now.
 *
 * Unlike probing the port over HTTP, binding it is atomic: the operating
 * system guarantees that only one process can listen on a given
 * address/port pair at a time. If we manage to bind the port we also know
 * that no other process held it at that moment, which closes the race
 * between "the port looks free" and "the dev server starts".
 *
 * The temporary server is closed before the promise resolves, so the caller
 * can hand the port over to the process that is about to listen on it.
 *
 * `unknown` is reported when the port could not be bound for a reason other
 * than another listener (for example `EACCES` for a privileged port). Such a
 * port must not be mistaken for an occupied one.
 */
export const probePort = (
  port: number,
  host?: string,
): Promise<PortProbeResult> =>
  new Promise((resolve) => {
    const server = net.createServer();
    let settled = false;

    const finish = (result: PortProbeResult) => {
      if (settled) {
        return;
      }
      settled = true;
      server.removeAllListeners();
      resolve(result);
    };

    server.once('error', (error: NodeJS.ErrnoException) => {
      // A failed `listen` closes the underlying handle, so nothing keeps the
      // process alive.
      finish(error.code === 'EADDRINUSE' ? 'in_use' : 'unknown');
    });

    server.listen({port, host, exclusive: true}, () => {
      server.close(() => finish('available'));
    });
  });

/**
 * Whether the port can be bound right now. See `probePort` for details.
 */
export const isPortAvailable = async (
  port: number,
  host?: string,
): Promise<boolean> => (await probePort(port, host)) === 'available';

export default isPortAvailable;
