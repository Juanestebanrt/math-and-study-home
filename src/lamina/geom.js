// Geometría pura de la lámina: cajas, impacto, guías de alineación, espaciado igual,
// reconocimiento de formas dibujadas a mano y maquetación de texto con fórmulas.
// No depende del DOM, así que se prueba en Node.

export const CAJAS = ['rect', 'elipse', 'imagen'];
export const LINEAS = ['linea'];
export const PUNTOS = ['trazo', 'poli'];

/* ---------- Cajas ---------- */

export function cajaPuntos(p) {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const [x, y] of p) { if (x < x0) x0 = x; if (y < y0) y0 = y; if (x > x1) x1 = x; if (y > y1) y1 = y; }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Caja de un objeto en coordenadas de la lámina (sin contar el grosor del trazo).
// Texto y fórmula usan _w y _h, que calcula el editor al maquetarlos.
export function caja(o) {
  switch (o.t) {
    case 'linea': return { x: Math.min(o.x1, o.x2), y: Math.min(o.y1, o.y2), w: Math.abs(o.x2 - o.x1), h: Math.abs(o.y2 - o.y1) };
    case 'trazo': case 'poli': return cajaPuntos(o.p);
    case 'texto': case 'formula': return { x: o.x, y: o.y, w: o._w || 0, h: o._h || 0 };
    default: return { x: o.x, y: o.y, w: o.w, h: o.h };
  }
}

export function cajaVarios(objs) {
  if (!objs.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of objs) {
    const c = caja(o);
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h);
  }
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

// Caja que incluye el grosor del trazo y las puntas de flecha (para recortar al guardar).
export function cajaVisible(o) {
  const c = caja(o);
  const m = (o.g || 0) / 2 + (o.t === 'linea' && o.flecha ? 6 + (o.g || 2) * 2 : 0) + 1;
  return { x: c.x - m, y: c.y - m, w: c.w + 2 * m, h: c.h + 2 * m };
}

export function seCortan(a, b) {
  return a.x <= b.x + b.w && b.x <= a.x + a.w && a.y <= b.y + b.h && b.y <= a.y + a.h;
}

export function contiene(a, b) {
  return b.x >= a.x && b.y >= a.y && b.x + b.w <= a.x + a.w && b.y + b.h <= a.y + a.h;
}

/* ---------- Impacto (clic sobre un objeto) ---------- */

export function distSegmento(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1, dy = y2 - y1;
  const l = dx * dx + dy * dy;
  const t = l ? Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / l)) : 0;
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function distPolilinea(px, py, p, cerrada) {
  let d = Infinity;
  for (let i = 1; i < p.length; i++) d = Math.min(d, distSegmento(px, py, p[i - 1][0], p[i - 1][1], p[i][0], p[i][1]));
  if (cerrada && p.length > 2) d = Math.min(d, distSegmento(px, py, p[p.length - 1][0], p[p.length - 1][1], p[0][0], p[0][1]));
  if (p.length === 1) d = Math.hypot(px - p[0][0], py - p[0][1]);
  return d;
}

function dentroPoligono(px, py, p) {
  let dentro = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    const [xi, yi] = p[i], [xj, yj] = p[j];
    if ((yi > py) !== (yj > py) && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

// tol: tolerancia en unidades de la lámina (ya dividida por el zoom).
export function toca(o, x, y, tol) {
  const g = (o.g || 0) / 2;
  switch (o.t) {
    case 'linea': return distSegmento(x, y, o.x1, o.y1, o.x2, o.y2) <= tol + g;
    case 'trazo': return distPolilinea(x, y, o.p, false) <= tol + g;
    case 'poli':
      if (distPolilinea(x, y, o.p, o.cerrado) <= tol + g) return true;
      return !!(o.cerrado && o.relleno && dentroPoligono(x, y, o.p));
    case 'rect': {
      const dentro = x >= o.x && x <= o.x + o.w && y >= o.y && y <= o.y + o.h;
      if (dentro && o.relleno) return true;
      const borde = x >= o.x - tol - g && x <= o.x + o.w + tol + g && y >= o.y - tol - g && y <= o.y + o.h + tol + g;
      const lejos = x > o.x + tol + g && x < o.x + o.w - tol - g && y > o.y + tol + g && y < o.y + o.h - tol - g;
      return borde && !lejos;
    }
    case 'elipse': {
      const rx = o.w / 2, ry = o.h / 2, cx = o.x + rx, cy = o.y + ry;
      if (rx < 1 || ry < 1) return Math.hypot(x - cx, y - cy) <= tol + Math.max(rx, ry);
      const r = Math.hypot((x - cx) / rx, (y - cy) / ry);
      if (r <= 1 && o.relleno) return true;
      return Math.abs(r - 1) * Math.min(rx, ry) <= tol + g;
    }
    default: {
      const c = caja(o);
      return x >= c.x - tol && x <= c.x + c.w + tol && y >= c.y - tol && y <= c.y + c.h + tol;
    }
  }
}

/* ---------- Mover y escalar ---------- */

export function mover(o, dx, dy) {
  switch (o.t) {
    case 'linea': o.x1 += dx; o.y1 += dy; o.x2 += dx; o.y2 += dy; break;
    case 'trazo': case 'poli': for (const q of o.p) { q[0] += dx; q[1] += dy; } break;
    default: o.x += dx; o.y += dy;
  }
}

// Lleva el objeto de la caja "de" a la caja "a" (escalado independiente en x e y).
// Texto: cambia el ancho de ajuste; si escala = true, también el tamaño de letra.
// Fórmula: cambia el tamaño de letra (mantiene proporción).
export function encajar(o, de, a, escalaLetra) {
  const sx = de.w ? a.w / de.w : 1, sy = de.h ? a.h / de.h : 1;
  const X = (x) => a.x + (x - de.x) * sx, Y = (y) => a.y + (y - de.y) * sy;
  switch (o.t) {
    case 'linea': [o.x1, o.y1, o.x2, o.y2] = [X(o.x1), Y(o.y1), X(o.x2), Y(o.y2)]; break;
    case 'trazo': case 'poli': for (const q of o.p) { q[0] = X(q[0]); q[1] = Y(q[1]); } break;
    case 'texto': {
      const c = caja(o);
      const nx = X(c.x), ny = Y(c.y);
      if (escalaLetra) {
        const f = Math.max(sx, sy);
        o.s = Math.max(6, Math.round(o.s * f * 10) / 10);
        if (o.w) o.w = Math.max(20, o.w * sx);
      } else o.w = Math.max(20, c.w * sx);
      o.x = nx; o.y = ny;
      break;
    }
    case 'formula': {
      const c = caja(o);
      const f = Math.max(Math.abs(sx), Math.abs(sy));
      o.s = Math.max(6, Math.round(o.s * f * 10) / 10);
      o.x = X(c.x); o.y = Y(c.y);
      break;
    }
    default: o.x = X(o.x); o.y = Y(o.y); o.w = Math.abs(o.w * sx); o.h = Math.abs(o.h * sy);
  }
}

/* ---------- Guías inteligentes ---------- */

// Líneas de referencia de una caja: bordes y centro.
function lineasX(c) { return [c.x, c.x + c.w / 2, c.x + c.w]; }
function lineasY(c) { return [c.y, c.y + c.h / 2, c.y + c.h]; }

// Calcula el ajuste para una caja que se mueve.
//   mov: caja en movimiento; otras: cajas de los demás objetos; extra: {xs:[], ys:[]} líneas fijas (centro de la página).
//   tol: distancia de atracción. lados: qué bordes pueden imantarse, por defecto los tres de cada eje
//   (al redimensionar solo el borde que se arrastra).
// Devuelve { dx, dy, guias: [{x1,y1,x2,y2}], espacios: [{x1,y1,x2,y2}] } con dx/dy ya aplicables.
export function ajustar(mov, otras, extra, tol, lados) {
  const ladosX = (lados && lados.x) || [0, 1, 2];
  const ladosY = (lados && lados.y) || [0, 1, 2];
  const mx = lineasX(mov), my = lineasY(mov);

  const mejor = (eje) => {
    const propias = eje === 'x' ? mx : my;
    const usar = eje === 'x' ? ladosX : ladosY;
    let best = null;
    const probar = (obj, d, prio, tipo) => {
      if (Math.abs(d) > tol) return;
      const s = Math.abs(d) - prio * 0.01;
      if (!best || s < best.s) best = { d, s, tipo };
    };
    for (const o of otras) {
      const ls = eje === 'x' ? lineasX(o) : lineasY(o);
      for (const i of usar) for (const l of ls) probar(o, l - propias[i], 1, 'alin');
    }
    for (const l of (extra && extra[eje + 's']) || []) for (const i of usar) probar(null, l - propias[i], 0.5, 'alin');
    // Espaciado igual: solo al mover (los tres lados disponibles).
    if (!lados) for (const c of candidatosEspacio(mov, otras, eje)) probar(null, c.d, 0, 'espacio');
    return best;
  };

  const bx = mejor('x'), by = mejor('y');
  const dx = bx ? bx.d : 0, dy = by ? by.d : 0;
  const fin = { x: mov.x + dx, y: mov.y + dy, w: mov.w, h: mov.h };
  return { dx, dy, ...guiasDe(fin, otras, extra), snapX: !!bx, snapY: !!by };
}

// Posiciones (como desplazamientos d) en las que la caja quedaría a la misma distancia de
// sus vecinas que otras parejas de la misma fila, o justo en medio de dos vecinas.
function candidatosEspacio(mov, otras, eje) {
  const X = eje === 'x';
  const ini = (c) => (X ? c.x : c.y), fin = (c) => (X ? c.x + c.w : c.y + c.h);
  const solapa = (c) => (X ? c.y < mov.y + mov.h && mov.y < c.y + c.h : c.x < mov.x + mov.w && mov.x < c.x + c.w);
  const fila = otras.filter(solapa).sort((a, b) => ini(a) - ini(b));
  const out = [];
  if (!fila.length) return out;
  const huecos = [];
  for (let i = 0; i < fila.length; i++) for (let j = i + 1; j < fila.length; j++) {
    const g = ini(fila[j]) - fin(fila[i]);
    // solo parejas contiguas (nada en medio)
    if (g > 0 && !fila.some((k, n) => n !== i && n !== j && ini(k) >= fin(fila[i]) && fin(k) <= ini(fila[j]))) huecos.push(g);
  }
  const m0 = ini(mov), m1 = fin(mov), tam = m1 - m0;
  const izq = fila.filter((c) => fin(c) <= m0 + tam / 2).sort((a, b) => fin(b) - fin(a))[0];
  const der = fila.filter((c) => ini(c) >= m1 - tam / 2).sort((a, b) => ini(a) - ini(b))[0];
  for (const g of huecos) {
    if (izq) out.push({ d: fin(izq) + g - m0 });
    if (der) out.push({ d: ini(der) - g - m1 });
  }
  if (izq && der && ini(der) - fin(izq) > tam) out.push({ d: (fin(izq) + ini(der) - tam) / 2 - m0 });
  return out;
}

// Guías que se dibujan para una caja ya colocada: líneas de alineación que coinciden y
// marcas de espaciado igual.
export function guiasDe(c, otras, extra) {
  const guias = [];
  const E = 0.5;
  const cx = lineasX(c), cy = lineasY(c);
  for (const [i, l] of cx.entries()) {
    const quienes = otras.filter((o) => lineasX(o).some((v) => Math.abs(v - l) < E));
    const enExtra = ((extra && extra.xs) || []).some((v) => Math.abs(v - l) < E);
    if (!quienes.length && !enExtra) continue;
    let y0 = c.y, y1 = c.y + c.h;
    for (const o of quienes) { y0 = Math.min(y0, o.y); y1 = Math.max(y1, o.y + o.h); }
    if (enExtra && !quienes.length) { y0 -= 40; y1 += 40; }
    guias.push({ x1: l, y1: y0, x2: l, y2: y1, centro: i === 1 });
  }
  for (const [i, l] of cy.entries()) {
    const quienes = otras.filter((o) => lineasY(o).some((v) => Math.abs(v - l) < E));
    const enExtra = ((extra && extra.ys) || []).some((v) => Math.abs(v - l) < E);
    if (!quienes.length && !enExtra) continue;
    let x0 = c.x, x1 = c.x + c.w;
    for (const o of quienes) { x0 = Math.min(x0, o.x); x1 = Math.max(x1, o.x + o.w); }
    if (enExtra && !quienes.length) { x0 -= 40; x1 += 40; }
    guias.push({ x1: x0, y1: l, x2: x1, y2: l, centro: i === 1 });
  }
  return { guias, espacios: [...espaciosIguales(c, otras, 'x'), ...espaciosIguales(c, otras, 'y')] };
}

// Si la caja está a la misma distancia de una vecina que alguna otra pareja de su fila,
// devuelve los segmentos de esas distancias para dibujarlos.
function espaciosIguales(c, otras, eje) {
  const X = eje === 'x';
  const ini = (k) => (X ? k.x : k.y), fin = (k) => (X ? k.x + k.w : k.y + k.h);
  const solapa = (k) => (X ? k.y < c.y + c.h && c.y < k.y + k.h : k.x < c.x + c.w && c.x < k.x + k.w);
  const fila = [...otras.filter(solapa), c].sort((a, b) => ini(a) - ini(b));
  const pares = [];
  for (let i = 1; i < fila.length; i++) {
    const g = ini(fila[i]) - fin(fila[i - 1]);
    if (g > 0.5) pares.push({ a: fila[i - 1], b: fila[i], g });
  }
  const mios = pares.filter((p) => p.a === c || p.b === c);
  const out = [];
  for (const m of mios) {
    const iguales = pares.filter((p) => Math.abs(p.g - m.g) < 0.5);
    if (iguales.length < 2) continue;
    for (const p of iguales) {
      if (X) {
        const y = (Math.max(p.a.y, p.b.y) + Math.min(p.a.y + p.a.h, p.b.y + p.b.h)) / 2;
        out.push({ x1: fin(p.a), y1: y, x2: ini(p.b), y2: y, g: p.g });
      } else {
        const x = (Math.max(p.a.x, p.b.x) + Math.min(p.a.x + p.a.w, p.b.x + p.b.w)) / 2;
        out.push({ x1: x, y1: fin(p.a), x2: x, y2: ini(p.b), g: p.g });
      }
    }
  }
  // quitar duplicados
  return out.filter((s, i) => out.findIndex((t) => t.x1 === s.x1 && t.y1 === s.y1 && t.x2 === s.x2 && t.y2 === s.y2) === i);
}

// Puntos a los que se imanta el extremo de una línea: esquinas, centros y puntos medios de
// los lados de las cajas, y extremos de otras líneas.
export function puntosAncla(objs) {
  const out = [];
  for (const o of objs) {
    if (o.t === 'linea') { out.push([o.x1, o.y1], [o.x2, o.y2], [(o.x1 + o.x2) / 2, (o.y1 + o.y2) / 2]); continue; }
    if (o.t === 'poli') {
      for (const q of o.p) out.push([q[0], q[1]]);
      const n = o.p.length, lados = o.cerrado ? n : n - 1;
      for (let i = 0; i < lados; i++) { const a = o.p[i], b = o.p[(i + 1) % n]; out.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]); }
      if (o.cerrado) out.push([o.p.reduce((s, q) => s + q[0], 0) / n, o.p.reduce((s, q) => s + q[1], 0) / n]); // centroide
      continue;
    }
    const c = caja(o);
    if (o.t === 'trazo') continue;
    const xs = lineasX(c), ys = lineasY(c);
    for (const x of xs) for (const y of ys) out.push([x, y]);
  }
  return out;
}

// Ajusta un punto suelto (extremo de línea, esquina al dibujar una forma).
// Primero a un ancla cercana; si no, a las líneas de alineación de x e y por separado.
export function ajustarPunto(x, y, objs, extra, tol) {
  let best = null;
  for (const [ax, ay] of puntosAncla(objs)) {
    const d = Math.hypot(ax - x, ay - y);
    if (d <= tol && (!best || d < best.d)) best = { d, x: ax, y: ay };
  }
  if (best) return { x: best.x, y: best.y, ancla: true, guias: [] };
  const p = { x, y, w: 0, h: 0 };
  const r = ajustar(p, objs.map(caja), extra, tol, { x: [0], y: [0] });
  return { x: x + r.dx, y: y + r.dy, ancla: false, guias: r.guias };
}

// Con Mayús, el extremo gira en pasos de 15°.
export function anguloFijo(x0, y0, x, y) {
  const a = Math.atan2(y - y0, x - x0);
  const paso = Math.PI / 12;
  const b = Math.round(a / paso) * paso;
  const r = Math.hypot(x - x0, y - y0);
  return { x: x0 + r * Math.cos(b), y: y0 + r * Math.sin(b) };
}

/* ---------- Alinear y distribuir varios objetos ---------- */

export function alinear(objs, modo) {
  const total = cajaVarios(objs);
  for (const o of objs) {
    const c = caja(o);
    let dx = 0, dy = 0;
    if (modo === 'izq') dx = total.x - c.x;
    if (modo === 'centroX') dx = total.x + total.w / 2 - (c.x + c.w / 2);
    if (modo === 'der') dx = total.x + total.w - (c.x + c.w);
    if (modo === 'arriba') dy = total.y - c.y;
    if (modo === 'centroY') dy = total.y + total.h / 2 - (c.y + c.h / 2);
    if (modo === 'abajo') dy = total.y + total.h - (c.y + c.h);
    mover(o, dx, dy);
  }
}

// grupos: lista de listas de objetos (cada grupo se trata como una pieza).
export function distribuir(grupos, eje) {
  if (grupos.length < 3) return;
  const X = eje === 'x';
  const piezas = grupos.map((g) => ({ g, c: cajaVarios(g) })).sort((a, b) => (X ? a.c.x - b.c.x : a.c.y - b.c.y));
  const ini = (c) => (X ? c.x : c.y), tam = (c) => (X ? c.w : c.h);
  const primero = piezas[0].c, ultimo = piezas[piezas.length - 1].c;
  const libre = ini(ultimo) + tam(ultimo) - ini(primero) - piezas.reduce((s, p) => s + tam(p.c), 0);
  const hueco = libre / (piezas.length - 1);
  let pos = ini(primero) + tam(primero) + hueco;
  for (const p of piezas.slice(1, -1)) {
    const d = pos - ini(p.c);
    for (const o of p.g) mover(o, X ? d : 0, X ? 0 : d);
    pos += tam(p.c) + hueco;
  }
}

/* ---------- Formas dibujadas a mano ---------- */

function rdp(p, eps) {
  if (p.length < 3) return p.slice();
  const [x1, y1] = p[0], [x2, y2] = p[p.length - 1];
  let dmax = 0, idx = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = distSegmento(p[i][0], p[i][1], x1, y1, x2, y2);
    if (d > dmax) { dmax = d; idx = i; }
  }
  if (dmax <= eps) return [p[0], p[p.length - 1]];
  const a = rdp(p.slice(0, idx + 1), eps), b = rdp(p.slice(idx), eps);
  return a.slice(0, -1).concat(b);
}

function longitud(p) {
  let l = 0;
  for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]);
  return l;
}

// Vértices de una figura cerrada: simplifica, quita esquinas casi rectas (ángulo ~180°)
// y une vértices muy próximos.
function vertices(p, diag) {
  let v = rdp(p, diag * 0.07);
  if (v.length > 1 && Math.hypot(v[0][0] - v[v.length - 1][0], v[0][1] - v[v.length - 1][1]) < diag * 0.2) v = v.slice(0, -1);
  let cambio = true;
  while (cambio && v.length > 3) {
    cambio = false;
    for (let i = 0; i < v.length; i++) {
      const a = v[(i - 1 + v.length) % v.length], b = v[i], c = v[(i + 1) % v.length];
      const ang = Math.abs(Math.atan2(c[1] - b[1], c[0] - b[0]) - Math.atan2(b[1] - a[1], b[0] - a[0]));
      const giro = Math.min(ang, 2 * Math.PI - ang);
      const corto = Math.hypot(b[0] - a[0], b[1] - a[1]) < diag * 0.12;
      if (giro < 0.45 || corto) { v.splice(i, 1); cambio = true; break; }
    }
  }
  return v;
}

// Intenta convertir un trazo a mano en una forma limpia. Devuelve un objeto parcial
// ({t:'linea'|'rect'|'elipse'|'poli', ...geometría}) o null si no se parece a nada.
export function reconocer(p) {
  if (!p || p.length < 5) return null;
  const c = cajaPuntos(p);
  const diag = Math.hypot(c.w, c.h);
  if (diag < 20) return null;
  const largo = longitud(p);
  const [xa, ya] = p[0], [xb, yb] = p[p.length - 1];
  const cuerda = Math.hypot(xb - xa, yb - ya);

  // Línea: casi tan corta como la recta entre sus extremos.
  if (largo / Math.max(cuerda, 1) < 1.08) {
    let x2 = xb, y2 = yb;
    const ang = Math.atan2(yb - ya, xb - xa);
    const paso = Math.PI / 12;
    const b = Math.round(ang / paso) * paso;
    if (Math.abs(b - ang) < 0.07) { x2 = xa + cuerda * Math.cos(b); y2 = ya + cuerda * Math.sin(b); }
    return { t: 'linea', x1: xa, y1: ya, x2, y2 };
  }

  const cerrada = cuerda < Math.max(0.25 * diag, 12) || cuerda < largo * 0.12;
  if (!cerrada) return null;

  // Elipse: radio normalizado constante respecto al centro de la caja.
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2, rx = c.w / 2, ry = c.h / 2;
  let err = 0;
  for (const [x, y] of p) err += Math.abs(Math.hypot((x - cx) / (rx || 1), (y - cy) / (ry || 1)) - 1);
  err /= p.length;

  const v = vertices(p, diag);
  if (v.length === 3 && err > 0.1) return { t: 'poli', cerrado: true, p: v.map((q) => [q[0], q[1]]) };
  if (v.length === 4 && err > 0.08) {
    const rectos = v.every((q, i) => {
      const r = v[(i + 1) % 4];
      const a = Math.abs(Math.atan2(r[1] - q[1], r[0] - q[0]));
      const m = Math.min(a % (Math.PI / 2), Math.PI / 2 - (a % (Math.PI / 2)));
      return m < 0.25;
    });
    if (rectos) {
      const k = cajaPuntos(v);
      return { t: 'rect', x: k.x, y: k.y, w: k.w, h: k.h };
    }
    return { t: 'poli', cerrado: true, p: v.map((q) => [q[0], q[1]]) };
  }
  if (err < 0.16) {
    let w = c.w, h = c.h;
    if (Math.abs(w - h) / Math.max(w, h) < 0.15) w = h = (w + h) / 2; // casi círculo -> círculo
    return { t: 'elipse', x: cx - w / 2, y: cy - h / 2, w, h };
  }
  if (v.length >= 3 && v.length <= 6) return { t: 'poli', cerrado: true, p: v.map((q) => [q[0], q[1]]) };
  return null;
}

// Suaviza un trazo a mano quitando puntos redundantes (para guardar menos).
export function simplificarTrazo(p) {
  if (p.length < 3) return p;
  return rdp(p, 0.35).map(([x, y]) => [Math.round(x * 10) / 10, Math.round(y * 10) / 10]);
}

/* ---------- Texto con fórmulas $...$ ---------- */

// Divide un texto en trozos { tipo: 'texto'|'formula', v }. "\$" es un dólar literal.
export function trozos(txt) {
  const out = [];
  let buf = '', i = 0;
  while (i < txt.length) {
    const ch = txt[i];
    if (ch === '\\' && txt[i + 1] === '$') { buf += '$'; i += 2; continue; }
    if (ch === '$') {
      const j = txt.indexOf('$', i + 1);
      if (j > i + 1) {
        if (buf) out.push({ tipo: 'texto', v: buf });
        buf = '';
        out.push({ tipo: 'formula', v: txt.slice(i + 1, j) });
        i = j + 1;
        continue;
      }
    }
    buf += ch;
    i++;
  }
  if (buf) out.push({ tipo: 'texto', v: buf });
  return out;
}

// Maqueta un texto con fórmulas en líneas.
//   txt, s (tamaño de letra), ancho (null = sin ajuste), medir(texto) -> ancho en px,
//   formula(tex) -> { w, alto, prof } en px (alto sobre la línea base, prof por debajo).
// Devuelve { w, h, lineas: [{ y (línea base), piezas: [{tipo, x, v, f?}] }] }.
export function maquetar(txt, s, ancho, medir, formula, alin) {
  const asc = s * 0.82, desc = s * 0.26, inter = s * 0.28;
  const parrafos = txt.split('\n');
  const lineas = [];
  for (const par of parrafos) {
    // Palabras y fórmulas como unidades que no se parten; los espacios son separadores.
    const unidades = [];
    for (const t of trozos(par)) {
      if (t.tipo === 'formula') { unidades.push({ tipo: 'formula', v: t.v, f: formula(t.v) }); continue; }
      for (const pieza of t.v.split(/( +)/)) if (pieza) unidades.push({ tipo: /^ +$/.test(pieza) ? 'esp' : 'texto', v: pieza });
    }
    let linea = [], xw = 0;
    const cerrar = () => {
      while (linea.length && linea[linea.length - 1].tipo === 'esp') { xw -= linea[linea.length - 1].w; linea.pop(); }
      lineas.push({ piezas: linea, w: xw });
      linea = []; xw = 0;
    };
    for (const u of unidades) {
      u.w = u.tipo === 'formula' ? u.f.w : medir(u.v);
      if (ancho && xw + u.w > ancho && linea.some((q) => q.tipo !== 'esp')) {
        cerrar();
        if (u.tipo === 'esp') continue;
      }
      if (u.tipo === 'esp' && !linea.length && lineas.length && ancho) continue;
      u.x = xw;
      linea.push(u);
      xw += u.w;
    }
    cerrar();
  }
  // Juntar texto contiguo de una línea en una sola pieza y calcular alturas.
  let y = 0, wmax = 0;
  for (const l of lineas) {
    let a = asc, d = desc;
    const piezas = [];
    for (const u of l.piezas) {
      if (u.tipo === 'formula') { a = Math.max(a, u.f.alto); d = Math.max(d, u.f.prof); piezas.push({ tipo: 'formula', x: u.x, v: u.v, f: u.f }); continue; }
      const ult = piezas[piezas.length - 1];
      if (ult && ult.tipo === 'texto') ult.v += u.v; else piezas.push({ tipo: 'texto', x: u.x, v: u.v });
    }
    const quitar = piezas.length && piezas[piezas.length - 1].tipo === 'texto';
    if (quitar) piezas[piezas.length - 1].v = piezas[piezas.length - 1].v.replace(/ +$/, '');
    l.piezas = piezas.filter((q) => q.tipo !== 'texto' || q.v.length);
    l.y = y + a;
    y += a + d + (l === lineas[lineas.length - 1] ? 0 : inter * 0.6);
    wmax = Math.max(wmax, l.w);
  }
  const W = ancho || wmax;
  if (alin && alin !== 'izq') {
    for (const l of lineas) {
      const sobra = W - l.w;
      const d = alin === 'centro' ? sobra / 2 : sobra;
      for (const q of l.piezas) q.x += d;
    }
  }
  return { w: Math.max(W, s * 0.5), h: Math.max(y, asc + desc), lineas };
}

/* ---------- Simetría ---------- */

// Refleja un objeto respecto a la recta x = c (eje 'x') o y = c (eje 'y'). Devuelve el mismo objeto.
// Textos y fórmulas se recolocan en su sitio simétrico sin dar la vuelta a las letras.
export function reflejar(o, eje, c) {
  const X = eje === 'x';
  const f = (v) => 2 * c - v;
  switch (o.t) {
    case 'linea':
      if (X) { o.x1 = f(o.x1); o.x2 = f(o.x2); } else { o.y1 = f(o.y1); o.y2 = f(o.y2); }
      break;
    case 'trazo': case 'poli':
      for (const q of o.p) { if (X) q[0] = f(q[0]); else q[1] = f(q[1]); }
      break;
    case 'texto': case 'formula': {
      const k = caja(o);
      if (X) o.x = f(k.x + k.w); else o.y = f(k.y + k.h);
      break;
    }
    default:
      if (X) o.x = f(o.x + o.w); else o.y = f(o.y + o.h);
      if (o.t === 'imagen') { if (X) o.vx = !o.vx; else o.vy = !o.vy; }
  }
  return o;
}

// Desplazamiento que deja la caja "mov" en el sitio simétrico de alguna otra respecto a los ejes.
//   ejes: [{ eje: 'x'|'y', c }]. Devuelve { dx, dy } (0 si no hay nada cerca).
export function ajustarSimetrico(mov, otras, ejes, tol) {
  let dx = 0, dy = 0, bx = tol + 1, by = tol + 1;
  const mcx = mov.x + mov.w / 2, mcy = mov.y + mov.h / 2;
  for (const { eje, c } of ejes) {
    for (const o of otras) {
      const ocx = o.x + o.w / 2, ocy = o.y + o.h / 2;
      if (eje === 'x') {
        const d = 2 * c - ocx - mcx;
        if (Math.abs(d) < bx && Math.abs(d) <= tol) { bx = Math.abs(d); dx = d; }
      } else {
        const d = 2 * c - ocy - mcy;
        if (Math.abs(d) < by && Math.abs(d) <= tol) { by = Math.abs(d); dy = d; }
      }
    }
  }
  return { dx, dy };
}

// Parejas simétricas (para dibujar la guía): la caja c y cada otra que sea su reflejo.
export function parejasSimetricas(c, otras, ejes) {
  const out = [];
  const cx = c.x + c.w / 2, cy = c.y + c.h / 2;
  for (const { eje, c: k } of ejes) {
    for (const o of otras) {
      const ox = o.x + o.w / 2, oy = o.y + o.h / 2;
      if (eje === 'x' && Math.abs(2 * k - ox - cx) < 0.6 && Math.abs(oy - cy) < 0.6) out.push({ eje, k, a: [cx, cy], b: [ox, oy] });
      if (eje === 'y' && Math.abs(2 * k - oy - cy) < 0.6 && Math.abs(ox - cx) < 0.6) out.push({ eje, k, a: [cx, cy], b: [ox, oy] });
    }
  }
  return out;
}

// Igualar tamaño al redimensionar: ancho/alto de otra caja cercano al actual.
export function igualarTam(w, h, otras, tol) {
  let rw = null, rh = null, bw = tol + 1, bh = tol + 1;
  for (const o of otras) {
    if (o.w > 2 && Math.abs(o.w - w) < bw && Math.abs(o.w - w) <= tol) { bw = Math.abs(o.w - w); rw = o; }
    if (o.h > 2 && Math.abs(o.h - h) < bh && Math.abs(o.h - h) <= tol) { bh = Math.abs(o.h - h); rh = o; }
  }
  return { w: rw ? rw.w : null, h: rh ? rh.h : null, refW: rw, refH: rh };
}
