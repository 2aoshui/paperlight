import { CheckCircle2, Download, ExternalLink, RefreshCw, Sparkles, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BrandMark } from './BrandMark';
import {
  APP_VERSION,
  RELEASES_URL,
  checkForAppUpdate,
  type AppUpdateCheckResult,
  type UpdateProgress,
} from '../services/updaterService';

interface UpdateModalProps {
  open: boolean;
  initialResult?: AppUpdateCheckResult | null;
  onClose: () => void;
  beforeInstall: () => Promise<boolean>;
  onResultUpdate: (result: AppUpdateCheckResult) => void;
}

function formatMB(bytes: number): string {
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

export function UpdateModal({
  open,
  initialResult,
  onClose,
  beforeInstall,
  onResultUpdate,
}: UpdateModalProps) {
  const [phase, setPhase] = useState<'idle' | 'checking' | 'downloading' | 'installing' | 'error'>(
    'idle'
  );
  const [result, setResult] = useState<AppUpdateCheckResult | null>(initialResult ?? null);
  const [progress, setProgress] = useState<UpdateProgress>({ downloaded: 0, total: 0, percent: 0 });
  const [errorMsg, setErrorMsg] = useState('');

  const runCheck = async () => {
    setPhase('checking');
    setErrorMsg('');
    try {
      const res = await checkForAppUpdate();
      setResult(res);
      onResultUpdate(res);
      setPhase('idle');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '检查更新失败，请检查网络连接');
      setPhase('error');
    }
  };

  useEffect(() => {
    if (!open) return;
    if (initialResult?.available) {
      setResult(initialResult);
      setPhase('idle');
      return;
    }
    runCheck();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  if (!open) return null;

  const handleInstall = async () => {
    if (!result?.download || !result.install) return;
    setPhase('downloading');
    setErrorMsg('');
    try {
      await result.download(setProgress);
      // Check the live workspace after download. On Windows install() can exit
      // immediately, before any close-requested handler gets to run.
      if (!(await beforeInstall())) {
        setPhase('idle');
        return;
      }
      setPhase('installing');
      await result.install();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : '下载或安装更新失败');
      setPhase('error');
    }
  };

  const currentVersion = result?.currentVersion || APP_VERSION;

  return (
    <div className="pl-modal-backdrop" onClick={phase === 'downloading' || phase === 'installing' ? undefined : onClose}>
      <div className="pl-update-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pl-update-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <BrandMark size={26} />
            <div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Paperlight 轻笺 · 软件更新</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                当前版本 v{currentVersion}
              </div>
            </div>
          </div>
          {phase !== 'downloading' && phase !== 'installing' && (
            <button type="button" className="pl-icon-btn" onClick={onClose} aria-label="关闭">
              <X size={15} />
            </button>
          )}
        </div>

        <div className="pl-update-body">
          {phase === 'checking' && (
            <div className="pl-update-status">
              <RefreshCw size={18} className="pl-spin" style={{ color: 'var(--accent)' }} />
              <span>正在连接 GitHub Releases 检查最新版本…</span>
            </div>
          )}

          {phase === 'error' && (
            <div className="pl-banner is-error" style={{ margin: 0 }}>
              {errorMsg}
            </div>
          )}

          {phase === 'idle' && result?.isWebMode && (
            <div className="pl-update-info">
              <Sparkles size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 4 }}>当前运行在浏览器预览模式</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', lineHeight: 1.6 }}>
                  应用内一键自动更新适用于 Windows / macOS / Linux 原生桌面端。安装桌面端后，每次打开软件会自动同步最新版本并支持一键更新重启。
                </div>
              </div>
            </div>
          )}

          {phase === 'idle' && result && !result.isWebMode && !result.available && (
            <div className="pl-update-info">
              <CheckCircle2 size={18} style={{ color: 'var(--status-success)', flexShrink: 0 }} />
              <div>
                <div style={{ fontWeight: 600, marginBottom: 2 }}>已是最新版本</div>
                <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                  Paperlight v{currentVersion} 已是最新正式版，无需更新。
                </div>
              </div>
            </div>
          )}

          {(phase === 'idle' || phase === 'downloading' || phase === 'installing') &&
            result?.available && (
              <div>
                <div className="pl-update-info" style={{ marginBottom: 14 }}>
                  <Sparkles size={18} style={{ color: 'var(--accent)', flexShrink: 0 }} />
                  <div>
                    <div style={{ fontWeight: 600, marginBottom: 2 }}>
                      发现新版本 v{result.latestVersion}
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)' }}>
                      v{currentVersion} → v{result.latestVersion}（已通过签名校验，支持一键无缝升级）
                    </div>
                  </div>
                </div>

                {result.releaseNotes && (
                  <div className="pl-update-notes">{result.releaseNotes}</div>
                )}

                {(phase === 'downloading' || phase === 'installing') && (
                  <div style={{ marginTop: 14 }}>
                    <div
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        fontSize: 12,
                        color: 'var(--text-secondary)',
                        marginBottom: 6,
                      }}
                    >
                      <span>
                        {phase === 'installing'
                          ? '下载完成，正在自动安装并重启…'
                          : '正在后台下载更新包…'}
                      </span>
                      <span>
                        {progress.total > 0
                          ? `${formatMB(progress.downloaded)} / ${formatMB(progress.total)} (${progress.percent}%)`
                          : `${progress.percent}%`}
                      </span>
                    </div>
                    <div className="pl-progress-track">
                      <div
                        className="pl-progress-fill"
                        style={{ width: `${progress.percent}%` }}
                      />
                    </div>
                  </div>
                )}
              </div>
            )}
        </div>

        <div className="pl-update-footer">
          <a
            href={RELEASES_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="pl-pill-btn"
            style={{ textDecoration: 'none' }}
          >
            <ExternalLink size={13} />
            查看更新日志
          </a>

          <div style={{ display: 'flex', gap: 8 }}>
            {result?.available ? (
              <>
                <button
                  type="button"
                  className="pl-pill-btn"
                  onClick={onClose}
                  disabled={phase === 'downloading' || phase === 'installing'}
                >
                  稍后提醒
                </button>
                <button
                  type="button"
                  className="pl-pill-btn is-primary"
                  onClick={handleInstall}
                  disabled={phase === 'downloading' || phase === 'installing'}
                >
                  <Download size={13} />
                  {phase === 'downloading'
                    ? '正在下载…'
                    : phase === 'installing'
                      ? '正在安装…'
                      : '立即更新并重启'}
                </button>
              </>
            ) : (
              <button
                type="button"
                className="pl-pill-btn is-primary"
                onClick={runCheck}
                disabled={phase === 'checking'}
              >
                <RefreshCw size={13} className={phase === 'checking' ? 'pl-spin' : ''} />
                重新检查
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
