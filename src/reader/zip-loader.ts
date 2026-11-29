/**
 * zip-loader.ts — Extractor ZIP 100% en navegador (DataView + DecompressionStream)
 * pensado especialmente para paquetes OCR (Datalab, Mistral OCR, Marker, MinerU)
 * con archivos `.md` / `.html` / `.txt` y carpetas de imágenes (`images/...`).
 */

export interface ZipTextEntry {
  path: string;
  name: string;
  ext: 'md' | 'txt' | 'html';
  content: string;
}

export interface ZipAssetBlob {
  path: string;
  mime: string;
  blob: Blob;
}

export interface ParsedZipPackage {
  entries: ZipTextEntry[];
  defaultEntryPath: string;
  assets: ZipAssetBlob[];
  meta?: Record<string, unknown>;
}

const MIME_BY_EXT: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  svg: 'image/svg+xml',
  avif: 'image/avif',
  bmp: 'image/bmp',
};

const TEXT_EXT_MAP: Record<string, 'md' | 'txt' | 'html'> = {
  md: 'md',
  markdown: 'md',
  mdx: 'md',
  txt: 'txt',
  html: 'html',
  htm: 'html',
};

function normalizeZipPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .split('/')
    .filter((seg) => seg && seg !== '.' && seg !== '..')
    .join('/');
}

function isIgnoredEntry(path: string): boolean {
  if (!path) return true;
  const parts = path.split('/');
  if (parts.includes('__MACOSX')) return true;
  const base = parts[parts.length - 1] ?? '';
  if (base.startsWith('._') || base === '.DS_Store' || base === 'Thumbs.db') return true;
  return false;
}

function extOf(path: string): string {
  const base = path.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot >= 0 ? base.slice(dot + 1).toLowerCase() : '';
}

async function inflateRaw(compressed: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Tu navegador no soporta DecompressionStream para descomprimir archivos ZIP.');
  }
  const ds = new DecompressionStream('deflate-raw');
  const writer = ds.writable.getWriter();
  void writer.write(compressed as unknown as BufferSource);
  void writer.close();

  const reader = ds.readable.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (value) {
      chunks.push(value);
      total += value.byteLength;
    }
  }
  const out = new Uint8Array(total);
  let offset = 0;
  for (const c of chunks) {
    out.set(c, offset);
    offset += c.byteLength;
  }
  return out;
}

function findEndOfCentralDirectory(bytes: Uint8Array, view: DataView): number {
  const minOffset = Math.max(0, bytes.byteLength - 65557);
  for (let i = bytes.byteLength - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === 0x06054b50) {
      return i;
    }
  }
  return -1;
}

export async function extractZipBuffer(buffer: ArrayBuffer): Promise<ParsedZipPackage> {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(buffer);

  const eocdOffset = findEndOfCentralDirectory(bytes, view);
  if (eocdOffset < 0) {
    throw new Error('El archivo no es un paquete .zip válido (EOCD no encontrado).');
  }

  const totalEntries = view.getUint16(eocdOffset + 10, true);
  const centralDirSize = view.getUint32(eocdOffset + 12, true);
  const centralDirOffset = view.getUint32(eocdOffset + 16, true);

  if (centralDirOffset + centralDirSize > bytes.byteLength) {
    throw new Error('Directorio central del archivo .zip truncado o corrupto.');
  }

  const utf8Decoder = new TextDecoder('utf-8');
  const entries: ZipTextEntry[] = [];
  const assets: ZipAssetBlob[] = [];
  let meta: Record<string, unknown> | undefined;

  let ptr = centralDirOffset;
  for (let i = 0; i < totalEntries && ptr + 46 <= bytes.byteLength; i++) {
    const sig = view.getUint32(ptr, true);
    if (sig !== 0x02014b50) break;

    const method = view.getUint16(ptr + 10, true);
    const compressedSize = view.getUint32(ptr + 20, true);
    const nameLen = view.getUint16(ptr + 28, true);
    const extraLen = view.getUint16(ptr + 30, true);
    const commentLen = view.getUint16(ptr + 32, true);
    const localHeaderOffset = view.getUint32(ptr + 42, true);

    const rawNameBytes = bytes.subarray(ptr + 46, ptr + 46 + nameLen);
    const rawName = utf8Decoder.decode(rawNameBytes);
    ptr += 46 + nameLen + extraLen + commentLen;

    if (rawName.endsWith('/')) continue; // directorio
    const cleanPath = normalizeZipPath(rawName);
    if (isIgnoredEntry(cleanPath)) continue;

    if (localHeaderOffset + 30 > bytes.byteLength) continue;
    const localSig = view.getUint32(localHeaderOffset, true);
    if (localSig !== 0x04034b50) continue;

    const localNameLen = view.getUint16(localHeaderOffset + 26, true);
    const localExtraLen = view.getUint16(localHeaderOffset + 28, true);
    const dataStart = localHeaderOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.byteLength) continue;

    const slice = bytes.subarray(dataStart, dataEnd);
    let contentBytes: Uint8Array;
    if (method === 0) {
      contentBytes = slice;
    } else if (method === 8) {
      contentBytes = await inflateRaw(slice);
    } else {
      continue; // método de compresión exótico ignorado
    }

    const ext = extOf(cleanPath);
    const baseName = cleanPath.split('/').pop() ?? cleanPath;

    if (baseName.toLowerCase() === 'meta.json') {
      try {
        meta = JSON.parse(utf8Decoder.decode(contentBytes)) as Record<string, unknown>;
      } catch {
        // opcional
      }
      continue;
    }

    const textKind = TEXT_EXT_MAP[ext];
    if (textKind) {
      const content = utf8Decoder.decode(contentBytes);
      if (content.trim()) {
        entries.push({
          path: cleanPath,
          name: baseName,
          ext: textKind,
          content,
        });
      }
      continue;
    }

    const mime = MIME_BY_EXT[ext];
    if (mime) {
      const copy = new Uint8Array(contentBytes.byteLength);
      copy.set(contentBytes);
      assets.push({
        path: cleanPath,
        mime,
        blob: new Blob([copy], { type: mime }),
      });
    }
  }

  if (entries.length === 0) {
    throw new Error('El .zip no contiene archivos legibles (.md, .txt o .html).');
  }

  // Orden inteligente: prioriza clean.md > otros .md > .html > .txt, y menor profundidad
  entries.sort((a, b) => {
    const score = (e: ZipTextEntry): number => {
      const lower = e.name.toLowerCase();
      if (lower === 'clean.md') return 100;
      if (lower === 'index.md' || lower === 'readme.md') return 90;
      if (lower === 'raw.md') return 80;
      if (e.ext === 'md') return 75;
      if (e.ext === 'html') return 60;
      return 40;
    };
    const diff = score(b) - score(a);
    if (diff !== 0) return diff;
    const depthDiff = a.path.split('/').length - b.path.split('/').length;
    if (depthDiff !== 0) return depthDiff;
    return a.path.localeCompare(b.path, 'es', { numeric: true });
  });

  return {
    entries,
    defaultEntryPath: entries[0]!.path,
    assets,
    meta,
  };
}

/**
 * Crea un mapa de Object URLs para las imágenes extraídas del ZIP y devuelve un
 * resolvedor tolerante a rutas relativas (`./images/x.png`, `../img/x.png`, o
 * solo nombre de archivo `_page_0_Picture_1.jpeg`).
 */
export function createZipAssetUrlResolver(assets: ZipAssetBlob[]): {
  resolve: (rawRef: string, currentDocPath?: string) => string | null;
  revokeAll: () => void;
} {
  const byExactPath = new Map<string, string>();
  const byLowerPath = new Map<string, string>();
  const byBaseName = new Map<string, string>();
  const createdUrls: string[] = [];

  for (const asset of assets) {
    const url = URL.createObjectURL(asset.blob);
    createdUrls.push(url);
    const norm = normalizeZipPath(asset.path);
    byExactPath.set(norm, url);
    byLowerPath.set(norm.toLowerCase(), url);
    const base = (norm.split('/').pop() ?? norm).toLowerCase();
    if (!byBaseName.has(base)) {
      byBaseName.set(base, url);
    }
  }

  const resolve = (rawRef: string, currentDocPath = ''): string | null => {
    const trimmed = rawRef.trim();
    if (!trimmed || /^(https?:|data:|blob:|mailto:|#)/i.test(trimmed)) return null;

    const withoutQuery = trimmed.split('#')[0]!.split('?')[0]!;
    let decoded = withoutQuery;
    try {
      decoded = decodeURIComponent(withoutQuery);
    } catch {
      // mantener tal cual
    }

    // Resolución relativa respecto al directorio del .md/.html actual dentro del ZIP
    const docDirParts = normalizeZipPath(currentDocPath).split('/');
    docDirParts.pop();

    const refParts = decoded.replace(/\\/g, '/').split('/');
    const resolvedParts = decoded.startsWith('/') ? [] : [...docDirParts];
    for (const seg of refParts) {
      if (!seg || seg === '.') continue;
      if (seg === '..') {
        resolvedParts.pop();
      } else {
        resolvedParts.push(seg);
      }
    }
    const candidate = resolvedParts.join('/');

    return (
      byExactPath.get(candidate) ??
      byLowerPath.get(candidate.toLowerCase()) ??
      byLowerPath.get(normalizeZipPath(decoded).toLowerCase()) ??
      byBaseName.get((candidate.split('/').pop() ?? '').toLowerCase()) ??
      null
    );
  };

  const revokeAll = (): void => {
    for (const u of createdUrls) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // ignore
      }
    }
  };

  return { resolve, revokeAll };
}
