import fs from 'fs-extra';
import path from 'path';
import {Platform} from '../linkPlatform';
import migrations from './migrations';

type Manifest = {
  read: () => AssetPathAndSHA1[];
  write: (data: AssetPathAndSHA1[]) => void;
};

type ManifestFile = {
  migIndex: number;
  data: AssetPathAndSHA1[];
};

type AssetPathAndSHA1 = {
  path: string;
  sha1: string;
  shouldRelinkAndroidFonts?: boolean;
};

const migrationsLength = migrations.length;

function readManifest(folderPath: string): ManifestFile {
  return fs.readJsonSync(path.resolve(folderPath, 'link-assets-manifest.json'));
}

function writeManifest(folderPath: string, data: ManifestFile) {
  return fs.writeJsonSync(
    path.resolve(folderPath, 'link-assets-manifest.json'),
    data,
    {
      spaces: 2,
    },
  );
}

const getManifest = (folderPath: string, platform: Platform): Manifest => ({
  read: (): AssetPathAndSHA1[] => {
    const initialData = readManifest(folderPath);

    // The oldest manifest version is a plain array of asset paths, without
    // "migIndex" or "data" fields. Treat it as migIndex -1, so every
    // migration runs from the start.
    const hasMigIndex =
      typeof initialData === 'object' &&
      initialData !== null &&
      !Array.isArray(initialData) &&
      'migIndex' in initialData;

    const lastMigIndex = hasMigIndex
      ? (initialData as ManifestFile).migIndex ?? -1
      : -1;

    let data: string[] | AssetPathAndSHA1[] = hasMigIndex
      ? (initialData as ManifestFile).data ?? []
      : (initialData as unknown as string[]);

    migrations.forEach((migration, migrationIndex) => {
      if (migrationIndex > lastMigIndex) {
        data = migration(data, platform);
      }
    });

    return data as AssetPathAndSHA1[];
  },
  write: (data: AssetPathAndSHA1[]) => {
    writeManifest(folderPath, {migIndex: migrationsLength - 1, data});
  },
});

export default getManifest;
export {AssetPathAndSHA1, Manifest, ManifestFile};
