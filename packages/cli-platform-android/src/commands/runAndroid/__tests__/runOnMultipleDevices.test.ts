/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import runOnAllDevices from '../runOnAllDevices';
import execa from 'execa';
import adb from '../adb';
import tryRunAdbReverse from '../tryRunAdbReverse';
import tryInstallAppOnDevice from '../tryInstallAppOnDevice';
import tryLaunchAppOnDevice from '../tryLaunchAppOnDevice';
import {logger} from '@react-native-community/cli-tools';
import {Flags} from '..';
import {AndroidProjectConfig} from '@react-native-community/cli-types';

jest.mock('execa');
jest.mock('../adb');
jest.mock('../tryRunAdbReverse');
jest.mock('../tryInstallAppOnDevice');
jest.mock('../tryLaunchAppOnDevice');
jest.mock('../tryLaunchEmulator');

const args: Flags = {
  appId: '',
  tasks: undefined,
  mode: 'debug',
  appIdSuffix: '',
  mainActivity: 'MainActivity',
  deviceId: undefined,
  packager: true,
  port: 8081,
  terminal: 'iTerm2',
  activeArchOnly: false,
};

const androidProject: AndroidProjectConfig = {
  appName: 'app',
  packageName: 'com.test',
  applicationId: 'com.test',
  sourceDir: '/android',
  mainActivity: '.MainActivity',
};

const deviceA = 'emulator-5554';
const deviceB = 'emulator-5556';
const deviceC = 'emulator-5558';

const adbPath = 'adb';

beforeEach(() => {
  jest.clearAllMocks();
  // Gradle build succeeds by default in every test.
  (execa as unknown as jest.Mock).mockResolvedValue({stdout: ''});
  (tryRunAdbReverse as jest.Mock).mockReturnValue(true);
});

it('runs every per-device step on every connected device', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA, deviceB]);

  await runOnAllDevices(args, './gradlew', adbPath, androidProject);

  expect(tryRunAdbReverse).toHaveBeenCalledTimes(2);
  expect(tryRunAdbReverse).toHaveBeenNthCalledWith(
    1,
    args.port,
    deviceA,
    adbPath,
  );
  expect(tryRunAdbReverse).toHaveBeenNthCalledWith(
    2,
    args.port,
    deviceB,
    adbPath,
  );
  expect(tryLaunchAppOnDevice).toHaveBeenCalledTimes(2);
  expect(tryLaunchAppOnDevice).toHaveBeenNthCalledWith(
    1,
    deviceA,
    androidProject,
    adbPath,
    args,
  );
  expect(tryLaunchAppOnDevice).toHaveBeenNthCalledWith(
    2,
    deviceB,
    androidProject,
    adbPath,
    args,
  );
  // Gradle's "install" task handles installation without binaryPath.
  expect(tryInstallAppOnDevice).not.toHaveBeenCalled();
});

it('keeps installing on the remaining devices when one device fails', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA, deviceB, deviceC]);
  (tryLaunchAppOnDevice as jest.Mock)
    .mockImplementationOnce(() => {
      throw new Error('device offline');
    })
    .mockImplementation(() => undefined);

  await expect(
    runOnAllDevices(args, './gradlew', adbPath, androidProject),
  ).rejects.toThrow('Failed to run the app on 1 of 3 device(s)');

  // Every device was still attempted even though the first one failed.
  expect(tryRunAdbReverse).toHaveBeenCalledTimes(3);
  expect(tryLaunchAppOnDevice).toHaveBeenCalledTimes(3);
  expect(tryLaunchAppOnDevice).toHaveBeenNthCalledWith(
    2,
    deviceB,
    androidProject,
    adbPath,
    args,
  );
  expect(tryLaunchAppOnDevice).toHaveBeenNthCalledWith(
    3,
    deviceC,
    androidProject,
    adbPath,
    args,
  );

  expect(logger.error).toHaveBeenCalledWith(expect.stringContaining(deviceA));
  expect(logger.info).toHaveBeenCalledWith(
    'App launch finished: 2 succeeded, 1 failed.',
  );
  expect(logger.success).toHaveBeenCalledWith(expect.stringContaining(deviceB));
  expect(logger.success).toHaveBeenCalledWith(expect.stringContaining(deviceC));
});

it('cancels the remaining steps of the failing device only', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA, deviceB]);
  (tryInstallAppOnDevice as jest.Mock)
    .mockImplementationOnce(() => {
      throw new Error('INSTALL_FAILED_UPDATE_INCOMPATIBLE');
    })
    .mockImplementation(() => undefined);

  await expect(
    runOnAllDevices(
      {...args, binaryPath: 'app.apk'},
      './gradlew',
      adbPath,
      androidProject,
    ),
  ).rejects.toThrow('Failed to run the app on 1 of 2 device(s)');

  // Launch is skipped on the failed device, but runs on the other one.
  expect(tryLaunchAppOnDevice).toHaveBeenCalledTimes(1);
  expect(tryLaunchAppOnDevice).toHaveBeenCalledWith(
    deviceB,
    androidProject,
    adbPath,
    {...args, binaryPath: 'app.apk'},
  );
  expect(tryInstallAppOnDevice).toHaveBeenCalledTimes(2);
});

it('reports a failed "adb reverse" as local state while still launching the app', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA, deviceB]);
  (tryRunAdbReverse as jest.Mock)
    .mockReturnValueOnce(false)
    .mockReturnValue(true);

  await runOnAllDevices(args, './gradlew', adbPath, androidProject);

  // The adb reverse failure does not cancel any step.
  expect(tryLaunchAppOnDevice).toHaveBeenCalledTimes(2);
  expect(logger.warn).toHaveBeenCalledWith(
    expect.stringContaining('"adb reverse" failed'),
  );
  expect(logger.warn).toHaveBeenCalledWith(expect.stringContaining(deviceA));
  expect(logger.success).toHaveBeenCalledWith(expect.stringContaining(deviceB));
});

it('skips a device that disconnected before its steps ran, without blocking the others', async () => {
  (adb.getDevices as jest.Mock)
    .mockReturnValueOnce([deviceA, deviceB])
    // deviceA is gone by the time its per-device steps run
    .mockReturnValueOnce([deviceB])
    .mockReturnValue([deviceB]);

  await expect(
    runOnAllDevices(args, './gradlew', adbPath, androidProject),
  ).rejects.toThrow('Failed to run the app on 1 of 2 device(s)');

  expect(tryRunAdbReverse).toHaveBeenCalledTimes(1);
  expect(tryRunAdbReverse).toHaveBeenCalledWith(args.port, deviceB, adbPath);
  expect(tryLaunchAppOnDevice).toHaveBeenCalledTimes(1);
  expect(tryLaunchAppOnDevice).toHaveBeenCalledWith(
    deviceB,
    androidProject,
    adbPath,
    args,
  );
});

it('keeps the single-device behavior by rethrowing the original error', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA]);
  (tryLaunchAppOnDevice as jest.Mock).mockImplementationOnce(() => {
    throw new Error('am start failed');
  });

  await expect(
    runOnAllDevices(args, './gradlew', adbPath, androidProject),
  ).rejects.toThrow('am start failed');
});

it('keeps the single-device output untouched on success', async () => {
  (adb.getDevices as jest.Mock).mockReturnValue([deviceA]);

  await runOnAllDevices(args, './gradlew', adbPath, androidProject);

  // No per-device status line and no aggregated tally are added.
  expect(logger.info).not.toHaveBeenCalledWith(
    expect.stringContaining('App launch finished'),
  );
  expect(logger.success).not.toHaveBeenCalled();
  expect(logger.error).not.toHaveBeenCalled();
});
