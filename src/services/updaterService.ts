import { isTauriRuntime } from './fileService';

export const APP_VERSION = '0.5.0';
export const RELEASES_URL = 'https://github.com/2aoshui/paperlight/releases';

export interface UpdateProgress {
  downloaded: number;
  total: number;
  percent: number;
}

export interface AppUpdateCheckResult {
  available: boolean;
  currentVersion: string;
  latestVersion?: string;
  releaseNotes?: string;
  pubDate?: string;
  isWebMode: boolean;
  download?: (onProgress: (progress: UpdateProgress) => void) => Promise<void>;
  install?: () => Promise<void>;
}

export async function getCurrentAppVersion(): Promise<string> {
  if (isTauriRuntime()) {
    try {
      const { getVersion } = await import('@tauri-apps/api/app');
      return await getVersion();
    } catch {
      return APP_VERSION;
    }
  }
  return APP_VERSION;
}

export async function checkForAppUpdate(): Promise<AppUpdateCheckResult> {
  const currentVersion = await getCurrentAppVersion();

  if (!isTauriRuntime()) {
    return {
      available: false,
      currentVersion,
      isWebMode: true,
    };
  }

  const { check } = await import('@tauri-apps/plugin-updater');
  const update = await check();

  if (!update) {
    return {
      available: false,
      currentVersion,
      isWebMode: false,
    };
  }

  return {
    available: true,
    currentVersion: update.currentVersion || currentVersion,
    latestVersion: update.version,
    releaseNotes: update.body || '包含体验优化与问题修复。',
    pubDate: update.date,
    isWebMode: false,
    download: async (onProgress) => {
      let downloaded = 0;
      let total = 0;

      await update.download((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength || 0;
          downloaded = 0;
          onProgress({ downloaded: 0, total, percent: 0 });
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength;
          const percent = total > 0 ? Math.min(100, Math.round((downloaded / total) * 100)) : 50;
          onProgress({ downloaded, total, percent });
        } else if (event.event === 'Finished') {
          onProgress({ downloaded: total || downloaded, total: total || downloaded, percent: 100 });
        }
      });
    },
    install: async () => {
      await update.install();
      const { relaunch } = await import('@tauri-apps/plugin-process');
      await relaunch();
    },
  };
}
