import * as RNFS from '@dr.pogodin/react-native-fs';

import {
  ApkDownloadError,
  apkDownloadPath,
  downloadOfficialApk,
  type SiteDownloadInfo,
} from '../officialSiteUpdate';
import {__resetDownloadLocks} from '../downloads/downloadGuard';

jest.mock('@dr.pogodin/react-native-fs', () => ({
  DownloadDirectoryPath: '/sdcard/Download',
  downloadFile: jest.fn(),
  stat: jest.fn(),
  exists: jest.fn(),
  unlink: jest.fn(),
  read: jest.fn(),
  stopDownload: jest.fn(),
}));

const info: SiteDownloadInfo = {
  apkUrl: 'https://dl.123pan.com/OnDeviceKit-v2.0.0.apk',
  version: '2.0.0',
  direct: true,
  source: 'manifest',
};
const path = apkDownloadPath(info);
const bigEnough = 8 * 1024 * 1024;

const mockDownload = (result: {statusCode: number; bytesWritten: number}) => {
  (RNFS.downloadFile as jest.Mock).mockReturnValue({
    jobId: 7,
    promise: Promise.resolve(result),
  });
};

beforeEach(() => {
  jest.clearAllMocks();
  __resetDownloadLocks();
  (RNFS.stat as jest.Mock).mockResolvedValue({size: 0});
  (RNFS.exists as jest.Mock).mockResolvedValue(false);
  (RNFS.unlink as jest.Mock).mockResolvedValue(undefined);
  (RNFS.read as jest.Mock).mockResolvedValue('PK');
});

describe('downloadOfficialApk', () => {
  it('downloads to the public Download folder and reports progress', async () => {
    mockDownload({statusCode: 200, bytesWritten: bigEnough});
    const onProgress = jest.fn();
    const result = await downloadOfficialApk(info, onProgress);
    expect(result).toBe(path);
    expect(RNFS.downloadFile).toHaveBeenCalledWith(
      expect.objectContaining({
        fromUrl: info.apkUrl,
        toFile: path,
        headers: expect.objectContaining({Referer: expect.any(String)}),
      }),
    );
    expect(onProgress).toHaveBeenLastCalledWith(
      expect.objectContaining({ratio: 1}),
    );
  });

  it('rejects and deletes an HTML page pretending to be an APK', async () => {
    mockDownload({statusCode: 200, bytesWritten: bigEnough});
    (RNFS.read as jest.Mock).mockResolvedValue('<!');
    (RNFS.exists as jest.Mock).mockResolvedValue(true); // 半成品确实落盘了
    await expect(downloadOfficialApk(info)).rejects.toMatchObject({
      code: 'not-apk',
    } as Partial<ApkDownloadError>);
    expect(RNFS.unlink).toHaveBeenCalledWith(path);
  });

  it('maps HTTP failures to a readable error', async () => {
    mockDownload({statusCode: 403, bytesWritten: bigEnough});
    await expect(downloadOfficialApk(info)).rejects.toMatchObject({
      code: 'http',
    } as Partial<ApkDownloadError>);
  });

  it('rejects a tiny response (share page / expired link)', async () => {
    mockDownload({statusCode: 200, bytesWritten: 2048});
    await expect(downloadOfficialApk(info)).rejects.toMatchObject({
      code: 'not-apk',
    } as Partial<ApkDownloadError>);
  });

  it('reuses a complete file instead of downloading twice', async () => {
    const infoWithSize = {...info, size: bigEnough};
    (RNFS.stat as jest.Mock).mockResolvedValue({size: bigEnough});
    const result = await downloadOfficialApk(infoWithSize);
    expect(result).toBe(apkDownloadPath(infoWithSize));
    expect(RNFS.downloadFile).not.toHaveBeenCalled();
  });
});
