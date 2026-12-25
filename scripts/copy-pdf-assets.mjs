import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const pairs = [
  ['node_modules/pdfjs-dist/cmaps', 'public/pdfjs-cmaps'],
  ['node_modules/pdfjs-dist/standard_fonts', 'public/pdfjs-fonts'],
];

for (const [srcRel, destRel] of pairs) {
  const src = path.resolve(root, srcRel);
  const dest = path.resolve(root, destRel);
  if (!fs.existsSync(src)) continue;
  fs.mkdirSync(dest, { recursive: true });
  fs.cpSync(src, dest, { recursive: true, force: true });
}
