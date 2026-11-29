// Paquete aparte (se carga solo cuando hace falta): editor visual MathLive + Compute Engine.
import { MathfieldElement } from 'mathlive';
import { compile, parse } from '@cortex-js/compute-engine';

MathfieldElement.fontsDirectory = new URL('vendor/fonts/', location.href).href;
MathfieldElement.soundsDirectory = null;

const fn = (name, label) => ({ latex: label || name, insert: `${name}\\left(#0\\right)`, class: 'small' });
const BS = { label: '[backspace]', width: 1.5 };

const LAYOUTS = [
  {
    label: '123', tooltip: 'Números y operaciones',
    rows: [
      ['x', 'y', '[7]', '[8]', '[9]', '[/]', { latex: '\\frac{#@}{#?}' }, { latex: '#@^{2}' }, { latex: '#@^{#?}' }, { latex: '\\sqrt{#0}' }],
      ['a', 'b', '[4]', '[5]', '[6]', '[*]', '[(]', '[)]', { latex: '\\left|#0\\right|', label: '|x|' }, { latex: '\\sqrt[#?]{#0}' }],
      ['\\pi', 'e', '[1]', '[2]', '[3]', '[-]', '<', '>', '\\le', '\\ge'],
      ['[left]', '[right]', '[0]', '[.]', '[=]', '[+]', '\\pm', { latex: '#@_{#?}' }, BS],
    ],
  },
  {
    label: 'f(x)', tooltip: 'Funciones',
    rows: [
      [fn('\\sin', '\\operatorname{sen}'), fn('\\cos'), fn('\\tan'), fn('\\csc'), fn('\\sec'), fn('\\cot'),
        fn('\\arcsin', '\\operatorname{sen}^{-1}'), fn('\\arccos', '\\cos^{-1}'), fn('\\arctan', '\\tan^{-1}'), '\\theta'],
      [fn('\\ln'), fn('\\log'), { latex: '\\log_{#?}\\left(#0\\right)', label: 'log<sub>b</sub>', class: 'small' }, { latex: 'e^{#0}' },
        { latex: '10^{#0}' }, { latex: '#@!' }, { latex: '\\lfloor #0 \\rfloor' }, 'f(x)', '\\infty', { latex: '#@^{\\circ}', label: '°' }],
      [{ latex: '\\lim_{#?\\to #?}', class: 'small' }, { latex: '\\sum_{#?}^{#?}', class: 'small' }, { latex: '\\int_{#?}^{#?}', class: 'small' },
        { latex: '\\frac{d}{dx}', class: 'small' }, { latex: "#@'" }, '\\Delta', { latex: '\\overline{#0}' }, { latex: '\\vec{#0}' }, '\\%', '\\cdot'],
      ['[left]', '[right]', 'x', 'y', 'n', '[(]', '[)]', '[=]', BS],
    ],
  },
  {
    label: '≠ ∈', tooltip: 'Símbolos',
    rows: [
      ['\\neq', '\\approx', '\\equiv', '\\times', '\\div', '\\angle', '\\triangle', '\\parallel', '\\perp', '\\cong'],
      ['\\in', '\\notin', '\\subset', '\\cup', '\\cap', '\\emptyset', '\\mathbb{R}', '\\mathbb{N}', '\\mathbb{Z}', '\\mathbb{Q}'],
      ['\\Rightarrow', '\\Leftrightarrow', '\\rightarrow', '\\therefore', '\\forall', '\\exists', '\\sim',
        { latex: '\\left[#0\\right]' }, { latex: '\\left\\lbrace #0\\right\\rbrace' }, { latex: '\\left(#0\\right)' }],
      ['[left]', '[right]',
        { latex: '\\begin{cases}#0\\\\#?\\end{cases}', label: 'sistema', class: 'small', width: 1.5 },
        { latex: '\\begin{pmatrix}#0 & #?\\\\#? & #?\\end{pmatrix}', label: 'matriz', class: 'small', width: 1.5 },
        { latex: '\\begin{vmatrix}#0 & #?\\\\#? & #?\\end{vmatrix}', label: 'det', class: 'small' }, BS],
    ],
  },
  'alphabetic',
  'greek',
];

let ready = false;
function setupKeyboard() {
  if (ready) return;
  ready = true;
  const kb = window.mathVirtualKeyboard;
  kb.layouts = LAYOUTS;
  kb.editToolbar = 'default';
}

// Crea el campo y lo monta en `parent` (MathLive exige estar en el documento antes de configurarlo).
function makeField(parent, value = '') {
  setupKeyboard();
  const mf = new MathfieldElement();
  mf.setAttribute('math-virtual-keyboard-policy', 'auto');
  mf.setAttribute('smart-fence', 'on');
  parent.appendChild(mf);
  try { mf.menuItems = []; } catch {}
  mf.value = value;
  return mf;
}

// Compila una expresión LaTeX a función numérica real (NaN si no existe en los reales).
function compileReal(latex) {
  const r = compile(latex);
  if (!r || !r.success) throw new Error('No pude interpretar la expresión');
  const run = r.run;
  const free = (r.freeSymbols || []).filter(s => s !== 'x' && s !== 'y' && s !== 'e' && s !== 'Pi' && s !== 'ExponentialE');
  const f = (vars) => {
    let v;
    try { v = run(vars); } catch { return NaN; }
    if (typeof v === 'number') return v;
    if (v && typeof v === 'object' && 're' in v) return Math.abs(v.im) < 1e-12 ? v.re : NaN;
    if (typeof v === 'boolean') return NaN;
    const n = Number(v);
    return Number.isFinite(n) ? n : NaN;
  };
  f.free = free;
  f.symbols = r.freeSymbols || [];
  return f;
}

function parseJson(latex) { return parse(latex).json; }

window.MathKit = { MathfieldElement, makeField, compileReal, parseJson, setupKeyboard };
window.dispatchEvent(new Event('mathkit-ready'));
