import { writeFileSync } from 'node:fs';
import { Resvg } from '@resvg/resvg-js';

// Native small icons (16px), taskbar icons (24/32px) and Explorer at common display scales.
const sizes = [16, 20, 24, 28, 32, 40, 48, 56, 64, 96, 128, 256];

// Keep each horizontal stroke on the 64-unit paper mark aligned to whole device pixels.
function alignInk(svg, size) {
  if (size >= 64) return svg;
  const scale = size / 64;
  const width = Math.round(4 * scale);
  return svg.replace(/<g id="ink"[\s\S]*?<\/g>/, (ink) => ink
    .replace('stroke-width="4"', `stroke-width="${width / scale}"`)
    .replace(/M(\d+) (\d+)H/g, (_, x, y) => {
      const top = Math.round(y * scale - width / 2);
      return `M${x} ${(top + width / 2) / scale}H`;
    }));
}

function badge(size, variant) {
  if (variant === 'app') return '';
  const install = variant === 'installer';
  const pixels = Math.max(9, Math.round(size * 0.42));
  const diameter = 100 * pixels / size;
  const corner = 100 - diameter;
  return `<svg x="${corner}%" y="${corner}%" width="${diameter}%" height="${diameter}%" viewBox="0 0 24 24">
    <linearGradient id="badge" x2="40%" y2="100%">
      <stop stop-color="${install ? '#343F8F' : '#E93769'}"/>
      <stop offset="1" stop-color="${install ? '#141A40' : '#A8144A'}"/>
    </linearGradient>
    <circle cx="12" cy="12" r="11.25" fill="url(#badge)" stroke="#FFF6E9" stroke-width="1.5"/>
    <path d="${install ? 'M12 6v11m-5-5 5 5 5-5' : 'M6.5 12h11'}"
          fill="none" stroke="${install ? '#FFDA84' : 'white'}" stroke-width="${pixels <= 9 ? 3 : 3.8}"
          stroke-linecap="round" stroke-linejoin="round"/>
  </svg>`;
}

// Small Windows icon frames use bottom-up BGRA followed by a DWORD-aligned AND mask.
function bitmap({ width: size, pixels }) {
  const mask = 40 + size * size * 4;
  const stride = Math.ceil(size / 32) * 4;
  const data = Buffer.alloc(mask + stride * size);
  data.writeUInt32LE(40, 0);
  data.writeUInt32LE(size, 4);
  data.writeUInt32LE(size * 2, 8);
  data.writeUInt16LE(1, 12);
  data.writeUInt16LE(32, 14);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const src = ((size - y - 1) * size + x) * 4;
      const dst = 40 + (y * size + x) * 4;
      const alpha = pixels[src + 3];
      if (!alpha) {
        data[mask + y * stride + (x >> 3)] |= 0x80 >> (x % 8);
        continue;
      }
      // resvg returns premultiplied RGBA. Windows applies the alpha when drawing.
      data[dst] = Math.round(pixels[src + 2] * 255 / alpha);
      data[dst + 1] = Math.round(pixels[src + 1] * 255 / alpha);
      data[dst + 2] = Math.round(pixels[src] * 255 / alpha);
      data[dst + 3] = alpha;
    }
  }
  return data;
}

function build(svg, variant) {
  const directory = Buffer.alloc(6 + sizes.length * 16);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  const frames = sizes.map((size, index) => {
    const source = alignInk(svg, size).replace(/<\/svg>\s*$/, `${badge(size, variant)}</svg>`);
    const image = new Resvg(source, {
      fitTo: { mode: 'width', value: size },
      font: { loadSystemFonts: false },
    }).render();
    const data = size <= 64 ? bitmap(image) : image.asPng();
    const entry = 6 + index * 16;
    directory[entry] = directory[entry + 1] = size % 256;
    directory.writeUInt16LE(1, entry + 4);
    directory.writeUInt16LE(32, entry + 6);
    directory.writeUInt32LE(data.length, entry + 8);
    directory.writeUInt32LE(offset, entry + 12);
    offset += data.length;
    return data;
  });
  return Buffer.concat([directory, ...frames]);
}

export function writeWindowsIcons(svg) {
  writeFileSync('src-tauri/icons/icon.ico', build(svg, 'app'));
  writeFileSync('src-tauri/installer/installer.ico', build(svg, 'installer'));
  writeFileSync('src-tauri/installer/uninstaller.ico', build(svg, 'uninstaller'));
}
