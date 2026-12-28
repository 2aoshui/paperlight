/**
 * Synchronous, zero-dependency PPTX builder (OOXML ZIP using STORE compression)
 * Used for creating new blank .pptx documents and built-in presentation samples.
 */

export interface PptxSlideSpec {
  title: string;
  subtitle?: string;
  bullets?: string[];
  notes?: string;
  bgColor?: string; // 6-char hex without #
  accentColor?: string; // 6-char hex without #
  isCover?: boolean;
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(bytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipStore(files: Array<{ name: string; content: string }>): Uint8Array {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = encoder.encode(file.name);
    const dataBytes = encoder.encode(file.content);
    const crc = crc32(dataBytes);

    const localHeader = new Uint8Array(30 + nameBytes.length);
    const lv = new DataView(localHeader.buffer);
    lv.setUint32(0, 0x04034b50, true); // Local file header signature
    lv.setUint16(4, 20, true); // Version needed
    lv.setUint16(6, 0x0800, true); // UTF-8 filename flag
    lv.setUint16(8, 0, true); // Compression: STORE
    lv.setUint16(10, 0, true);
    lv.setUint16(12, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    lv.setUint16(28, 0, true);
    localHeader.set(nameBytes, 30);

    localParts.push(localHeader, dataBytes);

    const centralHeader = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(centralHeader.buffer);
    cv.setUint32(0, 0x02014b50, true); // Central directory signature
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, 0, true);
    cv.setUint16(14, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint16(30, 0, true);
    cv.setUint16(32, 0, true);
    cv.setUint16(34, 0, true);
    cv.setUint16(36, 0, true);
    cv.setUint32(38, 0, true);
    cv.setUint32(42, offset, true);
    centralHeader.set(nameBytes, 46);

    centralParts.push(centralHeader);
    offset += localHeader.length + dataBytes.length;
  }

  const centralSize = centralParts.reduce((s, p) => s + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(4, 0, true);
  ev.setUint16(6, 0, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, 0, true);

  const totalSize = offset + centralSize + eocd.length;
  const result = new Uint8Array(totalSize);
  let pos = 0;
  for (const p of localParts) {
    result.set(p, pos);
    pos += p.length;
  }
  for (const p of centralParts) {
    result.set(p, pos);
    pos += p.length;
  }
  result.set(eocd, pos);
  return result;
}

function escXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildSlideXml(spec: PptxSlideSpec): string {
  const bg = spec.bgColor || 'FAF9F5';
  const accent = spec.accentColor || 'B85D3B';
  const isDark = bg === '17181A' || bg === '1F2328';
  const titleColor = isDark ? 'F3F1EC' : '24221E';
  const bodyColor = isDark ? 'C8C4BC' : '4A463F';

  if (spec.isCover) {
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="AccentBar"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="914400" y="2100000"/><a:ext cx="960000" cy="85000"/></a:xfrm>
          <a:prstGeom prst="roundRect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="${accent}"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="ctrTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="2380000"/><a:ext cx="10363200" cy="1400000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="ctr"/>
          <a:lstStyle/>
          <a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="4200" b="1"><a:solidFill><a:srgbClr val="${titleColor}"/></a:solidFill></a:rPr><a:t>${escXml(spec.title)}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      ${
        spec.subtitle
          ? `<p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="Subtitle"/><p:cNvSpPr/><p:nvPr><p:ph type="subTitle"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="914400" y="3900000"/><a:ext cx="10363200" cy="1100000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="t"/>
          <a:lstStyle/>
          <a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="2000"><a:solidFill><a:srgbClr val="${bodyColor}"/></a:solidFill></a:rPr><a:t>${escXml(spec.subtitle)}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>`
          : ''
      }
    </p:spTree>
  </p:cSld>
</p:sld>`;
  }

  const bulletXml = (spec.bullets || [])
    .map(
      (line) =>
        `<a:p><a:pPr algn="l"><a:spcAft><a:spcPts val="1200"/></a:spcAft><a:buChar char="•"/></a:pPr><a:r><a:rPr lang="zh-CN" sz="2000"><a:solidFill><a:srgbClr val="${bodyColor}"/></a:solidFill></a:rPr><a:t>${escXml(line)}</a:t></a:r></a:p>`
    )
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:bg><p:bgPr><a:solidFill><a:srgbClr val="${bg}"/></a:solidFill><a:effectLst/></p:bgPr></p:bg>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="0" cy="0"/><a:chOff x="0" y="0"/><a:chExt cx="0" cy="0"/></a:xfrm></p:grpSpPr>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="TopRule"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>
        <p:spPr>
          <a:xfrm><a:off x="760000" y="1380000"/><a:ext cx="10672000" cy="25000"/></a:xfrm>
          <a:prstGeom prst="rect"><a:avLst/></a:prstGeom>
          <a:solidFill><a:srgbClr val="${accent}"/></a:solidFill>
        </p:spPr>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="3" name="Title"/><p:cNvSpPr/><p:nvPr><p:ph type="title"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="760000" y="460000"/><a:ext cx="10672000" cy="860000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="ctr"/>
          <a:lstStyle/>
          <a:p><a:pPr algn="l"/><a:r><a:rPr lang="zh-CN" sz="3000" b="1"><a:solidFill><a:srgbClr val="${titleColor}"/></a:solidFill></a:rPr><a:t>${escXml(spec.title)}</a:t></a:r></a:p>
        </p:txBody>
      </p:sp>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="4" name="Content"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:spPr><a:xfrm><a:off x="760000" y="1760000"/><a:ext cx="10672000" cy="4450000"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>
        <p:txBody>
          <a:bodyPr anchor="t"/>
          <a:lstStyle/>
          ${bulletXml || `<a:p><a:r><a:rPr lang="zh-CN" sz="2000"><a:solidFill><a:srgbClr val="${bodyColor}"/></a:solidFill></a:rPr><a:t></a:t></a:r></a:p>`}
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`;
}

function buildNotesXml(notesText: string): string {
  const paras = notesText
    .split('\n')
    .map(
      (line) =>
        `<a:p><a:r><a:rPr lang="zh-CN" sz="1200"/><a:t>${escXml(line)}</a:t></a:r></a:p>`
    )
    .join('');
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:notes xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>
      <p:grpSpPr/>
      <p:sp>
        <p:nvSpPr><p:cNvPr id="2" name="Notes"/><p:cNvSpPr/><p:nvPr><p:ph type="body"/></p:nvPr></p:nvSpPr>
        <p:spPr/>
        <p:txBody><a:bodyPr/><a:lstStyle/>${paras}</p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:notes>`;
}

export function createPptxBytes(slides: PptxSlideSpec[]): Uint8Array {
  const files: Array<{ name: string; content: string }> = [];

  const slideOverrides = slides
    .map(
      (_, i) =>
        `<Override PartName="/ppt/slides/slide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`
    )
    .join('');

  const notesOverrides = slides
    .map((s, i) =>
      s.notes
        ? `<Override PartName="/ppt/notesSlides/notesSlide${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.notesSlide+xml"/>`
        : ''
    )
    .join('');

  files.push({
    name: '[Content_Types].xml',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
  ${slideOverrides}
  ${notesOverrides}
</Types>`,
  });

  files.push({
    name: '_rels/.rels',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
  });

  const sldIdLst = slides
    .map((_, i) => `<p:sldId id="${256 + i}" r:id="rId${i + 1}"/>`)
    .join('');

  files.push({
    name: 'ppt/presentation.xml',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main">
  <p:sldIdLst>${sldIdLst}</p:sldIdLst>
  <p:sldSz cx="12192000" cy="6858000"/>
  <p:notesSz cx="6858000" cy="9144000"/>
</p:presentation>`,
  });

  const presRels = slides
    .map(
      (_, i) =>
        `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${i + 1}.xml"/>`
    )
    .join('');

  files.push({
    name: 'ppt/_rels/presentation.xml.rels',
    content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${presRels}</Relationships>`,
  });

  slides.forEach((spec, idx) => {
    const n = idx + 1;
    files.push({
      name: `ppt/slides/slide${n}.xml`,
      content: buildSlideXml(spec),
    });
    if (spec.notes) {
      files.push({
        name: `ppt/slides/_rels/slide${n}.xml.rels`,
        content: `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/notesSlide" Target="../notesSlides/notesSlide${n}.xml"/>
</Relationships>`,
      });
      files.push({
        name: `ppt/notesSlides/notesSlide${n}.xml`,
        content: buildNotesXml(spec.notes),
      });
    }
  });

  return buildZipStore(files);
}

export function createBlankPptxBytes(): Uint8Array {
  return createPptxBytes([
    {
      isCover: true,
      title: '未命名演示文稿',
      subtitle: 'Paperlight 轻笺 · 按 F5 从头放映，Shift+F5 从当前页放映',
      notes: '这是封面页演讲者备注。',
    },
    {
      title: '第一页内容',
      bullets: [
        '支持打开 .pptx / .ppt / .ppsx / .potx / .odp 演示文稿',
        '支持缩略图导航、大纲联动与演讲者备注查看',
        '支持 WPS 风格放映快捷键（F5 / Shift+F5 / B 黑屏 / W 白屏）',
      ],
      notes: '按 ESC 可随时退出演示模式。',
    },
  ]);
}

export function createSamplePptxBytes(): Uint8Array {
  return createPptxBytes([
    {
      isCover: true,
      title: 'Paperlight 轻笺 · 产品演进概览',
      subtitle: '全格式本地文档空间 — Markdown · Word · PDF · PPT · Excel 深度编辑',
      bgColor: 'FAF9F5',
      accentColor: 'B85D3B',
      notes: '欢迎使用 Paperlight 演示文稿阅读与放映器！按 F5 进入全屏放映模式，方向键或空格翻页，B/W 可切换黑屏或白屏。',
    },
    {
      title: '全格式办公能力升级',
      bullets: [
        '演示文稿支持：原生解析 .pptx / .ppsx / .potx / .odp / .ppt，保留版式、配色与表格',
        '电子表格引擎：支持单元格拖拽填充、拖拽移动、公式计算、格式工具栏与多表保存',
        'WPS 常用快捷键：Ctrl+B/I/U/D/R、F2 编辑、F5 放映、Alt+= 自动求和、F12 另存为',
        '零订阅纯本地离线运行，所有文件安全保留在你的设备中',
      ],
      notes: '本页总结了本次更新的三大核心能力：PPT 支持、Excel 深度编辑、WPS 快捷键体系。',
    },
    {
      title: '演示放映快捷键一览（参考 WPS）',
      bullets: [
        'F5：从第一页开始全屏放映',
        'Shift + F5：从当前幻灯片开始放映',
        '方向键 / 空格 / PageDown / PageUp：自由切换上一页与下一页',
        'Home / End：快速跳转到首页或末页',
        'B / W：放映中一键切换黑屏或白屏，ESC 退出放映',
      ],
      bgColor: 'F5EEDC',
      accentColor: '945A24',
      notes: '在放映过程中，还可以将鼠标移至屏幕底部呼出控制浮条。',
    },
    {
      isCover: true,
      title: '轻如纸笺，光洁通透',
      subtitle: '点击右上角「转为 Markdown」可将整份 PPT 提取为结构化笔记',
      bgColor: '17181A',
      accentColor: 'D49163',
      notes: '感谢体验 Paperlight 轻笺！',
    },
  ]);
}
