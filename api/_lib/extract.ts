import { strFromU8, unzipSync } from 'fflate';
import { extractText, getDocumentProxy } from 'unpdf';

export const MAX_FILE_BYTES = 10 * 1024 * 1024;
export const ALLOWED_EXTENSIONS = ['pdf', 'docx', 'txt', 'md'] as const;
export type Extension = (typeof ALLOWED_EXTENSIONS)[number];

const MAX_PDF_PAGES = 300;
const MAX_EXTRACTED_CHARACTERS = 2_000_000;
const MAX_DOCX_XML_BYTES = 20_000_000;
const CHUNK_TARGET = 1800;
const PDF_TIMEOUT_MS = 45_000;

export type ChunkRow = {
  chunk_index: number;
  content: string;
  heading: string;
  page_start: number | null;
  page_end: number | null;
  token_count: number;
};

export type Extraction = {
  pageCount: number | null;
  chunks: ChunkRow[];
  extractor: string;
};

export function extensionOf(filename: string): string {
  const match = /\.([^./\\]+)$/.exec(filename);
  return match ? match[1].toLowerCase() : '';
}

export function isAllowedExtension(value: string): value is Extension {
  return (ALLOWED_EXTENSIONS as readonly string[]).includes(value);
}

function decodeXmlEntities(value: string) {
  return value
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#([0-9]+);/g, (_, dec) => String.fromCodePoint(Number.parseInt(dec, 10)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

export function normalizeText(value: string) {
  return value
    .replace(/\u0000/g, '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

export function splitText(value: string): string[] {
  const text = normalizeText(value);
  if (!text) return [];

  const blocks = text
    .split(/\n{2,}/)
    .map((block) => block.trim())
    .filter(Boolean);

  const chunks: string[] = [];
  let current = '';

  const flush = () => {
    if (current.trim()) chunks.push(current.trim());
    current = '';
  };

  for (const block of blocks) {
    if (block.length > CHUNK_TARGET * 2) {
      flush();
      const sentences = block
        .split(/(?<=[.!?…])\s+(?=[A-ZÀ-ÖØ-Þ0-9])/u)
        .map((sentence) => sentence.trim())
        .filter(Boolean);

      let buffer = '';
      for (const sentence of sentences.length ? sentences : [block]) {
        if (buffer && `${buffer} ${sentence}`.length > CHUNK_TARGET) {
          chunks.push(buffer.trim());
          buffer = sentence;
        } else {
          buffer = buffer ? `${buffer} ${sentence}` : sentence;
        }
      }
      if (buffer) chunks.push(buffer.trim());
      continue;
    }

    if (current && `${current}\n\n${block}`.length > CHUNK_TARGET) {
      flush();
      current = block;
    } else {
      current = current ? `${current}\n\n${block}` : block;
    }
  }

  flush();
  return chunks.filter(Boolean);
}

function headingOf(content: string) {
  return content.split('\n')[0].replace(/^#+\s*/, '').slice(0, 160);
}

function makeRow(index: number, content: string, page: number | null): ChunkRow {
  return {
    chunk_index: index,
    content,
    heading: headingOf(content),
    page_start: page,
    page_end: page,
    token_count: Math.ceil(content.length / 4),
  };
}

async function withTimeout<T>(promise: Promise<T>, ms: number, label: string): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((_, reject) => {
        timer = setTimeout(() => reject(new Error(`${label} : délai de ${ms} ms dépassé.`)), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function extractPdf(bytes: Uint8Array) {
  const pdf = await withTimeout(getDocumentProxy(bytes), 15_000, 'Ouverture du PDF');
  if (pdf.numPages > MAX_PDF_PAGES) {
    throw new Error(`Le PDF compte ${pdf.numPages} pages ; la limite est ${MAX_PDF_PAGES}.`);
  }

  const extracted = await withTimeout(
    extractText(pdf, { mergePages: false }),
    PDF_TIMEOUT_MS,
    'Extraction du texte PDF',
  );
  const raw = Array.isArray(extracted.text) ? extracted.text : [extracted.text];
  const pages = raw.map((page) => normalizeText(page || ''));
  const total = pages.reduce((sum, page) => sum + page.length, 0);
  if (total > MAX_EXTRACTED_CHARACTERS) {
    throw new Error(`Le texte extrait du PDF est trop volumineux (${total} caractères).`);
  }
  return { pageCount: extracted.totalPages || pdf.numPages, pages };
}

export function extractDocx(bytes: Uint8Array) {
  const files = unzipSync(bytes, {
    filter: (file) => file.name === 'word/document.xml' && file.originalSize <= MAX_DOCX_XML_BYTES,
  });
  const documentXml = files['word/document.xml'];
  if (!documentXml) {
    throw new Error('Le fichier DOCX est illisible (word/document.xml absent ou trop volumineux).');
  }

  const xml = strFromU8(documentXml)
    .replace(/<w:tab\b[^>]*\/>/gi, '\t')
    .replace(/<w:br\b[^>]*\/>/gi, '\n')
    .replace(/<\/w:tc>/gi, '\t')
    .replace(/<\/w:tr>/gi, '\n')
    .replace(/<\/w:p>/gi, '\n\n')
    .replace(/<w:t\b[^>]*>/gi, '')
    .replace(/<\/w:t>/gi, '')
    .replace(/<[^>]+>/g, '');

  const text = normalizeText(decodeXmlEntities(xml));
  if (text.length > MAX_EXTRACTED_CHARACTERS) {
    throw new Error(`Le texte extrait du DOCX est trop volumineux (${text.length} caractères).`);
  }
  return text;
}

export async function extractDocument(
  extension: Extension,
  bytes: Uint8Array,
): Promise<Extraction> {
  if (bytes.byteLength > MAX_FILE_BYTES) throw new Error('Le fichier dépasse 10 Mo.');

  const rows: ChunkRow[] = [];

  if (extension === 'pdf') {
    const pdf = await extractPdf(bytes);
    pdf.pages.forEach((page, pageIndex) => {
      for (const content of splitText(page)) {
        rows.push(makeRow(rows.length, content, pageIndex + 1));
      }
    });
    if (!rows.length) {
      throw new Error('Aucun texte extractible : PDF scanné ? (l’OCR n’est pas pris en charge).');
    }
    return { pageCount: pdf.pageCount, chunks: rows, extractor: 'unpdf' };
  }

  const text = extension === 'docx' ? extractDocx(bytes) : new TextDecoder('utf-8').decode(bytes);
  for (const content of splitText(text)) {
    rows.push(makeRow(rows.length, content, null));
  }
  if (!rows.length) throw new Error('Aucun texte extractible dans ce fichier.');
  return {
    pageCount: null,
    chunks: rows,
    extractor: extension === 'docx' ? 'docx-xml' : 'text',
  };
}
