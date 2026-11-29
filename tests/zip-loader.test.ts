import { describe, expect, it } from 'vitest';
import { createZipAssetUrlResolver, extractZipBuffer } from '../src/reader/zip-loader';

async function deflateRawWeb(data: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate-raw');
  const writer = cs.writable.getWriter();
  void writer.write(data as unknown as BufferSource);
  void writer.close();
  const reader = cs.readable.getReader();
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
  let off = 0;
  for (const c of chunks) {
    out.set(c, off);
    off += c.byteLength;
  }
  return out;
}

/** Construye un archivo .zip estándar (con entradas method=0 y method=8) para pruebas. */
async function buildTestZip(
  files: Array<{ path: string; data: Uint8Array; deflate?: boolean }>,
): Promise<ArrayBuffer> {
  const encoder = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const f of files) {
    const nameBytes = encoder.encode(f.path);
    const method = f.deflate ? 8 : 0;
    const payload = f.deflate ? await deflateRawWeb(f.data) : f.data;

    const local = new Uint8Array(30 + nameBytes.length + payload.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(8, method, true);
    lv.setUint32(18, payload.length, true);
    lv.setUint32(22, f.data.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(payload, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(10, method, true);
    cv.setUint32(20, payload.length, true);
    cv.setUint32(24, f.data.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((acc, c) => acc + c.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  const total = offset + centralSize + eocd.length;
  const out = new Uint8Array(total);
  let pos = 0;
  for (const p of [...localParts, ...centralParts, eocd]) {
    out.set(p, pos);
    pos += p.length;
  }
  return out.buffer;
}

describe('zip-loader (paquetes OCR con Markdown e imágenes)', () => {
  it('extrae archivos .md comprimidos (deflate) e imágenes, priorizando clean.md e ignorando basura __MACOSX', async () => {
    const enc = new TextEncoder();
    const fakePng = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
    const zipBuf = await buildTestZip([
      {
        path: 'libro/raw.md',
        data: enc.encode('# Raw OCR\n\nTexto sin limpiar ![fig](images/_page_0_fig.png)'),
        deflate: true,
      },
      {
        path: 'libro/clean.md',
        data: enc.encode('# Capítulo Limpio\n\nOración lista para leer. ![fig](./images/_page_0_fig.png)'),
        deflate: true,
      },
      {
        path: 'libro/images/_page_0_fig.png',
        data: fakePng,
        deflate: false,
      },
      {
        path: '__MACOSX/libro/._clean.md',
        data: enc.encode('basura'),
        deflate: false,
      },
      {
        path: 'libro/meta.json',
        data: enc.encode(JSON.stringify({ page_count: 12 })),
        deflate: true,
      },
    ]);

    const parsed = await extractZipBuffer(zipBuf);
    expect(parsed.entries.map((e) => e.path)).toEqual(['libro/clean.md', 'libro/raw.md']);
    expect(parsed.defaultEntryPath).toBe('libro/clean.md');
    expect(parsed.assets).toHaveLength(1);
    expect(parsed.assets[0]?.path).toBe('libro/images/_page_0_fig.png');
    expect(parsed.meta).toEqual({ page_count: 12 });

    if (typeof URL.createObjectURL !== 'function') {
      let seq = 0;
      URL.createObjectURL = () => `blob:jsdom-${++seq}`;
      URL.revokeObjectURL = () => {};
    }

    const resolver = createZipAssetUrlResolver(parsed.assets);
    try {
      const rel1 = resolver.resolve('./images/_page_0_fig.png', 'libro/clean.md');
      const rel2 = resolver.resolve('images/_page_0_fig.png', 'libro/clean.md');
      const bare = resolver.resolve('_page_0_fig.png', 'libro/clean.md');
      expect(rel1).toMatch(/^blob:/);
      expect(rel2).toBe(rel1);
      expect(bare).toBe(rel1);
    } finally {
      resolver.revokeAll();
    }
  });
});
