// Objetos de la lámina -> SVG (el mismo código pinta el editor y el archivo guardado).
import { caja, cajaVisible, maquetar } from './geom.js';

export const FUENTE = "'Segoe UI', Helvetica, Arial, sans-serif";
export const COLORES = ['#1f1f1f', '#d62828', '#1e5bd8', '#2a9d3c', '#f2a900', '#8e44ad', '#8a8a8a', '#ffffff'];

export function esc(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
const r1 = (n) => Math.round(n * 10) / 10;

// Motor que necesita el dibujado: fórmulas (tex2svg) y medida de texto.
export class Motor {
  constructor(tex2svg, medir) {
    this.tex2svg = tex2svg;
    this.medir = medir; // (texto, tamaño, negrita) -> ancho px
    this.cache = new Map();
  }

  // Fórmula a tamaño s px. Devuelve { inner, vb, w, h, alto, prof, error }.
  formula(tex, bloque, s) {
    const k = (bloque ? 'B' : 'I') + tex;
    let f = this.cache.get(k);
    if (!f) {
      let r;
      try { r = this.tex2svg(tex, bloque); } catch (e) { r = this.tex2svg('\\text{?}', false); r.error = String(e.message || e); }
      const vb = /viewBox="([^"]+)"/.exec(r.svg);
      const inner = r.svg.replace(/^<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
      f = { inner, vb: vb ? vb[1] : '0 0 1 1', w: r.w, h: r.h, y0: r.y0, error: r.error };
      if (this.cache.size > 500) this.cache.clear();
      this.cache.set(k, f);
    }
    return { inner: f.inner, vb: f.vb, w: f.w * s, h: f.h * s, alto: -f.y0 * s, prof: (f.h + f.y0) * s, error: f.error };
  }

  // Calcula _w/_h (y la maquetación) de textos y fórmulas.
  preparar(o) {
    if (o.t === 'formula') {
      const f = this.formula(o.tex, o.bloque !== false, o.s);
      o._w = f.w; o._h = f.h; o._f = f;
    } else if (o.t === 'texto') {
      const clave = [o.txt, o.s, o.w || 0, o.negrita ? 1 : 0, o.alin || 'izq'].join('\u0001');
      if (o._clave !== clave) {
        const negrita = !!o.negrita;
        o._lay = maquetar(o.txt || ' ', o.s, o.w || null, (t) => this.medir(t, o.s, negrita), (tex) => this.formula(tex, false, o.s), o.alin);
        o._clave = clave;
      }
      o._w = o._lay.w; o._h = o._lay.h;
    }
    return o;
  }
}

function trazoAttrs(o) {
  const a = [`stroke="${o.c}"`, `stroke-width="${o.g}"`, 'stroke-linecap="round"', 'stroke-linejoin="round"'];
  if (o.disc === 'puntos') a.push(`stroke-dasharray="0.01 ${r1(o.g * 2.2)}"`);
  else if (o.disc) a.push(`stroke-dasharray="${r1(o.g * 3)} ${r1(o.g * 2.6)}"`);
  return a.join(' ');
}

function relleno(o) {
  if (!o.relleno) return 'fill="none"';
  if (o.relleno === 'solido') return `fill="${o.c}"`;
  return `fill="${o.c}" fill-opacity="0.16"`;
}

export function puntaFlecha(x1, y1, x2, y2, g) {
  const L = 7 + g * 2.4, W = L * 0.42;
  const a = Math.atan2(y2 - y1, x2 - x1);
  const bx = x2 - L * Math.cos(a), by = y2 - L * Math.sin(a);
  const nx = -Math.sin(a) * W, ny = Math.cos(a) * W;
  return { d: `M${r1(x2)} ${r1(y2)}L${r1(bx + nx)} ${r1(by + ny)}L${r1(bx - nx)} ${r1(by - ny)}Z`, bx, by, L };
}

function caminoSuave(p) {
  if (p.length === 1) return `M${p[0][0]} ${p[0][1]}l0.01 0`;
  if (p.length === 2) return `M${p[0][0]} ${p[0][1]}L${p[1][0]} ${p[1][1]}`;
  let d = `M${p[0][0]} ${p[0][1]}`;
  for (let i = 1; i < p.length - 1; i++) {
    const mx = r1((p[i][0] + p[i + 1][0]) / 2), my = r1((p[i][1] + p[i + 1][1]) / 2);
    d += `Q${p[i][0]} ${p[i][1]} ${mx} ${my}`;
  }
  const u = p[p.length - 1];
  return d + `L${u[0]} ${u[1]}`;
}

// Imagen volteada (espejo): se da la vuelta alrededor de su centro.
function volteo(o) {
  if (!o.vx && !o.vy) return '';
  const cx = r1(o.x + o.w / 2), cy = r1(o.y + o.h / 2);
  return ` transform="translate(${cx} ${cy}) scale(${o.vx ? -1 : 1} ${o.vy ? -1 : 1}) translate(${-cx} ${-cy})"`;
}

function svgFormula(f, x, y, color) {
  const inner = f.inner.replace(/currentColor/g, color);
  return `<svg x="${r1(x)}" y="${r1(y)}" width="${r1(f.w)}" height="${r1(f.h)}" viewBox="${f.vb}" overflow="visible">${inner}</svg>`;
}

// SVG de un objeto. motor ya debe haber preparado textos y fórmulas.
export function objetoSvg(o, motor, imagenes) {
  switch (o.t) {
    case 'rect': {
      const rx = o.redondo ? Math.min(12, o.w / 4, o.h / 4) : 0;
      return `<rect x="${r1(o.x)}" y="${r1(o.y)}" width="${r1(o.w)}" height="${r1(o.h)}"${rx ? ` rx="${r1(rx)}"` : ''} ${relleno(o)} ${trazoAttrs(o)}/>`;
    }
    case 'elipse':
      return `<ellipse cx="${r1(o.x + o.w / 2)}" cy="${r1(o.y + o.h / 2)}" rx="${r1(o.w / 2)}" ry="${r1(o.h / 2)}" ${relleno(o)} ${trazoAttrs(o)}/>`;
    case 'poli': {
      const pts = o.p.map(([x, y]) => `${r1(x)},${r1(y)}`).join(' ');
      return o.cerrado
        ? `<polygon points="${pts}" ${relleno(o)} ${trazoAttrs(o)}/>`
        : `<polyline points="${pts}" fill="none" ${trazoAttrs(o)}/>`;
    }
    case 'linea': {
      let { x1, y1, x2, y2 } = o;
      const partes = [];
      const largo = Math.hypot(x2 - x1, y2 - y1);
      if (o.flecha >= 1 && largo > 2) {
        const p = puntaFlecha(x1, y1, x2, y2, o.g);
        partes.push(`<path d="${p.d}" fill="${o.c}" stroke="${o.c}" stroke-width="${r1(o.g * 0.6)}" stroke-linejoin="round"/>`);
        if (largo > p.L) { x2 = p.bx + (x2 - p.bx) * 0.25; y2 = p.by + (y2 - p.by) * 0.25; }
      }
      if (o.flecha === 2 && largo > 2) {
        const p = puntaFlecha(o.x2, o.y2, o.x1, o.y1, o.g);
        partes.push(`<path d="${p.d}" fill="${o.c}" stroke="${o.c}" stroke-width="${r1(o.g * 0.6)}" stroke-linejoin="round"/>`);
        if (largo > p.L * 2) { x1 = p.bx + (x1 - p.bx) * 0.25; y1 = p.by + (y1 - p.by) * 0.25; }
      }
      partes.unshift(`<line x1="${r1(x1)}" y1="${r1(y1)}" x2="${r1(x2)}" y2="${r1(y2)}" ${trazoAttrs(o)}/>`);
      return partes.join('');
    }
    case 'trazo':
      return `<path d="${caminoSuave(o.p)}" fill="none" ${trazoAttrs(o)}${o.a && o.a < 1 ? ` stroke-opacity="${o.a}"` : ''}/>`;
    case 'formula':
      return svgFormula(o._f || motor.formula(o.tex, o.bloque !== false, o.s), o.x, o.y, o.c);
    case 'texto': {
      const lay = o._lay;
      const out = [];
      const peso = o.negrita ? ' font-weight="700"' : '';
      for (const l of lay.lineas) {
        for (const q of l.piezas) {
          if (q.tipo === 'texto') {
            out.push(`<text x="${r1(o.x + q.x)}" y="${r1(o.y + l.y)}" font-family="${esc(FUENTE)}" font-size="${o.s}"${peso} fill="${o.c}" xml:space="preserve">${esc(q.v)}</text>`);
          } else out.push(svgFormula(q.f, o.x + q.x, o.y + l.y - q.f.alto, o.c));
        }
      }
      return out.join('');
    }
    case 'imagen': {
      const src = (imagenes && imagenes[o.id]) || o.src || '';
      return `<image href="${esc(src)}" x="${r1(o.x)}" y="${r1(o.y)}" width="${r1(o.w)}" height="${r1(o.h)}" preserveAspectRatio="none"${volteo(o)}/>`;
    }
    default: return '';
  }
}

export const TAM_CUADRO = 20;

// Archivo SVG final: recortado al contenido, con los datos para volver a editarlo.
export function aSvg(datos, motor) {
  const objs = datos.objs;
  for (const o of objs) motor.preparar(o);
  if (!objs.length) return null;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const o of objs) {
    const c = cajaVisible(o);
    x0 = Math.min(x0, c.x); y0 = Math.min(y0, c.y); x1 = Math.max(x1, c.x + c.w); y1 = Math.max(y1, c.y + c.h);
  }
  const m = 14;
  x0 = Math.floor(x0 - m); y0 = Math.floor(y0 - m); x1 = Math.ceil(x1 + m); y1 = Math.ceil(y1 + m);
  const w = x1 - x0, h = y1 - y0;
  // Datos para editar: las imágenes van una sola vez, en su <image>.
  const limpio = {
    lamina: 2, fondo: datos.fondo, ancho: datos.ancho,
    objs: objs.map((o) => {
      const c = {};
      for (const [k, v] of Object.entries(o)) if (!k.startsWith('_') && !(o.t === 'imagen' && k === 'src')) c[k] = v;
      return c;
    }),
  };
  const meta = JSON.stringify(limpio).replace(/\]\]>/g, ']]\\u003e');
  const p = [`<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="${x0} ${y0} ${w} ${h}">`];
  p.push(`<metadata><![CDATA[${meta}]]></metadata>`);
  if (datos.fondo !== 'nada') p.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="#ffffff"/>`);
  if (datos.fondo === 'cuadros') {
    p.push(`<defs><pattern id="cuadros" width="${TAM_CUADRO}" height="${TAM_CUADRO}" patternUnits="userSpaceOnUse"><path d="M${TAM_CUADRO} 0H0V${TAM_CUADRO}" fill="none" stroke="#dde3ee" stroke-width="1"/></pattern></defs>`);
    p.push(`<rect x="${x0}" y="${y0}" width="${w}" height="${h}" fill="url(#cuadros)"/>`);
  }
  for (const o of objs) {
    if (o.t === 'imagen') p.push(`<image id="img-${o.id}" href="${esc(o.src || '')}" x="${r1(o.x)}" y="${r1(o.y)}" width="${r1(o.w)}" height="${r1(o.h)}" preserveAspectRatio="none"${volteo(o)}/>`);
    else p.push(objetoSvg(o, motor));
  }
  p.push('</svg>');
  return { svg: p.join('\n'), w, h };
}

let contador = 0;
export function nuevoId() {
  contador = (contador + 1) % 1e6;
  return 'o' + Date.now().toString(36).slice(-5) + Math.random().toString(36).slice(2, 6) + contador.toString(36);
}

// Lee los datos guardados en un SVG (lámina nueva o dibujo antiguo de Cuaderno).
export function leerSvg(svg) {
  const m = /<metadata><!\[CDATA\[([\s\S]*?)\]\]><\/metadata>/.exec(svg || '');
  if (!m) return null;
  let d;
  try { d = JSON.parse(m[1]); } catch (e) { return null; }
  if (d.lamina) {
    for (const o of d.objs) {
      if (o.t === 'imagen') {
        const im = new RegExp(`<image id="img-${o.id}" href="([^"]*)"`).exec(svg);
        o.src = im ? im[1].replace(/&amp;/g, '&') : '';
      }
    }
    return { fondo: d.fondo || 'blanco', ancho: d.ancho || 800, objs: d.objs };
  }
  return migrar(d, svg);
}

// Dibujos del editor antiguo ({ w, h, fondo, trazos }) -> objetos de lámina.
export function migrar(d, svg) {
  const objs = [];
  const im = /<image [^>]*href="(data:[^"]+)"/.exec(svg || '');
  if (im) objs.push({ id: nuevoId(), t: 'imagen', x: 0, y: 0, w: d.imgW || d.w, h: d.imgH || d.h, src: im[1], fijo: true });
  for (const t of d.trazos || []) {
    const base = { id: nuevoId(), c: t.c, g: t.g };
    switch (t.tipo) {
      case 'texto': objs.push({ id: base.id, t: 'texto', x: t.x, y: t.y, s: t.s, c: t.c, txt: t.t }); break;
      case 'linea': case 'flecha': objs.push({ ...base, t: 'linea', x1: t.x1, y1: t.y1, x2: t.x2, y2: t.y2, flecha: t.tipo === 'flecha' ? 1 : 0 }); break;
      case 'rect': case 'elipse':
        objs.push({ ...base, t: t.tipo, x: Math.min(t.x1, t.x2), y: Math.min(t.y1, t.y2), w: Math.abs(t.x2 - t.x1), h: Math.abs(t.y2 - t.y1) });
        break;
      default: objs.push({ ...base, t: 'trazo', p: t.p, a: t.a || 1 });
    }
  }
  return { fondo: d.fondo === 'nada' ? 'nada' : d.fondo === 'cuadros' ? 'cuadros' : 'blanco', ancho: Math.max(800, d.w || 800), objs };
}
