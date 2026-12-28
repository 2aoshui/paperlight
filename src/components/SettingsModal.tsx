import {
  Check,
  ExternalLink,
  Focus,
  RefreshCw,
  Settings,
  Type,
  X,
} from 'lucide-react';
import { RELEASES_URL, type AppUpdateCheckResult } from '../services/updaterService';
import type { FontFamilyMode, ThemeId } from '../types/document';

interface SettingsModalProps {
  open: boolean;
  theme: ThemeId;
  fontMode: FontFamilyMode;
  fontSize: number;
  focusMode: boolean;
  typewriterMode: boolean;
  tabLayout: 'scroll' | 'wrap';
  restoreSession: boolean;
  showSamples: boolean;
  appVersion: string;
  updateResult: AppUpdateCheckResult | null;
  onClose: () => void;
  onThemeChange: (t: ThemeId) => void;
  onFontModeChange: (f: FontFamilyMode) => void;
  onFontSizeChange: (s: number) => void;
  onFocusModeToggle: () => void;
  onTypewriterModeToggle: () => void;
  onTabLayoutChange: (m: 'scroll' | 'wrap') => void;
  onRestoreSessionToggle: () => void;
  onShowSamplesToggle: () => void;
  onOpenUpdateModal: () => void;
}

const THEME_CARDS: Array<{ id: ThemeId; name: string; desc: string; bg: string; ink: string; accent: string }> = [
  { id: 'paper', name: '素纸 Paper', desc: '温润米白纸感', bg: '#faf9f5', ink: '#24221e', accent: '#b85d3b' },
  { id: 'github', name: '明净 GitHub', desc: '清晰技术文档', bg: '#ffffff', ink: '#1f2328', accent: '#0969da' },
  { id: 'sepia', name: '古卷 Sepia', desc: '柔和护眼长读', bg: '#f5eedc', ink: '#3b2f23', accent: '#945a24' },
  { id: 'night', name: '静夜 Night', desc: '暖灰深色沉浸', bg: '#17181a', ink: '#e4e1da', accent: '#d49163' },
];

export function SettingsModal({
  open,
  theme,
  fontMode,
  fontSize,
  focusMode,
  typewriterMode,
  tabLayout,
  restoreSession,
  showSamples,
  appVersion,
  updateResult,
  onClose,
  onThemeChange,
  onFontModeChange,
  onFontSizeChange,
  onFocusModeToggle,
  onTypewriterModeToggle,
  onTabLayoutChange,
  onRestoreSessionToggle,
  onShowSamplesToggle,
  onOpenUpdateModal,
}: SettingsModalProps) {
  if (!open) return null;

  return (
    <div className="pl-modal-backdrop" onClick={onClose}>
      <div className="pl-settings-modal" onClick={(e) => e.stopPropagation()}>
        <div className="pl-update-header">
          <div style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
            <Settings size={17} style={{ color: 'var(--accent)' }} />
            <div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>偏好设置</div>
              <div style={{ fontSize: 11.5, color: 'var(--text-muted)' }}>
                Paperlight 轻笺 · 所有设置自动保存在本地
              </div>
            </div>
          </div>
          <button type="button" className="pl-icon-btn" onClick={onClose} aria-label="关闭设置">
            <X size={15} />
          </button>
        </div>

        <div className="pl-settings-body">
          {/* Section 1: Theme */}
          <section className="pl-settings-section">
            <div className="pl-settings-section-title">纸感主题</div>
            <div className="pl-theme-cards">
              {THEME_CARDS.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  className={`pl-theme-card ${theme === t.id ? 'is-selected' : ''}`}
                  onClick={() => onThemeChange(t.id)}
                >
                  <div
                    className="pl-theme-preview"
                    style={{ background: t.bg, color: t.ink }}
                  >
                    <span className="pl-theme-preview-bar" style={{ background: t.accent }} />
                    <span className="pl-theme-preview-line" style={{ background: t.ink, opacity: 0.7 }} />
                    <span className="pl-theme-preview-line is-short" style={{ background: t.ink, opacity: 0.35 }} />
                  </div>
                  <div className="pl-theme-card-meta">
                    <span style={{ fontWeight: 600, fontSize: 12.5 }}>{t.name}</span>
                    <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{t.desc}</span>
                  </div>
                  {theme === t.id && (
                    <span className="pl-theme-check">
                      <Check size={12} />
                    </span>
                  )}
                </button>
              ))}
            </div>
          </section>

          {/* Section 2: Typography & Writing */}
          <section className="pl-settings-section">
            <div className="pl-settings-section-title">排版与写作体验</div>
            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">正文字体</div>
                <div className="pl-settings-desc">影响 Markdown、Word 与 EPUB 阅读排版</div>
              </div>
              <div className="pl-segmented">
                {(
                  [
                    ['sans', '无衬线'],
                    ['serif', '衬线书卷'],
                    ['mono', '等宽'],
                  ] as Array<[FontFamilyMode, string]>
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    className={`pl-segmented-btn ${fontMode === id ? 'is-active' : ''}`}
                    onClick={() => onFontModeChange(id)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">正文字号 ({fontSize}px)</div>
                <div className="pl-settings-desc">推荐 15px – 18px 获得舒适阅读行宽</div>
              </div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <button
                  type="button"
                  className="pl-pill-btn"
                  onClick={() => onFontSizeChange(Math.max(13, fontSize - 1))}
                >
                  A-
                </button>
                <button
                  type="button"
                  className="pl-pill-btn"
                  onClick={() => onFontSizeChange(16)}
                >
                  16px
                </button>
                <button
                  type="button"
                  className="pl-pill-btn"
                  onClick={() => onFontSizeChange(Math.min(22, fontSize + 1))}
                >
                  A+
                </button>
              </div>
            </div>

            <div className="pl-settings-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Focus size={15} style={{ color: 'var(--text-muted)' }} />
                <div>
                  <div className="pl-settings-label">专注模式</div>
                  <div className="pl-settings-desc">淡化非当前编辑段落，保持视觉聚焦</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={focusMode}
                className={`pl-switch ${focusMode ? 'is-on' : ''}`}
                onClick={onFocusModeToggle}
              />
            </div>

            <div className="pl-settings-row">
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <Type size={15} style={{ color: 'var(--text-muted)' }} />
                <div>
                  <div className="pl-settings-label">打字机模式</div>
                  <div className="pl-settings-desc">输入时自动保持当前行位于屏幕中央</div>
                </div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={typewriterMode}
                className={`pl-switch ${typewriterMode ? 'is-on' : ''}`}
                onClick={onTypewriterModeToggle}
              />
            </div>
          </section>

          {/* Section 3: Workspace & Tabs */}
          <section className="pl-settings-section">
            <div className="pl-settings-section-title">界面与文件管理</div>

            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">顶部标签栏排列</div>
                <div className="pl-settings-desc">多文件时选择横向滚轮滑动或多行平铺</div>
              </div>
              <div className="pl-segmented">
                <button
                  type="button"
                  className={`pl-segmented-btn ${tabLayout === 'scroll' ? 'is-active' : ''}`}
                  onClick={() => onTabLayoutChange('scroll')}
                >
                  单行滑动
                </button>
                <button
                  type="button"
                  className={`pl-segmented-btn ${tabLayout === 'wrap' ? 'is-active' : ''}`}
                  onClick={() => onTabLayoutChange('wrap')}
                >
                  多行排列
                </button>
              </div>
            </div>

            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">启动时恢复上次打开的文件</div>
                <div className="pl-settings-desc">自动记住已打开的本地文档路径与未保存草稿</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={restoreSession}
                className={`pl-switch ${restoreSession ? 'is-on' : ''}`}
                onClick={onRestoreSessionToggle}
              />
            </div>

            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">侧边栏显示「多格式示例库」</div>
                <div className="pl-settings-desc">熟悉软件后可关闭以获得更清爽的左侧文件列表</div>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={showSamples}
                className={`pl-switch ${showSamples ? 'is-on' : ''}`}
                onClick={onShowSamplesToggle}
              />
            </div>
          </section>

          {/* Section 4: WPS Keyboard Shortcuts Reference */}
          <section className="pl-settings-section">
            <div className="pl-settings-section-title">常用快捷键（参考 WPS）</div>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '6px 14px', fontSize: 12 }}>
              {[
                ['新建 / 打开文档', 'Ctrl+N / Ctrl+O'],
                ['保存 / 另存为', 'Ctrl+S / F12'],
                ['关闭标签 / 切换标签', 'Ctrl+W / Ctrl+Tab'],
                ['打印 / 导出 PDF', 'Ctrl+P'],
                ['PPT 从头 / 当前页放映', 'F5 / Shift+F5'],
                ['PPT 放映黑屏 / 白屏', 'B / W'],
                ['表格编辑 / 自动求和', 'F2 / Alt+='],
                ['表格加粗 / 斜体 / 下划线', 'Ctrl+B / I / U'],
                ['表格向下 / 向右填充', 'Ctrl+D / Ctrl+R'],
                ['表格仅粘贴数值 / 查找替换', 'Ctrl+Shift+V / Ctrl+H'],
                ['表格跳转定位 / 切换工作表', 'Ctrl+G / Ctrl+PgUp/Dn'],
                ['表格快速日期 / 锁定引用', 'Ctrl+; / F4'],
              ].map(([label, keys]) => (
                <div
                  key={label}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 8,
                    padding: '4px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <span style={{ color: 'var(--text-secondary)' }}>{label}</span>
                  <span className="pl-kbd">{keys}</span>
                </div>
              ))}
            </div>
          </section>

          {/* Section 5: Version & Updates */}
          <section className="pl-settings-section" style={{ marginBottom: 0 }}>
            <div className="pl-settings-section-title">软件版本与在线更新</div>
            <div className="pl-settings-row">
              <div>
                <div className="pl-settings-label">
                  Paperlight 轻笺 v{appVersion}
                  {updateResult?.available && (
                    <span
                      style={{
                        marginLeft: 8,
                        fontSize: 11,
                        padding: '1px 6px',
                        borderRadius: 999,
                        background: 'var(--accent-soft)',
                        color: 'var(--accent)',
                      }}
                    >
                      有新版本 v{updateResult.latestVersion}
                    </span>
                  )}
                </div>
                <div className="pl-settings-desc">免费 · MIT 开源 · 支持一键在线同步更新</div>
              </div>
              <div style={{ display: 'flex', gap: 6 }}>
                <a
                  href={RELEASES_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="pl-pill-btn"
                  style={{ textDecoration: 'none' }}
                >
                  <ExternalLink size={13} />
                  GitHub
                </a>
                <button
                  type="button"
                  className="pl-pill-btn is-primary"
                  onClick={() => {
                    onClose();
                    onOpenUpdateModal();
                  }}
                >
                  <RefreshCw size={13} />
                  检查更新
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
