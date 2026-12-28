import { createContext } from 'react';

// Preview tiles use the same CSS palette as the document via data-theme.
export const THEMES = [
  { id: 'paper', name: '素纸 Paper', mode: 'light', desc: '米白纸面 · 陶土红' },
  { id: 'github', name: '明净 GitHub', mode: 'light', desc: '清透纯白 · 亮蓝' },
  { id: 'sepia', name: '古卷 Sepia', mode: 'light', desc: '泛黄书页 · 棕墨' },
  { id: 'sage', name: '青竹 Sage', mode: 'light', desc: '浅青纸面 · 松绿' },
  { id: 'mist', name: '云雾 Mist', mode: 'light', desc: '雾蓝底色 · 靛青' },
  { id: 'night', name: '静夜 Night', mode: 'dark', desc: '暖灰墨色 · 琥珀' },
  { id: 'tide', name: '深海 Tide', mode: 'dark', desc: '深海蓝 · 湖水青' },
  { id: 'iris', name: '鸢尾 Iris', mode: 'dark', desc: '暮色紫 · 浅丁香' },
] as const;

export type Theme = (typeof THEMES)[number];
export type ThemeId = Theme['id'];

export const DarkModeContext = createContext(false);
