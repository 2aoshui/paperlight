import type { SheetModel } from './types.ts';
import { serializeWorkbookToXlsx } from './xlsxCodec.ts';

// Keep the synchronous XLSX XML generation and ZIP work off the editor thread
// for large sheets. Small workbooks cost less to write locally than to clone.
export async function encodeXlsx(sheets: SheetModel[]): Promise<Uint8Array> {
  const large = sheets.some((sheet) => sheet.rowCount * sheet.colCount >= 10_000);
  if (large && typeof Worker !== 'undefined') {
    let worker: Worker | undefined;
    let result: Uint8Array | string | undefined;
    try {
      worker = new Worker(new URL('./xlsx.worker.ts', import.meta.url), { type: 'module' });
      const writer = worker;
      result = await new Promise<Uint8Array | string>((resolve, reject) => {
        writer.onmessage = (event) => resolve(event.data);
        writer.onerror = (event) => { event.preventDefault(); reject(event.error); };
        writer.onmessageerror = reject;
        writer.postMessage(sheets);
      });
    } catch {
      // Some older desktop WebViews cannot launch a local module worker.
    } finally {
      worker?.terminate();
    }
    if (typeof result === 'string') throw new Error(result);
    if (result) return result;
  }
  return serializeWorkbookToXlsx({ sheets });
}
