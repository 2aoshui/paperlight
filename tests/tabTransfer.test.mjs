import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  computeTabInsertSlot,
  hydrateTransferredDocument,
  insertOrMergeDocAt,
  reorderTabs,
  serializeDocumentForTransfer,
  shouldDetachTab,
} from '../src/utils/tabTransfer.ts';

test('serializeDocumentForTransfer optimizes clean disk binaries and preserves dirty/in-memory bytes', async () => {
  const bytes = Uint8Array.of(0x25, 0x50, 0x44, 0x46, 0x2d, 0x31, 0x2e, 0x37);

  // Clean disk-backed binary omits base64 payload and re-reads from disk on target window.
  const cleanPdf = {
    id: 'path:/docs/spec.pdf',
    name: 'spec.pdf',
    path: '/docs/spec.pdf',
    extension: 'pdf',
    format: 'pdf',
    binaryContent: bytes,
    isDirty: false,
    lastModified: 1000,
  };
  const cleanPayload = serializeDocumentForTransfer(cleanPdf);
  assert.equal(cleanPayload.binaryBase64, undefined);

  let readPathCalled = null;
  const hydratedClean = await hydrateTransferredDocument(cleanPayload, {
    readFileByPath: async (p) => {
      readPathCalled = p;
      return { ...cleanPdf, binaryContent: bytes };
    },
    loadSampleById: async () => null,
  });
  assert.equal(readPathCalled, '/docs/spec.pdf');
  assert.deepEqual(hydratedClean.binaryContent, bytes);

  // Dirty binary (e.g. edited spreadsheet) ships bytes directly without losing edits.
  const dirtyXlsx = {
    id: 'path:/docs/budget.xlsx',
    name: 'budget.xlsx',
    path: '/docs/budget.xlsx',
    extension: 'xlsx',
    format: 'spreadsheet',
    binaryContent: bytes,
    isDirty: true,
    lastModified: 2000,
  };
  const dirtyPayload = serializeDocumentForTransfer(dirtyXlsx);
  assert.ok(typeof dirtyPayload.binaryBase64 === 'string' && dirtyPayload.binaryBase64.length > 0);

  const hydratedDirty = await hydrateTransferredDocument(dirtyPayload, {
    readFileByPath: async () => {
      throw new Error('should not read disk for dirty binary transfer');
    },
    loadSampleById: async () => null,
  });
  assert.equal(hydratedDirty.isDirty, true);
  assert.deepEqual(hydratedDirty.binaryContent, bytes);

  // Dirty text document preserves unsaved text content.
  const dirtyMd = {
    id: 'mem:draft.md',
    name: 'draft.md',
    extension: 'md',
    format: 'markdown',
    textContent: '# 未保存草稿',
    isDirty: true,
    lastModified: 3000,
  };
  const mdPayload = serializeDocumentForTransfer(dirtyMd);
  const hydratedMd = await hydrateTransferredDocument(mdPayload, {
    readFileByPath: async () => {
      throw new Error('should not read disk');
    },
    loadSampleById: async () => null,
  });
  assert.equal(hydratedMd.textContent, '# 未保存草稿');
  assert.equal(hydratedMd.isDirty, true);
});

test('native transfer nulls never turn text into binary data or prevent lazy disk reads', async () => {
  const doc = { id: 'id1', name: 'draft.md', path: 'D:/draft.md', textContent: 'notes', format: 'markdown',
    extension: 'md', revision: 4, diskVersion: 'time:5:', isDirty: true, lastModified: 100 };
  const deps = { readFileByPath: async () => ({ binaryContent: Uint8Array.of(1, 2, 3) }) };
  const payload = { ...serializeDocumentForTransfer(doc), binaryBase64: null };
  const md = await hydrateTransferredDocument(payload, deps);
  assert.equal(md.binaryContent, undefined);
  assert.equal(md.textContent, 'notes');
  assert.equal(md.diskVersion, doc.diskVersion);
  assert.equal(md.revision, 4);
  const pdf = await hydrateTransferredDocument({ ...payload, textContent: null, isDirty: false, format: 'pdf' }, deps);
  assert.deepEqual(pdf.binaryContent, Uint8Array.of(1, 2, 3));
  const sheets = [{ name: 'Sheet1', cells: { A1: { raw: 'edit' } } }];
  const workbook = await hydrateTransferredDocument({ ...payload, textContent: null, format: 'spreadsheet',
    editorState: { sheets } }, deps);
  assert.deepEqual(workbook.sheets, sheets);
});

test('reorderTabs moves tabs accurately across slots without mutating input', () => {
  const original = ['A', 'B', 'C', 'D'];
  assert.deepEqual(reorderTabs(original, 0, 2), ['B', 'A', 'C', 'D']);
  assert.deepEqual(reorderTabs(original, 0, 4), ['B', 'C', 'D', 'A']);
  assert.deepEqual(reorderTabs(original, 3, 0), ['D', 'A', 'B', 'C']);
  assert.deepEqual(reorderTabs(original, 2, 1), ['A', 'C', 'B', 'D']);
  // Dropping on the same tab's own adjacent slots is a no-op
  assert.equal(reorderTabs(original, 1, 1), original);
  assert.equal(reorderTabs(original, 1, 2), original);
  assert.deepEqual(original, ['A', 'B', 'C', 'D']);
});

test('insertOrMergeDocAt inserts at requested slot and deduplicates existing document IDs', () => {
  const makeDoc = (id, isDirty = false, text = '') => ({
    id,
    name: id,
    extension: 'md',
    format: 'markdown',
    textContent: text,
    isDirty,
    lastModified: 1,
  });

  const existing = [makeDoc('1'), makeDoc('2'), makeDoc('3'), makeDoc('4')];
  const doc5 = makeDoc('5');

  // Re-attaching a 5th tab at end restores 5 documents
  const appended = insertOrMergeDocAt(existing, doc5, null);
  assert.deepEqual(appended.map((d) => d.id), ['1', '2', '3', '4', '5']);

  // Inserting at slot 1 places it between doc 1 and doc 2
  const inserted = insertOrMergeDocAt(existing, doc5, 1);
  assert.deepEqual(inserted.map((d) => d.id), ['1', '5', '2', '3', '4']);

  // Merging an already-open document deduplicates and preserves dirty incoming edits
  const updatedDoc2 = makeDoc('2', true, 'edited');
  const merged = insertOrMergeDocAt(existing, updatedDoc2, 0);
  assert.deepEqual(merged.map((d) => d.id), ['2', '1', '3', '4']);
  assert.equal(merged[0].textContent, 'edited');
});

test('computeTabInsertSlot supports both single-row and multi-row tab layouts', () => {
  const singleRow = [
    { left: 0, right: 100, top: 8, bottom: 37 },
    { left: 104, right: 204, top: 8, bottom: 37 },
    { left: 208, right: 308, top: 8, bottom: 37 },
  ];
  assert.equal(computeTabInsertSlot(20, 20, singleRow), 0);
  assert.equal(computeTabInsertSlot(80, 20, singleRow), 1);
  assert.equal(computeTabInsertSlot(190, 20, singleRow), 2);
  assert.equal(computeTabInsertSlot(350, 20, singleRow), 3);

  const multiRow = [
    { left: 0, right: 100, top: 48, bottom: 77 },
    { left: 104, right: 204, top: 48, bottom: 77 },
    { left: 0, right: 100, top: 82, bottom: 111 },
    { left: 104, right: 204, top: 82, bottom: 111 },
  ];
  assert.equal(computeTabInsertSlot(20, 95, multiRow), 2);
  assert.equal(computeTabInsertSlot(80, 95, multiRow), 3);
  assert.equal(computeTabInsertSlot(220, 95, multiRow), 4);
});

test('shouldDetachTab triggers when dragged far below tab bar or outside window viewport', () => {
  const tabBar = { left: 120, right: 1000, top: 6, bottom: 40 };
  const viewport = { width: 1280, height: 840 };

  assert.equal(shouldDetachTab(300, 24, tabBar, viewport), false);
  assert.equal(shouldDetachTab(300, 75, tabBar, viewport), false);
  // Dragging downward into editor area (important for maximized windows)
  assert.equal(shouldDetachTab(300, 110, tabBar, viewport), true);
  // Dragging outside window edge
  assert.equal(shouldDetachTab(-20, 24, tabBar, viewport), true);
  assert.equal(shouldDetachTab(1300, 24, tabBar, viewport), true);
});

test('Tauri capabilities cover detached windows and Cargo enables single-instance', () => {
  const caps = JSON.parse(
    readFileSync(new URL('../src-tauri/capabilities/default.json', import.meta.url), 'utf8')
  );
  assert.ok(caps.windows.includes('main'));
  assert.ok(caps.windows.includes('win-*'));

  const cargoToml = readFileSync(new URL('../src-tauri/Cargo.toml', import.meta.url), 'utf8');
  assert.ok(cargoToml.includes('tauri-plugin-single-instance'));
});
