// Empaqueta src/ en www/app.js y copia MathJax a www/vendor.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

await build({
  entryPoints: ['src/main.js'],
  bundle: true,
  minify: true,
  format: 'iife',
  target: ['chrome90'],
  outfile: 'www/app.js',
  external: ['html2canvas', 'dompurify', 'canvg'],
  logLevel: 'info',
});
mkdirSync('www/vendor/mathjax', { recursive: true });
cpSync('node_modules/mathjax/es5/tex-svg-full.js', 'www/vendor/mathjax/tex-svg-full.js');
