// Fórmulas con MathJax (salida SVG pura: no depende de fuentes, se ve igual en el lienzo y en el PDF).

let loading = null;

export function loadMathJax() {
  if (loading) return loading;
  loading = new Promise((resolve, reject) => {
    window.MathJax = {
      loader: { load: [] },
      startup: { typeset: false, ready: () => { window.MathJax.startup.defaultReady(); window.MathJax.startup.promise.then(resolve); } },
      options: { enableMenu: false, enableAssistiveMml: false, enableEnrichment: false },
      svg: { fontCache: 'none' },
      tex: { packages: { '[+]': ['ams'] } },
    };
    const sc = document.createElement('script');
    sc.src = 'vendor/mathjax/tex-svg-full.js';
    sc.async = true;
    sc.onerror = () => reject(new Error('No se pudo cargar el motor de fórmulas'));
    document.head.appendChild(sc);
  });
  return loading;
}

// Devuelve { svg (texto), wEx, hEx } o lanza error con mensaje legible.
export function texToSvg(tex, color) {
  const MJ = window.MathJax;
  const node = MJ.tex2svg(tex, { display: true });
  const svg = node.querySelector('svg');
  const err = svg && svg.querySelector('[data-mjx-error]');
  if (err) throw new Error(err.getAttribute('data-mjx-error') || 'Error en la fórmula');
  if (!svg) throw new Error('Error en la fórmula');
  const wEx = parseFloat(svg.getAttribute('width')), hEx = parseFloat(svg.getAttribute('height'));
  svg.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  svg.setAttribute('color', color);
  svg.style.color = color;
  svg.removeAttribute('role'); svg.removeAttribute('focusable');
  const text = new XMLSerializer().serializeToString(svg);
  return { svg: text, wEx, hEx };
}

// Convierte el SVG a data URL con un tamaño en px explícito (para que el lienzo lo rasterice nítido).
export function svgDataUrl(svgText, wPx, hPx) {
  const sized = svgText
    .replace(/\swidth="[^"]*"/, ` width="${wPx}"`)
    .replace(/\sheight="[^"]*"/, ` height="${hPx}"`);
  return 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(sized);
}

export const PALETTE = [
  ['a/b', '\\frac{#}{}'], ['√', '\\sqrt{#}'], ['ⁿ√', '\\sqrt[3]{#}'], ['xⁿ', '^{#}'],
  ['xₙ', '_{#}'], ['( )', '\\left( # \\right)'], ['| |', '\\left| # \\right|'], ['π', '\\pi '],
  ['±', '\\pm '], ['·', '\\cdot '], ['×', '\\times '], ['÷', '\\div '],
  ['≤', '\\le '], ['≥', '\\ge '], ['≠', '\\ne '], ['≈', '\\approx '],
  ['∞', '\\infty '], ['°', '^\\circ '], ['θ', '\\theta '], ['α', '\\alpha '],
  ['β', '\\beta '], ['Δ', '\\Delta '], ['∑', '\\sum_{i=1}^{n} '], ['∫', '\\int_{a}^{b} '],
  ['lím', '\\lim_{x \\to #} '], ['log', '\\log_{#} '], ['sen', '\\operatorname{sen} '], ['cos', '\\cos '],
  ['tan', '\\tan '], ['→', '\\rightarrow '], ['⇒', '\\Rightarrow '], ['∴', '\\therefore '],
  ['∈', '\\in '], ['∪', '\\cup '], ['∩', '\\cap '], ['ℝ', '\\mathbb{R} '],
  ['∠', '\\angle '], ['△', '\\triangle '], ['x̄', '\\overline{#}'], ['v⃗', '\\vec{#}'],
  ['sist.', '\\begin{cases} # \\\\  \\end{cases}'], ['matriz', '\\begin{pmatrix} # & \\\\ & \\end{pmatrix}'],
];
