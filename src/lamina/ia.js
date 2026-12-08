// Dibujos descritos por una IA (ChatGPT, Claude, Gemini…) o a mano: un JSON sencillo en
// unidades matemáticas que se convierte en objetos de la lámina. Nunca se ejecuta código:
// las fórmulas pasan por el lector seguro de funcion.js.
import { compilar } from './funcion.js';
import { simplificarTrazo } from './geom.js';
import { tr, idioma } from '../i18n.js';

export const INSTRUCCIONES = `Vas a dibujar figuras para mi «Lámina» (un editor de dibujo de mis apuntes de Obsidian).
La Lámina NO ejecuta código: solo entiende un JSON. Responde SOLO con un bloque \`\`\`json, sin explicaciones.

FORMATO
{
  "ejes": {                       // sistema de coordenadas (opcional; sin él no se dibujan ejes)
    "x": [xmin, xmax],            // rango visible en unidades matemáticas
    "y": [ymin, ymax],            // opcional: si falta, se ajusta solo a las curvas
    "ancho": 520, "alto": 300,    // tamaño en píxeles (opcional)
    "nombres": ["x", "y"],        // nombre de cada eje (LaTeX corto: "t", "v(t)", "\\\\theta")
    "marcas": 1,                  // separación de las marcas numeradas (0 = sin marcas); o [mx, my]
    "cuadricula": false,          // cuadrícula gris suave
    "dibujar": true               // false = usar las coordenadas pero sin pintar los ejes
  },
  "elementos": [ ... ]            // se dibujan en orden (lo primero queda debajo)
}

ELEMENTOS (todas las coordenadas en unidades matemáticas; [x, y])
{"tipo":"curva", "f":"2 + sen(2x)", "desde":0, "hasta":9}                 función y = f(x)
{"tipo":"parametrica", "x":"3cos(t)", "y":"2sen(t)", "t":[0, 6.2832]}     curva x(t), y(t)
{"tipo":"area", "f":"2+sen(2x)", "g":"0", "desde":1, "hasta":4}          región entre f (arriba) y g (abajo)
{"tipo":"linea", "de":[0,2], "a":[9,2]}                                    segmento
{"tipo":"flecha", "de":[0,0], "a":[3,2]}                                   vector (usa "puntas":2 para doble punta)
{"tipo":"punto", "en":[1,2]}
{"tipo":"poligono", "puntos":[[0,0],[2,0],[1,1.5]]}                        cerrado
{"tipo":"rect", "de":[x1,y1], "a":[x2,y2]}
{"tipo":"circulo", "centro":[0,0], "radio":1}                              (o "radios":[rx, ry] para elipse)
{"tipo":"formula", "tex":"\\\\lambda", "en":[4.5, 3.2]}                       LaTeX, centrado en ese punto
{"tipo":"texto", "txt":"Periodo $T$", "en":[4.5, -0.5]}                    texto; las fórmulas van entre $ $

OPCIONES DE ESTILO (en cualquier elemento)
"color": "negro" | "rojo" | "azul" | "verde" | "naranja" | "amarillo" | "morado" | "gris" | "#rrggbb"
"grosor": 1.5 fino · 2.5 normal · 4 grueso
"discontinua": true      línea a trazos ("punteada": true para puntos)
"relleno": "suave" | "solido"   (poligono, rect, circulo; el área es "suave" por defecto)
"tam": 18                tamaño de letra de formula y texto

FÓRMULAS (campos f, g, x, y): variable x (en paramétricas, t). Se permite:
+ - * / ^ · paréntesis · multiplicación implícita (2x, 3sen(x)) · pi · e
sen/sin, cos, tg/tan, arcsen/asin, arccos/acos, arctg/atan, senh, cosh, tgh, exp, ln, log (base 10),
sqrt, abs o |x|, sign, floor, ceil, round, frac (parte decimal).
Ejemplos: onda cuadrada sign(sen(x)) · triangular (2/pi)asin(sen(x)) · diente de sierra 2frac(x/(2pi))-1
· amortiguada 3e^(-0.2x)cos(2x) · pulso e^(-(x-4)^2).

CONSEJOS
- Elige "x" e "y" para que todo se vea con algo de margen; pon nombres a los ejes.
- Para marcar una magnitud (amplitud, longitud de onda…) usa una flecha con "puntas":2 y una formula al lado.
- Para líneas de referencia (valor medio, asíntotas, proyecciones) usa linea con "discontinua": true.
- Usa colores distintos para cada curva y pon su nombre con una formula cerca.

EJEMPLO (onda con su longitud de onda marcada)
\`\`\`json
{"ejes":{"x":[-0.5,10],"y":[-2.5,3],"nombres":["x","y"],"marcas":0},
 "elementos":[
  {"tipo":"curva","f":"2sen(2pi x/4)","desde":0,"hasta":9.5,"color":"azul","grosor":2.5},
  {"tipo":"linea","de":[1,2],"a":[1,0],"discontinua":true,"color":"gris"},
  {"tipo":"flecha","de":[1,2.4],"a":[5,2.4],"puntas":2},
  {"tipo":"formula","tex":"\\\\lambda","en":[3,2.75]},
  {"tipo":"flecha","de":[-0.25,0],"a":[-0.25,2],"puntas":2,"color":"rojo"},
  {"tipo":"formula","tex":"A","en":[-0.45,1],"color":"rojo"}
 ]}
\`\`\`

Lo que quiero dibujar: `;

export const INSTRUCCIONES_EN = `You are going to draw figures for my "Drawing board" (a drawing editor inside my Obsidian notes).
The board does NOT run code: it only understands a JSON. Reply ONLY with a \`\`\`json block, no explanations.

FORMAT
{
  "axes": {                       // coordinate system (optional; without it no axes are drawn)
    "x": [xmin, xmax],            // visible range in math units
    "y": [ymin, ymax],            // optional: if missing, it fits the curves
    "width": 520, "height": 300,  // size in pixels (optional)
    "labels": ["x", "y"],         // name of each axis (short LaTeX: "t", "v(t)", "\\\\theta")
    "ticks": 1,                   // spacing of numbered tick marks (0 = none); or [tx, ty]
    "grid": false,                // light grey grid
    "show": true                  // false = use the coordinates but don't draw the axes
  },
  "elements": [ ... ]             // drawn in order (first ones end up underneath)
}

ELEMENTS (all coordinates in math units; [x, y])
{"type":"curve", "f":"2 + sin(2x)", "from":0, "to":9}                     function y = f(x)
{"type":"parametric", "x":"3cos(t)", "y":"2sin(t)", "t":[0, 6.2832]}     curve x(t), y(t)
{"type":"area", "f":"2+sin(2x)", "g":"0", "from":1, "to":4}             region between f (top) and g (bottom)
{"type":"line", "from":[0,2], "to":[9,2]}                                segment
{"type":"arrow", "from":[0,0], "to":[3,2]}                               vector (use "heads":2 for a double arrow)
{"type":"point", "at":[1,2]}
{"type":"polygon", "points":[[0,0],[2,0],[1,1.5]]}                       closed
{"type":"rect", "from":[x1,y1], "to":[x2,y2]}
{"type":"circle", "center":[0,0], "radius":1}                            (or "radii":[rx, ry] for an ellipse)
{"type":"formula", "tex":"\\\\lambda", "at":[4.5, 3.2]}                     LaTeX, centered on that point
{"type":"text", "text":"Period $T$", "at":[4.5, -0.5]}                   text; formulas go between $ $

STYLE OPTIONS (any element)
"color": "black" | "red" | "blue" | "green" | "orange" | "yellow" | "purple" | "gray" | "#rrggbb"
"thickness": 1.5 thin · 2.5 normal · 4 thick
"dashed": true          dashed line ("dotted": true for dots)
"fill": "soft" | "solid"   (polygon, rect, circle; areas are "soft" by default)
"size": 18              font size of formula and text

FORMULAS (fields f, g, x, y): variable x (t in parametric curves). Allowed:
+ - * / ^ · parentheses · implicit multiplication (2x, 3sin(x)) · pi · e
sin, cos, tan, asin, acos, atan, sinh, cosh, tanh, exp, ln, log (base 10),
sqrt, abs or |x|, sign, floor, ceil, round, frac (fractional part).
Examples: square wave sign(sin(x)) · triangle (2/pi)asin(sin(x)) · sawtooth 2frac(x/(2pi))-1
· damped 3e^(-0.2x)cos(2x) · pulse e^(-(x-4)^2).

TIPS
- Choose "x" and "y" so everything fits with some margin; name the axes.
- To mark a quantity (amplitude, wavelength…) use an arrow with "heads":2 and a formula next to it.
- For reference lines (mean value, asymptotes, projections) use a line with "dashed": true.
- Use a different color for each curve and put its name nearby with a formula.

EXAMPLE (a wave with its wavelength marked)
\`\`\`json
{"axes":{"x":[-0.5,10],"y":[-2.5,3],"labels":["x","y"],"ticks":0},
 "elements":[
  {"type":"curve","f":"2sin(2pi x/4)","from":0,"to":9.5,"color":"blue","thickness":2.5},
  {"type":"line","from":[1,2],"to":[1,0],"dashed":true,"color":"gray"},
  {"type":"arrow","from":[1,2.4],"to":[5,2.4],"heads":2},
  {"type":"formula","tex":"\\\\lambda","at":[3,2.75]},
  {"type":"arrow","from":[-0.25,0],"to":[-0.25,2],"heads":2,"color":"red"},
  {"type":"formula","tex":"A","at":[-0.45,1],"color":"red"}
 ]}
\`\`\`

What I want to draw: `;

export const EJEMPLOS = [
  ['Onda con λ y A marcadas', `{"ejes":{"x":[-0.5,10],"y":[-2.5,3],"nombres":["x","y"],"marcas":0},
 "elementos":[
  {"tipo":"curva","f":"2sen(2pi x/4)","desde":0,"hasta":9.5,"color":"azul","grosor":2.5},
  {"tipo":"linea","de":[1,2],"a":[1,0],"discontinua":true,"color":"gris"},
  {"tipo":"flecha","de":[1,2.4],"a":[5,2.4],"puntas":2},
  {"tipo":"formula","tex":"\\\\lambda","en":[3,2.75]},
  {"tipo":"flecha","de":[-0.25,0],"a":[-0.25,2],"puntas":2,"color":"rojo"},
  {"tipo":"formula","tex":"A","en":[-0.45,1],"color":"rojo"}
 ]}`],
  ['Oscilación amortiguada y su envolvente', `{"ejes":{"x":[0,12],"y":[-3.5,3.5],"nombres":["t","x(t)"],"marcas":2},
 "elementos":[
  {"tipo":"curva","f":"3e^(-0.25x)","desde":0,"hasta":12,"color":"gris","discontinua":true},
  {"tipo":"curva","f":"-3e^(-0.25x)","desde":0,"hasta":12,"color":"gris","discontinua":true},
  {"tipo":"curva","f":"3e^(-0.25x)cos(3x)","desde":0,"hasta":12,"color":"azul","grosor":2.5},
  {"tipo":"formula","tex":"A e^{-\\\\gamma t}","en":[3.2,1.9],"color":"gris"}
 ]}`],
  ['Área bajo una curva (valor medio)', `{"ejes":{"x":[-0.5,10],"y":[-0.5,4],"nombres":["x","y"],"marcas":0},
 "elementos":[
  {"tipo":"area","f":"2.4+0.6sen(1.6x)","g":"0","desde":0,"hasta":9,"color":"naranja"},
  {"tipo":"curva","f":"2.4+0.6sen(1.6x)","desde":0,"hasta":9.3,"grosor":2.5},
  {"tipo":"linea","de":[0,2.4],"a":[9,2.4],"discontinua":true,"color":"naranja"},
  {"tipo":"linea","de":[9,2.4],"a":[9,0],"discontinua":true,"color":"naranja"},
  {"tipo":"formula","tex":"\\\\bar f","en":[-0.3,2.4],"color":"naranja"}
 ]}`],
  ['Ondas cuadrada, triangular y diente de sierra', `{"ejes":{"x":[0,13],"y":[-4.2,4.6],"nombres":["x","y"],"marcas":0},
 "elementos":[
  {"tipo":"curva","f":"3+sign(sen(x))*0.8","desde":0,"hasta":12.6,"color":"azul"},
  {"tipo":"curva","f":"(1.6/pi)asin(sen(x))","desde":0,"hasta":12.6,"color":"verde"},
  {"tipo":"curva","f":"-3+0.8(2frac(x/(2pi))-1)","desde":0,"hasta":12.6,"color":"rojo"}
 ]}`],
  ['Circunferencia paramétrica con radio', `{"ejes":{"x":[-1.6,1.6],"y":[-1.4,1.4],"ancho":340,"alto":300,"nombres":["x","y"],"marcas":1},
 "elementos":[
  {"tipo":"parametrica","x":"cos(t)","y":"sen(t)","t":[0,6.2832],"color":"azul","grosor":2.5},
  {"tipo":"flecha","de":[0,0],"a":[0.707,0.707],"color":"rojo"},
  {"tipo":"formula","tex":"r","en":[0.25,0.45],"color":"rojo"},
  {"tipo":"punto","en":[0.707,0.707],"color":"rojo"}
 ]}`],
];

// El mismo formato con palabras en inglés (lo que suelen escribir las IA en inglés) -> español.
const TIPOS_EN = { curve: 'curva', function: 'curva', graph: 'curva', parametric: 'parametrica', area: 'area', line: 'linea', segment: 'segmento', arrow: 'flecha',
  vector: 'vector', point: 'punto', dot: 'punto', polygon: 'poligono', triangle: 'triangulo', rectangle: 'rect', rect: 'rect', circle: 'circulo', ellipse: 'elipse',
  formula: 'formula', math: 'formula', latex: 'formula', text: 'texto', label: 'etiqueta' };
const CAMPOS_EN = { type: 'tipo', at: 'en', points: 'puntos', center: 'centro', radius: 'radio', radii: 'radios', thickness: 'grosor', width: 'grosor', stroke: 'grosor',
  dashed: 'discontinua', dotted: 'punteada', fill: 'relleno', size: 'tam', heads: 'puntas', arrowheads: 'puntas', content: 'txt', closed: 'cerrado' };
const EJES_EN = { width: 'ancho', height: 'alto', labels: 'nombres', names: 'nombres', ticks: 'marcas', grid: 'cuadricula', show: 'dibujar', draw: 'dibujar' };
const RELLENO_EN = { soft: 'suave', light: 'suave', solid: 'solido' };

function normalizar(d) {
  const ejes = d.ejes || d.axes;
  const out = { ...d, elementos: d.elementos || d.elements || [] };
  if (ejes) {
    out.ejes = {};
    for (const [k, v] of Object.entries(ejes)) out.ejes[EJES_EN[k] || k] = v;
  }
  out.elementos = out.elementos.map((el) => {
    if (!el || typeof el !== 'object') return el;
    const tipoCrudo = String(el.tipo || el.type || '').toLowerCase();
    const tipo = TIPOS_EN[tipoCrudo] || tipoCrudo;
    const curva = tipo === 'curva' || tipo === 'area';
    const r = {};
    for (const [k, v] of Object.entries(el)) {
      if (k === 'type') continue;
      if (k === 'from') r[curva ? 'desde' : 'de'] = v;
      else if (k === 'to') r[curva ? 'hasta' : 'a'] = v;
      else if (k === 'text' && tipo !== 'texto') r.txt = v;
      else r[CAMPOS_EN[k] || k] = v;
    }
    if (tipo === 'texto' && el.text !== undefined) r.txt = el.text;
    r.tipo = tipo;
    if (typeof r.relleno === 'string') r.relleno = RELLENO_EN[r.relleno] || r.relleno;
    if (r.relleno === true) r.relleno = 'suave';
    return r;
  });
  return out;
}

const NOMBRES_COLOR = {
  negro: '#1f1f1f', black: '#1f1f1f', rojo: '#d62828', red: '#d62828', azul: '#1e5bd8', blue: '#1e5bd8', verde: '#2a9d3c', green: '#2a9d3c',
  naranja: '#e8740c', orange: '#e8740c', amarillo: '#f2a900', yellow: '#f2a900', morado: '#8e44ad', purple: '#8e44ad', violeta: '#8e44ad',
  gris: '#8a8a8a', gray: '#8a8a8a', grey: '#8a8a8a', blanco: '#ffffff', white: '#ffffff', rosa: '#e0559a', pink: '#e0559a', cian: '#1aa3b8', cyan: '#1aa3b8',
};
const r1 = (n) => Math.round(n * 10) / 10;

// Instrucciones y ejemplos en el idioma de la interfaz.
export function instrucciones() { return idioma() === 'en' ? INSTRUCCIONES_EN : INSTRUCCIONES; }
const NOMBRES_EJ_EN = ['Wave with λ and A marked', 'Damped oscillation and its envelope', 'Area under a curve (mean value)', 'Square, triangle and sawtooth waves', 'Parametric circle with radius'];
export function ejemplos() { return EJEMPLOS.map(([n, j], i) => [idioma() === 'en' ? NOMBRES_EJ_EN[i] : n, j]); }

// Saca el JSON de una respuesta de chat (con o sin ```json, con texto alrededor, con comentarios //).
export function extraerJson(texto) {
  let t = String(texto || '').trim();
  const bloque = /```(?:json)?\s*([\s\S]*?)```/i.exec(t);
  if (bloque) t = bloque[1].trim();
  const a = t.indexOf('{'), b = t.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  t = t.slice(a, b + 1);
  // comentarios // al final de línea (fuera de cadenas) y comas colgantes
  t = t.split('\n').map((l) => {
    let dentro = false;
    for (let i = 0; i < l.length; i++) {
      if (l[i] === '"' && l[i - 1] !== '\\') dentro = !dentro;
      if (!dentro && l[i] === '/' && l[i + 1] === '/') return l.slice(0, i);
    }
    return l;
  }).join('\n').replace(/,\s*([}\]])/g, '$1');
  return t;
}

function color(v, defecto) {
  if (!v) return defecto;
  const s = String(v).trim().toLowerCase();
  if (NOMBRES_COLOR[s]) return NOMBRES_COLOR[s];
  if (/^#[0-9a-f]{6}$/.test(s)) return s;
  if (/^#[0-9a-f]{3}$/.test(s)) return '#' + s.slice(1).split('').map((c) => c + c).join('');
  return defecto;
}

function num(v, que) {
  const n = typeof v === 'string' ? parseFloat(v) : v;
  if (typeof n !== 'number' || !isFinite(n)) throw new Error(tr("{0}: hace falta un número", que));
  return n;
}
function par(v, que) {
  if (!Array.isArray(v) || v.length < 2) throw new Error(tr("{0}: hace falta un par [x, y]", que));
  return [num(v[0], que), num(v[1], que)];
}
function fn(expr, que, variable = 'x') {
  if (typeof expr === 'number') return () => expr;
  try { return compilar(String(expr || ''), variable); } catch (e) { throw new Error(`${que}: ${e.message}`); }
}

// Convierte el texto en objetos de la lámina centrados en (cx, cy). Devuelve { objs, avisos }.
// formula(o): prepara una fórmula/texto (calcula _w y _h) para poder centrarla.
export function construir(texto, cx, cy, preparar) {
  const crudo = extraerJson(texto);
  let d;
  if (!crudo) {
    // solo una fórmula: «y = 2sen(x)» -> curva con ejes automáticos
    const f = String(texto || '').trim();
    if (!f) throw new Error(tr('Pega aquí lo que te dio la IA (o escribe una función, por ejemplo y = 2sen(x))'));
    fn(f, tr('La función'));
    d = { ejes: { x: [-1, 10], nombres: ['x', 'y'] }, elementos: [{ tipo: 'curva', f, desde: -1, hasta: 10 }] };
  } else {
    try { d = JSON.parse(crudo); } catch (e) {
      const m = /position (\d+)/.exec(e.message);
      const pos = m ? +m[1] : -1;
      const linea = pos >= 0 ? crudo.slice(0, pos).split('\n').length : 0;
      throw new Error(tr('El JSON no es válido') + (linea ? ` (línea ${linea})` : '') + tr('. Pídele a la IA que lo revise.'));
    }
  }
  if (Array.isArray(d)) d = { elementos: d };
  d = normalizar(d);
  const elementos = d.elementos || d.elements || [];
  if (!Array.isArray(elementos) || !elementos.length) throw new Error(tr('No hay «elementos» que dibujar'));
  const avisos = [];
  const E = d.ejes || d.axes || null;
  const W = E && E.ancho ? Math.max(120, Math.min(1400, num(E.ancho, 'ancho'))) : 520;
  const H = E && E.alto ? Math.max(80, Math.min(1000, num(E.alto, 'alto'))) : 300;

  // Rango x: el de los ejes o el que cubre todo.
  let xr = E && E.x ? par(E.x, 'ejes.x') : null;
  let yr = E && E.y ? par(E.y, 'ejes.y') : null;
  const ptsX = [], ptsY = [];
  const anotar = (x, y) => { if (isFinite(x)) ptsX.push(x); if (isFinite(y)) ptsY.push(y); };
  // Muestreo previo para rangos automáticos.
  const muestras = elementos.map((el, i) => {
    const tipo = String(el.tipo || el.type || '').toLowerCase();
    const que = tr("Elemento {0} ({1})", i + 1, tipo || 'sin tipo');
    try {
      if (tipo === 'curva' || tipo === 'funcion' || tipo === 'area') {
        const f = fn(el.f || el.y, que + ', f');
        const g = tipo === 'area' ? fn(el.g !== undefined ? el.g : 0, que + ', g') : null;
        const a = el.desde !== undefined ? num(el.desde, que + tr(', desde')) : xr ? xr[0] : -5;
        const b = el.hasta !== undefined ? num(el.hasta, que + tr(', hasta')) : xr ? xr[1] : 5;
        if (!(b > a)) throw new Error(tr("{0}: «hasta» debe ser mayor que «desde»", que));
        const N = 600, P = [];
        for (let k = 0; k <= N; k++) {
          const x = a + ((b - a) * k) / N;
          const y = f(x), y2 = g ? g(x) : null;
          P.push([x, isFinite(y) ? y : NaN, y2]);
          anotar(x, y); if (g) anotar(x, y2);
        }
        return { tipo, el, P };
      }
      if (tipo === 'parametrica' || tipo === 'paramétrica') {
        const fx = fn(el.x, que + ', x', 't'), fy = fn(el.y, que + ', y', 't');
        const [t0, t1] = el.t ? par(el.t, que + ', t') : [0, 2 * Math.PI];
        const N = 600, P = [];
        for (let k = 0; k <= N; k++) { const t = t0 + ((t1 - t0) * k) / N; const x = fx(t), y = fy(t); P.push([x, y]); anotar(x, y); }
        return { tipo: 'parametrica', el, P };
      }
      for (const k of ['de', 'a', 'en', 'centro']) if (el[k]) anotar(...par(el[k], `${que}, ${k}`));
      if (el.puntos) for (const q of el.puntos) anotar(...par(q, que + tr(', puntos')));
      if (el.centro) { const [x, y] = par(el.centro, que); const [rx, ry] = el.radios ? par(el.radios, que) : [num(el.radio, que + tr(', radio')), num(el.radio, que + tr(', radio'))]; anotar(x - rx, y - ry); anotar(x + rx, y + ry); }
      return { tipo, el };
    } catch (e) { throw new Error(e.message.startsWith(que) ? e.message : `${que}: ${e.message}`); }
  });
  const rango = (v, def) => {
    const s = v.filter(isFinite).sort((p, q) => p - q);
    if (!s.length) return def;
    const q = (t) => s[Math.min(s.length - 1, Math.max(0, Math.round(t * (s.length - 1))))];
    let lo = q(0.01), hi = q(0.99);
    if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
    const m = (hi - lo) * 0.1;
    return [lo - m, hi + m];
  };
  if (!xr) xr = rango(ptsX, [-5, 5]);
  if (!yr) { yr = rango(ptsY, [-5, 5]); if (E && E.dibujar !== false) { yr[0] = Math.min(yr[0], 0); yr[1] = Math.max(yr[1], 0); } }
  if (!(xr[1] > xr[0]) || !(yr[1] > yr[0])) throw new Error(tr('Los rangos de los ejes deben ir de menor a mayor'));

  const X = (x) => r1(cx - W / 2 + ((x - xr[0]) / (xr[1] - xr[0])) * W);
  const Y = (y) => r1(cy + H / 2 - ((y - yr[0]) / (yr[1] - yr[0])) * H);
  const kx = W / (xr[1] - xr[0]), ky = H / (yr[1] - yr[0]);
  const objs = [];
  const NEGRO = '#1f1f1f';
  const estilo = (el, defColor, defG = 2.5) => {
    const o = { c: color(el.color, defColor), g: el.grosor !== undefined ? Math.max(0.5, Math.min(12, num(el.grosor, 'grosor'))) : defG };
    if (el.punteada) o.disc = 'puntos'; else if (el.discontinua || el.discontinuo || el.dashed) o.disc = true;
    return o;
  };
  const ponerCentrado = (o, x, y) => { preparar(o); o.x = r1(x - o._w / 2); o.y = r1(y - o._h / 2); return o; };
  const fuera = (y) => y < yr[0] - (yr[1] - yr[0]) * 0.02 || y > yr[1] + (yr[1] - yr[0]) * 0.02;

  // Ejes
  if (E && E.dibujar !== false) {
    const gr = { c: '#d5dbe5', g: 1 };
    const marcas = Array.isArray(E.marcas) ? E.marcas.map((v) => +v || 0) : [+E.marcas || 0, +E.marcas || 0];
    const paso = (m, a, b) => (m > 0 && (b - a) / m <= 60 ? m : 0);
    const mx = paso(marcas[0], ...xr), my = paso(marcas[1], ...yr);
    if (E.cuadricula) {
      const cx2 = mx || (xr[1] - xr[0]) / 10, cy2 = my || (yr[1] - yr[0]) / 8;
      for (let x = Math.ceil(xr[0] / cx2) * cx2; x <= xr[1] + 1e-9; x += cx2) objs.push({ t: 'linea', x1: X(x), y1: Y(yr[0]), x2: X(x), y2: Y(yr[1]), flecha: 0, ...gr });
      for (let y = Math.ceil(yr[0] / cy2) * cy2; y <= yr[1] + 1e-9; y += cy2) objs.push({ t: 'linea', x1: X(xr[0]), y1: Y(y), x2: X(xr[1]), y2: Y(y), flecha: 0, ...gr });
    }
    const y0 = yr[0] <= 0 && yr[1] >= 0 ? 0 : yr[0];
    const x0 = xr[0] <= 0 && xr[1] >= 0 ? 0 : xr[0];
    objs.push({ t: 'linea', x1: X(xr[0]) - 6, y1: Y(y0), x2: X(xr[1]) + 18, y2: Y(y0), c: NEGRO, g: 1.8, flecha: 1 });
    objs.push({ t: 'linea', x1: X(x0), y1: Y(yr[0]) + 6, x2: X(x0), y2: Y(yr[1]) - 18, c: NEGRO, g: 1.8, flecha: 1 });
    const nombres = Array.isArray(E.nombres) ? E.nombres : ['x', 'y'];
    if (nombres[0]) objs.push(ponerCentrado({ t: 'formula', tex: String(nombres[0]), s: 18, c: NEGRO, bloque: false }, X(xr[1]) + 32, Y(y0)));
    if (nombres[1]) objs.push(ponerCentrado({ t: 'formula', tex: String(nombres[1]), s: 18, c: NEGRO, bloque: false }, X(x0), Y(yr[1]) - 32));
    const etq = (v) => String(Math.round(v * 1000) / 1000).replace('-', '-');
    if (mx) for (let x = Math.ceil(xr[0] / mx) * mx; x <= xr[1] + 1e-9; x += mx) {
      if (Math.abs(x - x0) < mx * 1e-6) continue;
      objs.push({ t: 'linea', x1: X(x), y1: Y(y0) - 4, x2: X(x), y2: Y(y0) + 4, c: NEGRO, g: 1.3, flecha: 0 });
      objs.push(ponerCentrado({ t: 'formula', tex: etq(x), s: 15, c: NEGRO, bloque: false }, X(x), Y(y0) + 15));
    }
    if (my) for (let y = Math.ceil(yr[0] / my) * my; y <= yr[1] + 1e-9; y += my) {
      if (Math.abs(y - y0) < my * 1e-6) continue;
      objs.push({ t: 'linea', x1: X(x0) - 4, y1: Y(y), x2: X(x0) + 4, y2: Y(y), c: NEGRO, g: 1.3, flecha: 0 });
      const o = { t: 'formula', tex: etq(y), s: 15, c: NEGRO, bloque: false }; preparar(o);
      objs.push(ponerCentrado(o, X(x0) - 10 - o._w / 2, Y(y)));
    }
  }

  // Elementos
  muestras.forEach(({ tipo, el, P }, i) => {
    const que = tr("Elemento {0} ({1})", i + 1, tipo);
    const n = (v, k) => num(v, `${que}, ${k}`);
    const pp = (v, k) => par(v, `${que}, ${k}`);
    if (tipo === 'curva' || tipo === 'funcion' || tipo === 'parametrica') {
      const st = estilo(el, '#1e5bd8');
      let tramo = [];
      const cortar = () => { if (tramo.length > 1) objs.push({ t: 'poli', cerrado: false, p: simplificarTrazo(tramo), ...st }); tramo = []; };
      for (const [x, y] of P) {
        if (!isFinite(x) || !isFinite(y) || fuera(y) || x < xr[0] - 1e-9 || x > xr[1] + 1e-9) { cortar(); continue; }
        const q = [X(x), Y(y)];
        if (tramo.length && Math.abs(q[1] - tramo[tramo.length - 1][1]) > H * 0.7) cortar();
        tramo.push(q);
      }
      cortar();
      return;
    }
    if (tipo === 'area') {
      const st = estilo(el, '#e8740c');
      const arriba = [], abajo = [];
      const lim = (y) => Math.max(yr[0], Math.min(yr[1], y));
      for (const [x, y, y2] of P) {
        if (!isFinite(y) || !isFinite(y2)) continue;
        arriba.push([X(x), Y(lim(y))]); abajo.push([X(x), Y(lim(y2))]);
      }
      if (arriba.length < 2) { avisos.push(tr("{0}: no tiene puntos válidos", que)); return; }
      objs.push({ t: 'poli', cerrado: true, p: simplificarTrazo([...arriba, ...abajo.reverse()]), c: st.c, g: 0, relleno: el.relleno === 'solido' ? 'solido' : 'suave' });
      return;
    }
    if (tipo === 'linea' || tipo === 'flecha' || tipo === 'vector' || tipo === 'segmento') {
      const [a, b] = [pp(el.de, 'de'), pp(el.a, 'a')];
      const puntas = tipo === 'linea' || tipo === 'segmento' ? (el.puntas ? Math.min(2, n(el.puntas, 'puntas')) : 0) : el.puntas !== undefined ? Math.min(2, n(el.puntas, 'puntas')) : 1;
      objs.push({ t: 'linea', x1: X(a[0]), y1: Y(a[1]), x2: X(b[0]), y2: Y(b[1]), flecha: puntas, ...estilo(el, NEGRO, tipo === 'linea' || tipo === 'segmento' ? 2 : 2.5) });
      return;
    }
    if (tipo === 'punto') {
      const [x, y] = pp(el.en, 'en');
      const r = el.tam ? n(el.tam, 'tam') / 2 : 4;
      objs.push({ t: 'elipse', x: r1(X(x) - r), y: r1(Y(y) - r), w: 2 * r, h: 2 * r, c: color(el.color, NEGRO), g: 1, relleno: 'solido' });
      return;
    }
    if (tipo === 'poligono' || tipo === 'polígono' || tipo === 'triangulo') {
      const q = (el.puntos || []).map((v) => pp(v, 'puntos')).map(([x, y]) => [X(x), Y(y)]);
      if (q.length < 3) throw new Error(tr("{0}: hacen falta al menos 3 puntos", que));
      objs.push({ t: 'poli', cerrado: el.cerrado !== false, p: q, ...estilo(el, NEGRO), ...(el.relleno ? { relleno: el.relleno === 'solido' ? 'solido' : 'suave' } : {}) });
      return;
    }
    if (tipo === 'rect' || tipo === 'rectangulo' || tipo === 'rectángulo') {
      const [a, b] = [pp(el.de, 'de'), pp(el.a, 'a')];
      const x1 = Math.min(X(a[0]), X(b[0])), x2 = Math.max(X(a[0]), X(b[0])), y1 = Math.min(Y(a[1]), Y(b[1])), y2 = Math.max(Y(a[1]), Y(b[1]));
      objs.push({ t: 'rect', x: x1, y: y1, w: r1(x2 - x1), h: r1(y2 - y1), ...estilo(el, NEGRO), ...(el.relleno ? { relleno: el.relleno === 'solido' ? 'solido' : 'suave' } : {}) });
      return;
    }
    if (tipo === 'circulo' || tipo === 'círculo' || tipo === 'elipse') {
      const [x, y] = pp(el.centro, 'centro');
      const [rx, ry] = el.radios ? pp(el.radios, 'radios') : [n(el.radio, 'radio'), n(el.radio, 'radio')];
      objs.push({ t: 'elipse', x: r1(X(x) - rx * kx), y: r1(Y(y) - ry * ky), w: r1(2 * rx * kx), h: r1(2 * ry * ky), ...estilo(el, NEGRO), ...(el.relleno ? { relleno: el.relleno === 'solido' ? 'solido' : 'suave' } : {}) });
      return;
    }
    if (tipo === 'formula' || tipo === 'fórmula' || tipo === 'texto' || tipo === 'etiqueta') {
      const [x, y] = pp(el.en, 'en');
      const s = el.tam ? Math.max(8, Math.min(60, n(el.tam, 'tam'))) : tipo === 'texto' ? 16 : 18;
      const o = tipo === 'texto'
        ? { t: 'texto', txt: String(el.txt || el.texto || ''), s, c: color(el.color, NEGRO) }
        : { t: 'formula', tex: String(el.tex || el.formula || ''), s, c: color(el.color, NEGRO), bloque: false };
      objs.push(ponerCentrado(o, X(x), Y(y)));
      return;
    }
    avisos.push(tr("{0}: tipo desconocido, se ignora", que));
  });
  if (!objs.length) throw new Error(tr('No salió nada que dibujar') + (avisos.length ? ': ' + avisos.join('; ') : ''));
  return { objs, avisos };
}
