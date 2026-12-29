# Paperlight 轻笺

> **轻如纸笺，光洁通透。** 一款完全免费、开源、轻量化的跨平台全格式本地文档阅读与写作软件。

Paperlight 基于 **Tauri v2 (Rust) + React + TypeScript** 构建，无需付费订阅、无广告、100% 本地离线运行。将安静纯粹的所见即所得 Markdown 写作体验，与多种常见办公、数据及代码文档的开箱即用阅读/编辑引擎融为一体。

## 核心能力

- **所见即所得 Markdown 实时编辑（`.md` / `.markdown` / `.mdx`）**
  - 所见即所得排版 + `Ctrl + /` 一键切换源码视图
  - 原生支持 **KaTeX 数学公式**（行内 `$...$` 与块级 `$$...$$`，点击即编）
  - 原生支持 **Mermaid 流程图**实时渲染与源码切换
  - 支持 GFM 表格、待办清单、代码高亮、大纲导航、专注模式与打字机模式
  - 支持导出独立 HTML 与打印/另存为 PDF
- **Word、WPS 兼容文档与 OpenDocument**
  - `.docx` / `.docm` / `.dotx` / `.dotm` 支持排版阅读、自动提取标题大纲。不会执行宏。
  - Word 97–2003 的 `.doc` / `.dot`、`.rtf` 和 `.odt` / `.ott` / `.fodt` 支持正文预览，复杂排版和图片可能省略。
  - `.docs` / `.wps` / `.wpt` 按实际内容识别，支持兼容 Word、RTF、HTML 等格式的文件。旧版专有格式和加密文档请先在 Word 或 WPS 中另存为未加密的 `.docx`。
  - 阅读时可以 **转为 Markdown 编辑**、导出 HTML 或打印，转换会新建标签页并保留原文件。
- **PDF 与演示文稿**
  - `.pdf` 离线高清渲染、页码跳转与自由缩放
  - `.pptx` / `.ppsx` / `.potx` / `.pptm` / `.ppsm` / `.potm` / `.odp` / `.otp` 支持缩略图导航、大纲联动、演讲者备注、搜索、转 Markdown 以及 **全屏放映（`F5` / `Shift+F5` / `B` 黑屏 / `W` 白屏）**。旧版 `.ppt` / `.pps` / `.pot` 采用文本与结构预览。
- **表格与结构化数据（`.xlsx` / `.xls` / `.csv` / `.tsv` / `.ods` / `.json` / `.yaml` / `.yml`）**
  - Excel / CSV 支持 **完整电子表格编辑**：拖拽框选区域、右下角填充柄智能拖拽（公式偏移 / 数字序列 / 日期与文本模式）、选区拖拽移动、行列宽拖拽调整、合并单元格、冻结首行、45+ 常用公式函数（`SUM`、`AVERAGE`、`IF`、`VLOOKUP`、`SUMIF` 等）与 `fx` 函数向导、加粗/斜体/颜色/背景/对齐/边框/货币百分比格式、查找替换、多工作表管理及带样式保存导出 `.xlsx` / `.csv` / Markdown
  - JSON / YAML 支持交互式折叠结构树、关键词过滤、实时语法校验、美化格式化与 JSON/YAML 互转
- **纯文本、源代码、网页与电子书（`.txt` / `.html` / `.epub` / 常见编程语言）**
  - CodeMirror 6 语法高亮编辑器（支持 `Ctrl + F` 查找替换与自动换行）
  - HTML 支持预览 / 分屏 / 源码三种模式实时沙箱渲染
  - EPUB 电子书阅读器，自动提取章节大纲并与纸感主题无缝同步
- **八套纸感主题**。浅色有素纸、明净、古卷、青竹、云雾，深色有静夜、深海、鸢尾。通过「主题与排版设置」预览切换，也可按 `Ctrl + K` 搜索主题名称。应用会记住上次的选择。

## 常用快捷键（参考 WPS）

| 快捷键 | 功能 |
| --- | --- |
| `Ctrl + N` / `Ctrl + Shift + N` | 新建文档（支持 MD / PPTX / XLSX / CSV / JSON / 代码等） |
| `Ctrl + O` / `⌘ + O` | 打开本地文档（也支持直接拖拽文件到窗口） |
| `Ctrl + S` / `⌘ + S` | 保存当前文档（含电子表格公式与格式） |
| `F12` / `Ctrl + Shift + S` | 另存为当前文档 |
| `Ctrl + W` / `Ctrl + F4` | 关闭当前文档标签页 |
| `Ctrl + Tab` / `Ctrl + Shift + Tab` | 切换下一个 / 上一个打开的文档 |
| `Ctrl + P` | 打印 / 另存为 PDF |
| `Ctrl + K` / `⌘ + K` | 打开全局快捷命令面板 |
| `Ctrl + /` / `⌘ + /` | 切换 Markdown 所见即所得 / 源码模式 |
| `Ctrl + \` / `⌘ + \` | 展开 / 收起左侧边栏 |
| `F5` / `Shift + F5` | PPT 从头开始放映 / 从当前页开始放映（`B` 黑屏、`W` 白屏、`Esc` 退出） |
| `F2` / `Alt + =` / `Ctrl + D` / `Ctrl + R` | 表格进入编辑 / 自动求和 / 向下填充 / 向右填充 |
| `Ctrl + B` / `I` / `U` / `5` | 表格加粗 / 斜体 / 下划线 / 删除线 |
| `Ctrl + Shift + 1` / `4` / `5` | 表格数值 / 货币（¥）/ 百分比格式 |
| `Ctrl + C/X/V` / `Ctrl + Shift + V` | 复制 / 剪切 / 粘贴（含公式引用偏移）/ 仅粘贴数值 |
| `Ctrl + F` / `Ctrl + H` / `Ctrl + G` | 查找 / 查找替换 / 定位单元格（`Ctrl+PgUp/Dn` 切换工作表，`F4` 锁定引用） |

## 本地开发与打包

### 环境要求

- Node.js 20+
- 运行读取格式的回归测试（`npm test`）需要 Node.js 22.18+，可直接加载 TypeScript 测试依赖
- Rust 1.77+（仅构建 Tauri 桌面安装包时需要）

### 1. 浏览器开发预览（无需 Rust）

```bash
npm install
npm run dev
```

### 2. 运行桌面应用（Tauri 开发模式）

```bash
npm install
npm run tauri dev
```

### 3. 打包本地桌面安装包

桌面端、安装包和卸载程序的图标均已随仓库提供。修改品牌源文件 `public/favicon.svg` 后运行 `npm run icons` 可重新生成图标。

```bash
npm run tauri build
```

### 4. GitHub Actions 自动构建安装包

本仓库已内置 [`.github/workflows/release.yml`](.github/workflows/release.yml)。将代码推送到 GitHub 后，只需打一个版本标签即可自动为 **Windows（`.exe` 安装版 / `.zip` 便携版）与 macOS（Apple Silicon & Intel `.dmg`）** 生成发布安装包：

```bash
git tag v0.1.0
git push origin v0.1.0
```

## 开源协议

基于 [MIT License](LICENSE) 开源，永久免费使用与二次开发。
