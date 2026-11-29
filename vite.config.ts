import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

const rootDir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  base: './',
  publicDir: 'public',
  esbuild: {
    tsconfigRaw: {
      compilerOptions: {
        target: 'ES2022',
        useDefineForClassFields: true,
      },
    },
  },
  resolve: {
    alias: [
      {
        find: 'wxt/browser',
        replacement: path.resolve(rootDir, 'src/bridge/shim-browser.ts'),
      },
      {
        find: '~/services/translation/http',
        replacement: path.resolve(rootDir, 'src/bridge/http-cors.ts'),
      },
      {
        find: /^~\/(.*)$/,
        replacement: path.resolve(rootDir, 'vendor/1409/src/$1'),
      },
    ],
  },
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    target: 'es2022',
    rollupOptions: {
      input: {
        main: path.resolve(rootDir, 'index.html'),
        popup: path.resolve(rootDir, 'popup.html'),
        vocabulary: path.resolve(rootDir, 'vocabulary.html'),
        options: path.resolve(rootDir, 'options.html'),
      },
    },
  },
  test: {
    environment: 'jsdom',
    include: ['tests/**/*.test.ts'],
  },
});
