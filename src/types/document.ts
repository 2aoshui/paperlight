export type DocumentFormat =
  | 'markdown'
  | 'docx'
  | 'pdf'
  | 'presentation'
  | 'spreadsheet'
  | 'json'
  | 'yaml'
  | 'html'
  | 'epub'
  | 'code'
  | 'text';

export type { ThemeId } from '../themes';
import type { SheetModel } from '../components/viewers/spreadsheet/types';

export type FontFamilyMode = 'sans' | 'serif' | 'mono';

export interface OutlineItem {
  id: string;
  level: number;
  text: string;
  /** Optional chapter index (for EPUB) or page number (for PDF) */
  targetIndex?: number;
}

export interface DocumentStats {
  label: string;
  words?: number;
  chars?: number;
  lines?: number;
  readingMinutes?: number;
  pages?: number;
  currentPage?: number;
  rows?: number;
  cols?: number;
}

export interface PaperlightDocument {
  id: string;
  name: string;
  path?: string;
  extension: string;
  format: DocumentFormat;
  /** Text content for text-based formats */
  textContent?: string;
  /** Preserve the input byte-order mark without exposing it to parsers. */
  utf8Bom?: boolean;
  textEncoding?: 'utf-8' | 'gbk';
  /** Original bytes for word-processing documents, PDF, presentations, spreadsheets and EPUB. */
  binaryContent?: Uint8Array;
  /** The committed or currently edited workbook, retained independently of the visible tab. */
  sheets?: SheetModel[];
  revision?: number;
  /** Recreate the editor when the user explicitly reloads a file. */
  generation?: number;
  diskVersion?: string;
  /** Preserve existing Windows / classic Mac line endings after editor normalization. */
  lineEnding?: '\r\n' | '\r';
  /** Never overwrite a disk file just because an unconfirmed draft was restored. */
  recovered?: boolean;
  /** Visual editing may have omitted markup that the editor cannot round-trip. */
  requiresManualSave?: boolean;
  /** Only workbooks produced in this session may be rewritten in place. */
  ownWorkbook?: boolean;
  pendingRead?: boolean;
  /** Whether the document has unsaved edits */
  isDirty: boolean;
  /** Whether this is a built-in sample document */
  isSample?: boolean;
  sampleId?: string;
  /** Last modified timestamp */
  lastModified: number;
  /** Optional browser FileSystemFileHandle for direct saving in supported browsers */
  fileHandle?: FileSystemFileHandle;
}

export interface WorkspaceFileEntry {
  name: string;
  path: string;
  isDir: boolean;
  extension?: string;
  children?: WorkspaceFileEntry[];
}

export interface SampleFileDescriptor {
  id: string;
  name: string;
  category: string;
  description: string;
  format: DocumentFormat;
  extension: string;
  url?: string;
  inlineText?: string;
  inlineBase64?: string;
  inlineBytes?: () => Uint8Array;
}
