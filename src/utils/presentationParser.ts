import JSZip from 'jszip';

export interface SlideTextRun {
  text: string;
  bold?: boolean;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
  fontSizePt?: number;
  color?: string;
  fontFamily?: string;
  link?: string;
}

export interface SlideParagraph {
  align?: 'left' | 'center' | 'right' | 'justify';
  level?: number;
  bullet?: string;
  spaceBeforePt?: number;
  spaceAfterPt?: number;
  runs: SlideTextRun[];
}

export interface SlideTableCell {
  paragraphs: SlideParagraph[];
  fill?: string;
  borderColor?: string;
  colSpan?: number;
  rowSpan?: number;
  vMergeContinue?: boolean;
  hMergeContinue?: boolean;
  valign?: 'top' | 'middle' | 'bottom';
}

export interface SlideElementBase {
  id: string;
  /** Position & size in percentage (0..100) relative to slide dimensions */
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  flipH?: boolean;
  flipV?: boolean;
}

export interface SlideShapeElement extends SlideElementBase {
  kind: 'shape';
  geom?: string;
  fill?: string;
  stroke?: string;
  strokeWidthPt?: number;
  borderRadiusPx?: number;
  valign?: 'top' | 'middle' | 'bottom';
  paragraphs: SlideParagraph[];
  placeholderType?: string;
}

export interface SlideImageElement extends SlideElementBase {
  kind: 'image';
  src: string;
  alt?: string;
}

export interface SlideTableElement extends SlideElementBase {
  kind: 'table';
  colWidthsPct: number[];
  rows: SlideTableCell[][];
}

export type SlideElement = SlideShapeElement | SlideImageElement | SlideTableElement;

export interface SlideBackground {
  color?: string;
  gradient?: string;
  imageUrl?: string;
}

export interface PresentationSlide {
  index: number;
  title: string;
  background: SlideBackground;
  elements: SlideElement[];
  notes: string;
}

export interface ParsedPresentation {
  format: 'pptx' | 'odp' | 'ppt';
  slideWidthPt: number;
  slideHeightPt: number;
  slides: PresentationSlide[];
  notice?: string;
  cleanup: () => void;
}

// ============================================================================
// XML & Color Helpers
// ============================================================================

const EMU_PER_PT = 12700;

function parseXml(xmlText: string): Document {
  const parser = new DOMParser();
  return parser.parseFromString(xmlText, 'application/xml');
}

function byLocalName(parent: Document | Element, localName: string): Element[] {
  const all = parent.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) out.push(all[i]);
  }
  return out;
}

function firstByLocalName(parent: Document | Element, localName: string): Element | null {
  const all = parent.getElementsByTagName('*');
  for (let i = 0; i < all.length; i++) {
    if (all[i].localName === localName) return all[i];
  }
  return null;
}

function directChildrenByLocalName(parent: Element, localName: string): Element[] {
  const out: Element[] = [];
  for (let i = 0; i < parent.children.length; i++) {
    const child = parent.children[i];
    if (child.localName === localName) out.push(child);
  }
  return out;
}

function firstDirectChild(parent: Element, localName: string): Element | null {
  for (let i = 0; i < parent.children.length; i++) {
    if (parent.children[i].localName === localName) return parent.children[i];
  }
  return null;
}

function attrLocal(el: Element, localName: string): string | null {
  if (el.hasAttribute(localName)) return el.getAttribute(localName);
  for (let i = 0; i < el.attributes.length; i++) {
    const a = el.attributes[i];
    if (a.localName === localName) return a.value;
  }
  return null;
}

function normalizeZipPath(baseDir: string, target: string): string {
  if (target.startsWith('/')) return target.slice(1);
  const parts = (baseDir ? baseDir.split('/') : []).concat(target.split('/'));
  const resolved: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') resolved.pop();
    else resolved.push(part);
  }
  return resolved.join('/');
}

function dirOf(path: string): string {
  const idx = path.lastIndexOf('/');
  return idx >= 0 ? path.slice(0, idx) : '';
}

function mimeFromPath(path: string): string {
  const ext = path.split('.').pop()?.toLowerCase() || '';
  switch (ext) {
    case 'png':
      return 'image/png';
    case 'jpg':
    case 'jpeg':
      return 'image/jpeg';
    case 'gif':
      return 'image/gif';
    case 'webp':
      return 'image/webp';
    case 'svg':
      return 'image/svg+xml';
    case 'bmp':
      return 'image/bmp';
    default:
      return 'application/octet-stream';
  }
}

function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace(/^#/, '');
  const n = parseInt(clean.length === 3 ? clean.replace(/(.)/g, '$1$1') : clean.slice(0, 6), 16);
  if (Number.isNaN(n)) return [36, 34, 30];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function rgbToHex(r: number, g: number, b: number): string {
  const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));
  return (
    '#' +
    [clamp(r), clamp(g), clamp(b)]
      .map((v) => v.toString(16).padStart(2, '0'))
      .join('')
  );
}

function applyColorTransforms(baseHex: string, colorEl: Element): string {
  let [r, g, b] = hexToRgb(baseHex);
  let alpha = 1;

  for (let i = 0; i < colorEl.children.length; i++) {
    const mod = colorEl.children[i];
    const val = Number(mod.getAttribute('val') || 0);
    if (mod.localName === 'lumMod') {
      const f = val / 100000;
      r *= f;
      g *= f;
      b *= f;
    } else if (mod.localName === 'lumOff') {
      const off = (val / 100000) * 255;
      r += off;
      g += off;
      b += off;
    } else if (mod.localName === 'tint') {
      const f = val / 100000;
      r = r * f + 255 * (1 - f);
      g = g * f + 255 * (1 - f);
      b = b * f + 255 * (1 - f);
    } else if (mod.localName === 'shade') {
      const f = val / 100000;
      r *= f;
      g *= f;
      b *= f;
    } else if (mod.localName === 'alpha') {
      alpha = Math.max(0, Math.min(1, val / 100000));
    }
  }

  if (alpha < 0.99) {
    const cr = Math.max(0, Math.min(255, Math.round(r)));
    const cg = Math.max(0, Math.min(255, Math.round(g)));
    const cb = Math.max(0, Math.min(255, Math.round(b)));
    return `rgba(${cr}, ${cg}, ${cb}, ${alpha.toFixed(2)})`;
  }
  return rgbToHex(r, g, b);
}

const DEFAULT_THEME_COLORS: Record<string, string> = {
  dk1: '#1f2328',
  lt1: '#ffffff',
  dk2: '#3b4252',
  lt2: '#f3f4f6',
  tx1: '#1f2328',
  tx2: '#57606a',
  bg1: '#ffffff',
  bg2: '#f3f4f6',
  accent1: '#b85d3b',
  accent2: '#2e6f95',
  accent3: '#4a8f63',
  accent4: '#c28b2c',
  accent5: '#7c5cbf',
  accent6: '#d46a4c',
  hlink: '#0969da',
  folHlink: '#6e40c9',
};

function resolveColorNode(parent: Element | null, themeColors: Record<string, string>): string | undefined {
  if (!parent) return undefined;
  const srgb = firstDirectChild(parent, 'srgbClr');
  if (srgb) {
    const hex = srgb.getAttribute('val');
    if (hex) return applyColorTransforms(`#${hex}`, srgb);
  }
  const scheme = firstDirectChild(parent, 'schemeClr');
  if (scheme) {
    const key = scheme.getAttribute('val') || '';
    const mapped = themeColors[key] || DEFAULT_THEME_COLORS[key];
    if (mapped) return applyColorTransforms(mapped, scheme);
  }
  const sys = firstDirectChild(parent, 'sysClr');
  if (sys) {
    const lastClr = sys.getAttribute('lastClr');
    if (lastClr) return applyColorTransforms(`#${lastClr}`, sys);
  }
  const prst = firstDirectChild(parent, 'prstClr');
  if (prst) {
    const v = prst.getAttribute('val');
    if (v) return v;
  }
  return undefined;
}

function resolveFillCss(container: Element | null, themeColors: Record<string, string>): string | undefined {
  if (!container) return undefined;
  if (firstDirectChild(container, 'noFill')) return 'transparent';
  const solid = firstDirectChild(container, 'solidFill');
  if (solid) return resolveColorNode(solid, themeColors);

  const grad = firstDirectChild(container, 'gradFill');
  if (grad) {
    const gsLst = firstDirectChild(grad, 'gsLst');
    if (gsLst) {
      const stops = directChildrenByLocalName(gsLst, 'gs')
        .map((gs) => {
          const pos = Math.round(Number(gs.getAttribute('pos') || 0) / 1000);
          const color = resolveColorNode(gs, themeColors) || '#ffffff';
          return `${color} ${pos}%`;
        })
        .filter(Boolean);
      if (stops.length >= 2) {
        const lin = firstDirectChild(grad, 'lin');
        const angRaw = lin ? Number(lin.getAttribute('ang') || 0) : 5400000;
        const deg = Math.round((angRaw / 60000 + 90) % 360);
        return `linear-gradient(${deg}deg, ${stops.join(', ')})`;
      }
    }
  }
  return undefined;
}

// ============================================================================
// PPTX / PPSX / POTX Parser
// ============================================================================

interface RelsMap {
  [rId: string]: { target: string; type: string };
}

async function readRels(zip: JSZip, partPath: string): Promise<RelsMap> {
  const dir = dirOf(partPath);
  const fileName = partPath.slice(dir ? dir.length + 1 : 0);
  const relsPath = dir ? `${dir}/_rels/${fileName}.rels` : `_rels/${fileName}.rels`;
  const entry = zip.file(relsPath);
  if (!entry) return {};
  const xml = parseXml(await entry.async('string'));
  const rels: RelsMap = {};
  for (const rel of byLocalName(xml, 'Relationship')) {
    const id = rel.getAttribute('Id');
    const target = rel.getAttribute('Target');
    const type = rel.getAttribute('Type') || '';
    if (id && target) {
      rels[id] = { target, type };
    }
  }
  return rels;
}

interface BoxEmu {
  x: number;
  y: number;
  cx: number;
  cy: number;
  rot?: number;
  flipH?: boolean;
  flipV?: boolean;
}

function readXfrm(el: Element | null): BoxEmu | null {
  if (!el) return null;
  const xfrm = firstDirectChild(el, 'xfrm') || firstByLocalName(el, 'xfrm');
  if (!xfrm) return null;
  const off = firstDirectChild(xfrm, 'off');
  const ext = firstDirectChild(xfrm, 'ext');
  if (!off || !ext) return null;
  const x = Number(off.getAttribute('x') || 0);
  const y = Number(off.getAttribute('y') || 0);
  const cx = Number(ext.getAttribute('cx') || 0);
  const cy = Number(ext.getAttribute('cy') || 0);
  const rotAttr = xfrm.getAttribute('rot');
  const rot = rotAttr ? Number(rotAttr) / 60000 : undefined;
  const flipH = xfrm.getAttribute('flipH') === '1';
  const flipV = xfrm.getAttribute('flipV') === '1';
  return { x, y, cx, cy, rot, flipH, flipV };
}

interface PlaceholderFallback {
  box?: BoxEmu;
  defaultFontSizePt?: number;
  defaultBold?: boolean;
  defaultAlign?: 'left' | 'center' | 'right' | 'justify';
}

function extractPlaceholders(doc: Document): Map<string, PlaceholderFallback> {
  const map = new Map<string, PlaceholderFallback>();
  for (const sp of byLocalName(doc, 'sp')) {
    const ph = firstByLocalName(sp, 'ph');
    if (!ph) continue;
    const type = ph.getAttribute('type') || 'body';
    const idx = ph.getAttribute('idx') || '';
    const spPr = firstDirectChild(sp, 'spPr');
    const box = readXfrm(spPr) || undefined;
    const keyByIdx = idx ? `idx:${idx}` : '';
    const keyByType = `type:${type}`;

    const defRPr = firstByLocalName(sp, 'defRPr');
    const szAttr = defRPr?.getAttribute('sz');
    const defaultFontSizePt = szAttr ? Number(szAttr) / 100 : undefined;
    const defaultBold = defRPr?.getAttribute('b') === '1';
    const pPr = firstByLocalName(sp, 'lvl1pPr') || firstByLocalName(sp, 'pPr');
    const algn = pPr?.getAttribute('algn');
    const defaultAlign =
      algn === 'ctr' ? 'center' : algn === 'r' ? 'right' : algn === 'just' ? 'justify' : undefined;

    const info: PlaceholderFallback = { box, defaultFontSizePt, defaultBold, defaultAlign };
    if (keyByIdx) map.set(keyByIdx, info);
    if (!map.has(keyByType)) map.set(keyByType, info);
  }
  return map;
}

function parseParagraphs(
  txBody: Element | null,
  themeColors: Record<string, string>,
  rels: RelsMap,
  fallbackFontPt?: number,
  fallbackBold?: boolean,
  fallbackAlign?: 'left' | 'center' | 'right' | 'justify'
): SlideParagraph[] {
  if (!txBody) return [];
  const paragraphs: SlideParagraph[] = [];
  const pNodes = directChildrenByLocalName(txBody, 'p');

  let autoNumCounter = 0;

  for (const p of pNodes) {
    const pPr = firstDirectChild(p, 'pPr');
    const algn = pPr?.getAttribute('algn');
    const align: SlideParagraph['align'] =
      algn === 'ctr'
        ? 'center'
        : algn === 'r'
          ? 'right'
          : algn === 'just'
            ? 'justify'
            : algn === 'l'
              ? 'left'
              : fallbackAlign;

    const level = Number(pPr?.getAttribute('lvl') || 0);
    let bullet: string | undefined;
    if (pPr) {
      if (firstDirectChild(pPr, 'buNone')) {
        bullet = undefined;
        autoNumCounter = 0;
      } else {
        const buChar = firstDirectChild(pPr, 'buChar');
        const buAutoNum = firstDirectChild(pPr, 'buAutoNum');
        if (buChar) {
          bullet = buChar.getAttribute('char') || '•';
        } else if (buAutoNum) {
          autoNumCounter += 1;
          bullet = `${autoNumCounter}.`;
        }
      }
    }

    const defRPr = pPr ? firstDirectChild(pPr, 'defRPr') : null;
    const pDefaultSz = defRPr?.getAttribute('sz')
      ? Number(defRPr.getAttribute('sz')) / 100
      : fallbackFontPt;

    const runs: SlideTextRun[] = [];
    for (let i = 0; i < p.children.length; i++) {
      const child = p.children[i];
      if (child.localName === 'r' || child.localName === 'fld') {
        const tEl = firstDirectChild(child, 't');
        const text = tEl?.textContent ?? '';
        if (!text) continue;
        const rPr = firstDirectChild(child, 'rPr');
        const szAttr = rPr?.getAttribute('sz');
        const fontSizePt = szAttr ? Number(szAttr) / 100 : pDefaultSz;
        const bold = rPr?.hasAttribute('b') ? rPr.getAttribute('b') === '1' : fallbackBold;
        const italic = rPr?.getAttribute('i') === '1';
        const uAttr = rPr?.getAttribute('u');
        const underline = Boolean(uAttr && uAttr !== 'none');
        const strikeAttr = rPr?.getAttribute('strike');
        const strike = Boolean(strikeAttr && strikeAttr !== 'noStrike');
        const color =
          resolveFillCss(rPr, themeColors) || resolveFillCss(defRPr, themeColors);
        const latin = rPr ? firstDirectChild(rPr, 'latin') || firstDirectChild(rPr, 'ea') : null;
        const fontFamily = latin?.getAttribute('typeface') || undefined;

        let link: string | undefined;
        const hlinkClick = rPr ? firstDirectChild(rPr, 'hlinkClick') : null;
        const rId = hlinkClick ? attrLocal(hlinkClick, 'id') : null;
        if (rId && rels[rId] && /^https?:\/\//i.test(rels[rId].target)) {
          link = rels[rId].target;
        }

        runs.push({
          text,
          bold,
          italic,
          underline,
          strike,
          fontSizePt,
          color: color && color !== 'transparent' ? color : undefined,
          fontFamily: fontFamily && !fontFamily.startsWith('+') ? fontFamily : undefined,
          link,
        });
      } else if (child.localName === 'br') {
        runs.push({ text: '\n' });
      }
    }

    const spcBef = pPr ? firstDirectChild(pPr, 'spcBef') : null;
    const spcAft = pPr ? firstDirectChild(pPr, 'spcAft') : null;
    const befPts = spcBef ? firstDirectChild(spcBef, 'spcPts')?.getAttribute('val') : null;
    const aftPts = spcAft ? firstDirectChild(spcAft, 'spcPts')?.getAttribute('val') : null;

    paragraphs.push({
      align,
      level,
      bullet: runs.length > 0 ? bullet : undefined,
      spaceBeforePt: befPts ? Number(befPts) / 100 : undefined,
      spaceAfterPt: aftPts ? Number(aftPts) / 100 : undefined,
      runs,
    });
  }

  return paragraphs;
}

async function resolveBackground(
  doc: Document | null,
  partPath: string,
  zip: JSZip,
  themeColors: Record<string, string>,
  blobUrls: string[]
): Promise<SlideBackground | null> {
  if (!doc) return null;
  const bg = firstByLocalName(doc, 'bg');
  if (!bg) return null;

  const bgPr = firstDirectChild(bg, 'bgPr');
  if (bgPr) {
    const fill = resolveFillCss(bgPr, themeColors);
    if (fill && fill !== 'transparent') {
      return fill.startsWith('linear-gradient') ? { gradient: fill } : { color: fill };
    }
    const blipFill = firstDirectChild(bgPr, 'blipFill');
    const blip = blipFill ? firstDirectChild(blipFill, 'blip') : null;
    const embedId = blip ? attrLocal(blip, 'embed') : null;
    if (embedId) {
      const rels = await readRels(zip, partPath);
      const rel = rels[embedId];
      if (rel) {
        const mediaPath = normalizeZipPath(dirOf(partPath), rel.target);
        const mediaFile = zip.file(mediaPath);
        if (mediaFile) {
          const bytes = await mediaFile.async('uint8array');
          const url = URL.createObjectURL(
            new Blob([new Uint8Array(bytes)], { type: mimeFromPath(mediaPath) })
          );
          blobUrls.push(url);
          return { imageUrl: url };
        }
      }
    }
  }

  const bgRef = firstDirectChild(bg, 'bgRef');
  if (bgRef) {
    const color = resolveColorNode(bgRef, themeColors);
    if (color) return { color };
  }

  return null;
}

async function parsePptx(binary: Uint8Array): Promise<ParsedPresentation> {
  const zip = await JSZip.loadAsync(binary);
  const blobUrls: string[] = [];
  const cleanup = () => {
    for (const url of blobUrls) URL.revokeObjectURL(url);
  };

  const presEntry = zip.file('ppt/presentation.xml');
  if (!presEntry) {
    throw new Error('无效的 PPTX 文件：缺少 ppt/presentation.xml');
  }
  const presXml = parseXml(await presEntry.async('string'));
  const presRels = await readRels(zip, 'ppt/presentation.xml');

  // Slide size in EMU
  const sldSz = firstByLocalName(presXml, 'sldSz');
  const slideWidthEmu = Number(sldSz?.getAttribute('cx') || 12192000); // default 16:9 (13.33in)
  const slideHeightEmu = Number(sldSz?.getAttribute('cy') || 6858000); // default 7.5in
  const slideWidthPt = slideWidthEmu / EMU_PER_PT;
  const slideHeightPt = slideHeightEmu / EMU_PER_PT;

  // Theme colors
  const themeColors: Record<string, string> = { ...DEFAULT_THEME_COLORS };
  const themePath = Object.keys(zip.files).find((p) => /^ppt\/theme\/theme\d+\.xml$/i.test(p));
  if (themePath) {
    const themeFile = zip.file(themePath);
    if (themeFile) {
      const themeXml = parseXml(await themeFile.async('string'));
      const clrScheme = firstByLocalName(themeXml, 'clrScheme');
      if (clrScheme) {
        for (let i = 0; i < clrScheme.children.length; i++) {
          const item = clrScheme.children[i];
          const color = resolveColorNode(item, themeColors);
          if (color) themeColors[item.localName] = color;
        }
        if (themeColors.dk1) themeColors.tx1 = themeColors.dk1;
        if (themeColors.lt1) themeColors.bg1 = themeColors.lt1;
        if (themeColors.dk2) themeColors.tx2 = themeColors.dk2;
        if (themeColors.lt2) themeColors.bg2 = themeColors.lt2;
      }
    }
  }

  // Ordered slide paths
  const sldIds = byLocalName(presXml, 'sldId');
  const slidePaths: string[] = [];
  for (const sldId of sldIds) {
    const rId = attrLocal(sldId, 'id');
    if (rId && presRels[rId]) {
      slidePaths.push(normalizeZipPath('ppt', presRels[rId].target));
    }
  }
  // Fallback if sldIdLst is empty
  if (slidePaths.length === 0) {
    const found = Object.keys(zip.files)
      .filter((p) => /^ppt\/slides\/slide\d+\.xml$/i.test(p))
      .sort((a, b) => {
        const na = Number(a.match(/slide(\d+)/i)?.[1] || 0);
        const nb = Number(b.match(/slide(\d+)/i)?.[1] || 0);
        return na - nb;
      });
    slidePaths.push(...found);
  }

  // Cache media URLs by zip path
  const mediaCache = new Map<string, string>();
  const getMediaUrl = async (mediaPath: string): Promise<string | null> => {
    if (mediaCache.has(mediaPath)) return mediaCache.get(mediaPath)!;
    const f = zip.file(mediaPath);
    if (!f) return null;
    const bytes = await f.async('uint8array');
    const url = URL.createObjectURL(
      new Blob([new Uint8Array(bytes)], { type: mimeFromPath(mediaPath) })
    );
    blobUrls.push(url);
    mediaCache.set(mediaPath, url);
    return url;
  };

  // Cache parsed layouts & masters
  const layoutDocCache = new Map<string, Document>();
  const layoutPhCache = new Map<string, Map<string, PlaceholderFallback>>();
  const layoutBgCache = new Map<string, SlideBackground | null>();
  const masterPathByLayout = new Map<string, string>();

  const loadLayoutAndMaster = async (layoutPath: string) => {
    if (!layoutDocCache.has(layoutPath)) {
      const f = zip.file(layoutPath);
      if (f) {
        const doc = parseXml(await f.async('string'));
        layoutDocCache.set(layoutPath, doc);
        layoutPhCache.set(layoutPath, extractPlaceholders(doc));
        layoutBgCache.set(layoutPath, await resolveBackground(doc, layoutPath, zip, themeColors, blobUrls));

        const lRels = await readRels(zip, layoutPath);
        const masterRel = Object.values(lRels).find((r) => r.type.includes('slideMaster'));
        if (masterRel) {
          const mPath = normalizeZipPath(dirOf(layoutPath), masterRel.target);
          masterPathByLayout.set(layoutPath, mPath);
          if (!layoutDocCache.has(mPath)) {
            const mf = zip.file(mPath);
            if (mf) {
              const mDoc = parseXml(await mf.async('string'));
              layoutDocCache.set(mPath, mDoc);
              layoutPhCache.set(mPath, extractPlaceholders(mDoc));
              layoutBgCache.set(mPath, await resolveBackground(mDoc, mPath, zip, themeColors, blobUrls));
            }
          }
        }
      }
    }
  };

  const slides: PresentationSlide[] = [];

  for (let sIdx = 0; sIdx < slidePaths.length; sIdx++) {
    const slidePath = slidePaths[sIdx];
    const slideFile = zip.file(slidePath);
    if (!slideFile) continue;

    const slideXml = parseXml(await slideFile.async('string'));
    const slideRels = await readRels(zip, slidePath);

    // Resolve layout & master
    const layoutRel = Object.values(slideRels).find((r) => r.type.includes('slideLayout'));
    const layoutPath = layoutRel ? normalizeZipPath(dirOf(slidePath), layoutRel.target) : '';
    if (layoutPath) await loadLayoutAndMaster(layoutPath);
    const masterPath = layoutPath ? masterPathByLayout.get(layoutPath) || '' : '';

    const layoutPh = layoutPath ? layoutPhCache.get(layoutPath) : undefined;
    const masterPh = masterPath ? layoutPhCache.get(masterPath) : undefined;

    const slideBg =
      (await resolveBackground(slideXml, slidePath, zip, themeColors, blobUrls)) ||
      (layoutPath ? layoutBgCache.get(layoutPath) : null) ||
      (masterPath ? layoutBgCache.get(masterPath) : null) ||
      { color: '#ffffff' };

    const elements: SlideElement[] = [];
    let elSeq = 0;

    interface GroupTransform {
      offX: number;
      offY: number;
      scaleX: number;
      scaleY: number;
    }

    const transformBox = (box: BoxEmu, gt?: GroupTransform): { x: number; y: number; w: number; h: number } => {
      let x = box.x;
      let y = box.y;
      let cx = box.cx;
      let cy = box.cy;
      if (gt) {
        x = gt.offX + x * gt.scaleX;
        y = gt.offY + y * gt.scaleY;
        cx = cx * gt.scaleX;
        cy = cy * gt.scaleY;
      }
      return {
        x: (x / slideWidthEmu) * 100,
        y: (y / slideHeightEmu) * 100,
        w: (cx / slideWidthEmu) * 100,
        h: (cy / slideHeightEmu) * 100,
      };
    };

    const parseTree = async (container: Element, gt?: GroupTransform) => {
      for (let i = 0; i < container.children.length; i++) {
        const node = container.children[i];
        const tag = node.localName;

        if (tag === 'sp' || tag === 'cxnSp') {
          const spPr = firstDirectChild(node, 'spPr');
          const ph = firstByLocalName(node, 'ph');
          const phType = ph?.getAttribute('type') || (ph ? 'body' : undefined);
          const phIdx = ph?.getAttribute('idx') || '';

          const fallbackPh =
            (phIdx && layoutPh?.get(`idx:${phIdx}`)) ||
            (phType && layoutPh?.get(`type:${phType}`)) ||
            (phIdx && masterPh?.get(`idx:${phIdx}`)) ||
            (phType && masterPh?.get(`type:${phType}`)) ||
            undefined;

          let box = readXfrm(spPr) || fallbackPh?.box || null;
          if (!box) {
            if (phType === 'title' || phType === 'ctrTitle') {
              box = {
                x: slideWidthEmu * 0.06,
                y: phType === 'ctrTitle' ? slideHeightEmu * 0.28 : slideHeightEmu * 0.06,
                cx: slideWidthEmu * 0.88,
                cy: slideHeightEmu * 0.16,
              };
            } else if (phType === 'subTitle') {
              box = {
                x: slideWidthEmu * 0.1,
                y: slideHeightEmu * 0.5,
                cx: slideWidthEmu * 0.8,
                cy: slideHeightEmu * 0.16,
              };
            } else if (phType === 'body') {
              box = {
                x: slideWidthEmu * 0.06,
                y: slideHeightEmu * 0.24,
                cx: slideWidthEmu * 0.88,
                cy: slideHeightEmu * 0.66,
              };
            }
          }
          if (!box || (box.cx <= 0 && box.cy <= 0)) continue;

          const prstGeom = spPr ? firstDirectChild(spPr, 'prstGeom') : null;
          const geom = prstGeom?.getAttribute('prst') || (tag === 'cxnSp' ? 'line' : 'rect');

          let fill = resolveFillCss(spPr, themeColors);
          const styleEl = firstDirectChild(node, 'style');
          if (!fill && styleEl) {
            const fillRef = firstDirectChild(styleEl, 'fillRef');
            const idxVal = Number(fillRef?.getAttribute('idx') || 0);
            if (fillRef && idxVal > 0) {
              fill = resolveColorNode(fillRef, themeColors);
            }
          }

          const ln = spPr ? firstDirectChild(spPr, 'ln') : null;
          let stroke = resolveFillCss(ln, themeColors);
          if (!stroke && styleEl && tag === 'cxnSp') {
            const lnRef = firstDirectChild(styleEl, 'lnRef');
            if (lnRef) stroke = resolveColorNode(lnRef, themeColors);
          }
          const lnWidthAttr = ln?.getAttribute('w');
          const strokeWidthPt = lnWidthAttr ? Math.max(0.75, Number(lnWidthAttr) / EMU_PER_PT) : stroke ? 1 : 0;

          const txBody = firstDirectChild(node, 'txBody');
          const bodyPr = txBody ? firstDirectChild(txBody, 'bodyPr') : null;
          const anchor = bodyPr?.getAttribute('anchor');
          const valign: SlideShapeElement['valign'] =
            anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';

          const defaultPt =
            fallbackPh?.defaultFontSizePt ||
            (phType === 'ctrTitle'
              ? 36
              : phType === 'title'
                ? 28
                : phType === 'subTitle'
                  ? 20
                  : 16);

          const paragraphs = parseParagraphs(
            txBody,
            themeColors,
            slideRels,
            defaultPt,
            fallbackPh?.defaultBold || phType === 'title' || phType === 'ctrTitle',
            fallbackPh?.defaultAlign || (phType === 'ctrTitle' || phType === 'subTitle' ? 'center' : undefined)
          );

          const hasText = paragraphs.some((p) => p.runs.some((r) => r.text.trim().length > 0));
          const hasVisual = Boolean((fill && fill !== 'transparent') || (stroke && stroke !== 'transparent'));
          if (!hasText && !hasVisual) continue;

          const pos = transformBox(box, gt);
          elements.push({
            id: `el-${sIdx}-${elSeq++}`,
            kind: 'shape',
            ...pos,
            rotation: box.rot,
            flipH: box.flipH,
            flipV: box.flipV,
            geom,
            fill,
            stroke: stroke === 'transparent' ? undefined : stroke,
            strokeWidthPt,
            borderRadiusPx: geom === 'roundRect' ? 10 : geom === 'ellipse' ? 9999 : undefined,
            valign,
            paragraphs,
            placeholderType: phType,
          });
        } else if (tag === 'pic') {
          const spPr = firstDirectChild(node, 'spPr');
          const box = readXfrm(spPr);
          if (!box || box.cx <= 0 || box.cy <= 0) continue;
          const blipFill = firstDirectChild(node, 'blipFill');
          const blip = blipFill ? firstDirectChild(blipFill, 'blip') : null;
          const embedId = blip ? attrLocal(blip, 'embed') : null;
          if (!embedId || !slideRels[embedId]) continue;
          const mediaPath = normalizeZipPath(dirOf(slidePath), slideRels[embedId].target);
          const src = await getMediaUrl(mediaPath);
          if (!src) continue;
          const nvPicPr = firstDirectChild(node, 'nvPicPr');
          const cNvPr = nvPicPr ? firstDirectChild(nvPicPr, 'cNvPr') : null;
          const pos = transformBox(box, gt);
          elements.push({
            id: `el-${sIdx}-${elSeq++}`,
            kind: 'image',
            ...pos,
            rotation: box.rot,
            flipH: box.flipH,
            flipV: box.flipV,
            src,
            alt: cNvPr?.getAttribute('descr') || cNvPr?.getAttribute('name') || '幻灯片图片',
          });
        } else if (tag === 'graphicFrame') {
          const box = readXfrm(node);
          const tbl = firstByLocalName(node, 'tbl');
          if (!box || !tbl) continue;

          const tblGrid = firstDirectChild(tbl, 'tblGrid');
          const gridCols = tblGrid ? directChildrenByLocalName(tblGrid, 'gridCol') : [];
          const totalGridW = gridCols.reduce((acc, c) => acc + Number(c.getAttribute('w') || 0), 0) || 1;
          const colWidthsPct = gridCols.map((c) => (Number(c.getAttribute('w') || 0) / totalGridW) * 100);

          const trNodes = directChildrenByLocalName(tbl, 'tr');
          const rows: SlideTableCell[][] = trNodes.map((tr) =>
            directChildrenByLocalName(tr, 'tc').map((tc) => {
              const tcPr = firstDirectChild(tc, 'tcPr');
              const txBody = firstDirectChild(tc, 'txBody');
              const fill = resolveFillCss(tcPr, themeColors);
              const anchor = tcPr?.getAttribute('anchor');
              const valign: SlideTableCell['valign'] =
                anchor === 'ctr' ? 'middle' : anchor === 'b' ? 'bottom' : 'top';
              const colSpan = Number(tc.getAttribute('gridSpan') || 1);
              const rowSpan = Number(tc.getAttribute('rowSpan') || 1);
              const hMergeContinue = tc.getAttribute('hMerge') === '1';
              const vMergeContinue = tc.getAttribute('vMerge') === '1';

              return {
                paragraphs: parseParagraphs(txBody, themeColors, slideRels, 13),
                fill: fill === 'transparent' ? undefined : fill,
                colSpan: colSpan > 1 ? colSpan : undefined,
                rowSpan: rowSpan > 1 ? rowSpan : undefined,
                hMergeContinue,
                vMergeContinue,
                valign,
              };
            })
          );

          const pos = transformBox(box, gt);
          elements.push({
            id: `el-${sIdx}-${elSeq++}`,
            kind: 'table',
            ...pos,
            colWidthsPct,
            rows,
          });
        } else if (tag === 'grpSp') {
          const grpSpPr = firstDirectChild(node, 'grpSpPr');
          const xfrm = grpSpPr ? firstDirectChild(grpSpPr, 'xfrm') : null;
          if (xfrm) {
            const off = firstDirectChild(xfrm, 'off');
            const ext = firstDirectChild(xfrm, 'ext');
            const chOff = firstDirectChild(xfrm, 'chOff');
            const chExt = firstDirectChild(xfrm, 'chExt');
            const gOffX = Number(off?.getAttribute('x') || 0);
            const gOffY = Number(off?.getAttribute('y') || 0);
            const gCx = Number(ext?.getAttribute('cx') || 1);
            const gCy = Number(ext?.getAttribute('cy') || 1);
            const cOffX = Number(chOff?.getAttribute('x') || 0);
            const cOffY = Number(chOff?.getAttribute('y') || 0);
            const cCx = Number(chExt?.getAttribute('cx') || gCx || 1);
            const cCy = Number(chExt?.getAttribute('cy') || gCy || 1);

            const localScaleX = gCx / cCx;
            const localScaleY = gCy / cCy;
            const combined: GroupTransform = gt
              ? {
                  offX: gt.offX + (gOffX - cOffX * localScaleX) * gt.scaleX,
                  offY: gt.offY + (gOffY - cOffY * localScaleY) * gt.scaleY,
                  scaleX: gt.scaleX * localScaleX,
                  scaleY: gt.scaleY * localScaleY,
                }
              : {
                  offX: gOffX - cOffX * localScaleX,
                  offY: gOffY - cOffY * localScaleY,
                  scaleX: localScaleX,
                  scaleY: localScaleY,
                };
            await parseTree(node, combined);
          } else {
            await parseTree(node, gt);
          }
        }
      }
    };

    const spTree = firstByLocalName(slideXml, 'spTree');
    if (spTree) {
      await parseTree(spTree);
    }

    // Speaker notes
    let notes = '';
    const notesRel = Object.values(slideRels).find((r) => r.type.includes('notesSlide'));
    if (notesRel) {
      const notesPath = normalizeZipPath(dirOf(slidePath), notesRel.target);
      const notesFile = zip.file(notesPath);
      if (notesFile) {
        const notesXml = parseXml(await notesFile.async('string'));
        const bodyShapes = byLocalName(notesXml, 'sp').filter((sp) => {
          const ph = firstByLocalName(sp, 'ph');
          return ph?.getAttribute('type') === 'body';
        });
        const targetShapes = bodyShapes.length > 0 ? bodyShapes : byLocalName(notesXml, 'sp');
        const noteLines: string[] = [];
        for (const sp of targetShapes) {
          for (const p of byLocalName(sp, 'p')) {
            const text = byLocalName(p, 't')
              .map((t) => t.textContent || '')
              .join('')
              .trim();
            if (text && !/^\d+$/.test(text)) noteLines.push(text);
          }
        }
        notes = noteLines.join('\n');
      }
    }

    // Slide title extraction for outline
    const titleEl = elements.find(
      (e): e is SlideShapeElement =>
        e.kind === 'shape' &&
        (e.placeholderType === 'title' || e.placeholderType === 'ctrTitle') &&
        e.paragraphs.some((p) => p.runs.some((r) => r.text.trim().length > 0))
    );
    const firstTextEl =
      titleEl ||
      elements.find(
        (e): e is SlideShapeElement =>
          e.kind === 'shape' &&
          e.paragraphs.some((p) => p.runs.some((r) => r.text.trim().length > 0))
      );

    const extractedTitle = firstTextEl
      ? firstTextEl.paragraphs
          .map((p) => p.runs.map((r) => r.text).join(''))
          .join(' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 60)
      : '';

    slides.push({
      index: sIdx,
      title: extractedTitle || `幻灯片 ${sIdx + 1}`,
      background: slideBg,
      elements,
      notes,
    });
  }

  return {
    format: 'pptx',
    slideWidthPt,
    slideHeightPt,
    slides,
    cleanup,
  };
}

// ============================================================================
// ODP (OpenDocument Presentation) Parser
// ============================================================================

function parseCssLengthCm(val: string | null): number {
  if (!val) return 0;
  const num = parseFloat(val);
  if (Number.isNaN(num)) return 0;
  if (val.endsWith('cm')) return num;
  if (val.endsWith('mm')) return num / 10;
  if (val.endsWith('in')) return num * 2.54;
  if (val.endsWith('pt')) return (num / 72) * 2.54;
  return num;
}

async function parseOdp(binary: Uint8Array): Promise<ParsedPresentation> {
  const zip = await JSZip.loadAsync(binary);
  const blobUrls: string[] = [];
  const cleanup = () => {
    for (const url of blobUrls) URL.revokeObjectURL(url);
  };

  const contentFile = zip.file('content.xml');
  if (!contentFile) throw new Error('无效的 ODP 文件：缺少 content.xml');
  const contentXml = parseXml(await contentFile.async('string'));

  // Default 16:9 in cm (28cm x 15.75cm)
  let pageWcm = 28;
  let pageHcm = 15.75;

  const stylesFile = zip.file('styles.xml');
  if (stylesFile) {
    const stylesXml = parseXml(await stylesFile.async('string'));
    const plProps = firstByLocalName(stylesXml, 'page-layout-properties');
    if (plProps) {
      const w = parseCssLengthCm(attrLocal(plProps, 'page-width'));
      const h = parseCssLengthCm(attrLocal(plProps, 'page-height'));
      if (w > 0 && h > 0) {
        pageWcm = w;
        pageHcm = h;
      }
    }
  }

  const pages = byLocalName(contentXml, 'page');
  const slides: PresentationSlide[] = [];

  for (let sIdx = 0; sIdx < pages.length; sIdx++) {
    const page = pages[sIdx];
    const elements: SlideElement[] = [];
    let elSeq = 0;

    const frames = directChildrenByLocalName(page, 'frame');
    for (const frame of frames) {
      const xCm = parseCssLengthCm(attrLocal(frame, 'x'));
      const yCm = parseCssLengthCm(attrLocal(frame, 'y'));
      const wCm = parseCssLengthCm(attrLocal(frame, 'width')) || pageWcm * 0.8;
      const hCm = parseCssLengthCm(attrLocal(frame, 'height')) || pageHcm * 0.2;

      const x = (xCm / pageWcm) * 100;
      const y = (yCm / pageHcm) * 100;
      const w = (wCm / pageWcm) * 100;
      const h = (hCm / pageHcm) * 100;

      const img = firstDirectChild(frame, 'image');
      if (img) {
        const href = attrLocal(img, 'href');
        if (href) {
          const media = zip.file(href.replace(/^\.\//, ''));
          if (media) {
            const bytes = await media.async('uint8array');
            const url = URL.createObjectURL(
              new Blob([new Uint8Array(bytes)], { type: mimeFromPath(href) })
            );
            blobUrls.push(url);
            elements.push({
              id: `odp-${sIdx}-${elSeq++}`,
              kind: 'image',
              x,
              y,
              w,
              h,
              src: url,
            });
            continue;
          }
        }
      }

      const textBox = firstDirectChild(frame, 'text-box');
      if (textBox) {
        const pClass = attrLocal(frame, 'class') || '';
        const isTitle = pClass === 'title';
        const paragraphs: SlideParagraph[] = byLocalName(textBox, 'p')
          .map((p) => {
            const text = (p.textContent || '').trim();
            if (!text) return null;
            return {
              align: isTitle ? ('center' as const) : ('left' as const),
              runs: [
                {
                  text,
                  bold: isTitle,
                  fontSizePt: isTitle ? 28 : 16,
                },
              ],
            };
          })
          .filter((p): p is NonNullable<typeof p> => Boolean(p));

        if (paragraphs.length > 0) {
          elements.push({
            id: `odp-${sIdx}-${elSeq++}`,
            kind: 'shape',
            x,
            y,
            w,
            h,
            paragraphs,
            placeholderType: pClass || undefined,
          });
        }
      }
    }

    const notesEl = firstDirectChild(page, 'notes');
    const notes = notesEl
      ? byLocalName(notesEl, 'p')
          .map((p) => (p.textContent || '').trim())
          .filter(Boolean)
          .join('\n')
      : '';

    const firstShape = elements.find((e): e is SlideShapeElement => e.kind === 'shape');
    const title =
      firstShape?.paragraphs[0]?.runs.map((r) => r.text).join('').trim().slice(0, 60) ||
      attrLocal(page, 'name') ||
      `幻灯片 ${sIdx + 1}`;

    slides.push({
      index: sIdx,
      title,
      background: { color: '#ffffff' },
      elements,
      notes,
    });
  }

  return {
    format: 'odp',
    slideWidthPt: (pageWcm / 2.54) * 72,
    slideHeightPt: (pageHcm / 2.54) * 72,
    slides,
    cleanup,
  };
}

// ============================================================================
// Legacy Binary .ppt (OLE2 / CFB + MS-PPT Record Stream) Parser
// ============================================================================

function extractOle2Stream(data: Uint8Array, targetStreamName: string): Uint8Array | null {
  if (data.length < 512) return null;
  // Check OLE2 magic signature D0 CF 11 E0 A1 B1 1A E1
  const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
  for (let i = 0; i < 8; i++) {
    if (data[i] !== magic[i]) return null;
  }

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const sectorShift = view.getUint16(30, true);
  const miniSectorShift = view.getUint16(32, true);
  const sectorSize = 1 << sectorShift;
  const miniSectorSize = 1 << miniSectorShift;
  const firstDirSector = view.getUint32(48, true);
  const miniStreamCutoff = view.getUint32(56, true);
  const firstMiniFatSector = view.getUint32(60, true);
  const firstDifatSector = view.getUint32(68, true);
  const numDifatSectors = view.getUint32(72, true);

  const ENDOFCHAIN = 0xfffffffe;
  const FREESECT = 0xffffffff;

  const sectorOffset = (sec: number) => (sec + 1) * sectorSize;

  // Build DIFAT list of FAT sectors
  const fatSectors: number[] = [];
  for (let i = 0; i < 109; i++) {
    const s = view.getUint32(76 + i * 4, true);
    if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
  }
  let curDifat = firstDifatSector;
  for (let d = 0; d < numDifatSectors && curDifat !== ENDOFCHAIN && curDifat !== FREESECT; d++) {
    const off = sectorOffset(curDifat);
    if (off + sectorSize > data.length) break;
    const entries = sectorSize / 4 - 1;
    for (let i = 0; i < entries; i++) {
      const s = view.getUint32(off + i * 4, true);
      if (s !== FREESECT && s !== ENDOFCHAIN) fatSectors.push(s);
    }
    curDifat = view.getUint32(off + entries * 4, true);
  }

  // Build FAT table
  const fat: number[] = [];
  for (const fs of fatSectors) {
    const off = sectorOffset(fs);
    if (off + sectorSize > data.length) continue;
    for (let i = 0; i < sectorSize / 4; i++) {
      fat.push(view.getUint32(off + i * 4, true));
    }
  }

  const readChain = (startSector: number, sizeLimit?: number): Uint8Array => {
    const chunks: Uint8Array[] = [];
    let sec = startSector;
    const visited = new Set<number>();
    while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < fat.length && !visited.has(sec)) {
      visited.add(sec);
      const off = sectorOffset(sec);
      if (off >= data.length) break;
      const end = Math.min(data.length, off + sectorSize);
      chunks.push(data.subarray(off, end));
      sec = fat[sec];
    }
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const out = new Uint8Array(sizeLimit !== undefined ? Math.min(total, sizeLimit) : total);
    let pos = 0;
    for (const c of chunks) {
      if (pos >= out.length) break;
      const take = Math.min(c.length, out.length - pos);
      out.set(c.subarray(0, take), pos);
      pos += take;
    }
    return out;
  };

  // Read Directory Entries
  const dirBytes = readChain(firstDirSector);
  const dirView = new DataView(dirBytes.buffer, dirBytes.byteOffset, dirBytes.byteLength);
  let rootStartSector = ENDOFCHAIN;
  let rootStreamSize = 0;

  interface DirEntry {
    name: string;
    startSector: number;
    size: number;
  }
  const entries: DirEntry[] = [];

  for (let off = 0; off + 128 <= dirBytes.length; off += 128) {
    const nameLen = dirView.getUint16(off + 64, true);
    const objType = dirBytes[off + 66];
    if (objType === 0 || nameLen < 2 || nameLen > 64) continue;
    let name = '';
    for (let i = 0; i < nameLen - 2; i += 2) {
      name += String.fromCharCode(dirView.getUint16(off + i, true));
    }
    const startSector = dirView.getUint32(off + 116, true);
    const size = dirView.getUint32(off + 120, true);
    if (objType === 5) {
      rootStartSector = startSector;
      rootStreamSize = size;
    }
    entries.push({ name, startSector, size });
  }

  const found = entries.find((e) => e.name.toLowerCase() === targetStreamName.toLowerCase());
  if (!found) return null;

  if (found.size >= miniStreamCutoff || firstMiniFatSector === ENDOFCHAIN || rootStartSector === ENDOFCHAIN) {
    return readChain(found.startSector, found.size);
  }

  // MiniStream extraction
  const miniFatBytes = readChain(firstMiniFatSector);
  const miniFatView = new DataView(miniFatBytes.buffer, miniFatBytes.byteOffset, miniFatBytes.byteLength);
  const miniFat: number[] = [];
  for (let i = 0; i + 4 <= miniFatBytes.length; i += 4) {
    miniFat.push(miniFatView.getUint32(i, true));
  }
  const rootStream = readChain(rootStartSector, rootStreamSize);
  const out = new Uint8Array(found.size);
  let sec = found.startSector;
  let pos = 0;
  const visited = new Set<number>();
  while (sec !== ENDOFCHAIN && sec !== FREESECT && sec < miniFat.length && pos < found.size && !visited.has(sec)) {
    visited.add(sec);
    const off = sec * miniSectorSize;
    if (off >= rootStream.length) break;
    const take = Math.min(miniSectorSize, found.size - pos, rootStream.length - off);
    out.set(rootStream.subarray(off, off + take), pos);
    pos += take;
    sec = miniFat[sec];
  }
  return out;
}

function parseLegacyPpt(binary: Uint8Array): ParsedPresentation {
  const stream = extractOle2Stream(binary, 'PowerPoint Document');
  if (!stream) {
    throw new Error('无法解析此 .ppt 文件（可能已加密或文件格式不受支持）');
  }

  const view = new DataView(stream.buffer, stream.byteOffset, stream.byteLength);
  const rawSlides: Array<{ title: string; bullets: string[] }> = [];
  let currentBlocks: string[] = [];

  const flushSlide = () => {
    const cleaned = currentBlocks.map((b) => b.trim()).filter(Boolean);
    if (cleaned.length > 0) {
      const [first, ...rest] = cleaned;
      const lines = first.split(/\r?\n/).filter(Boolean);
      const title = lines[0] || `幻灯片 ${rawSlides.length + 1}`;
      const bullets = [...lines.slice(1), ...rest.flatMap((r) => r.split(/\r?\n/).filter(Boolean))];
      rawSlides.push({ title, bullets });
    }
    currentBlocks = [];
  };

  const walkRecords = (start: number, end: number, depth: number) => {
    if (depth > 16) return;
    let offset = start;
    while (offset + 8 <= end) {
      const verInst = view.getUint16(offset, true);
      const recVer = verInst & 0x000f;
      const recType = view.getUint16(offset + 2, true);
      const recLen = view.getUint32(offset + 4, true);
      const dataStart = offset + 8;
      const dataEnd = Math.min(end, dataStart + recLen);

      // Master and notes placeholders are not slides. SlideListWithText
      // instance 0 contains slide text; other instances hold masters/notes.
      if (recType === 0x03f8 || recType === 0x03f0 || (recType === 0x0ff0 && verInst >> 4)) {
        offset = dataEnd;
        continue;
      }
      if (recType === 0x03f3 /* RT_SlidePersistAtom */) {
        flushSlide();
      } else if (recType === 0x03ee /* RT_Slide */) {
        flushSlide();
        walkRecords(dataStart, dataEnd, depth + 1);
        flushSlide();
      } else if (recVer === 0x0f /* Container */) {
        walkRecords(dataStart, dataEnd, depth + 1);
      } else if (recType === 0x0fa0 /* RT_TextCharsAtom UTF-16LE */) {
        let s = '';
        for (let i = dataStart; i + 1 < dataEnd; i += 2) {
          const code = view.getUint16(i, true);
          s += code === 0x0b || code === 0x0d ? '\n' : String.fromCharCode(code);
        }
        if (s.trim()) currentBlocks.push(s);
      } else if (recType === 0x0fa8 /* RT_TextBytesAtom Latin1 */) {
        let s = '';
        for (let i = dataStart; i < dataEnd; i++) {
          const code = stream[i];
          s += code === 0x0b || code === 0x0d ? '\n' : String.fromCharCode(code);
        }
        if (s.trim()) currentBlocks.push(s);
      }

      if (dataEnd <= offset) break;
      offset = dataEnd;
    }
  };

  walkRecords(0, stream.length, 0);
  flushSlide();

  const slides: PresentationSlide[] = (rawSlides.length > 0
    ? rawSlides
    : [{ title: '空白演示文稿', bullets: ['未在传统 .ppt 二进制流中提取到文本内容。'] }]
  ).map((s, idx) => ({
    index: idx,
    title: s.title.slice(0, 60),
    background: { color: '#ffffff' },
    notes: '',
    elements: [
      {
        id: `ppt-${idx}-title`,
        kind: 'shape',
        x: 6,
        y: 8,
        w: 88,
        h: 16,
        placeholderType: 'title',
        paragraphs: [
          {
            align: 'left',
            runs: [{ text: s.title, bold: true, fontSizePt: 26, color: '#1f2328' }],
          },
        ],
      },
      ...(s.bullets.length > 0
        ? [
            {
              id: `ppt-${idx}-body`,
              kind: 'shape' as const,
              x: 6,
              y: 26,
              w: 88,
              h: 66,
              placeholderType: 'body',
              paragraphs: s.bullets.map((line) => ({
                align: 'left' as const,
                bullet: '•',
                spaceAfterPt: 6,
                runs: [{ text: line, fontSizePt: 16, color: '#3b4252' }],
              })),
            },
          ]
        : []),
    ],
  }));

  return {
    format: 'ppt',
    slideWidthPt: 960,
    slideHeightPt: 540,
    slides,
    notice: '旧版演示文稿仅预览文字与结构。如需查看排版和图片，请另存为 .pptx。',
    cleanup: () => {},
  };
}

// ============================================================================
// Public Entry
// ============================================================================

export async function parsePresentation(
  binary: Uint8Array,
  extension: string
): Promise<ParsedPresentation> {
  const ext = extension.toLowerCase();
  // Detect ZIP header (PK\x03\x04) vs OLE2 header (D0 CF 11 E0)
  const isZip = binary.length >= 4 && binary[0] === 0x50 && binary[1] === 0x4b;

  if (ext === 'odp' || ext === 'otp') {
    return parseOdp(binary);
  }
  if (ext === 'ppt' && !isZip) {
    return parseLegacyPpt(binary);
  }
  if (isZip) {
    // Check if it's actually an ODP renamed or standard PPTX/PPSX/POTX
    const zip = await JSZip.loadAsync(binary);
    if (zip.file('content.xml') && !zip.file('ppt/presentation.xml')) {
      return parseOdp(binary);
    }
    return parsePptx(binary);
  }
  return parseLegacyPpt(binary);
}
