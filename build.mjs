// Empaqueta la app (www/app.js), el editor de ecuaciones (www/vendor/mathkit.js) y copia recursos.
import { build } from 'esbuild';
import { cpSync, mkdirSync } from 'node:fs';

const common = { bundle: true, minify: true, format: 'iife', target: ['chrome100'], logLevel: 'info' };
await build({ ...common, entryPoints: ['src/main.js'], outfile: 'www/app.js', external: ['html2canvas', 'dompurify', 'canvg'] });
await build({ ...common, entryPoints: ['src/mathkit-entry.js'], outfile: 'www/vendor/mathkit.js' });

mkdirSync('www/vendor/mathjax', { recursive: true });
cpSync('node_modules/mathjax/es5/tex-svg-full.js', 'www/vendor/mathjax/tex-svg-full.js');
cpSync('node_modules/mathlive/fonts', 'www/vendor/fonts', { recursive: true });
mkdirSync('www/vendor/pdfjs', { recursive: true });
// extensión .js para que el servidor interno de Android las entregue como JavaScript
cpSync('node_modules/pdfjs-dist/build/pdf.min.mjs', 'www/vendor/pdfjs/pdf.min.js');
cpSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'www/vendor/pdfjs/pdf.worker.min.js');
