// Analizador de expresiones para el graficador. Acepta notación escolar en español:
// 2x+1, x^2-3x, sen(x), raiz(x), 3(x-1)(x+2), |x|, pi, e ...  Devuelve f(x).

const FUNCS = {
  sin: Math.sin, sen: Math.sin, cos: Math.cos, tan: Math.tan, tg: Math.tan,
  asin: Math.asin, arcsen: Math.asin, arcsin: Math.asin, acos: Math.acos, arccos: Math.acos,
  atan: Math.atan, arctan: Math.atan, arctg: Math.atan,
  sqrt: Math.sqrt, raiz: Math.sqrt, abs: Math.abs, ln: Math.log, log: Math.log10,
  exp: Math.exp, floor: Math.floor, ceil: Math.ceil, round: Math.round,
  sec: x => 1 / Math.cos(x), csc: x => 1 / Math.sin(x), cot: x => 1 / Math.tan(x), cbrt: Math.cbrt,
};
const CONSTS = { pi: Math.PI, 'π': Math.PI, e: Math.E };

function tokenize(src) {
  let s = src.trim()
    .replace(/[−–]/g, '-').replace(/[×·]/g, '*').replace(/÷/g, '/').replace(/²/g, '^2').replace(/³/g, '^3')
    .replace(/√/g, 'raiz').replace(/,/g, '.')
    .replace(/\s+/g, '');
  s = s.replace(/^(y|f\(x\)|g\(x\))=/i, '');
  const toks = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      let j = i; while (j < s.length && /[0-9.]/.test(s[j])) j++;
      const num = parseFloat(s.slice(i, j));
      if (isNaN(num)) throw new Error('Número inválido');
      toks.push({ k: 'num', v: num }); i = j; continue;
    }
    if (/[a-zA-Zπáéíóú]/.test(c)) {
      let j = i; while (j < s.length && /[a-zA-Zπáéíóú]/.test(s[j])) j++;
      let word = s.slice(i, j).toLowerCase().replace('í', 'i');
      // descompone palabras pegadas: "2xsen" -> x, sen ; "xx" -> x, x
      while (word.length) {
        let matched = null;
        for (const name of [...Object.keys(FUNCS), ...Object.keys(CONSTS)].sort((a, b) => b.length - a.length)) {
          if (word.startsWith(name)) { matched = name; break; }
        }
        if (!matched && word[0] === 'x') matched = 'x';
        if (!matched) throw new Error(`No reconozco "${word}"`);
        if (FUNCS[matched]) toks.push({ k: 'fn', v: matched });
        else if (matched === 'x') toks.push({ k: 'x' });
        else toks.push({ k: 'num', v: CONSTS[matched] });
        word = word.slice(matched.length);
      }
      i = j; continue;
    }
    if ('+-*/^()|'.includes(c)) { toks.push({ k: c }); i++; continue; }
    throw new Error(`Carácter no válido: "${c}"`);
  }
  // multiplicación implícita
  const out = [];
  let absOpen = 0;
  for (let t = 0; t < toks.length; t++) {
    const cur = toks[t], prev = out[out.length - 1];
    const prevEndsValue = prev && (prev.k === 'num' || prev.k === 'x' || prev.k === ')' || (prev.k === '|' && prev.close));
    const curStartsValue = cur.k === 'num' || cur.k === 'x' || cur.k === 'fn' || cur.k === '(' || (cur.k === '|' && absOpen === 0);
    if (cur.k === '|') {
      if (absOpen > 0 && prevEndsValue) { cur.close = true; absOpen--; }
      else { cur.close = false; absOpen++; }
    }
    if (prevEndsValue && curStartsValue && !(cur.k === '|' && cur.close)) out.push({ k: '*' });
    out.push(cur);
  }
  return out;
}

export function compile(src) {
  if (!src || !src.trim()) throw new Error('Escribe una función');
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const eat = k => {
    if (!toks[p] || toks[p].k !== k) throw new Error(k === ')' ? 'Falta cerrar un paréntesis' : `Se esperaba "${k}"`);
    return toks[p++];
  };

  function expr() {
    let node = term();
    while (peek() && (peek().k === '+' || peek().k === '-')) {
      const op = toks[p++].k, a = node, b = term();
      node = op === '+' ? x => a(x) + b(x) : x => a(x) - b(x);
    }
    return node;
  }
  function term() {
    let node = unary();
    while (peek() && (peek().k === '*' || peek().k === '/')) {
      const op = toks[p++].k, a = node, b = unary();
      node = op === '*' ? x => a(x) * b(x) : x => a(x) / b(x);
    }
    return node;
  }
  function unary() {
    if (peek() && peek().k === '-') { p++; const a = unary(); return x => -a(x); }
    if (peek() && peek().k === '+') { p++; return unary(); }
    return power();
  }
  function power() {
    const base = atom();
    if (peek() && peek().k === '^') {
      p++;
      const ex = unary(); // derecha-asociativa, permite x^-1
      return x => {
        const b = base(x), e = ex(x);
        if (b < 0 && !Number.isInteger(e)) {
          // raíces impares de negativos: x^(1/3)
          const inv = 1 / e;
          if (Number.isInteger(Math.round(inv)) && Math.abs(inv - Math.round(inv)) < 1e-9 && Math.round(inv) % 2) return -Math.pow(-b, e);
        }
        return Math.pow(b, e);
      };
    }
    return base;
  }
  function atom() {
    const t = toks[p];
    if (!t) throw new Error('La expresión está incompleta');
    if (t.k === 'num') { p++; const v = t.v; return () => v; }
    if (t.k === 'x') { p++; return x => x; }
    if (t.k === '(') { p++; const e = expr(); eat(')'); return e; }
    if (t.k === '|' && !t.close) {
      p++; const e = expr();
      if (!peek() || peek().k !== '|') throw new Error('Falta cerrar el valor absoluto');
      p++; return x => Math.abs(e(x));
    }
    if (t.k === 'fn') {
      p++;
      const f = FUNCS[t.v];
      let arg;
      if (peek() && peek().k === '(') { p++; arg = expr(); eat(')'); }
      else arg = power(); // sen x, raiz x
      return x => f(arg(x));
    }
    throw new Error('Expresión no válida');
  }

  const fn = expr();
  if (p < toks.length) throw new Error('Sobra algo al final de la expresión');
  return fn;
}

// Muestra la función sobre la página. `toWorld` convierte (X, Y) matemáticos a página.
// Devuelve una lista de tramos (arreglos planos) cortando en discontinuidades.
export function sampleFunction(f, xMin, xMax, toWorld, worldYMin, worldYMax, steps = 1400) {
  const segs = [];
  let cur = [];
  let prevY = null;
  const span = worldYMax - worldYMin;
  const push = () => { if (cur.length >= 4) segs.push(cur); cur = []; };
  for (let i = 0; i <= steps; i++) {
    const X = xMin + (xMax - xMin) * i / steps;
    let Y;
    try { Y = f(X); } catch { Y = NaN; }
    if (!Number.isFinite(Y)) { push(); prevY = null; continue; }
    const [wx, wy] = toWorld(X, Y);
    // salto vertical enorme => discontinuidad (asíntota)
    if (prevY !== null && Math.abs(wy - prevY) > span * 0.9) push();
    prevY = wy;
    const out = wy < worldYMin - span || wy > worldYMax + span;
    if (out) {
      // cerramos tramo con un punto recortado para que la curva llegue al borde
      if (cur.length) cur.push(wx, Math.max(worldYMin - span, Math.min(worldYMax + span, wy)));
      push();
      continue;
    }
    if (!cur.length && i > 0) {
      // arranca desde el borde si veníamos de fuera
      const Xp = xMin + (xMax - xMin) * (i - 1) / steps;
      let Yp; try { Yp = f(Xp); } catch { Yp = NaN; }
      if (Number.isFinite(Yp)) {
        const [px, py] = toWorld(Xp, Yp);
        cur.push(px, Math.max(worldYMin - span, Math.min(worldYMax + span, py)));
      }
    }
    cur.push(wx, wy);
  }
  push();
  return segs;
}
