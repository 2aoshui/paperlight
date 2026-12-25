import type { SampleFileDescriptor } from '../types/document';
import {
  DOCX_SAMPLE_B64,
  EPUB_SAMPLE_B64,
  PDF_SAMPLE_B64,
  XLSX_SAMPLE_B64,
} from './binarySamples';

export const WELCOME_MARKDOWN = `# Paperlight 轻笺

> **轻如纸笺，光洁通透。** 一款免费、开源、轻量化的跨平台全格式文档阅读与写作软件。

Paperlight 以 Typora 的纯粹写作美学为灵感，将 **所见即所得（WYSIWYG）Markdown 编辑** 与 **全格式本地文档阅读** 融合在一个极简、无干扰的桌面应用中。

## 核心特性

- [x] **类 Typora 无缝写作**：实时渲染标题、表格、代码块、待办事项，按 \`Ctrl + /\` 一键切换源码视图
- [x] **数学公式与图表**：原生支持 KaTeX 数学公式与 Mermaid 流程图，点击即可就地编辑
- [x] **全格式文档直开**：拖拽或点击即可打开 \`.md\`、\`.docx\`、\`.pdf\`、\`.xlsx\`、\`.csv\`、\`.json\`、\`.yaml\`、\`.html\`、\`.epub\` 及常见源代码
- [x] **专注与打字机模式**：淡化非当前段落，让思维始终停留在眼前这一行
- [x] **完全免费开源**：基于 Tauri v2 + Rust 构建，安装包体积小巧，零订阅、零广告、纯本地离线运行

## 数学公式（KaTeX）

行内公式示例：质能方程 $E = mc^2$ 与欧拉恒等式 $e^{i\\pi} + 1 = 0$。点击任意公式即可修改：

$$
\\int_{-\\infty}^{\\infty} e^{-x^2}\\,dx = \\sqrt{\\pi}
$$

## 流程图（Mermaid）

\`\`\`mermaid
graph LR
  A[任意本地文档] --> B[Paperlight 轻笺]
  B --> C[Markdown 实时写作]
  B --> D[Word / PDF / EPUB 阅读]
  B --> E[Excel / CSV / JSON 编辑]
  C --> F[导出 HTML / PDF / MD]
\`\`\`

## 格式支持一览

| 文档类别 | 支持扩展名 | 支持能力 |
| --- | --- | --- |
| Markdown | \`.md\`, \`.markdown\`, \`.mdx\` | 所见即所得、源码切换、大纲、KaTeX、Mermaid、导出 |
| 办公文档 | \`.docx\`, \`.pdf\` | 优雅排版阅读、Word 一键转 Markdown 编辑、PDF 缩放翻页 |
| 表格数据 | \`.xlsx\`, \`.xls\`, \`.csv\`, \`.tsv\` | 多工作表切换、搜索筛选、排序、双击单元格编辑与导出 |
| 结构化配置 | \`.json\`, \`.yaml\`, \`.yml\` | 交互式折叠树、语法校验、格式化、JSON/YAML 互转 |
| 代码与网页 | \`.txt\`, \`.html\`, \`.rs\`, \`.ts\`, \`.py\` 等 | CodeMirror 语法高亮、查找替换、HTML 分屏实时预览 |
| 电子书 | \`.epub\` | 章节目录联动、纸感阅读主题、图片内嵌渲染 |

## 代码块高亮示例

\`\`\`rust
/// Paperlight — 轻量、安静、纯粹的文档空间
fn main() {
    let formats = ["Markdown", "Word", "PDF", "Excel", "JSON", "EPUB"];
    println!("Paperlight 已就绪，支持 {} 大类文档格式。", formats.len());
}
\`\`\`

---

*提示：直接把电脑上的任意文档拖进窗口，或点击左侧栏中的示例文档，即可体验各种格式的打开效果。按下 \`Ctrl + K\` 可唤出快捷命令面板。*
`;

export const SAMPLE_JSON = `{
  "app": "Paperlight",
  "chineseName": "轻笺",
  "license": "MIT",
  "price": 0,
  "themes": [
    { "id": "paper", "name": "素纸 Paper", "mode": "light" },
    { "id": "github", "name": "明净 GitHub", "mode": "light" },
    { "id": "sepia", "name": "古卷 Sepia", "mode": "light" },
    { "id": "night", "name": "静夜 Night", "mode": "dark" }
  ],
  "editor": {
    "wysiwyg": true,
    "katex": true,
    "mermaid": true,
    "focusMode": false,
    "typewriterMode": false
  },
  "supportedFormats": [
    "md", "docx", "pdf", "xlsx", "csv", "json", "yaml", "html", "epub", "code"
  ]
}
`;

export const SAMPLE_YAML = `# Paperlight 轻笺 — 示例配置文件
application:
  name: Paperlight
  tagline: 轻如纸笺，光洁通透
  open_source: true
  license: MIT

desktop_runtime:
  framework: Tauri v2
  backend: Rust
  targets:
    - windows-x64
    - macos-universal
    - linux-appimage

typography:
  default_theme: paper
  font_size: 16
  line_height: 1.78
  max_column_width: 780
`;

export const SAMPLE_RUST = `//! Paperlight (轻笺) — Tauri 桌面端入口示例
use std::path::PathBuf;

#[derive(Debug)]
pub struct DocumentMeta {
    pub title: String,
    pub path: PathBuf,
    pub size_bytes: u64,
}

pub fn describe_document(meta: &DocumentMeta) -> String {
    let kb = (meta.size_bytes as f64) / 1024.0;
    format!("《{}》({:.1} KB) -> {}", meta.title, kb, meta.path.display())
}

fn main() {
    let doc = DocumentMeta {
        title: String::from("欢迎使用 Paperlight.md"),
        path: PathBuf::from("./docs/welcome.md"),
        size_bytes: 4096,
    };
    println!("{}", describe_document(&doc));
}
`;

export const SAMPLE_HTML = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="UTF-8" />
  <style>
    body {
      margin: 0;
      padding: 40px 28px;
      font-family: -apple-system, BlinkMacSystemFont, "Noto Sans SC", sans-serif;
      background: #faf9f5;
      color: #24221e;
    }
    .card {
      max-width: 520px;
      margin: 0 auto;
      padding: 28px;
      border-radius: 14px;
      background: #ffffff;
      border: 1px solid #e7e3d9;
      box-shadow: 0 8px 28px rgba(36, 34, 30, 0.07);
    }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0 0 18px; color: #59554d; line-height: 1.7; font-size: 14.5px; }
    button {
      border: none;
      background: #b85d3b;
      color: #fff;
      padding: 9px 16px;
      border-radius: 8px;
      font-size: 13.5px;
      cursor: pointer;
    }
    button:hover { background: #9f4c2d; }
    .out { margin-top: 14px; font-size: 13px; color: #2f7d57; font-weight: 500; }
  </style>
</head>
<body>
  <div class="card">
    <h1>HTML 实时分屏预览</h1>
    <p>在左侧修改任意 HTML、CSS 或 JavaScript 代码，右侧沙箱将即时刷新渲染结果。</p>
    <button onclick="countClicks()">点击交互测试</button>
    <div id="out" class="out">尚未点击</div>
  </div>
  <script>
    let n = 0;
    function countClicks() {
      n += 1;
      document.getElementById('out').textContent = '已触发沙箱交互 ' + n + ' 次 ✓';
    }
  </script>
</body>
</html>
`;

export const SAMPLE_FILES: SampleFileDescriptor[] = [
  {
    id: 'sample:welcome.md',
    name: '欢迎使用 Paperlight.md',
    category: 'Markdown',
    description: '所见即所得、KaTeX 公式、Mermaid 图表与大纲',
    format: 'markdown',
    extension: 'md',
    inlineText: WELCOME_MARKDOWN,
  },
  {
    id: 'sample:plan.docx',
    name: '产品路线规划.docx',
    category: 'Word',
    description: '真实 .docx 渲染阅读，支持一键转 Markdown 编辑',
    format: 'docx',
    extension: 'docx',
    inlineBase64: DOCX_SAMPLE_B64,
  },
  {
    id: 'sample:guide.pdf',
    name: '轻笺快速手册.pdf',
    category: 'PDF',
    description: '离线高清 PDF 阅读、缩放与页码跳转',
    format: 'pdf',
    extension: 'pdf',
    inlineBase64: PDF_SAMPLE_B64,
  },
  {
    id: 'sample:budget.xlsx',
    name: '项目排期与预算.xlsx',
    category: 'Excel',
    description: '多工作表表格、搜索排序、双击编辑与导出',
    format: 'spreadsheet',
    extension: 'xlsx',
    inlineBase64: XLSX_SAMPLE_B64,
  },
  {
    id: 'sample:book.epub',
    name: '纸笺随笔集.epub',
    category: 'EPUB',
    description: '电子书章节目录联动与纸感沉浸阅读',
    format: 'epub',
    extension: 'epub',
    inlineBase64: EPUB_SAMPLE_B64,
  },
  {
    id: 'sample:config.json',
    name: 'paperlight.config.json',
    category: 'JSON',
    description: '交互式折叠结构树、校验与 YAML 互转',
    format: 'json',
    extension: 'json',
    inlineText: SAMPLE_JSON,
  },
  {
    id: 'sample:settings.yaml',
    name: 'settings.yaml',
    category: 'YAML',
    description: 'YAML 树状视图、格式化与源码编辑',
    format: 'yaml',
    extension: 'yaml',
    inlineText: SAMPLE_YAML,
  },
  {
    id: 'sample:preview.html',
    name: 'live-preview.html',
    category: 'HTML',
    description: 'HTML 代码编辑与右侧实时沙箱预览',
    format: 'html',
    extension: 'html',
    inlineText: SAMPLE_HTML,
  },
  {
    id: 'sample:main.rs',
    name: 'main.rs',
    category: '代码',
    description: 'Rust 语法高亮、行号与查找替换',
    format: 'code',
    extension: 'rs',
    inlineText: SAMPLE_RUST,
  },
];
