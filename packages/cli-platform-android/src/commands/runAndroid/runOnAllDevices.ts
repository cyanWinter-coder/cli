/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import execa from 'execa';
import pico from 'picocolors';
import {Config} from '@react-native-community/cli-types';
import {
  link,
  logger,
  CLIError,
  printRunDoctorTip,
} from '@react-native-community/cli-tools';
import adb from './adb';
import tryRunAdbReverse from './tryRunAdbReverse';
import tryLaunchAppOnDevice from './tryLaunchAppOnDevice';
import tryLaunchEmulator from './tryLaunchEmulator';
import tryInstallAppOnDevice from './tryInstallAppOnDevice';
import {getTaskNames} from './getTaskNames';
import type {Flags} from '.';

type AndroidProject = NonNullable<Config['project']['android']>;

type DeviceResult = {
  device?: string;
  // Local status of "adb reverse" for this device. `false` means the dev server
  // is not reachable through port forwarding, even if the app still launched.
  adbReverse: boolean;
  // Set when any of the per-device steps failed. Remaining steps for the
  // device are cancelled once this is set, without affecting other devices.
  error?: Error;
};

async function runOnAllDevices(
  args: Flags,
  cmd: string,
  adbPath: string,
  androidProject: AndroidProject,
) {
  let devices = adb.getDevices(adbPath);
  if (devices.length === 0) {
    logger.info('Launching emulator...');
    const result = await tryLaunchEmulator(adbPath);
    if (result.success) {
      logger.info('Successfully launched emulator.');
      devices = adb.getDevices(adbPath);
    } else {
      logger.error(
        `Failed to launch emulator. Reason: ${pico.dim(result.error || '')}.`,
      );
      logger.warn(
        'Please launch an emulator manually or connect a device. Otherwise app may fail to launch.',
      );
    }
  }

  try {
    if (!args.binaryPath) {
      let gradleArgs = getTaskNames(
        androidProject.appName,
        args.mode,
        args.tasks,
        'install',
      );

      // Allow version downgrades (adb install -d) by default.
      // Note: this only works for debuggable builds.
      // Mirrors tryInstallAppOnDevice, which passes `-r -d` to adb install by default.
      gradleArgs.push('-Pandroid.adbOptions.installOptions=-d');

      if (args.extraParams) {
        gradleArgs.push(...args.extraParams);
      }

      if (args.port != null) {
        gradleArgs.push('-PreactNativeDevServerPort=' + args.port);
      }

      if (args.activeArchOnly) {
        const architectures = devices
          .map((device) => {
            return adb.getCPU(adbPath, device);
          })
          .filter(
            (arch, index, array) =>
              arch != null && array.indexOf(arch) === index,
          );

        if (architectures.length > 0) {
          logger.info(`Detected architectures ${architectures.join(', ')}`);
          gradleArgs.push(
            '-PreactNativeArchitectures=' + architectures.join(','),
          );
        }
      }

      logger.info('Installing the app...');
      logger.debug(
        `Running command "cd android && ${cmd} ${gradleArgs.join(' ')}"`,
      );

      await execa(cmd, gradleArgs, {
        stdio: ['inherit', 'inherit', 'pipe'],
        cwd: androidProject.sourceDir,
      });
    }
  } catch (error) {
    printRunDoctorTip();
    throw createInstallError(error as any);
  }

  // When no device is reported we keep the historical behavior of running the
  // adb commands without a "-s" selector so a single connected device is used.
  const targetDevices: Array<string | undefined> =
    devices.length > 0 ? devices : [undefined];

  const results: DeviceResult[] = [];

  for (const device of targetDevices) {
    const result = runOnDevice(device, args, adbPath, androidProject);
    results.push(result);

    // Per-device reporting is only new behavior for the multi-device case.
    // With a single device the helper functions keep producing the same
    // output as before, including the existing "adb reverse" warning.
    if (targetDevices.length > 1) {
      reportDeviceResult(result);
    }
  }

  reportResults(results);
}

// Runs every step for a single device. A failing step cancels the remaining
// steps for that device, but the error is captured so other devices keep going.
function runOnDevice(
  device: string | undefined,
  args: Flags,
  adbPath: string,
  androidProject: AndroidProject,
): DeviceResult {
  const result: DeviceResult = {
    device,
    adbReverse: false,
  };

  try {
    if (device && !adb.getDevices(adbPath).includes(device)) {
      throw new CLIError(
        `Device "${device}" disconnected before the app could be installed.`,
      );
    }

    result.adbReverse = tryRunAdbReverse(args.port, device, adbPath);

    if (args.binaryPath && device) {
      tryInstallAppOnDevice(args, adbPath, device, androidProject);
    }

    tryLaunchAppOnDevice(device, androidProject, adbPath, args);
  } catch (error) {
    result.error = error as Error;
  }

  return result;
}

function deviceLabel(device?: string): string {
  return device ? `"${device}"` : 'the connected device';
}

function reportDeviceResult(result: DeviceResult) {
  const {device, adbReverse, error} = result;

  if (error) {
    logger.error(
      `Failed to run the app on ${deviceLabel(device)}: ${error.message}`,
    );
    return;
  }

  if (!adbReverse) {
    // The app launched, but port forwarding did not work — surface this as
    // local state instead of treating the device as fully successful silently.
    logger.warn(
      `The app was launched on ${deviceLabel(
        device,
      )}, but "adb reverse" failed, so it may not be able to connect to the development server.`,
    );
    return;
  }

  logger.success(`Successfully launched the app on ${deviceLabel(device)}.`);
}

function reportResults(results: DeviceResult[]) {
  const succeeded = results.filter(({error}) => !error);
  const failed = results.filter(({error}) => error);

  // Only print an aggregated tally when more than one device was targeted,
  // so the single-device / emulator output stays unchanged.
  if (results.length > 1) {
    logger.info(
      `App launch finished: ${succeeded.length} succeeded, ${failed.length} failed.`,
    );

    if (succeeded.length > 0) {
      logger.success(
        `Succeeded on: ${succeeded
          .map(({device}) => deviceLabel(device))
          .join(', ')}`,
      );
    }

    if (failed.length > 0) {
      logger.error(
        `Failed on: ${failed
          .map(
            ({device, error}) => `${deviceLabel(device)} (${error?.message})`,
          )
          .join(', ')}`,
      );
    }
  }

  if (failed.length === 0) {
    return;
  }

  // Preserve the previous single-device behavior of propagating the original
  // error instead of wrapping it in an aggregate message.
  if (results.length === 1) {
    throw failed[0].error;
  }

  throw new CLIError(
    `Failed to run the app on ${failed.length} of ${
      results.length
    } device(s): ${failed.map(({device}) => deviceLabel(device)).join(', ')}.`,
  );
}

function createInstallError(error: Error & {stderr: string}) {
  const stderr = (error.stderr || '').toString();
  let message = '';
  // Pass the error message from the command to stdout because we pipe it to
  // parent process so it's not visible
  logger.log(stderr);

  // Handle some common failures and make the errors more helpful
  if (stderr.includes('No connected devices')) {
    message =
      'Make sure you have an Android emulator running or a device connected.';
  } else if (
    stderr.includes('licences have not been accepted') ||
    stderr.includes('accept the SDK license')
  ) {
    message = `Please accept all necessary Android SDK licenses using Android SDK Manager: "${pico.bold(
      '$ANDROID_HOME/tools/bin/sdkmanager --licenses',
    )}."`;
  } else if (stderr.includes('requires Java')) {
    message = `Looks like your Android environment is not properly set. Please go to ${pico.dim(
      pico.underline(
        link.docs('set-up-your-environment', 'android', {
          hash: 'jdk-studio',
          guide: 'native',
        }),
      ),
    )} and follow the React Native CLI QuickStart guide to install the compatible version of JDK.`;
  } else {
    message = error.message;
  }

  return new CLIError(
    `Failed to install the app.${message ? ' ' + message : ''}`,
    error.message.length > 0 ? undefined : error,
  );
}

export default runOnAllDevices;
