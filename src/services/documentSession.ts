import type { PaperlightDocument as Doc } from '../types/document';
import { detectDocumentFormat, getFileExtension } from '../utils/formatDetector.ts';
import { pathKey } from './fileService.ts';

type Entry = Pick<Doc, 'id'> & Partial<Pick<Doc, 'path' | 'name' | 'textContent' | 'isDirty'>> & {
  kind: 'path' | 'sample' | 'memory';
  sampleId?: string;
};

interface Session {
  docs: Entry[];
  activeDocId: string | null;
  folderPath?: string | null;
}

const key = 'pl_session_v1';
const storeName = 'drafts';

function openDatabase(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('paperlight-workspace', 1);
    request.onupgradeneeded = () => request.result.createObjectStore(storeName, { keyPath: 'id' });
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function loadRecords(db: IDBDatabase): Promise<Doc[]> {
  return new Promise((resolve, reject) => {
    const request = db.transaction(storeName).objectStore(storeName).getAll();
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function placeholder(entry: Entry): Doc | undefined {
  if (!entry.name && !entry.path) return;
  const name = entry.name || entry.path!.split(/[\\/]/).pop()!;
  return {
    id: entry.id, path: entry.path, name, extension: getFileExtension(name),
    format: detectDocumentFormat(name), isDirty: !!entry.isDirty,
    textContent: entry.textContent, pendingRead: !!entry.path, lastModified: Date.now(),
  };
}

export function restoreDocuments(
  entries: Entry[],
  drafts: Doc[],
  getSample: (id: string) => Doc | undefined,
  desktop: boolean
) {
  const docs: Doc[] = [];
  const records = new Map(drafts.map((d) => [d.id, d]));
  const append = (record?: Doc) => {
    if (!record || docs.some((d) => d.id === record.id)) return;
    const doc = record.path && record.isDirty ? { ...record, recovered: true } : record;
    const idx = docs.findIndex((d) => doc.path && d.path && pathKey(doc.path) === pathKey(d.path));
    if (idx < 0) docs.push(doc);
    else if (doc.isDirty && !docs[idx].isDirty) docs[idx] = doc;
    else if (doc.isDirty) docs.push({ ...doc, path: undefined, name: '恢复副本-' + doc.name });
  };
  for (const entry of entries) {
    const draft = records.get(entry.id);
    if (draft) append(draft);
    else if (entry.kind === 'path' && desktop && entry.path) append(placeholder(entry));
    else if (entry.kind === 'sample' && entry.sampleId) {
      const sample = getSample(entry.sampleId);
      if (sample) append({ ...sample, id: entry.id });
    }
    // Before this version small memory-only documents lived inline in localStorage.
    else if (entry.kind === 'memory' && entry.textContent !== undefined) append(placeholder(entry));
  }
  for (const doc of drafts) if (doc.isDirty) append(doc);
  return docs;
}

export function createDocumentSession() {
  let database: Promise<IDBDatabase> | undefined;
  const connect = () => database ??= openDatabase().catch((err) => {
    database = undefined;
    throw err;
  });
  let previous = new Map<string, Doc>();
  let queue = Promise.resolve();
  let lastIndex: string | null = null;

  async function load(restore: boolean, onFailure: () => void) {
    let session: Session = { docs: [], activeDocId: null };
    try {
      const raw = restore && localStorage.getItem(key);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed?.docs)) session = parsed;
      }
    } catch { onFailure(); }
    let records: Doc[] = [];
    try {
      records = await loadRecords(await connect());
      previous = new Map(records.map((doc) => [doc.id, doc]));
    } catch { onFailure(); }
    return { session, records: records.filter((d) => d.isDirty || restore) };
  }

  function save(docs: Doc[], activeDocId: string | null, folderPath: string | null, restore: boolean, primary = true) {
    const write = async () => {
      const entries: Entry[] = [];
      const next = new Map<string, Doc>();
      for (const d of docs) {
        if (d.path) entries.push({ kind: 'path', id: d.id, name: d.name, path: d.path });
        else if (d.isSample) entries.push({ kind: 'sample', id: d.id, sampleId: d.sampleId ?? d.id });
        else entries.push({ kind: 'memory', id: d.id, name: d.name });
        // Recovery is independent of reopening clean tabs. Never serialize binary data as JSON.
        if (d.isDirty || (restore && !d.path && !d.isSample &&
          (d.textContent !== undefined || d.format === 'spreadsheet' || d.id.startsWith('new:')))) {
          next.set(d.id, d);
        }
      }
      const changed = Array.from(next.values()).filter((d) => previous.get(d.id) !== d);
      const removed = Array.from(previous.keys()).filter((id) => !next.has(id));
      if (changed.length || removed.length) {
        const db = await connect();
        await new Promise<void>((resolve, reject) => {
          const tx = db.transaction(storeName, 'readwrite');
          tx.oncomplete = () => resolve();
          tx.onabort = () => reject(tx.error);
          const store = tx.objectStore(storeName);
          for (const d of changed) store.put(d);
          for (const id of removed) store.delete(id);
        });
        previous = next;
      }
      if (!primary) return;
      if (!restore) {
        localStorage.removeItem(key);
        lastIndex = null;
      } else {
        const json = JSON.stringify({ docs: entries, activeDocId, folderPath });
        if (json !== lastIndex) localStorage.setItem(key, json);
        lastIndex = json;
      }
    };
    const result = queue.then(write);
    queue = result.catch(() => {});
    return result;
  }
  // Both windows share IndexedDB. Transfer ownership in order with all queued
  // writes, so the sender's next checkpoint cannot erase the receiver's draft.
  function handOff(id: string, received?: Doc) {
    queue = queue.then(() => {
      if (received) previous.set(id, received);
      else previous.delete(id);
    });
  }
  return { load, save, handOff };
}
