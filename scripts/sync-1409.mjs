#!/usr/bin/env node
/**
 * sync-1409.mjs — Sincroniza la copia intacta en `vendor/1409/` desde el
 * repositorio original sin modificar ni un solo byte de la extensión original.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const defaultSource = '/home/angel/Documentos/05_EXTENSIONES/clic-translate/Refactorizacion/1409';
const sourceRepo = process.env.SOURCE_1409_DIR || defaultSource;
const vendorDir = path.join(rootDir, 'vendor', '1409');

if (!fs.existsSync(path.join(sourceRepo, '.git'))) {
  console.error(`No se encontró el repo git de 1409 en: ${sourceRepo}`);
  process.exit(1);
}

fs.rmSync(vendorDir, { recursive: true, force: true });
fs.mkdirSync(vendorDir, { recursive: true });

const archive = execFileSync(
  'git',
  ['-C', sourceRepo, 'archive', 'HEAD', 'src', 'public', 'CLAUDE.md', 'HISTORIAL.md'],
  { maxBuffer: 64 * 1024 * 1024 },
);

execFileSync('tar', ['-x', '-C', vendorDir], { input: archive });

for (const sub of ['icon', 'icons']) {
  const from = path.join(vendorDir, 'public', sub);
  const to = path.join(rootDir, 'public', sub);
  if (fs.existsSync(from)) {
    fs.rmSync(to, { recursive: true, force: true });
    fs.cpSync(from, to, { recursive: true });
  }
}

const head = execFileSync('git', ['-C', sourceRepo, 'rev-parse', '--short', 'HEAD'], {
  encoding: 'utf8',
}).trim();

console.log(`✓ vendor/1409 sincronizado intacto desde ${sourceRepo} @ ${head}`);
