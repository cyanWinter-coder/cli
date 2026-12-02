/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import {CLIError} from './errors';
import {fetch} from './fetch';
import {probePort} from './portAvailability';

export type PackagerStatus =
  | {
      status: 'running';
      root: string;
    }
  | 'not_running'
  | 'unrecognized';

export type PackagerStatusOptions = {
  /**
   * How many times a port that is held but not answering is re-checked before
   * it is reported as `unrecognized`. This gives a dev server that is still
   * booting a chance to answer `/status` instead of being mistaken for a free
   * port (or for an unrelated process).
   */
  retries?: number;
  /** Delay between health checks, in milliseconds. */
  retryDelayMs?: number;
  /** Timeout of a single `/status` request, in milliseconds. */
  timeoutMs?: number;
};

const DEFAULT_OPTIONS: Required<PackagerStatusOptions> = {
  retries: 3,
  retryDelayMs: 150,
  timeoutMs: 500,
};

const delay = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Runs `promise`, rejecting if it does not settle within `ms`. Used to bound a
 * single health check so a server that accepts the connection but never
 * answers cannot stall port selection.
 */
const withTimeout = <T>(promise: Promise<T>, ms: number): Promise<T> =>
  new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new Error(`Timed out after ${ms}ms`));
    }, ms);

    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });

/**
 * Indicates whether or not the packager is running. It returns a promise that
 * returns one of these possible values:
 *   - `running`: the packager is running and answered its health check
 *   - `not_running`: no process is listening on the expected port.
 *   - `unrecognized`: something holds the port but is not a healthy packager.
 *
 * A process that holds the port without answering `/status` yet (for example
 * a dev server that is still starting up) is never reported as `not_running`:
 * the port is probed atomically and, when it is taken, the health check is
 * retried a limited number of times before giving up.
 */
async function isPackagerRunning(
  packagerPort: string | number = process.env.RCT_METRO_PORT || '8081',
  options: PackagerStatusOptions = {},
): Promise<PackagerStatus> {
  const port = Number(packagerPort);

  if (!Number.isInteger(port) || port <= 0) {
    return 'not_running';
  }

  const {retries, retryDelayMs, timeoutMs} = {
    ...DEFAULT_OPTIONS,
    ...options,
  };

  for (let attempt = 0; attempt <= retries; attempt++) {
    let portHeld = false;

    try {
      const {data, headers} = await withTimeout(
        fetch(`http://localhost:${port}/status`),
        timeoutMs,
      );

      if (data === 'packager-status:running') {
        return {
          status: 'running',
          root: headers.get('X-React-Native-Project-Root') ?? '',
        };
      }

      // The port answered, but not like a packager. No amount of waiting is
      // going to change that.
      return 'unrecognized';
    } catch (error) {
      // The fetch helper throws a `CLIError` when the server responds with an
      // HTTP error status. The port is clearly serving something, so treat it
      // as occupied rather than as free.
      if (error instanceof CLIError) {
        return 'unrecognized';
      }

      // No HTTP response. Bind the port to tell "nothing is listening" apart
      // from "a process holds the port but is not answering yet" without
      // racing another listener for it.
      const probe = await probePort(port);

      if (probe !== 'in_use') {
        // Either the port is free, or it could not be bound for a reason
        // unrelated to another listener (e.g. a privileged port). In both
        // cases nothing is listening on it.
        return 'not_running';
      }

      // The port is held, either by a process that does not answer its health
      // check or by one that started listening in the meantime. Give it a
      // chance to finish starting up before reporting it as unrecognized.
      portHeld = true;
    }

    if (portHeld && attempt < retries) {
      await delay(retryDelayMs);
    }
  }

  return 'unrecognized';
}

export default isPackagerRunning;
