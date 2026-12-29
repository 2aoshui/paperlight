import type { SheetModel } from './types';
import { serializeWorkbookToXlsx } from './xlsxCodec';

self.onmessage = async ({ data }: MessageEvent<SheetModel[]>) => {
  try {
    const bytes = await serializeWorkbookToXlsx({ sheets: data });
    self.postMessage(bytes, { transfer: [bytes.buffer] });
  } catch (err) {
    self.postMessage(err instanceof Error ? err.message : '无法生成 XLSX 工作簿');
  }
};
