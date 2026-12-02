import type Transaction from '../helpers/transaction';

type CleanAssetsOptions = {
  platformPath: string;
  transaction: Transaction;
};

type AndroidCleanAssetsOptions = CleanAssetsOptions & {
  platformAssetsPath: string;
  shouldUseFontXMLFiles: boolean;
  isResourceFile: boolean;
};

type IOSCleanAssetsOptions = CleanAssetsOptions & {
  pbxprojFilePath: string;
  isFontAsset: boolean;
};

type CleanAssets = (
  assetFiles: string[],
  options: AndroidCleanAssetsOptions | IOSCleanAssetsOptions,
) => void;

export {CleanAssets, AndroidCleanAssetsOptions, IOSCleanAssetsOptions};
