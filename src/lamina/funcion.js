// Lector de funciones f(x) escritas a mano: 2x^2+3, sen(x), e^(-x), sqrt(x), |x|, 3x(x-1)…
// Sin eval: se convierte en un árbol y se evalúa. Error -> excepción con mensaje en español.
import { tr } from '../i18n.js';

const FUNCS = {
  sen: Math.sin, sin: Math.sin, cos: Math.cos, tan: Math.tan, tg: Math.tan,
  arcsen: Math.asin, asin: Math.asin, arccos: Math.acos, acos: Math.acos, arctg: Math.atan, arctan: Math.atan, atan: Math.atan,
  senh: Math.sinh, sinh: Math.sinh, cosh: Math.cosh, tanh: Math.tanh, tgh: Math.tanh,
  exp: Math.exp, ln: Math.log, log: Math.log10, sqrt: Math.sqrt, raiz: Math.sqrt, abs: Math.abs,
  sign: Math.sign, sgn: Math.sign, signo: Math.sign, floor: Math.floor, ceil: Math.ceil, round: Math.round, frac: (v) => v - Math.floor(v),
  cot: (v) => 1 / Math.tan(v), cotg: (v) => 1 / Math.tan(v), sec: (v) => 1 / Math.cos(v), csc: (v) => 1 / Math.sin(v), cosec: (v) => 1 / Math.sin(v),
};
const CONST = { pi: Math.PI, π: Math.PI, e: Math.E };

const NOMBRES = Object.keys(FUNCS).sort((a, b) => b.length - a.length);

function tokens(s, v = 'x') {
  const out = [];
  s = s.replace(/\s+/g, '').replace(/\*\*/g, '^').replace(/·|×/g, '*').replace(/÷/g, '/').replace(/,/g, '.');
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/[0-9.]/.test(c)) {
      const m = /^(\d+\.?\d*|\.\d+)/.exec(s.slice(i));
      out.push({ t: 'num', v: parseFloat(m[0]) }); i += m[0].length; continue;
    }
    if (/[a-zA-Zπ]/.test(c)) {
      const palabra = /^[a-zA-Zπ]+/.exec(s.slice(i))[0];
      let r = palabra;
      while (r) { // "xsen", "2pix" -> se separa en piezas conocidas
        const f = NOMBRES.find((k) => r.startsWith(k));
        if (f) { out.push({ t: 'fn', v: f }); r = r.slice(f.length); }
        else if (r[0] === v) { out.push({ t: 'x' }); r = r.slice(1); }
        else if (r.startsWith('pi')) { out.push({ t: 'num', v: Math.PI }); r = r.slice(2); }
        else if (r[0] === 'π') { out.push({ t: 'num', v: Math.PI }); r = r.slice(1); }
        else if (r[0] === 'e') { out.push({ t: 'num', v: Math.E }); r = r.slice(1); }
        else throw new Error(tr("No sé qué es «{0}» (la variable es {1})", r, v));
      }
      i += palabra.length; continue;
    }
    if ('+-*/^()|'.includes(c)) { out.push({ t: c }); i++; continue; }
    throw new Error(tr("Símbolo raro: «{0}»", c));
  }
  // |…|: abre si no hay ninguna abierta; cierra si la hay
  let abiertas = 0;
  for (const q of out) if (q.t === '|') { q.cierra = abiertas > 0; abiertas += q.cierra ? -1 : 1; }
  // multiplicación implícita: 2x, 3(x+1), x(x-1), )(, 2sen(x), 2|x|, |x|x
  const res = [];
  for (const b of out) {
    const a = res[res.length - 1];
    const finA = a && (a.t === 'num' || a.t === 'x' || a.t === ')' || (a.t === '|' && a.cierra));
    const iniB = b.t === 'num' || b.t === 'x' || b.t === 'fn' || b.t === '(' || (b.t === '|' && !b.cierra);
    const potenciaDeFuncion = b.t === '(' && a && a.t === 'num' && res[res.length - 2] && res[res.length - 2].t === '^' && res[res.length - 3] && res[res.length - 3].t === 'fn'; // sen^2(x)
    if (finA && iniB && !potenciaDeFuncion) res.push({ t: '*' });
    res.push(b);
  }
  return res;
}

// Gramática: suma -> prod (('+'|'-') prod)* ; prod -> unario (('*'|'/') unario)* ;
// unario -> '-' unario | pot ; pot -> atomo ('^' unario)? ; atomo -> num | x | fn atomo | (suma) | |suma|
export function compilar(texto, v = 'x') {
  if (!texto || !texto.trim()) throw new Error(tr('Escribe la función'));
  const ts = tokens(texto.replace(/^\s*([a-zA-Z]\w*\s*\(\s*[a-z]\s*\)|y)\s*=/, ''), v);
  let p = 0;
  const ver = () => ts[p], comer = (t) => { if (!ts[p] || ts[p].t !== t) throw new Error(tr("Falta «{0}»", t)); p++; };
  const suma = () => {
    let n = prod();
    while (ver() && (ver().t === '+' || ver().t === '-')) { const op = ts[p++].t; const d = prod(); const i = n; n = op === '+' ? (x) => i(x) + d(x) : (x) => i(x) - d(x); }
    return n;
  };
  const prod = () => {
    let n = unario();
    while (ver() && (ver().t === '*' || ver().t === '/')) { const op = ts[p++].t; const d = unario(); const i = n; n = op === '*' ? (x) => i(x) * d(x) : (x) => i(x) / d(x); }
    return n;
  };
  const unario = () => {
    if (ver() && ver().t === '-') { p++; const u = unario(); return (x) => -u(x); }
    if (ver() && ver().t === '+') { p++; return unario(); }
    return pot();
  };
  const pot = () => {
    const b = atomo();
    if (ver() && ver().t === '^') { p++; const e = unario(); return (x) => Math.pow(b(x), e(x)); }
    return b;
  };
  const atomo = () => {
    const t = ts[p++];
    if (!t) throw new Error(tr('La función está incompleta'));
    if (t.t === 'num') return () => t.v;
    if (t.t === 'x') return (x) => x;
    if (t.t === '(') { const n = suma(); comer(')'); return n; }
    if (t.t === '|') { const n = suma(); comer('|'); return (x) => Math.abs(n(x)); }
    if (t.t === 'fn') {
      const f = FUNCS[t.v];
      // sen^2(x) -> (sen x)^2
      if (ver() && ver().t === '^') { p++; const e = atomo(); const a = atomo(); return (x) => Math.pow(f(a(x)), e(x)); }
      const a = ver() && ver().t === '(' ? atomo() : pot();
      return (x) => f(a(x));
    }
    throw new Error(tr("No esperaba «{0}»", t.t));
  };
  const f = suma();
  if (p < ts.length) throw new Error(tr("Sobra algo al final: «{0}»", ts[p].t === 'num' ? ts[p].v : ts[p].t));
  return f;
}

// Pasa la expresión escrita a LaTeX sencillo para la etiqueta (solo cambios seguros).
export function aLatex(texto) {
  return texto.replace(/\*\*/g, '^').replace(/\*/g, '\\cdot ').replace(/sqrt\(([^()]*)\)/g, '\\sqrt{$1}')
    .replace(/\b(sen|tg|arcsen|arctg|cotg|cosec)\b/g, '\\$1').replace(/\b(sin|cos|tan|ln|log|exp)\b/g, '\\$1')
    .replace(/\bpi\b/g, '\\pi').replace(/\^\(([^()]*)\)/g, '^{$1}');
}
