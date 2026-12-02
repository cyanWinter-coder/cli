import fs from 'fs-extra';
import os from 'os';
import path from 'path';

type SnapshotEntry = {
  // Original file or directory that was captured.
  targetPath: string;
  // Path of the backup copy inside the temporary directory.
  backupPath: string;
  // Whether the target existed when it was captured.
  existed: boolean;
  // Whether the target is a directory rather than a file.
  isDirectory: boolean;
};

/**
 * Captures the state of files that are going to be modified while linking
 * assets, so they can be restored if the linking fails halfway through.
 *
 * Only files that are actually touched need to be registered: call
 * "capture" before the first write to every affected path.
 */
class Transaction {
  private readonly snapshots: SnapshotEntry[] = [];

  private readonly tempDir = fs.mkdtempSync(
    path.join(os.tmpdir(), 'rn-link-assets-'),
  );

  /**
   * Backs up a file or directory before it is modified. Files created during
   * the linking are recorded too, so they can be removed on rollback.
   *
   * Safe to call multiple times for the same path: only the first call
   * captures the original state.
   */
  capture(targetPath: string): void {
    const normalizedPath = path.resolve(targetPath);

    if (
      this.snapshots.some((snapshot) => snapshot.targetPath === normalizedPath)
    ) {
      return;
    }

    const existed = fs.existsSync(normalizedPath);
    const isDirectory = existed && fs.statSync(normalizedPath).isDirectory();
    const backupPath = path.join(
      this.tempDir,
      `${this.snapshots.length}-${path.basename(normalizedPath)}`,
    );

    if (existed) {
      // fs.copySync works for both files and directories.
      fs.copySync(normalizedPath, backupPath, {overwrite: true});
    }

    this.snapshots.push({
      targetPath: normalizedPath,
      backupPath,
      existed,
      isDirectory,
    });
  }

  /**
   * Restores every captured path to its state from before the linking started
   * and removes files that did not exist back then.
   */
  rollback(): void {
    // Restore in reverse order so nested paths are handled predictably.
    for (let i = this.snapshots.length - 1; i >= 0; i -= 1) {
      const snapshot = this.snapshots[i];

      try {
        if (!snapshot.existed) {
          fs.removeSync(snapshot.targetPath);
        } else if (snapshot.isDirectory) {
          // Remove the whole directory first so files added during the
          // linking are gone, then restore the backed-up contents.
          fs.removeSync(snapshot.targetPath);
          fs.copySync(snapshot.backupPath, snapshot.targetPath);
        } else {
          fs.copySync(snapshot.backupPath, snapshot.targetPath, {
            overwrite: true,
          });
        }
      } catch {
        // Best-effort rollback: keep restoring the remaining paths even if
        // one of them fails.
      }
    }
  }

  /**
   * Removes the temporary backups after the linking succeeded.
   */
  cleanup(): void {
    fs.removeSync(this.tempDir);
  }
}

export default Transaction;
