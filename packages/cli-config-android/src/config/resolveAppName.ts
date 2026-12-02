/**
 * Copyright (c) Facebook, Inc. and its affiliates.
 *
 * This source code is licensed under the MIT license found in the
 * LICENSE file in the root directory of this source tree.
 *
 */

import fs from 'fs';
import path from 'path';

/**
 * Resolves the name of the primary Gradle application module inside the
 * Android source directory.
 *
 * A user-configured `appName` wins when the directory exists; otherwise the
 * conventional `app` module is used when present; otherwise the Android
 * source directory itself is treated as the (legacy/flat or library) module
 * and an empty string is returned.
 */
export function resolveAppName(
  sourceDir: string,
  userConfigAppName: string | undefined | null,
): string {
  if (
    typeof userConfigAppName === 'string' &&
    fs.existsSync(path.join(sourceDir, userConfigAppName))
  ) {
    return userConfigAppName;
  } else if (fs.existsSync(path.join(sourceDir, 'app'))) {
    return 'app';
  }
  return '';
}
