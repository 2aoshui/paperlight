import type { DocumentFormat, PaperlightDocument } from '../types/document.ts';

export interface TransferDocPayload {
  id: string;
  name: string;
  path?: string;
  extension: string;
  format: DocumentFormat;
  textContent?: string;
  binaryBase64?: string;
  editorState?: Pick<PaperlightDocument, 'sheets' | 'revision' | 'diskVersion' | 'textEncoding' |
    'utf8Bom' | 'ownWorkbook' | 'sampleId' | 'lineEnding' | 'requiresManualSave' | 'recovered'>;
  isDirty: boolean;
  isSample?: boolean;
  lastModified: number;
}

export interface PendingTransfer {
  doc: TransferDocPayload;
  insertIndex?: number | null;
}

export interface TabDragHoverEvent {
  active: boolean;
  sourceLabel?: string;
  docName?: string;
  docBadge?: string;
  relX?: number;
  relY?: number;
}

export interface TabHoverTarget {
  label: string;
  relX: number;
  relY: number;
}

export interface WindowSummary {
  label: string;
  activeDocName?: string | null;
  docCount: number;
}

export interface RectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  const CHUNK_SIZE = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += CHUNK_SIZE) {
    const slice = bytes.subarray(i, Math.min(i + CHUNK_SIZE, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}

export function decodeBase64ToUint8Array(base64: string): Uint8Array {
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

/**
 * Serialize a PaperlightDocument for cross-window IPC transfer.
 * Clean disk-backed binary documents omit raw bytes so the target window can
 * read directly from disk instead of shipping megabytes over JSON IPC.
 */
export function serializeDocumentForTransfer(doc: PaperlightDocument): TransferDocPayload {
  const payload: TransferDocPayload = {
    editorState: {
      sheets: doc.isDirty ? doc.sheets : undefined, revision: doc.revision, diskVersion: doc.diskVersion,
      lineEnding: doc.lineEnding, requiresManualSave: doc.requiresManualSave, recovered: doc.recovered,
      textEncoding: doc.textEncoding, utf8Bom: doc.utf8Bom, ownWorkbook: doc.ownWorkbook, sampleId: doc.sampleId,
    },
    id: doc.id,
    name: doc.name,
    path: doc.path,
    extension: doc.extension,
    format: doc.format,
    isDirty: doc.isDirty,
    isSample: doc.isSample,
    lastModified: doc.lastModified,
  };

  if (doc.isSample && !doc.isDirty) {
    return payload;
  }

  if (doc.textContent !== undefined) {
    payload.textContent = doc.textContent;
  }

  if (doc.binaryContent !== undefined && (doc.isDirty || !doc.path)) {
    payload.binaryBase64 = encodeBytesToBase64(doc.binaryContent);
  }

  return payload;
}

export interface HydrateTransferDeps {
  readFileByPath: (filePath: string) => Promise<PaperlightDocument>;
  loadSampleById: (sampleId: string) => Promise<PaperlightDocument | null>;
}

/**
 * Reconstruct a PaperlightDocument received from another window.
 */
export async function hydrateTransferredDocument(
  payload: TransferDocPayload,
  deps: HydrateTransferDeps
): Promise<PaperlightDocument> {
  if (payload.isSample && !payload.isDirty) {
    const sampleDoc = await deps.loadSampleById(payload.editorState?.sampleId ?? payload.id);
    if (sampleDoc) {
      return { ...sampleDoc, id: payload.id };
    }
  }

  // serde encodes absent Option fields as null. Never decode a missing
  // binary as base64 ("null") and overwrite a text file with those bytes.
  if (payload.binaryBase64 != null) {
    return {
      ...payload.editorState,
      id: payload.id,
      name: payload.name,
      path: payload.path ?? undefined,
      extension: payload.extension,
      format: payload.format,
      textContent: payload.textContent ?? undefined,
      binaryContent: decodeBase64ToUint8Array(payload.binaryBase64),
      isDirty: payload.isDirty,
      isSample: payload.isSample,
      lastModified: payload.lastModified,
    };
  }

  if (payload.textContent != null || payload.editorState?.sheets) {
    return {
      ...payload.editorState,
      id: payload.id,
      name: payload.name,
      path: payload.path ?? undefined,
      extension: payload.extension,
      format: payload.format,
      textContent: payload.textContent ?? undefined,
      isDirty: payload.isDirty,
      isSample: payload.isSample,
      lastModified: payload.lastModified,
    };
  }

  if (payload.path) {
    const diskDoc = await deps.readFileByPath(payload.path);
    return {
      ...diskDoc,
      ownWorkbook: payload.editorState?.ownWorkbook,
      id: payload.id,
      name: payload.name,
      extension: payload.extension,
      format: payload.format,
      isDirty: payload.isDirty,
      lastModified: payload.lastModified,
    };
  }

  return {
    id: payload.id,
    name: payload.name,
    path: payload.path,
    extension: payload.extension,
    format: payload.format,
    textContent: '',
    isDirty: payload.isDirty,
    isSample: payload.isSample,
    lastModified: payload.lastModified,
  };
}

/**
 * Reorder a tab from `fromIndex` into insertion slot `toSlot` (0..docs.length).
 */
export function reorderTabs<T>(items: T[], fromIndex: number, toSlot: number): T[] {
  if (fromIndex < 0 || fromIndex >= items.length) return items;
  const clampedSlot = Math.max(0, Math.min(toSlot, items.length));
  const targetIndex = clampedSlot > fromIndex ? clampedSlot - 1 : clampedSlot;
  if (targetIndex === fromIndex) return items;

  const next = [...items];
  const [moved] = next.splice(fromIndex, 1);
  next.splice(targetIndex, 0, moved);
  return next;
}

/**
 * Insert a transferred document into a window's tab list at an optional slot,
 * deduplicating cleanly if the same document ID is already present.
 */
export function insertOrMergeDocAt(
  docs: PaperlightDocument[],
  incoming: PaperlightDocument,
  insertIndex?: number | null
): PaperlightDocument[] {
  const existingIdx = docs.findIndex((d) => d.id === incoming.id);
  if (existingIdx >= 0) {
    const next = [...docs];
    const current = next[existingIdx];
    const merged = incoming.isDirty || !current.isDirty ? incoming : current;
    next[existingIdx] = merged;
    if (insertIndex !== undefined && insertIndex !== null) {
      return reorderTabs(next, existingIdx, insertIndex);
    }
    return next;
  }

  const next = [...docs];
  if (insertIndex === undefined || insertIndex === null) {
    next.push(incoming);
    return next;
  }
  const slot = Math.max(0, Math.min(insertIndex, next.length));
  next.splice(slot, 0, incoming);
  return next;
}

/**
 * Compute the tab insertion slot (0..rects.length) for a pointer position.
 * Works for both single-row horizontal tab strips and multi-row wrapped tab bars.
 */
export function computeTabInsertSlot(
  pointerX: number,
  pointerY: number,
  rects: RectLike[]
): number {
  if (rects.length === 0) return 0;

  // Group tabs by visual row (within 10px vertical tolerance of row center).
  const rows: Array<{ centerY: number; indices: number[] }> = [];
  for (let i = 0; i < rects.length; i += 1) {
    const r = rects[i];
    const cy = (r.top + r.bottom) / 2;
    const row = rows.find((entry) => Math.abs(entry.centerY - cy) <= 10);
    if (row) {
      row.indices.push(i);
    } else {
      rows.push({ centerY: cy, indices: [i] });
    }
  }

  // Pick the row closest to pointerY.
  let bestRow = rows[0];
  let bestDist = Math.abs(pointerY - bestRow.centerY);
  for (let i = 1; i < rows.length; i += 1) {
    const dist = Math.abs(pointerY - rows[i].centerY);
    if (dist < bestDist) {
      bestDist = dist;
      bestRow = rows[i];
    }
  }

  for (const idx of bestRow.indices) {
    const r = rects[idx];
    const midX = (r.left + r.right) / 2;
    if (pointerX < midX) {
      return idx;
    }
  }
  return bestRow.indices[bestRow.indices.length - 1] + 1;
}

/**
 * Determine whether the dragged pointer has left the tab bar far enough to
 * detach the tab into a standalone window (even when the window is maximized).
 */
export function shouldDetachTab(
  pointerX: number,
  pointerY: number,
  tabBarRect: RectLike,
  viewport: { width: number; height: number }
): boolean {
  const OUTSIDE_MARGIN = 8;
  if (
    pointerX < -OUTSIDE_MARGIN ||
    pointerX > viewport.width + OUTSIDE_MARGIN ||
    pointerY < -OUTSIDE_MARGIN ||
    pointerY > viewport.height + OUTSIDE_MARGIN
  ) {
    return true;
  }

  const DETACH_BELOW_THRESHOLD = 52;
  const DETACH_ABOVE_THRESHOLD = 36;
  return (
    pointerY > tabBarRect.bottom + DETACH_BELOW_THRESHOLD ||
    pointerY < tabBarRect.top - DETACH_ABOVE_THRESHOLD
  );
}
