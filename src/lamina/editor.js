// Editor de láminas: dibujo a mano, formas, texto con fórmulas, fórmulas e imágenes,
// con guías de alineación tipo Canva. Se monta dentro de cualquier elemento.
import * as G from './geom.js';
import { compilar, aLatex } from './funcion.js';
import { construir, instrucciones, ejemplos as ejemplosIA } from './ia.js';
import { zonaCerrada, poligonoDeZona } from './relleno.js';
import { Motor, objetoSvg, aSvg, COLORES, FUENTE, TAM_CUADRO, nuevoId, esc, leerSvg } from './render.js';
import { tr } from '../i18n.js';

const NS = 'http://www.w3.org/2000/svg';
const GROSORES = [[tr('Fino'), 2], [tr('Medio'), 3.5], [tr('Grueso'), 6]];
const HERRAMIENTAS = [
  ['sel', 'mouse-pointer-2', tr('Seleccionar y mover (V)'), 'v', '↖'],
  ['lapiz', 'pencil', tr('Lápiz (P). Mantén quieto al terminar y se convierte en forma perfecta'), 'p', '✎'],
  ['marcador', 'highlighter', tr('Marcador (M)'), 'm', '▮'],
  ['borrador', 'eraser', tr('Borrador: toca lo que quieras quitar (E)'), 'e', '⌫'],
  ['linea', 'slash', tr('Línea (L). Mayús: ángulos de 15°'), 'l', '╱'],
  ['flecha', 'move-up-right', tr('Flecha / vector (A)'), 'a', '↗'],
  ['rect', 'square', tr('Rectángulo (R). Mayús: cuadrado'), 'r', '▭'],
  ['elipse', 'circle', tr('Elipse (O). Mayús: círculo'), 'o', '◯'],
  ['tri', 'triangle', tr('Triángulo (Y)'), 'y', '△'],
  ['cubo', 'paint-bucket', tr('Bote de pintura (B): rellena la zona cerrada donde hagas clic. Las líneas discontinuas cuentan como continuas'), 'b', '🪣'],
  ['texto', 'type', tr('Texto (T). Escribe fórmulas entre $ $, por ejemplo $x^2$'), 't', 'T'],
  ['formula', 'sigma', tr('Fórmula (F)'), 'f', 'Σ'],
  ['mano', 'hand', tr('Mover la vista (H). También: espacio + arrastrar o rueda'), 'h', '✋'],
];
const ATAJOS = Object.fromEntries(HERRAMIENTAS.map(([id, , , k]) => [k, id]));
// Cursores negros con borde blanco: se ven igual sobre fondo blanco que oscuro.
const cursorSvg = (dibujo, x, y, resto) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='24' height='24' viewBox='0 0 24 24' fill='none' stroke-linecap='round'><g stroke='#fff' stroke-width='3.6'>${dibujo}</g><g stroke='#111' stroke-width='1.5'>${dibujo}</g></svg>`)}") ${x} ${y}, ${resto}`;
const CURSORES = {
  cruz: cursorSvg("<path d='M12 2v7M12 15v7M2 12h7M15 12h7'/>", 12, 12, 'crosshair'),
  texto: cursorSvg("<path d='M9 3h6M9 21h6M12 3v18'/>", 12, 12, 'text'),
  borrar: cursorSvg("<circle cx='12' cy='12' r='7'/>", 12, 12, 'cell'),
  cubo: cursorSvg("<path d='M4 13l7-7 7 7-7 7z'/><path d='M20 15c0 2-1 3-1 4'/><path d='M2 22l3-3'/>", 2, 22, 'crosshair'),
};
const TOL = 7; // px de pantalla para imantar y tocar
const MANTENER_MS = 550;

// Pone en una capa SVG el marcado generado por el propio editor (sin innerHTML).
const LECTOR = new DOMParser();
function ponerSvg(capa, marcado) {
  const doc = LECTOR.parseFromString(`<svg xmlns="${NS}">${marcado}</svg>`, 'image/svg+xml');
  const raiz = doc.documentElement;
  if (raiz.nodeName !== 'svg') { console.error(tr('Lámina: SVG no válido'), raiz.textContent); return; }
  capa.replaceChildren(...[...raiz.childNodes].map((n) => document.importNode(n, true)));
}

function el(tag, cls, padre, attrs) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (padre) padre.appendChild(e);
  return e;
}
function svgEl(tag, padre, attrs) {
  const e = document.createElementNS(NS, tag);
  if (attrs) for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
  if (padre) padre.appendChild(e);
  return e;
}
const clonar = (o) => JSON.parse(JSON.stringify(o, (k, v) => (k.startsWith('_') ? undefined : v)));

export class LaminaEditor {
  // deps: { tex2svg, icono(el, nombre, texto), editarFormula(tex) -> Promise<string|null>,
  //         elegirImagen() -> Promise<{src,w,h}|null>, alListo(), alDescartar(), aviso(msg) }
  constructor(raiz, deps, datos) {
    this.raiz = raiz;
    this.deps = deps;
    this.datos = datos || { fondo: 'blanco', ancho: 800, objs: [] };
    if (!this.datos.objs) this.datos.objs = [];
    const lienzoMedida = document.createElement('canvas').getContext('2d');
    this.motor = new Motor(deps.tex2svg, (t, s, negrita) => {
      lienzoMedida.font = `${negrita ? '700 ' : ''}${s}px ${FUENTE}`;
      return lienzoMedida.measureText(t).width;
    });
    for (const o of this.datos.objs) { if (!o.id) o.id = nuevoId(); this.motor.preparar(o); }
    this.sel = new Set();
    this.herr = 'sel';
    this.estilo = { c: COLORES[0], g: 3.5, relleno: null, disc: false, s: 22 };
    // Simetría: modo null | 'v' (eje vertical) | 'h' (eje horizontal) | 'vh' (los dos). x, y: dónde están los ejes.
    this.simetria = { modo: null, x: this.datos.ancho / 2, y: 300 };
    this.vista = { z: 1, x: 0, y: 0 };
    this.atras = [];
    this.adelante = [];
    this.cambiado = false;
    this.oyentes = [];
    this.construir();
  }

  /* ================= Interfaz ================= */

  boton(padre, icono, titulo, alPulsar, texto, cls) {
    const b = el('button', 'lamina-boton' + (cls ? ' ' + cls : ''), padre, { 'aria-label': titulo, title: titulo, type: 'button' });
    this.deps.icono(b, icono, texto);
    b.addEventListener('mousedown', (e) => e.preventDefault());
    b.addEventListener('click', (e) => { e.preventDefault(); alPulsar(e); });
    return b;
  }

  construir() {
    const r = this.raiz;
    r.classList.add('lamina');
    const barra = el('div', 'lamina-barra', r);
    this.botonesHerr = HERRAMIENTAS.map(([id, icono, titulo, , txt]) => {
      const b = this.boton(barra, icono, titulo, () => this.elegirHerr(id), txt);
      b.dataset.herr = id;
      return b;
    });
    el('span', 'lamina-sep', barra);
    this.boton(barra, 'image', tr('Insertar imagen (o pégala con Ctrl+V / arrástrala aquí)'), () => this.insertarImagen(), '🖼');
    this.boton(barra, 'shapes', tr('Plantillas: ejes, planos, vectores, ángulos…'), (e) => this.menuPlantillas(e.currentTarget), '⊞');
    this.boton(barra, 'sparkles', tr('IA: pega un dibujo descrito por ChatGPT, Claude o Gemini (ondas, curvas, áreas…)'), () => this.panelIA(), tr('IA'));
    this.botonSim = this.boton(barra, 'flip-horizontal-2', tr('Simetría: lo que dibujes sale también reflejado (clic para cambiar el eje: vertical, horizontal, los dos, apagado). Arrastra la línea morada para mover el eje'), () => this.cambiarSimetria(), tr('Simetría'));
    el('span', 'lamina-sep', barra);
    this.boton(barra, 'undo-2', tr('Deshacer (Ctrl+Z)'), () => this.deshacer(), '↶');
    this.boton(barra, 'redo-2', tr('Rehacer (Ctrl+Y)'), () => this.rehacer(), '↷');
    el('span', 'lamina-sep', barra);
    this.boton(barra, 'zoom-out', tr('Alejar (Ctrl -)'), () => this.zoomEn(1 / 1.25), '−');
    this.zoomTxt = el('button', 'lamina-boton lamina-zoom', barra, { title: tr('Ver todo (Ctrl 0)'), type: 'button' });
    this.zoomTxt.addEventListener('click', () => this.ajustarVista());
    this.boton(barra, 'zoom-in', tr('Acercar (Ctrl +)'), () => this.zoomEn(1.25), '+');
    const selFondo = el('select', 'lamina-fondo', barra, { title: tr('Fondo de la lámina') });
    for (const [n, v] of [[tr('Fondo blanco'), 'blanco'], [tr('Cuadrícula'), 'cuadros'], [tr('Transparente'), 'nada']]) {
      const op = el('option', null, selFondo); op.value = v; op.textContent = n;
    }
    selFondo.value = this.datos.fondo;
    selFondo.addEventListener('change', () => { this.historial(); this.datos.fondo = selFondo.value; this.pintarFondo(); });
    el('span', 'lamina-hueco', barra);
    const descartar = this.boton(barra, 'x', tr('Cerrar sin guardar los cambios'), () => {
      if (!this.cambiado || descartar.classList.contains('confirmar')) { this.deps.alDescartar(); return; }
      descartar.classList.add('confirmar');
      descartar.lastChild.textContent = tr('¿Seguro? Clic otra vez');
      setTimeout(() => { descartar.classList.remove('confirmar'); descartar.lastChild.textContent = tr('Descartar'); }, 3000);
    }, tr('Descartar'), 'lamina-descartar');
    this.boton(barra, 'check', tr('Guardar y cerrar (Ctrl+Enter)'), () => this.deps.alListo(), tr('Listo'), 'mod-cta lamina-listo');

    this.props = el('div', 'lamina-props', r);

    const esc_ = el('div', 'lamina-escenario', r, { tabindex: '0' });
    this.escenario = esc_;
    const svg = svgEl('svg', esc_, { class: 'lamina-svg' });
    this.svg = svg;
    const defs = svgEl('defs', svg);
    this.idPatron = 'lc' + Math.random().toString(36).slice(2, 8);
    const pat = svgEl('pattern', defs, { id: this.idPatron, width: TAM_CUADRO, height: TAM_CUADRO, patternUnits: 'userSpaceOnUse' });
    svgEl('path', pat, { d: `M${TAM_CUADRO} 0H0V${TAM_CUADRO}`, fill: 'none', stroke: '#dde3ee', 'stroke-width': 1 });
    this.mundo = svgEl('g', svg);
    this.pagina = svgEl('rect', this.mundo, { class: 'lamina-pagina', x: 0, y: 0 });
    this.cuadros = svgEl('rect', this.mundo, { x: 0, y: 0, fill: `url(#${this.idPatron})`, 'pointer-events': 'none' });
    this.capaObjs = svgEl('g', this.mundo);
    this.capaTemp = svgEl('g', this.mundo, { 'pointer-events': 'none' });
    this.capaEje = svgEl('g', this.mundo, { class: 'lamina-eje' });
    this.capaGuias = svgEl('g', this.mundo, { class: 'lamina-guias', 'pointer-events': 'none' });
    this.capaSel = svgEl('g', this.mundo, { class: 'lamina-capasel' });
    this.ayuda = el('div', 'lamina-ayuda', esc_);
    this.pista = el('div', 'lamina-pista', esc_);

    svg.addEventListener('pointerdown', (e) => this.alPulsar(e));
    svg.addEventListener('dblclick', (e) => this.alDobleClic(e));
    svg.addEventListener('wheel', (e) => this.alRueda(e), { passive: false });
    svg.addEventListener('pointermove', (e) => this.alPasar(e));
    esc_.addEventListener('dragover', (e) => e.preventDefault());
    esc_.addEventListener('drop', (e) => this.alSoltar(e));
    this.escuchar(document, 'keydown', (e) => this.alTecla(e), true);
    this.escuchar(document, 'keyup', (e) => { if (e.key === ' ') { this.espacio = false; this.cursor(); } }, true);
    this.escuchar(document, 'copy', (e) => this.alCopiar(e, false));
    this.escuchar(document, 'cut', (e) => this.alCopiar(e, true));
    this.escuchar(document, 'paste', (e) => this.alPegar(e));
    this.observador = new ResizeObserver(() => this.aplicarVista());
    this.observador.observe(esc_);

    this.elegirHerr('sel');
    this.pintarFondo();
    this.pintar();
    requestAnimationFrame(() => {
      if (this.datos.objs.length) this.ajustarVista(); else this.vistaInicial();
      esc_.focus();
    });
  }

  escuchar(obj, tipo, fn, captura) {
    obj.addEventListener(tipo, fn, captura);
    this.oyentes.push([obj, tipo, fn, captura]);
  }

  destruir() {
    for (const [obj, tipo, fn, captura] of this.oyentes) obj.removeEventListener(tipo, fn, captura);
    this.oyentes = [];
    if (this.observador) this.observador.disconnect();
    this.cerrarTexto();
  }

  activo() {
    return this.raiz.isConnected && !this.raiz.closest('.is-hidden') && !document.querySelector('.lamina-formula-abierta');
  }

  elegirHerr(id) {
    this.cerrarTexto();
    this.herr = id;
    if (id !== 'sel') this.seleccionar([]);
    for (const b of this.botonesHerr) b.classList.toggle('is-active', b.dataset.herr === id);
    this.cursor();
    this.pintarProps();
  }

  cursor() {
    const c = this.espacio || this.herr === 'mano' ? 'grab' : this.herr === 'sel' ? 'default' : this.herr === 'texto' ? CURSORES.texto
      : this.herr === 'borrador' ? CURSORES.borrar : this.herr === 'cubo' ? CURSORES.cubo : CURSORES.cruz;
    this.svg.style.cursor = c;
  }

  mostrarPista(txt, ms = 1600) {
    this.pista.textContent = txt;
    this.pista.classList.add('visible');
    clearTimeout(this.tPista);
    this.tPista = setTimeout(() => this.pista.classList.remove('visible'), ms);
  }

  /* ----- barra de propiedades (cambia según lo seleccionado) ----- */

  objSel() { return this.datos.objs.filter((o) => this.sel.has(o.id)); }

  pintarProps() {
    const p = this.props;
    p.textContent = '';
    const sel = this.objSel();
    const tipos = new Set(sel.map((o) => o.t));
    const herrDibuja = ['lapiz', 'marcador', 'linea', 'flecha', 'rect', 'elipse', 'tri', 'texto', 'formula', 'cubo'].includes(this.herr);
    if (!sel.length && !herrDibuja) {
      el('span', 'lamina-props-txt', p).textContent = this.herr === 'sel'
        ? tr('Clic para seleccionar · arrastra para mover (se alinea solo; Alt = sin imán) · Ctrl+arrastrar duplica · doble clic edita textos y fórmulas')
        : '';
      return;
    }
    const ref = sel[0] || this.estilo;
    // Color
    const colores = el('div', 'lamina-grupo', p);
    for (const c of COLORES) {
      const b = el('button', 'lamina-color', colores, { title: c, type: 'button' });
      b.style.background = c;
      if ((ref.c || this.estilo.c) === c) b.classList.add('is-active');
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => this.cambiarEstilo({ c }));
    }
    const usados = [...new Set(this.datos.objs.map((o) => o.c).filter((c) => c && !COLORES.includes(c)))].slice(-5);
    for (const c of usados) {
      const b = el('button', 'lamina-color', colores, { title: c + tr(' (usado en esta lámina)'), type: 'button' });
      b.style.background = c;
      if ((ref.c || this.estilo.c) === c) b.classList.add('is-active');
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => this.cambiarEstilo({ c }));
    }
    const elegir = el('label', 'lamina-color lamina-color-mas', colores, { title: tr('Otro color…') });
    elegir.textContent = '+';
    const entrada = el('input', null, elegir, { type: 'color' });
    entrada.value = /^#[0-9a-f]{6}$/i.test(ref.c || '') ? ref.c : '#1f1f1f';
    entrada.addEventListener('change', () => this.cambiarEstilo({ c: entrada.value }));
    if (!sel.length && this.herr === 'cubo') {
      const g = el('div', 'lamina-grupo', p);
      const r = this.estilo.rellenoCubo || 'suave';
      this.boton(g, 'paint-bucket', tr('Cómo pinta el bote (clic para cambiar)'), () => { this.estilo.rellenoCubo = r === 'suave' ? 'solido' : 'suave'; this.pintarProps(); }, r === 'suave' ? tr('Relleno suave') : tr('Relleno sólido'), 'is-active');
      el('span', 'lamina-props-txt', p).textContent = tr('Clic dentro de una zona cerrada · clic sobre un relleno para cambiarle el color');
      return;
    }
    const conTrazo = sel.length ? [...tipos].some((t) => ['rect', 'elipse', 'poli', 'linea', 'trazo'].includes(t)) : !['texto', 'formula'].includes(this.herr);
    if (conTrazo) {
      const g = el('div', 'lamina-grupo', p);
      for (const [n, v] of GROSORES) {
        const b = el('button', 'lamina-boton lamina-grosor', g, { title: tr('Grosor ') + n.toLowerCase(), type: 'button' });
        const linea = el('span', null, b); linea.style.height = Math.max(1, v * (this.herr === 'marcador' ? 1.6 : 1)) + 'px';
        if (Math.abs((ref.g || this.estilo.g) - v) < 0.01 || (ref.t === 'trazo' && ref.a < 1 && Math.abs(ref.g - v * 4) < 0.01)) b.classList.add('is-active');
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => this.cambiarEstilo({ g: v }));
      }
      const base = ref.t === 'trazo' && ref.a < 1 ? (ref.g || 0) / 4 : ref.g || this.estilo.g;
      this.boton(g, 'minus', tr('Más fina'), () => this.cambiarEstilo({ g: Math.max(0.5, Math.round(base / 1.25 * 2) / 2) }), '−');
      el('span', 'lamina-props-txt', g, { title: tr('Grosor de la línea') }).textContent = (Math.round(base * 10) / 10) + ' px';
      this.boton(g, 'plus', tr('Más gruesa'), () => this.cambiarEstilo({ g: Math.min(24, Math.max(base + 0.5, Math.round(base * 1.25 * 2) / 2)) }), '+');
      const tipo = el('div', 'lamina-grupo', p);
      for (const [v, t, n] of [[false, '——', tr('Línea continua')], [true, '- - -', tr('Línea discontinua (a trazos)')], ['puntos', '· · · ·', tr('Línea punteada')]]) {
        this.boton(tipo, null, n, () => this.cambiarEstilo({ disc: v }), t, (ref.disc || false) === v ? 'is-active' : '');
      }
    }
    const conRelleno = sel.length ? [...tipos].some((t) => ['rect', 'elipse', 'poli'].includes(t)) : ['rect', 'elipse', 'tri'].includes(this.herr);
    if (conRelleno) {
      const g = el('div', 'lamina-grupo', p);
      const sig = { null: 'suave', suave: 'solido', solido: null }[String(ref.relleno || null)];
      const nombre = { null: tr('Sin relleno'), suave: tr('Relleno suave'), solido: tr('Relleno sólido') }[String(ref.relleno || null)];
      this.boton(g, 'paint-bucket', nombre + tr(' (clic para cambiar)'), () => this.cambiarEstilo({ relleno: sig }), nombre, ref.relleno ? 'is-active' : '');
    }
    const conFlecha = sel.length ? tipos.has('linea') : ['linea', 'flecha'].includes(this.herr);
    if (conFlecha) {
      const g = el('div', 'lamina-grupo', p);
      const f = sel.length ? ref.flecha || 0 : this.herr === 'flecha' ? this.estilo.flecha || 1 : 0;
      for (const [v, t, n] of [[0, '—', tr('Sin punta')], [1, '→', tr('Una punta')], [2, '↔', tr('Dos puntas')]]) {
        this.boton(g, null, n, () => {
          if (sel.length) { this.cambiarEstilo({ flecha: v }); return; }
          if (v) this.estilo.flecha = v;
          this.elegirHerr(v ? 'flecha' : 'linea');
        }, t, f === v ? 'is-active' : '');
      }
    }
    if (sel.length === 1 && ref.t === 'linea') {
      const g = el('div', 'lamina-grupo', p);
      const largo = Math.hypot(ref.x2 - ref.x1, ref.y2 - ref.y1);
      const ang = (Math.atan2(-(ref.y2 - ref.y1), ref.x2 - ref.x1) * 180) / Math.PI;
      const campo = (etq, valor, titulo, poner) => {
        const l = el('label', 'lamina-num', g, { title: titulo });
        l.appendChild(document.createTextNode(etq));
        const i = el('input', null, l, { type: 'number', step: 'any' });
        i.value = String(Math.round(valor * 10) / 10);
        i.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Enter') i.blur(); });
        i.addEventListener('change', () => { const v = parseFloat(i.value); if (isFinite(v)) poner(v); });
      };
      const fijar = (L, a) => {
        this.historial();
        const r = (a * Math.PI) / 180;
        ref.x2 = Math.round((ref.x1 + L * Math.cos(r)) * 10) / 10;
        ref.y2 = Math.round((ref.y1 - L * Math.sin(r)) * 10) / 10;
        this.pintar();
        this.pintarProps();
      };
      campo(tr('Largo'), largo, tr('Largo de la línea (px). También puedes arrastrar sus extremos'), (v) => fijar(Math.max(1, v), ang));
      campo(tr('Ángulo'), ang, tr('Ángulo en grados respecto a la horizontal (0 = derecha, 90 = arriba)'), (v) => fijar(largo, v));
    }
    const conLetra = sel.length ? tipos.has('texto') || tipos.has('formula') : ['texto', 'formula'].includes(this.herr);
    if (conLetra) {
      const g = el('div', 'lamina-grupo', p);
      this.boton(g, 'a-arrow-down', tr('Letra más pequeña'), () => this.cambiarLetra(1 / 1.15), 'A−');
      el('span', 'lamina-props-txt', g).textContent = Math.round(ref.s || this.estilo.s) + ' px';
      this.boton(g, 'a-arrow-up', tr('Letra más grande'), () => this.cambiarLetra(1.15), 'A+');
      if (sel.length ? tipos.has('texto') : this.herr === 'texto') {
        this.boton(g, 'bold', tr('Negrita'), () => this.cambiarEstilo({ negrita: !ref.negrita }), 'B', ref.negrita ? 'is-active' : '');
        const al = ref.alin || 'izq';
        const sigA = { izq: 'centro', centro: 'der', der: 'izq' }[al];
        this.boton(g, { izq: 'align-left', centro: 'align-center', der: 'align-right' }[al], tr('Alineación del texto'), () => this.cambiarEstilo({ alin: sigA }), { izq: '⯇', centro: '≡', der: '⯈' }[al]);
      }
      if (sel.length === 1 && ref.t === 'formula') {
        this.boton(g, 'pencil', tr('Editar la fórmula (doble clic)'), () => this.editarFormula(ref), tr('Editar'));
        this.boton(g, 'square-function', ref.bloque === false ? tr('Fórmula en línea (pequeña)') : tr('Fórmula grande (display)'), () => this.cambiarEstilo({ bloque: ref.bloque === false }), ref.bloque === false ? tr('en línea') : 'grande');
      }
    }
    if (!sel.length) return;
    // Acciones sobre la selección
    const g = el('div', 'lamina-grupo', p);
    if (sel.length >= 2) {
      for (const [m, ic, n, t] of [['izq', 'align-start-vertical', tr('Alinear a la izquierda'), '⫷'], ['centroX', 'align-center-vertical', tr('Centrar en horizontal'), '⫿'], ['der', 'align-end-vertical', tr('Alinear a la derecha'), '⫸'],
        ['arriba', 'align-start-horizontal', tr('Alinear arriba'), '⊤'], ['centroY', 'align-center-horizontal', tr('Centrar en vertical'), '⊖'], ['abajo', 'align-end-horizontal', tr('Alinear abajo'), '⊥']]) {
        this.boton(g, ic, n, () => this.alinearSel(m), t);
      }
      const piezas = this.piezasSel();
      if (piezas.length >= 3) {
        this.boton(g, 'align-horizontal-distribute-center', tr('Repartir con el mismo espacio en horizontal'), () => this.distribuirSel('x'), '⇹');
        this.boton(g, 'align-vertical-distribute-center', tr('Repartir con el mismo espacio en vertical'), () => this.distribuirSel('y'), '⇳');
      }
    }
    const gs = el('div', 'lamina-grupo', p);
    this.boton(gs, 'flip-horizontal-2', tr('Voltear horizontal (espejo izquierda-derecha)'), () => this.voltear('x'), '⇋');
    this.boton(gs, 'flip-vertical-2', tr('Voltear vertical (espejo arriba-abajo)'), () => this.voltear('y'), '⇵');
    this.boton(gs, 'copy-plus', this.simetria.modo ? tr('Copia reflejada respecto al eje de simetría') : tr('Copia reflejada pegada a la derecha'), () => this.copiaEspejo(), tr('Copia espejo'));
    const g2 = el('div', 'lamina-grupo', p);
    const agrupado = sel.some((o) => o.grupo);
    if (sel.length >= 2 && !(agrupado && new Set(sel.map((o) => o.grupo)).size === 1)) this.boton(g2, 'group', tr('Agrupar (Ctrl+G)'), () => this.agrupar(), tr('Agrupar'));
    if (agrupado) this.boton(g2, 'ungroup', tr('Desagrupar (Ctrl+Mayús+G)'), () => this.desagrupar(), tr('Desagrupar'));
    this.boton(g2, 'bring-to-front', tr('Traer al frente (Ctrl+])'), () => this.capa(1), '⬒');
    this.boton(g2, 'send-to-back', tr('Enviar al fondo (Ctrl+[)'), () => this.capa(-1), '⬓');
    this.boton(g2, 'lock', tr('Fijar: deja de moverse y se puede dibujar encima'), () => this.fijar(), '🔒');
    this.boton(g2, 'copy', tr('Duplicar (Ctrl+D)'), () => this.duplicar(), '⧉');
    this.boton(g2, 'trash-2', tr('Borrar (Supr)'), () => this.borrarSel(), '🗑');
  }

  cambiarEstilo(cambios) {
    const sel = this.objSel();
    for (const k of ['c', 'g', 'relleno', 'disc', 'negrita', 'alin']) if (k in cambios) this.estilo[k] = cambios[k];
    if (sel.length) {
      this.historial();
      for (const o of sel) {
        for (const [k, v] of Object.entries(cambios)) {
          if (k === 'g' && !['rect', 'elipse', 'poli', 'linea', 'trazo'].includes(o.t)) continue;
          if (k === 'g' && o.t === 'trazo' && o.a < 1) { o.g = v * 4; continue; }
          if (k === 'relleno' && !['rect', 'elipse', 'poli'].includes(o.t)) continue;
          if (k === 'flecha' && o.t !== 'linea') continue;
          if ((k === 'negrita' || k === 'alin') && o.t !== 'texto') continue;
          if (k === 'bloque' && o.t !== 'formula') continue;
          if (k === 'disc' && ['texto', 'formula', 'imagen'].includes(o.t)) continue;
          o[k] = v;
        }
        this.motor.preparar(o);
      }
      this.pintar();
    }
    if (this.editando && cambios.c) this.editando.area.style.color = cambios.c;
    this.pintarProps();
  }

  cambiarLetra(f) {
    const sel = this.objSel().filter((o) => o.t === 'texto' || o.t === 'formula');
    if (!sel.length) { this.estilo.s = Math.max(8, Math.round(this.estilo.s * f)); this.pintarProps(); return; }
    this.historial();
    for (const o of sel) {
      const c = G.caja(o);
      o.s = Math.max(6, Math.round(o.s * f * 10) / 10);
      if (o.t === 'texto' && o.w) o.w *= f;
      this.motor.preparar(o);
      // crecer desde el centro, para no descolocar lo alineado
      const n = G.caja(o);
      G.mover(o, (c.w - n.w) / 2, (c.h - n.h) / 2);
    }
    this.estilo.s = sel[0].s;
    this.pintar();
    this.pintarProps();
  }

  /* ================= Vista ================= */

  aplicarVista() {
    const { z, x, y } = this.vista;
    this.mundo.setAttribute('transform', `matrix(${z} 0 0 ${z} ${-x * z} ${-y * z})`);
    this.zoomTxt.textContent = Math.round(z * 100) + '%';
    this.pintarSel();
    this.pintarEje();
    if (this.editando) this.colocarTexto();
  }

  tamEscenario() {
    const r = this.escenario.getBoundingClientRect();
    return { w: r.width || 800, h: r.height || 600 };
  }

  vistaInicial() {
    const { w } = this.tamEscenario();
    const z = Math.min(1, (w - 40) / this.datos.ancho);
    this.vista = { z, x: -(w / z - this.datos.ancho) / 2, y: -20 / z };
    this.aplicarVista();
  }

  ajustarVista() {
    const c = G.cajaVarios(this.datos.objs);
    if (!c) { this.vistaInicial(); return; }
    const { w, h } = this.tamEscenario();
    const m = 60;
    const z = Math.max(0.1, Math.min(1.5, (w - m * 2) / Math.max(c.w, 50), (h - m * 2) / Math.max(c.h, 50)));
    this.vista = { z, x: c.x + c.w / 2 - w / 2 / z, y: c.y + c.h / 2 - h / 2 / z };
    this.aplicarVista();
  }

  zoomEn(f, sx, sy) {
    const { w, h } = this.tamEscenario();
    if (sx === undefined) { sx = w / 2; sy = h / 2; }
    const v = this.vista;
    const nz = Math.max(0.1, Math.min(8, v.z * f));
    const wx = v.x + sx / v.z, wy = v.y + sy / v.z;
    this.vista = { z: nz, x: wx - sx / nz, y: wy - sy / nz };
    this.aplicarVista();
  }

  alRueda(e) {
    e.preventDefault();
    const r = this.svg.getBoundingClientRect();
    if (e.ctrlKey || e.metaKey) {
      this.zoomEn(Math.exp(-e.deltaY * 0.0022), e.clientX - r.left, e.clientY - r.top);
    } else {
      const dx = e.shiftKey ? e.deltaY : e.deltaX, dy = e.shiftKey ? 0 : e.deltaY;
      this.vista.x += dx / this.vista.z;
      this.vista.y += dy / this.vista.z;
      this.aplicarVista();
    }
  }

  aMundo(e) {
    const r = this.svg.getBoundingClientRect();
    return { x: (e.clientX - r.left) / this.vista.z + this.vista.x, y: (e.clientY - r.top) / this.vista.z + this.vista.y };
  }

  tol() { return TOL / this.vista.z; }

  altoPagina() {
    const c = G.cajaVarios(this.datos.objs);
    return Math.max(560, c ? c.y + c.h + 260 : 0);
  }

  pintarFondo() {
    const h = this.altoPagina();
    for (const r of [this.pagina, this.cuadros]) { r.setAttribute('width', this.datos.ancho); r.setAttribute('height', h); }
    this.cuadros.style.display = this.datos.fondo === 'cuadros' ? '' : 'none';
    this.pagina.classList.toggle('transparente', this.datos.fondo === 'nada');
  }

  /* ================= Pintar ================= */

  pintar() {
    const partes = [];
    for (const o of this.datos.objs) {
      if (this.editando && this.editando.o === o) continue;
      this.motor.preparar(o);
      partes.push(`<g data-id="${o.id}"${o.fijo ? ' class="fijo"' : ''}>${objetoSvg(o, this.motor)}</g>`);
    }
    ponerSvg(this.capaObjs, partes.join(''));
    this.pintarFondo();
    this.pintarSel();
  }

  pintarGuias(guias, espacios, simetricas) {
    const z = this.vista.z;
    const p = [];
    for (const sm of simetricas || []) {
      p.push(`<line x1="${sm.a[0]}" y1="${sm.a[1]}" x2="${sm.b[0]}" y2="${sm.b[1]}" class="simetrica" stroke-width="${1.2 / z}" stroke-dasharray="${5 / z} ${4 / z}"/>`);
      const [mx, my] = sm.eje === 'x' ? [sm.k, sm.a[1]] : [sm.a[0], sm.k];
      p.push(`<circle cx="${mx}" cy="${my}" r="${4 / z}" class="simetrica-centro" stroke-width="${1.2 / z}"/>`);
      for (const [x, y] of [sm.a, sm.b]) p.push(`<circle cx="${x}" cy="${y}" r="${2.5 / z}" class="simetrica-punto"/>`);
    }
    for (const g of guias || []) p.push(`<line x1="${g.x1}" y1="${g.y1}" x2="${g.x2}" y2="${g.y2}" class="guia${g.centro ? ' centro' : ''}" stroke-width="${1 / z}"/>`);
    for (const s of espacios || []) {
      const t = 4 / z;
      const horiz = s.y1 === s.y2;
      p.push(`<line x1="${s.x1}" y1="${s.y1}" x2="${s.x2}" y2="${s.y2}" class="espacio" stroke-width="${1 / z}"/>`);
      for (const [x, y] of [[s.x1, s.y1], [s.x2, s.y2]]) {
        p.push(horiz
          ? `<line x1="${x}" y1="${y - t}" x2="${x}" y2="${y + t}" class="espacio" stroke-width="${1 / z}"/>`
          : `<line x1="${x - t}" y1="${y}" x2="${x + t}" y2="${y}" class="espacio" stroke-width="${1 / z}"/>`);
      }
      const mx = (s.x1 + s.x2) / 2, my = (s.y1 + s.y2) / 2;
      p.push(`<text x="${mx + (horiz ? 0 : 6 / z)}" y="${my + (horiz ? -6 / z : 4 / z)}" font-size="${11 / z}" class="espacio-txt"${horiz ? ' text-anchor="middle"' : ''}>${Math.round(s.g)}</text>`);
    }
    ponerSvg(this.capaGuias, p.join(''));
  }

  // Marco de selección con tiradores.
  pintarSel() {
    const capa = this.capaSel;
    capa.textContent = '';
    this.tiradores = [];
    if (this.editando) return;
    const sel = this.objSel();
    if (!sel.length) return;
    const z = this.vista.z;
    const sw = 1.5 / z, ht = 9 / z;
    // marco fino de cada objeto si hay varios
    if (sel.length > 1) {
      for (const o of sel) {
        const c = G.caja(o);
        svgEl('rect', capa, { x: c.x, y: c.y, width: c.w, height: c.h, class: 'marco-uno', 'stroke-width': 1 / z, 'pointer-events': 'none' });
      }
    }
    if (sel.length === 1 && sel[0].t === 'linea') {
      const o = sel[0];
      for (const [x, y, id] of [[o.x1, o.y1, 'p1'], [o.x2, o.y2, 'p2']]) {
        const c = svgEl('circle', capa, { cx: x, cy: y, r: ht / 1.6, class: 'tirador', 'stroke-width': sw });
        c.dataset.tirador = id;
        c.style.cursor = 'move';
      }
      return;
    }
    const c = G.cajaVarios(sel);
    svgEl('rect', capa, { x: c.x, y: c.y, width: c.w, height: c.h, class: 'marco', 'stroke-width': sw, 'pointer-events': 'none' });
    const solo = sel.length === 1 ? sel[0] : null;
    let nombres = ['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'];
    if (solo && solo.t === 'formula') nombres = ['nw', 'ne', 'se', 'sw'];
    if (solo && solo.t === 'texto') nombres = ['nw', 'ne', 'e', 'se', 'sw', 'w'];
    if (sel.some((o) => o.fijo)) nombres = [];
    const pos = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
    const cur = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };
    for (const n of nombres) {
      const [fx, fy] = pos[n];
      if ((n === 'n' || n === 's') && c.w * z < 30) continue;
      if ((n === 'e' || n === 'w') && c.h * z < 30 && !(solo && solo.t === 'texto')) continue;
      const r = svgEl('rect', capa, { x: c.x + c.w * fx - ht / 2, y: c.y + c.h * fy - ht / 2, width: ht, height: ht, rx: 2 / z, class: 'tirador', 'stroke-width': sw });
      r.dataset.tirador = n;
      r.style.cursor = cur[n];
    }
  }

  /* ================= Historial ================= */

  srcImagenes() { return Object.fromEntries(this.datos.objs.filter((o) => o.t === 'imagen').map((o) => [o.id, o.src])); }

  historial() {
    const s = JSON.stringify({ objs: this.datos.objs.map((o) => clonar({ ...o, src: undefined })), fondo: this.datos.fondo });
    if (this.atras[this.atras.length - 1] === s) return;
    this.atras.push(s);
    if (this.atras.length > 150) this.atras.shift();
    this.adelante = [];
    this.cambiado = true;
    this.imagenesGuardadas = Object.assign(this.imagenesGuardadas || {}, this.srcImagenes());
  }

  restaurar(s) {
    const d = JSON.parse(s);
    this.imagenesGuardadas = Object.assign(this.imagenesGuardadas || {}, this.srcImagenes());
    this.datos.objs = d.objs.map((o) => (o.t === 'imagen' ? { ...o, src: this.imagenesGuardadas[o.id] } : o));
    this.datos.fondo = d.fondo;
    const f = this.raiz.querySelector('.lamina-fondo');
    if (f) f.value = d.fondo;
    for (const o of this.datos.objs) this.motor.preparar(o);
    this.sel = new Set([...this.sel].filter((id) => this.datos.objs.some((o) => o.id === id)));
    this.cambiado = true;
    this.pintar();
    this.pintarProps();
  }

  estadoActual() { return JSON.stringify({ objs: this.datos.objs.map((o) => clonar({ ...o, src: undefined })), fondo: this.datos.fondo }); }

  deshacer() {
    this.cerrarTexto();
    if (!this.atras.length) return;
    this.adelante.push(this.estadoActual());
    this.restaurar(this.atras.pop());
  }

  rehacer() {
    if (!this.adelante.length) return;
    this.atras.push(this.estadoActual());
    this.restaurar(this.adelante.pop());
  }

  /* ================= Selección ================= */

  seleccionar(ids, sumar, suelto) {
    const lista = [...ids];
    // los grupos se seleccionan enteros (salvo una pieza elegida a propósito)
    const grupos = suelto ? new Set() : new Set(this.datos.objs.filter((o) => lista.includes(o.id) && o.grupo).map((o) => o.grupo));
    for (const o of this.datos.objs) if (o.grupo && grupos.has(o.grupo)) lista.push(o.id);
    if (sumar) {
      for (const id of new Set(lista)) { if (this.sel.has(id) && ids.includes(id)) this.sel.delete(id); else this.sel.add(id); }
    } else this.sel = new Set(lista);
    this.pintarSel();
    this.pintarProps();
  }

  objetoEn(x, y) {
    const tol = this.tol();
    for (let i = this.datos.objs.length - 1; i >= 0; i--) {
      const o = this.datos.objs[i];
      if (o.fijo) continue;
      if (G.toca(o, x, y, tol)) return o;
    }
    return null;
  }

  piezasSel() {
    const sel = this.objSel();
    const porGrupo = new Map();
    const piezas = [];
    for (const o of sel) {
      if (!o.grupo) { piezas.push([o]); continue; }
      if (!porGrupo.has(o.grupo)) { porGrupo.set(o.grupo, []); piezas.push(porGrupo.get(o.grupo)); }
      porGrupo.get(o.grupo).push(o);
    }
    return piezas;
  }

  alinearSel(modo) {
    this.historial();
    const piezas = this.piezasSel();
    // cada grupo se mueve como bloque
    const total = G.cajaVarios(this.objSel());
    for (const p of piezas) {
      const c = G.cajaVarios(p);
      let dx = 0, dy = 0;
      if (modo === 'izq') dx = total.x - c.x;
      if (modo === 'centroX') dx = total.x + total.w / 2 - (c.x + c.w / 2);
      if (modo === 'der') dx = total.x + total.w - (c.x + c.w);
      if (modo === 'arriba') dy = total.y - c.y;
      if (modo === 'centroY') dy = total.y + total.h / 2 - (c.y + c.h / 2);
      if (modo === 'abajo') dy = total.y + total.h - (c.y + c.h);
      for (const o of p) G.mover(o, dx, dy);
    }
    this.pintar();
  }

  distribuirSel(eje) {
    this.historial();
    G.distribuir(this.piezasSel(), eje);
    this.pintar();
  }

  agrupar() {
    const sel = this.objSel();
    if (sel.length < 2) return;
    this.historial();
    const g = 'g' + nuevoId();
    for (const o of sel) o.grupo = g;
    this.pintarProps();
    this.mostrarPista(tr('Agrupado: se mueve como una pieza'));
  }

  desagrupar() {
    this.historial();
    for (const o of this.objSel()) delete o.grupo;
    this.pintarProps();
  }

  capa(dir) {
    const sel = this.objSel();
    if (!sel.length) return;
    this.historial();
    const resto = this.datos.objs.filter((o) => !this.sel.has(o.id));
    const fijos = resto.filter((o) => o.fijo), normales = resto.filter((o) => !o.fijo);
    this.datos.objs = dir > 0 ? [...fijos, ...normales, ...sel] : [...fijos, ...sel, ...normales];
    this.pintar();
  }

  fijar() {
    const sel = this.objSel();
    if (!sel.length) return;
    this.historial();
    for (const o of sel) o.fijo = true;
    // los fijados pasan al fondo
    this.datos.objs = [...sel, ...this.datos.objs.filter((o) => !this.sel.has(o.id))];
    this.seleccionar([]);
    this.pintar();
    this.mostrarPista(tr('Fijado. Para soltarlo: doble clic encima con la flecha'), 2600);
  }

  borrarSel() {
    if (!this.sel.size) return;
    this.historial();
    this.datos.objs = this.datos.objs.filter((o) => !this.sel.has(o.id));
    this.sel.clear();
    this.pintar();
    this.pintarProps();
  }

  duplicar(dx = 20, dy = 20) {
    const sel = this.objSel();
    if (!sel.length) return;
    this.historial();
    const nuevos = this.copiasDe(sel, dx, dy);
    this.datos.objs.push(...nuevos);
    this.sel = new Set(nuevos.map((o) => o.id));
    this.pintar();
    this.pintarProps();
    return nuevos;
  }

  copiasDe(objs, dx, dy) {
    const grupos = new Map();
    return objs.map((o) => {
      const c = clonar(o);
      if (o.t === 'imagen') c.src = o.src;
      c.id = nuevoId();
      if (c.grupo) { if (!grupos.has(c.grupo)) grupos.set(c.grupo, 'g' + nuevoId()); c.grupo = grupos.get(c.grupo); }
      G.mover(c, dx, dy);
      this.motor.preparar(c);
      return c;
    });
  }

  /* ================= Ratón ================= */

  alPasar(e) {
    if (this.arrastre || this.herr !== 'sel') return;
    const t = e.target.dataset && e.target.dataset.tirador;
    if (t) return;
    const p = this.aMundo(e);
    const o = this.objetoEn(p.x, p.y);
    this.svg.style.cursor = this.espacio ? 'grab' : o ? 'move' : 'default';
  }

  alPulsar(e) {
    if (e.button === 1 || (e.button === 0 && (this.espacio || this.herr === 'mano'))) { this.arrastrarVista(e); return; }
    if (e.button !== 0) return;
    e.preventDefault();
    this.escenario.focus({ preventScroll: true });
    if (e.target.dataset && e.target.dataset.eje) { this.arrastrarEje(e, e.target.dataset.eje); return; }
    if (this.editando) { this.cerrarTexto(); if (this.herr === 'texto') return; }
    const p = this.aMundo(e);
    const h = this.herr;
    if (h === 'sel') return this.pulsarSel(e, p);
    if (h === 'lapiz' || h === 'marcador') return this.dibujarMano(e, p);
    if (h === 'borrador') return this.borrar(e, p);
    if (h === 'linea' || h === 'flecha') return this.dibujarLinea(e, p);
    if (h === 'rect' || h === 'elipse' || h === 'tri') return this.dibujarCaja(e, p);
    if (h === 'cubo') { this.rellenarEn(p); return; }
    if (h === 'texto') {
      const o = this.objetoEn(p.x, p.y);
      if (o && o.t === 'texto') { this.abrirTexto(o); return; }
      this.nuevoTexto(p);
      return;
    }
    if (h === 'formula') {
      const o = this.objetoEn(p.x, p.y);
      if (o && o.t === 'formula') { this.editarFormula(o); return; }
      this.nuevaFormula(p);
    }
  }

  // Arrastre genérico con captura del puntero.
  arrastrar(e, mover, soltar) {
    const id = e.pointerId;
    try { this.svg.setPointerCapture(id); } catch (err) { /* puntero sintético */ }
    this.arrastre = true;
    const fnMover = (ev) => { if (ev.pointerId === id) mover(ev); };
    const fin = (ev) => {
      if (ev.pointerId !== id) return;
      this.svg.removeEventListener('pointermove', fnMover);
      this.svg.removeEventListener('pointerup', fin);
      this.svg.removeEventListener('pointercancel', fin);
      this.arrastre = false;
      this.pintarGuias();
      this.ayuda.classList.remove('visible');
      soltar && soltar(ev);
    };
    this.svg.addEventListener('pointermove', fnMover);
    this.svg.addEventListener('pointerup', fin);
    this.svg.addEventListener('pointercancel', fin);
    this.cancelarArrastre = () => fin({ pointerId: id });
  }

  arrastrarVista(e) {
    e.preventDefault();
    const x0 = e.clientX, y0 = e.clientY, v0 = { ...this.vista };
    this.svg.style.cursor = 'grabbing';
    this.arrastrar(e, (ev) => {
      this.vista.x = v0.x - (ev.clientX - x0) / this.vista.z;
      this.vista.y = v0.y - (ev.clientY - y0) / this.vista.z;
      this.aplicarVista();
    }, () => this.cursor());
  }

  verAyuda(e, txt) {
    const r = this.escenario.getBoundingClientRect();
    this.ayuda.textContent = txt;
    this.ayuda.style.left = e.clientX - r.left + 14 + 'px';
    this.ayuda.style.top = e.clientY - r.top + 16 + 'px';
    this.ayuda.classList.add('visible');
  }

  // Cajas de referencia para imantar: lo que no se mueve.
  referencias(excluir) {
    return this.datos.objs.filter((o) => !excluir.has(o.id)).map((o) => G.caja(o));
  }
  lineasPagina() {
    const s = this.simetria;
    return { xs: [this.datos.ancho / 2, ...(s.modo && s.modo.includes('v') ? [s.x] : [])], ys: s.modo && s.modo.includes('h') ? [s.y] : [] };
  }

  // Ejes respecto a los que se busca la posición simétrica al mover (sin modo: el centro de la página).
  ejesSim() {
    const s = this.simetria;
    if (!s.modo) return [{ eje: 'x', c: this.datos.ancho / 2 }];
    const out = [];
    if (s.modo.includes('v')) out.push({ eje: 'x', c: s.x });
    if (s.modo.includes('h')) out.push({ eje: 'y', c: s.y });
    return out;
  }

  /* ----- Simetría ----- */

  cambiarSimetria() {
    const orden = [null, 'v', 'h', 'vh'];
    const s = this.simetria;
    s.modo = orden[(orden.indexOf(s.modo) + 1) % orden.length];
    if (s.modo) {
      // el eje pasa por el centro de lo seleccionado o, si no hay nada, por el centro de lo que se ve
      const c = this.sel.size ? G.cajaVarios(this.objSel()) : null;
      const { w, h } = this.tamEscenario();
      if (c) { s.x = c.x + c.w / 2; s.y = c.y + c.h / 2; }
      else { s.x = this.datos.ancho / 2; s.y = Math.round(this.vista.y + h / 2 / this.vista.z); }
      if (!c && (s.x < this.vista.x || s.x > this.vista.x + w / this.vista.z)) s.x = Math.round(this.vista.x + w / 2 / this.vista.z);
    }
    const nombres = { v: tr('Simetría: eje vertical'), h: tr('Simetría: eje horizontal'), vh: tr('Simetría: los dos ejes') };
    this.botonSim.classList.toggle('is-active', !!s.modo);
    const t = this.botonSim.querySelector('span:last-child');
    if (t) t.textContent = s.modo ? { v: tr('Simetría ↔'), h: tr('Simetría ↕'), vh: tr('Simetría ✛') }[s.modo] : tr('Simetría');
    this.mostrarPista(s.modo ? nombres[s.modo] + tr('. Lo que dibujes se refleja; arrastra la línea morada para mover el eje') : tr('Simetría apagada'), 2600);
    this.pintarEje();
  }

  pintarEje() {
    const capa = this.capaEje;
    capa.textContent = '';
    const s = this.simetria;
    if (!s.modo) return;
    const z = this.vista.z, L = 100000;
    const linea = (x1, y1, x2, y2, eje) => {
      svgEl('line', capa, { x1, y1, x2, y2, class: 'eje', 'stroke-width': 1.5 / z, 'stroke-dasharray': `${8 / z} ${5 / z}`, 'pointer-events': 'none' });
      const hit = svgEl('line', capa, { x1, y1, x2, y2, class: 'eje-agarre', 'stroke-width': 12 / z });
      hit.dataset.eje = eje;
      hit.style.cursor = eje === 'x' ? 'ew-resize' : 'ns-resize';
    };
    if (s.modo.includes('v')) linea(s.x, -L, s.x, L, 'x');
    if (s.modo.includes('h')) linea(-L, s.y, L, s.y, 'y');
  }

  arrastrarEje(e, eje) {
    e.preventDefault();
    const s = this.simetria;
    const centros = this.datos.objs.map((o) => G.caja(o)).map((c) => (eje === 'x' ? c.x + c.w / 2 : c.y + c.h / 2));
    if (eje === 'x') centros.push(this.datos.ancho / 2);
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      let v = eje === 'x' ? p.x : p.y;
      if (!ev.altKey) {
        let mejor = null;
        for (const c of centros) if (Math.abs(c - v) <= this.tol() && (mejor === null || Math.abs(c - v) < Math.abs(mejor - v))) mejor = c;
        if (mejor !== null) v = mejor;
      }
      s[eje] = v;
      this.pintarEje();
      this.verAyuda(ev, eje === 'x' ? tr("eje x = {0}", Math.round(v)) : tr("eje y = {0}", Math.round(v)));
    });
  }

  // Copias reflejadas de un objeto según el modo de simetría (con ids nuevos).
  espejos(o) {
    const s = this.simetria;
    if (!s.modo) return [];
    const copia = () => { const c = clonar(o); if (o.t === 'imagen') c.src = o.src; this.motor.preparar(c); return c; };
    const out = [];
    if (s.modo.includes('v')) out.push(G.reflejar(copia(), 'x', s.x));
    if (s.modo.includes('h')) out.push(G.reflejar(copia(), 'y', s.y));
    if (s.modo === 'vh') out.push(G.reflejar(G.reflejar(copia(), 'x', s.x), 'y', s.y));
    for (const c of out) { c.id = nuevoId(); this.motor.preparar(c); }
    return out;
  }

  // Mantiene las copias reflejadas al día mientras se dibuja el original.
  actualizarEspejos(o, copias) {
    const nuevas = this.espejos(o);
    copias.forEach((c, i) => {
      const n = nuevas[i];
      for (const k of ['x', 'y', 'w', 'h', 'x1', 'y1', 'x2', 'y2', 'cerrado', 'vx', 'vy']) if (k in n) c[k] = n[k];
      if (n.p) c.p = n.p;
    });
  }

  // Añade el objeto (y sus reflejos si la simetría está puesta), agrupados.
  anadirConEspejos(o) {
    const copias = this.espejos(o);
    if (copias.length) { const g = 'g' + nuevoId(); o.grupo = g; for (const c of copias) c.grupo = g; }
    this.datos.objs.push(o, ...copias);
    return copias;
  }

  voltear(eje) {
    const sel = this.objSel();
    if (!sel.length) return;
    this.historial();
    const c = G.cajaVarios(sel);
    const centro = eje === 'x' ? c.x + c.w / 2 : c.y + c.h / 2;
    for (const o of sel) { G.reflejar(o, eje, centro); this.motor.preparar(o); }
    this.pintar();
  }

  // Copia en espejo: respecto al eje de simetría si está puesto; si no, pegada a la derecha.
  copiaEspejo() {
    const sel = this.objSel();
    if (!sel.length) return;
    this.historial();
    const c = G.cajaVarios(sel);
    const s = this.simetria;
    const eje = s.modo === 'h' ? 'y' : 'x';
    const k = s.modo ? (eje === 'x' ? s.x : s.y) : c.x + c.w;
    const copias = this.copiasDe(sel, 0, 0);
    for (const o of copias) { G.reflejar(o, eje, k); this.motor.preparar(o); }
    this.datos.objs.push(...copias);
    this.sel = new Set(copias.map((o) => o.id));
    this.pintar();
    this.pintarProps();
    this.mostrarPista(s.modo ? tr('Copia reflejada respecto al eje') : tr('Copia reflejada a la derecha'));
  }

  pulsarSel(e, p) {
    const t = e.target.dataset && e.target.dataset.tirador;
    if (t) return t === 'p1' || t === 'p2' ? this.moverExtremo(e, t) : this.redimensionar(e, t);
    let o = this.objetoEn(p.x, p.y);
    // dentro del marco de lo ya seleccionado (aunque sea una forma hueca): mover
    if ((!o || !this.sel.has(o.id)) && this.sel.size && !e.shiftKey) {
      const c = G.cajaVarios(this.objSel());
      const m = 2 / this.vista.z;
      if (c && p.x >= c.x - m && p.x <= c.x + c.w + m && p.y >= c.y - m && p.y <= c.y + c.h + m && (!o || o.fijo)) { this.moverSel(e, p); return; }
    }
    if (!o) {
      if (!e.shiftKey) this.seleccionar([]);
      return this.marquesina(e, p);
    }
    if (e.shiftKey) { this.seleccionar([o.id], true); return; }
    // segundo clic en una pieza de un grupo ya seleccionado: se elige solo esa pieza
    const pieza = o.grupo && this.sel.has(o.id) && this.sel.size > 1 && this.objSel().every((q) => q.grupo === o.grupo) ? o : null;
    if (!this.sel.has(o.id)) this.seleccionar([o.id]);
    this.moverSel(e, p, pieza);
  }

  marquesina(e, p0) {
    const r = svgEl('rect', this.capaTemp, { class: 'lamina-marquesina', 'stroke-width': 1 / this.vista.z });
    const antes = new Set(this.sel);
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      const c = { x: Math.min(p0.x, p.x), y: Math.min(p0.y, p.y), w: Math.abs(p.x - p0.x), h: Math.abs(p.y - p0.y) };
      Object.entries({ x: c.x, y: c.y, width: c.w, height: c.h }).forEach(([k, v]) => r.setAttribute(k, v));
      const dentro = this.datos.objs.filter((o) => !o.fijo && G.contiene(c, G.caja(o))).map((o) => o.id);
      this.sel = new Set([...antes, ...dentro]);
      this.seleccionar([...this.sel]);
    }, () => r.remove());
  }

  moverSel(e, p0, pieza) {
    let sel = this.objSel();
    if (!sel.length || sel.some((o) => o.fijo)) return;
    let copiado = false;
    const originales = sel.map((o) => clonar(o));
    const c0 = G.cajaVarios(sel);
    let movido = false;
    const ids = () => new Set(sel.map((o) => o.id));
    let refs = this.referencias(ids());
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      let dx = p.x - p0.x, dy = p.y - p0.y;
      if (!movido && Math.hypot(dx, dy) * this.vista.z < 3) return;
      if (!movido) {
        movido = true;
        this.historial();
        if (ev.ctrlKey || ev.metaKey) { // Ctrl + arrastrar: duplicar y mover la copia
          const copias = this.copiasDe(sel, 0, 0);
          this.datos.objs.push(...copias);
          sel = copias;
          this.sel = new Set(copias.map((o) => o.id));
          copiado = true;
        }
        refs = this.referencias(ids());
      }
      const eje = ev.shiftKey ? (Math.abs(dx) > Math.abs(dy) ? 'x' : 'y') : null;
      if (eje === 'x') dy = 0;
      if (eje === 'y') dx = 0;
      let guias = [], espacios = [], simetricas = [];
      if (!ev.altKey) {
        const r = G.ajustar({ x: c0.x + dx, y: c0.y + dy, w: c0.w, h: c0.h }, refs, this.lineasPagina(), this.tol());
        if (eje !== 'y') dx += r.dx;
        if (eje !== 'x') dy += r.dy;
        // posición simétrica de otra figura respecto al eje (o al centro de la página)
        const tolS = this.tol();
        if (!r.snapX || !r.snapY) {
          const sm = G.ajustarSimetrico({ x: c0.x + dx, y: c0.y + dy, w: c0.w, h: c0.h }, refs, this.ejesSim(), tolS);
          if (!r.snapX && eje !== 'y') dx += sm.dx;
          if (!r.snapY && eje !== 'x') dy += sm.dy;
        }
        const final = { x: c0.x + dx, y: c0.y + dy, w: c0.w, h: c0.h };
        const fin = G.guiasDe(final, refs, this.lineasPagina());
        guias = fin.guias; espacios = fin.espacios;
        simetricas = G.parejasSimetricas(final, refs, this.ejesSim());
      }
      sel.forEach((o, i) => {
        const orig = originales[i];
        for (const k of ['x', 'y', 'x1', 'y1', 'x2', 'y2']) if (k in orig) o[k] = orig[k];
        if (orig.p) o.p = orig.p.map((q) => q.slice());
        G.mover(o, dx, dy);
      });
      this.pintar();
      this.pintarGuias(guias, espacios, simetricas);
      this.verAyuda(ev, tr("{0}{1}x {2}  y {3}", copiado ? tr('Copia · ') : '', simetricas.length ? tr('Simétrico · ') : '', Math.round(c0.x + dx), Math.round(c0.y + dy)));
    }, () => {
      if (movido) { this.pintarProps(); return; }
      if (pieza) { this.seleccionar([pieza.id], false, true); this.mostrarPista(tr('Solo esta pieza del grupo: muévela, estírala o cambia su línea'), 2400); }
    });
  }

  redimensionar(e, tir) {
    const sel = this.objSel();
    const originales = sel.map((o) => clonar(o));
    const c0 = G.cajaVarios(sel);
    const solo = sel.length === 1 ? sel[0] : null;
    const proporcional = (solo && (solo.t === 'formula' || solo.t === 'imagen')) || (sel.length > 1 && sel.some((o) => o.t === 'formula' || o.t === 'texto'));
    const esquina = tir.length === 2;
    const textoAncho = solo && solo.t === 'texto' && (tir === 'e' || tir === 'w');
    const refs = this.referencias(new Set(sel.map((o) => o.id)));
    this.historial();
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      let x0 = c0.x, y0 = c0.y, x1 = c0.x + c0.w, y1 = c0.y + c0.h;
      if (tir.includes('w')) x0 = p.x;
      if (tir.includes('e')) x1 = p.x;
      if (tir.includes('n')) y0 = p.y;
      if (tir.includes('s')) y1 = p.y;
      // imán: solo el borde que se arrastra
      let guias = [];
      if (!ev.altKey) {
        const ladoX = tir.includes('w') ? [0] : tir.includes('e') ? [2] : [];
        const ladoY = tir.includes('n') ? [0] : tir.includes('s') ? [2] : [];
        const caja = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
        const r = G.ajustar(caja, refs, this.lineasPagina(), this.tol(), { x: ladoX, y: ladoY });
        if (tir.includes('w')) x0 += r.dx; if (tir.includes('e')) x1 += r.dx;
        if (tir.includes('n')) y0 += r.dy; if (tir.includes('s')) y1 += r.dy;
      }
      let w = Math.max(4, x1 - x0), h = Math.max(4, y1 - y0);
      let igual = '';
      if (!ev.altKey && !textoAncho) {
        // mismo ancho o alto que otra figura (simetría de tamaños)
        const it = G.igualarTam(w, h, refs, this.tol());
        const tocaX = tir.includes('w') || tir.includes('e'), tocaY = tir.includes('n') || tir.includes('s');
        if (tocaX && it.w !== null && Math.abs(it.w - w) > 0.01) { w = it.w; igual += tr(' = ancho'); }
        else if (tocaX && it.w !== null) igual += tr(' = ancho');
        if (tocaY && it.h !== null && Math.abs(it.h - h) > 0.01) { h = it.h; igual += tr(' = alto'); }
        else if (tocaY && it.h !== null) igual += tr(' = alto');
        this.marcarIguales(tocaX ? it.refW : null, tocaY ? it.refH : null);
      }
      if (tir.includes('w')) x0 = x1 - w; else x1 = x0 + w;
      if (tir.includes('n')) y0 = y1 - h; else y1 = y0 + h;
      if (esquina && (proporcional || ev.shiftKey) && !textoAncho) {
        const f = Math.max(w / c0.w, h / c0.h);
        w = c0.w * f; h = c0.h * f;
        if (tir.includes('w')) x0 = x1 - w;
        if (tir.includes('n')) y0 = y1 - h;
      }
      const nueva = { x: x0, y: y0, w, h };
      sel.forEach((o, i) => {
        Object.assign(o, clonar(originales[i]));
        if (o.t === 'imagen') o.src = originales[i].src || o.src;
        this.motor.preparar(o);
        if (textoAncho) {
          o.w = Math.max(30, w);
          o.x = x0;
          this.motor.preparar(o);
        } else {
          G.encajar(o, c0, nueva, esquina);
          this.motor.preparar(o);
        }
      });
      // la fórmula y el texto deciden su tamaño: recolocar el lado fijo
      if (solo && (solo.t === 'formula' || (solo.t === 'texto' && esquina))) {
        const c = G.caja(solo);
        G.mover(solo, tir.includes('w') ? x1 - (c.x + c.w) : 0, tir.includes('n') ? y1 - (c.y + c.h) : 0);
      }
      const fin = G.guiasDe(G.cajaVarios(sel), refs, this.lineasPagina());
      guias = fin.guias.filter((g) => {
        const c = G.cajaVarios(sel);
        return g.x1 === g.x2 ? (tir.includes('w') && Math.abs(g.x1 - c.x) < 0.5) || (tir.includes('e') && Math.abs(g.x1 - c.x - c.w) < 0.5)
          : (tir.includes('n') && Math.abs(g.y1 - c.y) < 0.5) || (tir.includes('s') && Math.abs(g.y1 - c.y - c.h) < 0.5);
      });
      this.pintar();
      this.pintarGuias(guias);
      const c = G.cajaVarios(sel);
      this.verAyuda(ev, solo && (solo.t === 'formula' || solo.t === 'texto') && !textoAncho ? `${Math.round(solo.s)} px` : `${Math.round(c.w)} × ${Math.round(c.h)}${igual}`);
    }, () => { this.capaTemp.textContent = ''; this.pintarProps(); });
  }

  moverExtremo(e, cual) {
    const o = this.objSel()[0];
    const refs = this.datos.objs.filter((q) => q !== o);
    this.historial();
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      const [fx, fy] = cual === 'p1' ? [o.x2, o.y2] : [o.x1, o.y1];
      let q = p, guias = [];
      if (ev.shiftKey) q = G.anguloFijo(fx, fy, p.x, p.y);
      else if (!ev.altKey) { const r = G.ajustarPunto(p.x, p.y, refs, this.lineasPagina(), this.tol()); q = r; guias = r.guias; }
      if (cual === 'p1') { o.x1 = q.x; o.y1 = q.y; } else { o.x2 = q.x; o.y2 = q.y; }
      this.pintar();
      this.pintarGuias(guias);
      this.marcarAncla(q);
      const ang = Math.round((Math.atan2(-(o.y2 - o.y1), o.x2 - o.x1) * 180) / Math.PI);
      this.verAyuda(ev, `${Math.round(Math.hypot(o.x2 - o.x1, o.y2 - o.y1))} px · ${ang}°`);
    }, () => { this.capaTemp.textContent = ''; this.pintarProps(); });
  }

  // Señala con un marco rosa la figura cuyo ancho/alto se está igualando.
  marcarIguales(a, b) {
    this.capaTemp.textContent = '';
    for (const c of new Set([a, b].filter(Boolean))) {
      svgEl('rect', this.capaTemp, { x: c.x, y: c.y, width: c.w, height: c.h, class: 'lamina-igual', 'stroke-width': 1.5 / this.vista.z, 'stroke-dasharray': `${4 / this.vista.z} ${3 / this.vista.z}` });
    }
  }

  marcarAncla(q) {
    this.capaTemp.textContent = '';
    if (q && q.ancla) svgEl('circle', this.capaTemp, { cx: q.x, cy: q.y, r: 5 / this.vista.z, class: 'lamina-ancla', 'stroke-width': 1.5 / this.vista.z });
  }

  alDobleClic(e) {
    const p = this.aMundo(e);
    if (this.herr !== 'sel' && this.herr !== 'texto') return;
    const o = this.objetoEn(p.x, p.y);
    if (o && o.t === 'texto') { this.abrirTexto(o); return; }
    if (o && o.t === 'formula') { this.editarFormula(o); return; }
    const deIA = o && (o.ia ? o : o.grupo && this.datos.objs.find((q) => q.grupo === o.grupo && q.ia));
    if (deIA) { this.panelIA(deIA); return; }
    const curva = o && (o.funcion ? o : o.grupo && this.datos.objs.find((q) => q.grupo === o.grupo && q.funcion));
    if (curva) { this.formFuncion(curva); return; }
    if (!o) {
      // doble clic sobre algo fijado: soltarlo
      for (let i = this.datos.objs.length - 1; i >= 0; i--) {
        const q = this.datos.objs[i];
        if (q.fijo && G.toca(q, p.x, p.y, this.tol())) {
          this.historial();
          delete q.fijo;
          this.seleccionar([q.id]);
          this.pintar();
          this.mostrarPista(tr('Soltado: ya se puede mover'));
          return;
        }
      }
      if (this.herr === 'sel') this.nuevoTexto(p); // doble clic en vacío: escribir ahí
    }
  }

  /* ----- Dibujar ----- */

  dibujarMano(e, p0) {
    const marcador = this.herr === 'marcador';
    const o = { id: nuevoId(), t: 'trazo', c: this.estilo.c, g: marcador ? this.estilo.g * 4 : this.estilo.g, p: [[p0.x, p0.y]] };
    if (marcador) o.a = 0.35;
    if (this.estilo.disc) o.disc = this.estilo.disc;
    const camino = svgEl('path', this.capaTemp, {
      fill: 'none', stroke: o.c, 'stroke-width': o.g, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      ...(o.a ? { 'stroke-opacity': o.a } : {}),
    });
    const caminosEspejo = this.espejos(o).map(() => svgEl('path', this.capaTemp, {
      fill: 'none', stroke: o.c, 'stroke-width': o.g, 'stroke-linecap': 'round', 'stroke-linejoin': 'round',
      ...(o.a ? { 'stroke-opacity': o.a } : {}),
    }));
    const pintarEspejos = () => this.espejos(o).forEach((c, i) => caminosEspejo[i].setAttribute('d', 'M' + c.p.map((q) => q.join(' ')).join('L')));
    let ultimo = [e.clientX, e.clientY];
    let convertido = false;
    const temporizador = () => {
      clearTimeout(this.tMantener);
      if (marcador) return;
      this.tMantener = setTimeout(() => {
        const forma = G.reconocer(o.p);
        if (!forma) return;
        convertido = true;
        camino.remove();
        caminosEspejo.forEach((c) => c.remove());
        this.historial();
        const nueva = { id: nuevoId(), c: o.c, g: this.estilo.g, ...forma };
        if (nueva.t === 'linea') nueva.flecha = 0;
        if (this.estilo.relleno && nueva.t !== 'linea') nueva.relleno = this.estilo.relleno;
        if (this.estilo.disc) nueva.disc = this.estilo.disc;
        this.anadirConEspejos(nueva);
        this.pintar();
        this.destello(nueva);
        this.cancelarArrastre && this.cancelarArrastre();
        this.mostrarPista({ linea: tr('Línea recta'), rect: tr('Rectángulo'), elipse: tr('Elipse'), poli: tr('Polígono') }[nueva.t] + tr(' perfecto'));
      }, MANTENER_MS);
    };
    temporizador();
    this.arrastrar(e, (ev) => {
      if (convertido) return;
      const p = this.aMundo(ev);
      const prev = o.p[o.p.length - 1];
      if (Math.hypot(p.x - prev[0], p.y - prev[1]) * this.vista.z < 1.2) return;
      o.p.push([Math.round(p.x * 10) / 10, Math.round(p.y * 10) / 10]);
      camino.setAttribute('d', 'M' + o.p.map((q) => q.join(' ')).join('L'));
      if (caminosEspejo.length) pintarEspejos();
      if (Math.hypot(ev.clientX - ultimo[0], ev.clientY - ultimo[1]) > 4) { ultimo = [ev.clientX, ev.clientY]; temporizador(); }
    }, () => {
      clearTimeout(this.tMantener);
      if (convertido) return;
      camino.remove();
      caminosEspejo.forEach((c) => c.remove());
      this.historial();
      o.p = G.simplificarTrazo(o.p);
      this.anadirConEspejos(o);
      this.pintar();
    });
  }

  destello(o) {
    const c = G.caja(o);
    const r = svgEl('rect', this.capaTemp, { x: c.x - 4, y: c.y - 4, width: c.w + 8, height: c.h + 8, class: 'lamina-destello', 'stroke-width': 2 / this.vista.z });
    setTimeout(() => r.remove(), 450);
  }

  borrar(e, p0) {
    let hecho = false;
    const quitar = (p) => {
      const tol = 8 / this.vista.z;
      const antes = this.datos.objs.length;
      const tocados = this.datos.objs.filter((o) => !o.fijo && G.toca(o, p.x, p.y, tol));
      if (!tocados.length) return;
      if (!hecho) { this.historial(); hecho = true; }
      const ids = new Set(tocados.map((o) => o.id));
      this.datos.objs = this.datos.objs.filter((o) => !ids.has(o.id));
      if (this.datos.objs.length !== antes) this.pintar();
    };
    quitar(p0);
    this.arrastrar(e, (ev) => quitar(this.aMundo(ev)));
  }

  dibujarLinea(e, p0) {
    const refs = this.datos.objs.slice();
    let a = p0, guias0 = [];
    const r0 = G.ajustarPunto(p0.x, p0.y, refs, this.lineasPagina(), this.tol());
    if (!e.altKey) { a = r0; guias0 = r0.guias; }
    const o = { id: nuevoId(), t: 'linea', x1: a.x, y1: a.y, x2: a.x, y2: a.y, c: this.estilo.c, g: this.estilo.g, flecha: this.herr === 'flecha' ? this.estilo.flecha || 1 : 0 };
    if (this.estilo.disc) o.disc = this.estilo.disc;
    let creado = false, copias = [];
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      if (!creado) {
        if (Math.hypot(p.x - p0.x, p.y - p0.y) * this.vista.z < 3) return;
        this.historial();
        copias = this.anadirConEspejos(o);
        creado = true;
      }
      let q = p, guias = guias0;
      if (ev.shiftKey) q = G.anguloFijo(o.x1, o.y1, p.x, p.y);
      else if (!ev.altKey) { const r = G.ajustarPunto(p.x, p.y, refs, this.lineasPagina(), this.tol()); q = r; guias = r.guias; }
      // casi horizontal o vertical: recta
      if (!ev.altKey && !q.ancla) {
        if (Math.abs(q.y - o.y1) * this.vista.z < 6) q = { ...q, y: o.y1 };
        if (Math.abs(q.x - o.x1) * this.vista.z < 6) q = { ...q, x: o.x1 };
      }
      o.x2 = q.x; o.y2 = q.y;
      this.actualizarEspejos(o, copias);
      this.pintar();
      this.pintarGuias(guias);
      this.marcarAncla(q);
      const ang = Math.round((Math.atan2(-(o.y2 - o.y1), o.x2 - o.x1) * 180) / Math.PI);
      this.verAyuda(ev, `${Math.round(Math.hypot(o.x2 - o.x1, o.y2 - o.y1))} px · ${ang}°`);
    }, () => { this.capaTemp.textContent = ''; if (creado) { this.seleccionarRecien(o); } });
  }

  // Lo recién dibujado no se queda seleccionado: el color y el grosor que elijas después son
  // para lo siguiente que dibujes (como en Notas de Apple). Un destello indica que se creó.
  seleccionarRecien(o) {
    this.destello(o);
    this.pintarProps();
  }

  dibujarCaja(e, p0) {
    const refs = this.datos.objs.map((o) => G.caja(o));
    const r0 = G.ajustarPunto(p0.x, p0.y, this.datos.objs, this.lineasPagina(), this.tol());
    const a = e.altKey ? p0 : r0;
    const tipo = this.herr === 'tri' ? 'poli' : this.herr;
    const o = { id: nuevoId(), t: tipo, c: this.estilo.c, g: this.estilo.g };
    if (this.estilo.relleno) o.relleno = this.estilo.relleno;
    if (this.estilo.disc) o.disc = this.estilo.disc;
    let creado = false, copias = [];
    this.arrastrar(e, (ev) => {
      const p = this.aMundo(ev);
      if (!creado) {
        if (Math.hypot(p.x - p0.x, p.y - p0.y) * this.vista.z < 3) return;
        this.historial();
        copias = this.anadirConEspejos(o);
        creado = true;
      }
      let bx = p.x, by = p.y, guias = [];
      if (!ev.altKey) {
        const lados = { x: [bx >= a.x ? 2 : 0], y: [by >= a.y ? 2 : 0] };
        const c = { x: Math.min(a.x, bx), y: Math.min(a.y, by), w: Math.abs(bx - a.x), h: Math.abs(by - a.y) };
        const r = G.ajustar(c, refs, this.lineasPagina(), this.tol(), lados);
        bx += r.dx; by += r.dy; guias = r.guias;
      }
      let w = bx - a.x, h = by - a.y;
      if (ev.shiftKey) { const l = Math.max(Math.abs(w), Math.abs(h)); w = Math.sign(w || 1) * l; h = Math.sign(h || 1) * l; }
      const c = { x: Math.min(a.x, a.x + w), y: Math.min(a.y, a.y + h), w: Math.abs(w), h: Math.abs(h) };
      if (tipo === 'poli') {
        o.cerrado = true;
        o.p = [[c.x + c.w / 2, c.y], [c.x + c.w, c.y + c.h], [c.x, c.y + c.h]];
        if (h < 0) o.p = [[c.x + c.w / 2, c.y + c.h], [c.x + c.w, c.y], [c.x, c.y]];
      } else Object.assign(o, c);
      this.actualizarEspejos(o, copias);
      this.pintar();
      this.pintarGuias(guias);
      this.verAyuda(ev, `${Math.round(c.w)} × ${Math.round(c.h)}`);
    }, () => { if (creado) this.seleccionarRecien(o); });
  }

  /* ----- Texto ----- */

  nuevoTexto(p) {
    this.historial();
    const o = { id: nuevoId(), t: 'texto', x: p.x, y: p.y - this.estilo.s * 0.6, s: this.estilo.s, c: this.estilo.c, txt: '' };
    if (this.estilo.negrita) o.negrita = true;
    if (this.estilo.alin && this.estilo.alin !== 'izq') o.alin = this.estilo.alin;
    this.datos.objs.push(o);
    this.motor.preparar(o);
    this.abrirTexto(o, true);
  }

  abrirTexto(o, nuevo) {
    this.cerrarTexto();
    if (!nuevo) this.historial();
    const area = el('textarea', 'lamina-texto', this.escenario, { spellcheck: 'true', rows: '1' });
    area.value = o.txt || '';
    this.editando = { o, area };
    this.sel = new Set([o.id]);
    this.pintar();
    this.pintarProps();
    this.colocarTexto();
    area.addEventListener('input', () => this.colocarTexto());
    area.addEventListener('keydown', (ev) => {
      ev.stopPropagation();
      if (ev.key === 'Escape' || (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey))) { ev.preventDefault(); this.cerrarTexto(); this.escenario.focus(); }
    });
    area.addEventListener('blur', () => setTimeout(() => { if (this.editando && this.editando.area === area && document.activeElement !== area) this.cerrarTexto(); }, 0));
    const enfocar = () => { area.focus({ preventScroll: true }); area.setSelectionRange(area.value.length, area.value.length); };
    enfocar();
    setTimeout(() => { if (document.activeElement !== area && this.editando && this.editando.area === area) enfocar(); }, 0);
  }

  colocarTexto() {
    const ed = this.editando;
    if (!ed) return;
    const { o, area } = ed;
    const z = this.vista.z;
    Object.assign(area.style, {
      left: (o.x - this.vista.x) * z - 3 + 'px',
      top: (o.y - this.vista.y) * z - 3 + 'px',
      fontSize: o.s * z + 'px',
      fontWeight: o.negrita ? '700' : '400',
      color: o.c === '#ffffff' ? '#444' : o.c,
      textAlign: { izq: 'left', centro: 'center', der: 'right' }[o.alin || 'izq'],
      fontFamily: FUENTE,
    });
    area.style.width = o.w ? o.w * z + 8 + 'px' : 'auto';
    area.style.height = 'auto';
    if (!o.w) area.style.width = Math.max(120, area.scrollWidth + 16) + 'px';
    area.style.height = area.scrollHeight + 'px';
  }

  cerrarTexto() {
    const ed = this.editando;
    if (!ed) return;
    this.editando = null;
    const { o, area } = ed;
    const txt = area.value.replace(/\s+$/, '');
    area.remove();
    if (!txt) {
      this.datos.objs = this.datos.objs.filter((q) => q !== o);
      this.sel.delete(o.id);
    } else {
      o.txt = txt;
      o._clave = null;
      this.motor.preparar(o);
      // avisar si alguna fórmula tiene errores
      const err = G.trozos(txt).filter((q) => q.tipo === 'formula').map((q) => this.motor.formula(q.v, false, o.s).error).find(Boolean);
      if (err) this.mostrarPista(tr('Fórmula con error: ') + err, 3500);
    }
    this.cambiado = true;
    this.pintar();
    this.pintarProps();
  }

  /* ----- Fórmulas ----- */

  async nuevaFormula(p) {
    const { s, c } = this.estilo;
    const tex = await this.pedirFormula('');
    if (!tex) return;
    this.historial();
    const o = { id: nuevoId(), t: 'formula', x: p.x, y: p.y, s, c, tex };
    this.motor.preparar(o);
    G.mover(o, -o._w / 2, -o._h / 2);
    this.datos.objs.push(o);
    this.elegirHerr('sel');
    this.seleccionar([o.id]);
    this.pintar();
    this.avisarError(o);
  }

  async editarFormula(o) {
    const tex = await this.pedirFormula(o.tex);
    if (tex === null || tex === undefined || tex === o.tex) return;
    this.historial();
    if (!tex) { this.datos.objs = this.datos.objs.filter((q) => q !== o); this.sel.delete(o.id); this.pintar(); return; }
    const c = G.caja(o);
    o.tex = tex;
    this.motor.preparar(o);
    G.mover(o, (c.w - o._w) / 2, (c.h - o._h) / 2);
    this.pintar();
    this.avisarError(o);
  }

  avisarError(o) {
    const f = this.motor.formula(o.tex, o.bloque !== false, o.s);
    if (f.error) this.mostrarPista(tr('Fórmula con error: ') + f.error, 3500);
  }

  async pedirFormula(tex) {
    this.raiz.classList.add('lamina-formula-abierta');
    try { return await this.deps.editarFormula(tex); } finally {
      this.raiz.classList.remove('lamina-formula-abierta');
      this.escenario.focus({ preventScroll: true });
    }
  }

  /* ----- Imágenes ----- */

  async insertarImagen() {
    const im = await this.deps.elegirImagen();
    if (im) this.ponerImagen(im);
  }

  ponerImagen(im, p) {
    const { w: vw, h: vh } = this.tamEscenario();
    const z = this.vista.z;
    const max = Math.min(500, this.datos.ancho * 0.7);
    let w = im.w || 300, h = im.h || 200;
    if (w > max) { h = (h * max) / w; w = max; }
    const cx = p ? p.x : this.vista.x + vw / 2 / z, cy = p ? p.y : this.vista.y + vh / 2 / z;
    this.historial();
    const o = { id: nuevoId(), t: 'imagen', x: cx - w / 2, y: cy - h / 2, w, h, src: im.src };
    this.datos.objs.push(o);
    this.elegirHerr('sel');
    this.seleccionar([o.id]);
    this.pintar();
  }

  leerArchivoImagen(file) {
    return new Promise((res) => {
      const fr = new FileReader();
      fr.onload = () => {
        const img = new Image();
        img.onload = () => res({ src: fr.result, w: img.naturalWidth, h: img.naturalHeight });
        img.onerror = () => res(null);
        img.src = fr.result;
      };
      fr.readAsDataURL(file);
    });
  }

  async alSoltar(e) {
    e.preventDefault();
    const f = [...(e.dataTransfer && e.dataTransfer.files || [])].find((x) => x.type.startsWith('image/'));
    if (!f) return;
    const im = await this.leerArchivoImagen(f);
    if (im) this.ponerImagen(im, this.aMundo(e));
  }

  /* ----- Plantillas para física y cálculo ----- */

  menuPlantillas(boton) {
    const viejo = this.raiz.querySelector('.lamina-menu');
    if (viejo) { viejo.remove(); return; }
    const m = el('div', 'lamina-menu', this.raiz);
    const r = boton.getBoundingClientRect(), rr = this.raiz.getBoundingClientRect();
    m.style.left = r.left - rr.left + 'px';
    m.style.top = r.bottom - rr.top + 4 + 'px';
    const fn = el('button', 'lamina-menu-item', m, { type: 'button' });
    fn.textContent = tr('Gráfica de una función (y sumas de Riemann)…');
    fn.addEventListener('click', () => { m.remove(); this.formFuncion(); });
    for (const [id, nombre] of [['xy', tr('Ejes x, y')], ['cartesiano', tr('Plano cartesiano con marcas')], ['xyz', tr('Ejes x, y, z')], ['vector', tr('Vector con nombre')],
      ['componentes', tr('Vector con sus componentes')], ['unitario', tr('Circunferencia unitaria')], ['angulo', tr('Ángulo θ')], ['plano', tr('Plano inclinado con bloque')], ['resorte', tr('Resorte')]]) {
      const b = el('button', 'lamina-menu-item', m, { type: 'button' });
      b.textContent = nombre;
      b.addEventListener('click', () => { m.remove(); this.plantilla(id); });
    }
    setTimeout(() => {
      const fuera = (ev) => { if (!m.contains(ev.target)) { m.remove(); document.removeEventListener('pointerdown', fuera, true); } };
      document.addEventListener('pointerdown', fuera, true);
    }, 0);
  }

  /* ----- Gráfica de una función ----- */

  // Ventanita para escribir f(x), el intervalo y los rectángulos. previo: curva de una gráfica ya hecha (para cambiarla).
  formFuncion(previo) {
    const viejo = this.raiz.querySelector('.lamina-form');
    if (viejo) viejo.remove();
    const d = (previo && previo.funcion) || { expr: '0.3x^2 - x + 4', a: 1, b: 5, n: 6, modo: 'derecha', etiquetas: true };
    const f = el('div', 'lamina-form', this.raiz);
    el('div', 'lamina-form-titulo', f).textContent = previo ? tr('Cambiar la gráfica') : tr('Gráfica de una función');
    const campo = (etq, tipo, valor, extra) => {
      const l = el('label', 'lamina-form-campo', f);
      el('span', null, l).textContent = etq;
      const i = el(tipo === 'select' ? 'select' : 'input', null, l, tipo === 'select' ? {} : { type: tipo, ...(extra || {}) });
      if (tipo === 'select') for (const [v, n] of valor.opciones) { const o = el('option', null, i); o.value = v; o.textContent = n; }
      if (tipo === 'checkbox') i.checked = valor; else if (tipo !== 'select') i.value = valor;
      return i;
    };
    const iExpr = campo('f(x) =', 'text', d.expr, { placeholder: tr('por ejemplo 0.3x^2 - x + 4, sen(x), e^(-x)'), spellcheck: 'false' });
    const fila = el('div', 'lamina-form-fila', f);
    f.appendChild(fila);
    const iA = campo(tr('desde a ='), 'number', d.a, { step: 'any' }); fila.appendChild(iA.parentNode);
    const iB = campo(tr('hasta b ='), 'number', d.b, { step: 'any' }); fila.appendChild(iB.parentNode);
    const fila2 = el('div', 'lamina-form-fila', f);
    const iN = campo(tr('rectángulos'), 'number', d.n, { min: '0', max: '60', step: '1' }); fila2.appendChild(iN.parentNode);
    const iM = campo(tr('altura en'), 'select', { opciones: [['derecha', tr('extremo derecho')], ['izquierda', tr('extremo izquierdo')], ['medio', tr('punto medio')]] }); fila2.appendChild(iM.parentNode);
    iM.value = d.modo;
    const iE = campo(tr('poner a, b, Δx y los ejes x, y'), 'checkbox', d.etiquetas !== false);
    iE.parentNode.classList.add('lamina-form-check');
    const err = el('div', 'lamina-form-error', f);
    const pie = el('div', 'lamina-form-pie', f);
    const cancelar = el('button', null, pie, { type: 'button' }); cancelar.textContent = tr('Cancelar');
    const ok = el('button', 'mod-cta', pie, { type: 'button' }); ok.textContent = previo ? tr('Cambiar') : tr('Crear');
    const cerrar = () => { f.remove(); this.escenario.focus({ preventScroll: true }); };
    const hacer = () => {
      const p = { expr: iExpr.value.trim(), a: parseFloat(iA.value), b: parseFloat(iB.value), n: Math.max(0, Math.min(60, Math.round(parseFloat(iN.value) || 0))), modo: iM.value, etiquetas: iE.checked };
      try {
        if (!isFinite(p.a) || !isFinite(p.b) || p.a >= p.b) throw new Error(tr('El intervalo tiene que cumplir a < b'));
        compilar(p.expr);
        this.crearGrafica(p, previo);
        cerrar();
      } catch (e) { err.textContent = e.message; }
    };
    cancelar.addEventListener('click', cerrar);
    ok.addEventListener('click', hacer);
    f.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') { e.preventDefault(); hacer(); }
      if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    });
    setTimeout(() => { iExpr.focus(); iExpr.select(); }, 0);
  }

  crearGrafica(p, previo) {
    const f = compilar(p.expr);
    const w = p.b - p.a;
    let lo = p.a - 0.25 * w, hi = p.b + 0.25 * w;
    if (p.a >= 0 && p.a <= 1.5 * w) lo = Math.min(lo, -0.12 * w); // que se vea el eje y
    if (p.b <= 0 && p.b >= -1.5 * w) hi = Math.max(hi, 0.12 * w);
    const N = 240, xs = [], ys = [];
    for (let i = 0; i <= N; i++) { const x = lo + ((hi - lo) * i) / N; const y = f(x); xs.push(x); ys.push(isFinite(y) ? y : NaN); }
    const finitos = ys.filter((y) => !isNaN(y)).sort((a, b) => a - b);
    if (!finitos.length) throw new Error(tr('La función no da valores en ese intervalo'));
    const q = (t) => finitos[Math.min(finitos.length - 1, Math.max(0, Math.round(t * (finitos.length - 1))))];
    let yMin = Math.min(0, q(0.02)), yMax = Math.max(0, q(0.98));
    if (yMax - yMin < 1e-9) { yMax += 1; yMin -= 1; }
    const pad = (yMax - yMin) * 0.12; yMax += pad; if (yMin < 0) yMin -= pad;
    const W = 460, H = 280;
    const { w: vw, h: vh } = this.tamEscenario();
    let cx = this.vista.x + vw / 2 / this.vista.z, cy = this.vista.y + vh / 2 / this.vista.z;
    if (previo) { const g = G.cajaVarios(this.datos.objs.filter((o) => o.grupo && o.grupo === previo.grupo)); if (g) { cx = g.x + g.w / 2; cy = g.y + g.h / 2; } }
    const X = (x) => Math.round((cx - W / 2 + ((x - lo) / (hi - lo)) * W) * 10) / 10;
    const Y = (y) => Math.round((cy + H / 2 - ((y - yMin) / (yMax - yMin)) * H) * 10) / 10;
    const negro = COLORES[0], verde = '#1f7a7a', naranja = '#d9822b';
    const objs = [];
    const F = (tex, x, y, s, c = negro) => { const o = { t: 'formula', tex, x, y, s, c, bloque: false }; this.motor.preparar(o); G.mover(o, -o._w / 2, -o._h / 2); return o; };
    // ejes
    const ejeY = lo <= 0 && hi >= 0 ? 0 : lo;
    objs.push({ t: 'linea', x1: X(lo) - 8, y1: Y(0), x2: X(hi) + 22, y2: Y(0), c: negro, g: 1.8, flecha: 1 });
    objs.push({ t: 'linea', x1: X(ejeY), y1: Y(yMin) + 8, x2: X(ejeY), y2: Y(yMax) - 22, c: negro, g: 1.8, flecha: 1 });
    // rectángulos de Riemann
    if (p.n > 0) {
      const dx = w / p.n;
      for (let i = 0; i < p.n; i++) {
        const xl = p.a + i * dx;
        const xm = p.modo === 'izquierda' ? xl : p.modo === 'medio' ? xl + dx / 2 : xl + dx;
        let y = f(xm);
        if (!isFinite(y)) continue;
        y = Math.max(yMin, Math.min(yMax, y));
        const y0 = Y(0), y1 = Y(y);
        objs.push({ t: 'rect', x: X(xl), y: Math.min(y0, y1), w: Math.round((X(xl + dx) - X(xl)) * 10) / 10, h: Math.abs(y1 - y0), c: naranja, g: 1.5, relleno: 'suave' });
      }
    }
    // curva (se corta donde la función no existe o se dispara)
    let tramo = [];
    const curvas = [];
    const cerrarTramo = () => { if (tramo.length > 1) curvas.push(tramo); tramo = []; };
    for (let i = 0; i <= N; i++) {
      const y = ys[i];
      if (isNaN(y) || y > yMax + (yMax - yMin) || y < yMin - (yMax - yMin)) { cerrarTramo(); continue; }
      const pt = [X(xs[i]), Y(Math.max(yMin - 0.05 * (yMax - yMin), Math.min(yMax + 0.05 * (yMax - yMin), y)))];
      if (tramo.length && Math.abs(pt[1] - tramo[tramo.length - 1][1]) > H * 0.6) cerrarTramo();
      tramo.push(pt);
    }
    cerrarTramo();
    curvas.forEach((pts, k) => objs.push({ t: 'trazo', p: G.simplificarTrazo(pts), c: verde, g: 2.6, ...(k === 0 ? { funcion: p } : {}) }));
    // etiquetas
    if (p.etiquetas) {
      objs.push(F('x', X(hi) + 34, Y(0), 18), F('y', X(ejeY), Y(yMax) - 34, 18));
      for (const [v, n] of [[p.a, 'a'], [p.b, 'b']]) {
        objs.push({ t: 'linea', x1: X(v), y1: Y(0) - 4, x2: X(v), y2: Y(0) + 4, c: negro, g: 1.5, flecha: 0 });
        objs.push(F(n, X(v), Y(0) + 18, 17));
      }
      if (p.n > 0) {
        const dx = w / p.n, k = Math.min(p.n - 1, Math.floor(p.n / 2));
        const xa = X(p.a + k * dx), xb = X(p.a + (k + 1) * dx);
        const yf = Y(0) - Math.min(40, Math.abs(Y(0) - Y(f(p.a + (k + 0.5) * dx) || 0)) * 0.35 + 14);
        objs.push({ t: 'linea', x1: xa + 2, y1: yf, x2: xb - 2, y2: yf, c: negro, g: 1.2, flecha: 2 });
        objs.push(F('\\Delta x', (xa + xb) / 2, yf - 11, 13));
      }
      const ult = curvas[curvas.length - 1];
      if (ult) { const [ex, ey] = ult[ult.length - 1]; objs.push(F('f(x)', ex + 4, ey - 16, 16, verde)); }
    }
    this.historial();
    if (previo) this.datos.objs = this.datos.objs.filter((o) => !(o.grupo && o.grupo === previo.grupo) && o !== previo);
    const grupo = 'g' + nuevoId();
    for (const o of objs) { o.id = nuevoId(); o.grupo = grupo; this.motor.preparar(o); }
    this.datos.objs.push(...objs);
    this.elegirHerr('sel');
    this.seleccionar(objs.map((o) => o.id));
    this.pintar();
    this.mostrarPista(tr('Gráfica agrupada. Doble clic en la curva para cambiar la función o los rectángulos'), 3200);
  }

  /* ----- Bote de pintura ----- */

  async rellenarEn(p) {
    if (this.rellenando) return;
    const objs = this.datos.objs;
    const modo = this.estilo.rellenoCubo || 'suave';
    const color = this.estilo.c;
    // Clic sobre un relleno ya hecho: cambiarle el color / el tipo.
    for (let i = objs.length - 1; i >= 0; i--) {
      const q = objs[i];
      if (q.cubo && G.toca(q, p.x, p.y, 0)) {
        this.historial();
        q.c = color; q.relleno = modo;
        this.pintar();
        return;
      }
    }
    // Zona de trabajo: la página y todo lo dibujado.
    const todo = G.cajaVarios(objs);
    let x0 = 0, y0 = 0, x1 = this.datos.ancho, y1 = this.altoPagina();
    if (todo) { x0 = Math.min(x0, todo.x - 20); y0 = Math.min(y0, todo.y - 20); x1 = Math.max(x1, todo.x + todo.w + 20); y1 = Math.max(y1, todo.y + todo.h + 20); }
    if (p.x < x0 || p.y < y0 || p.x > x1 || p.y > y1) return;
    const bw = x1 - x0, bh = y1 - y0;
    const k = Math.min(2, 2000 / Math.max(bw, bh));
    const W = Math.ceil(bw * k), H = Math.ceil(bh * k);
    // Paredes: líneas y bordes (las discontinuas, continuas). Textos, fórmulas, imágenes y rellenos no cuentan.
    const partes = [];
    for (const o of objs) {
      if (o.cubo || ['texto', 'formula', 'imagen'].includes(o.t) || !(o.g > 0.05)) continue;
      const c = { ...o, c: '#000', disc: false, relleno: null, a: 1, g: Math.max(o.g, 1.6 / k) };
      partes.push(objetoSvg(c, this.motor));
    }
    if (!partes.length) { this.mostrarPista(tr('No hay líneas que cierren una zona')); return; }
    this.rellenando = true;
    try {
      const svg = `<svg xmlns="${NS}" width="${W}" height="${H}" viewBox="${x0} ${y0} ${bw} ${bh}">${partes.join('')}</svg>`;
      const img = new Image();
      img.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg);
      await img.decode();
      const lienzo = document.createElement('canvas');
      lienzo.width = W; lienzo.height = H;
      const ctx = lienzo.getContext('2d', { willReadFrequently: true });
      ctx.drawImage(img, 0, 0, W, H);
      const px = ctx.getImageData(0, 0, W, H).data;
      const pared = new Uint8Array(W * H);
      for (let i = 0; i < pared.length; i++) pared[i] = px[i * 4 + 3] > 60 ? 1 : 0;
      const hueco = Math.max(2, Math.round(4 * k)), debajo = Math.max(1, Math.round(1.8 * k));
      const r = zonaCerrada(pared, W, H, Math.floor((p.x - x0) * k), Math.floor((p.y - y0) * k), hueco, debajo);
      if (r.abierta) { this.mostrarPista(tr('Esa zona no está cerrada: rodéala con líneas (pueden ser discontinuas)'), 2600); return; }
      if (!r.zona) return;
      const poli = poligonoDeZona(r.zona, W, H, 0.9);
      if (!poli || poli.length < 3) return;
      const pts = poli.map(([x, y]) => [Math.round((x0 + x / k) * 10) / 10, Math.round((y0 + y / k) * 10) / 10]);
      const o = { id: nuevoId(), t: 'poli', cerrado: true, p: pts, c: color, g: 0, relleno: modo, cubo: true };
      this.historial();
      // Debajo de todo lo demás (pero encima de los rellenos anteriores).
      let i = 0;
      while (i < objs.length && objs[i].cubo) i++;
      objs.splice(i, 0, o);
      this.pintar();
    } catch (e) {
      console.error(e);
      this.mostrarPista(tr('No se pudo rellenar: ') + (e.message || e), 2600);
    } finally {
      this.rellenando = false;
    }
  }

  /* ----- Dibujos descritos por una IA ----- */

  // previo: un objeto de un dibujo hecho así (doble clic) para cambiarlo.
  panelIA(previo) {
    const viejo = this.raiz.querySelector('.lamina-form');
    if (viejo) viejo.remove();
    const f = el('div', 'lamina-form lamina-ia', this.raiz);
    el('div', 'lamina-form-titulo', f).textContent = previo ? tr('Cambiar el dibujo') : tr('Dibujar con IA');
    const pasos = el('div', 'lamina-ia-pasos', f);
    for (const [i, trozos] of [
      ['1', [tr('Copia las instrucciones y pégalas en '), [tr('ChatGPT, Claude o Gemini')], tr('; al final escribe lo que quieres (por ejemplo «una onda estacionaria con sus nodos marcados»).')]],
      ['2', [tr('Pega aquí su respuesta y pulsa '), [tr('Dibujar')], tr('. Después, doble clic en el dibujo para retocarlo.')]],
    ]) {
      const linea = el('div', null, pasos);
      linea.appendChild(document.createTextNode(i + '. '));
      for (const t of trozos) {
        if (Array.isArray(t)) el('b', null, linea).textContent = t[0];
        else linea.appendChild(document.createTextNode(t));
      }
    }
    const fila = el('div', 'lamina-form-fila lamina-ia-fila', f);
    const copiar = el('button', 'mod-cta', fila, { type: 'button' }); copiar.textContent = tr('Copiar instrucciones para la IA');
    const ver = el('button', null, fila, { type: 'button' }); ver.textContent = tr('Cómo funciona');
    const ejemplos = el('select', null, fila);
    const o0 = el('option', null, ejemplos); o0.value = ''; o0.textContent = tr('Ejemplos…');
    ejemplosIA().forEach(([n], i) => { const o = el('option', null, ejemplos); o.value = String(i); o.textContent = n; });
    const doc = el('pre', 'lamina-ia-doc', f); doc.textContent = instrucciones().replace(/(Lo que quiero dibujar|What I want to draw): $/, '').trim(); doc.style.display = 'none';
    const area = el('textarea', 'lamina-ia-texto', f, { spellcheck: 'false', placeholder: tr('Pega aquí la respuesta de la IA (con o sin ```json)… o escribe solo una función: y = 2sen(x)') });
    if (previo) area.value = previo.ia;
    const err = el('div', 'lamina-form-error', f);
    const pie = el('div', 'lamina-form-pie', f);
    const cancelar = el('button', null, pie, { type: 'button' }); cancelar.textContent = tr('Cancelar');
    const ok = el('button', 'mod-cta', pie, { type: 'button' }); ok.textContent = previo ? tr('Cambiar') : tr('Dibujar');
    const cerrar = () => { f.remove(); this.escenario.focus({ preventScroll: true }); };
    copiar.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(instrucciones()); copiar.textContent = tr('Copiado ✓ pégalo en la IA'); }
      catch (e) { doc.style.display = ''; err.textContent = tr('No pude copiar: selecciona el texto de abajo y cópialo a mano'); }
      setTimeout(() => { copiar.textContent = tr('Copiar instrucciones para la IA'); }, 2500);
    });
    ver.addEventListener('click', () => { doc.style.display = doc.style.display === 'none' ? '' : 'none'; });
    ejemplos.addEventListener('change', () => { if (ejemplos.value !== '') area.value = ejemplosIA()[+ejemplos.value][1]; ejemplos.value = ''; area.focus(); });
    const hacer = () => {
      try {
        const avisos = this.dibujarIA(area.value, previo);
        cerrar();
        if (avisos.length) this.mostrarPista(avisos.join(' · '), 4000);
      } catch (e) { err.textContent = e.message; }
    };
    cancelar.addEventListener('click', cerrar);
    ok.addEventListener('click', hacer);
    f.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) { e.preventDefault(); hacer(); }
      if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    });
    f.addEventListener('paste', (e) => e.stopPropagation());
    f.addEventListener('copy', (e) => e.stopPropagation());
    setTimeout(() => area.focus(), 0);
  }

  dibujarIA(texto, previo) {
    const { w: vw, h: vh } = this.tamEscenario();
    let cx = this.vista.x + vw / 2 / this.vista.z, cy = this.vista.y + vh / 2 / this.vista.z;
    const antiguos = previo ? this.datos.objs.filter((o) => o === previo || (previo.grupo && o.grupo === previo.grupo)) : [];
    if (antiguos.length) { const g = G.cajaVarios(antiguos); cx = g.x + g.w / 2; cy = g.y + g.h / 2; }
    const { objs, avisos } = construir(texto, cx, cy, (o) => this.motor.preparar(o));
    this.historial();
    if (antiguos.length) this.datos.objs = this.datos.objs.filter((o) => !antiguos.includes(o));
    const grupo = 'g' + nuevoId();
    for (const o of objs) { o.id = nuevoId(); o.grupo = grupo; this.motor.preparar(o); }
    objs[0].ia = texto.trim();
    this.datos.objs.push(...objs);
    this.elegirHerr('sel');
    this.seleccionar(objs.map((o) => o.id));
    this.pintar();
    if (!avisos.length) this.mostrarPista(tr('Dibujo agrupado. Doble clic para cambiarlo'), 2600);
    return avisos;
  }

  plantilla(id) {
    const { w: vw, h: vh } = this.tamEscenario();
    const z = this.vista.z;
    const cx = Math.round(this.vista.x + vw / 2 / z), cy = Math.round(this.vista.y + vh / 2 / z);
    const c = this.estilo.c === '#ffffff' ? COLORES[0] : this.estilo.c;
    const g = 2.5;
    const L = (x1, y1, x2, y2, flecha = 1, extra = {}) => ({ t: 'linea', x1, y1, x2, y2, c, g, flecha, ...extra });
    const F = (tex, x, y, s = 20) => ({ t: 'formula', tex, x, y, s, c, bloque: false, _centro: true });
    let objs = [];
    if (id === 'xy') objs = [L(cx - 140, cy, cx + 160, cy), L(cx, cy + 110, cx, cy - 130), F('x', cx + 172, cy), F('y', cx, cy - 146), F('O', cx - 14, cy + 14, 16)];
    if (id === 'xyz') objs = [L(cx, cy, cx, cy - 140), L(cx, cy, cx + 150, cy + 50), L(cx, cy, cx - 110, cy + 90), F('z', cx, cy - 156), F('y', cx + 164, cy + 56), F('x', cx - 124, cy + 102), F('O', cx - 14, cy - 8, 16)];
    if (id === 'vector') objs = [L(cx - 80, cy + 40, cx + 80, cy - 40, 1, { g: 3 }), F('\\vec{v}', cx - 12, cy - 22, 22)];
    if (id === 'angulo') {
      const arco = [];
      for (let i = 0; i <= 16; i++) { const a = (-35 * Math.PI / 180) * (i / 16); arco.push([Math.round((cx - 80 + 55 * Math.cos(a)) * 10) / 10, Math.round((cy + 30 + 55 * Math.sin(a)) * 10) / 10]); }
      objs = [L(cx - 80, cy + 30, cx + 110, cy + 30, 0), L(cx - 80, cy + 30, cx + 77, cy - 80, 0), { t: 'poli', p: arco, cerrado: false, c, g: 2 }, F('\\theta', cx - 6, cy + 14)];
    }
    if (id === 'plano') {
      const x0 = cx - 150, y0 = cy + 80, x1 = cx + 150, y1 = cy - 60;
      const ang = Math.atan2(y0 - y1, x1 - x0);
      const bx = cx, by = y0 - ((cx - x0) / (x1 - x0)) * (y0 - y1);
      const lado = 50, ux = Math.cos(-ang), uy = Math.sin(-ang), nx = Math.sin(-ang), ny = -Math.cos(-ang);
      const b = [[bx - ux * lado / 2, by - uy * lado / 2], [bx + ux * lado / 2, by + uy * lado / 2]];
      const bloque = [b[0], b[1], [b[1][0] + nx * lado, b[1][1] + ny * lado], [b[0][0] + nx * lado, b[0][1] + ny * lado]].map((q) => q.map((v) => Math.round(v * 10) / 10));
      const arco = [];
      for (let i = 0; i <= 12; i++) { const a = -ang * (i / 12); arco.push([Math.round((x0 + 50 * Math.cos(a)) * 10) / 10, Math.round((y0 + 50 * Math.sin(a)) * 10) / 10]); }
      objs = [
        { t: 'poli', cerrado: true, p: [[x0, y0], [x1, y0], [x1, y1]], c, g, relleno: 'suave' },
        { t: 'poli', cerrado: true, p: bloque, c, g, relleno: 'suave' },
        { t: 'poli', p: arco, cerrado: false, c, g: 2 },
        F('\\theta', x0 + 66, y0 - 12),
        F('m', bx + nx * lado / 2, by + ny * lado / 2),
      ];
    }
    if (id === 'resorte') {
      const p = [[cx - 120, cy]];
      for (let i = 0; i < 10; i++) p.push([cx - 100 + i * 20 + 5, cy + (i % 2 ? 14 : -14)]);
      p.push([cx + 105, cy], [cx + 120, cy]);
      objs = [{ t: 'poli', p, cerrado: false, c, g: 2.5 }, L(cx - 120, cy - 30, cx - 120, cy + 30, 0, { g: 4 }), { t: 'rect', x: cx + 120, y: cy - 22, w: 44, h: 44, c, g, relleno: 'suave' }];
    }
    const arco = (x, y, r, a0, a1) => {
      const p = [];
      for (let i = 0; i <= 16; i++) { const a = a0 + (a1 - a0) * (i / 16); p.push([Math.round((x + r * Math.cos(a)) * 10) / 10, Math.round((y + r * Math.sin(a)) * 10) / 10]); }
      return { t: 'poli', p, cerrado: false, c, g: 2 };
    };
    if (id === 'cartesiano') {
      objs = [L(cx - 180, cy, cx + 190, cy), L(cx, cy + 150, cx, cy - 160), F('x', cx + 202, cy), F('y', cx, cy - 176)];
      for (let k = -4; k <= 4; k++) {
        if (!k) continue;
        objs.push(L(cx + k * 40, cy - 5, cx + k * 40, cy + 5, 0, { g: 1.5 }), F(String(k), cx + k * 40, cy + 18, 14));
        if (Math.abs(k) <= 3) objs.push(L(cx - 5, cy - k * 40, cx + 5, cy - k * 40, 0, { g: 1.5 }), F(String(k), cx - 18, cy - k * 40, 14));
      }
      objs.push(F('O', cx - 12, cy + 14, 14));
    }
    if (id === 'componentes') {
      const vx = 150, vy = -100;
      objs = [L(cx - 40, cy, cx + 200, cy), L(cx, cy + 40, cx, cy - 150), F('x', cx + 212, cy), F('y', cx, cy - 164),
        L(cx, cy, cx + vx, cy + vy, 1, { g: 3, c: COLORES[2] }),
        L(cx + vx, cy + vy, cx + vx, cy, 0, { g: 1.5, disc: true }), L(cx + vx, cy + vy, cx, cy + vy, 0, { g: 1.5, disc: true }),
        F('\\vec v', cx + vx + 14, cy + vy - 12, 20), F('v_x', cx + vx, cy + 18, 18), F('v_y', cx - 20, cy + vy, 18),
        arco(cx, cy, 34, 0, Math.atan2(vy, vx)), F('\\theta', cx + 48, cy - 13, 16)];
      objs[4].c = COLORES[2]; objs[7].c = COLORES[2];
    }
    if (id === 'unitario') {
      const r = 110, a = -Math.PI / 4.5;
      const px = cx + r * Math.cos(a), py = cy + r * Math.sin(a);
      objs = [L(cx - 140, cy, cx + 150, cy), L(cx, cy + 140, cx, cy - 150), F('x', cx + 162, cy), F('y', cx, cy - 166),
        { t: 'elipse', x: cx - r, y: cy - r, w: 2 * r, h: 2 * r, c, g: 2 },
        L(cx, cy, px, py, 0, { g: 2.5 }), L(px, py, px, cy, 0, { g: 1.5, disc: true }), L(px, py, cx, py, 0, { g: 1.5, disc: true }),
        arco(cx, cy, 30, 0, a), F('\\theta', cx + 42, cy - 12, 16), F('\\cos\\theta', (cx + px) / 2, cy + 18, 15), F('\\sen\\theta', cx - 32, (cy + py) / 2, 15),
        F('1', (cx + px) / 2 - 8, (cy + py) / 2 - 12, 15), F('(1,0)', cx + r + 24, cy + 16, 14)];
    }
    if (!objs.length) return;
    this.historial();
    const grupo = 'g' + nuevoId();
    for (const o of objs) {
      o.id = nuevoId();
      o.grupo = grupo;
      this.motor.preparar(o);
      if (o._centro) { G.mover(o, -o._w / 2, -o._h / 2); delete o._centro; }
    }
    this.datos.objs.push(...objs);
    this.elegirHerr('sel');
    this.seleccionar(objs.map((o) => o.id));
    this.pintar();
    this.mostrarPista(tr('Plantilla agrupada. Desagrupa para editar cada parte'));
  }

  /* ================= Teclado y portapapeles ================= */

  escribiendo(e) {
    const t = e.target;
    return !!(this.editando || (t && (t.tagName === 'TEXTAREA' || t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.isContentEditable)));
  }

  // Esc: suelta lo que haya (texto en edición, menú, selección, herramienta). false = nada que soltar.
  escape() {
    if (this.editando) { this.cerrarTexto(); this.escenario.focus({ preventScroll: true }); return true; }
    const menu = this.raiz.querySelector('.lamina-menu');
    if (menu) { menu.remove(); return true; }
    const form = this.raiz.querySelector('.lamina-form');
    if (form) { form.remove(); this.escenario.focus({ preventScroll: true }); return true; }
    if (this.sel.size) { this.seleccionar([]); return true; }
    if (this.herr !== 'sel') { this.elegirHerr('sel'); return true; }
    return false;
  }

  alTecla(e) {
    if (e.__lamina) return; // el mismo evento puede llegar por dos caminos (documento y atajos de Obsidian)
    e.__lamina = true;
    if (!this.activo() || this.escribiendo(e)) return;
    const k = e.key, ctrl = e.ctrlKey || e.metaKey;
    let hecho = true;
    if (ctrl && (k === 'z' || k === 'Z')) { if (e.shiftKey) this.rehacer(); else this.deshacer(); }
    else if (ctrl && (k === 'y' || k === 'Y')) this.rehacer();
    else if (ctrl && k === 'Enter') this.deps.alListo();
    else if (ctrl && (k === 'a' || k === 'A')) { this.elegirHerr('sel'); this.seleccionar(this.datos.objs.filter((o) => !o.fijo).map((o) => o.id)); }
    else if (ctrl && (k === 'd' || k === 'D')) this.duplicar();
    else if (ctrl && (k === 'g' || k === 'G')) { if (e.shiftKey) this.desagrupar(); else this.agrupar(); }
    else if (ctrl && k === ']') this.capa(1);
    else if (ctrl && k === '[') this.capa(-1);
    else if (ctrl && (k === '+' || k === '=')) this.zoomEn(1.25);
    else if (ctrl && k === '-') this.zoomEn(1 / 1.25);
    else if (ctrl && k === '0') this.ajustarVista();
    else if (ctrl) hecho = false; // Ctrl+C/X/V llegan como eventos copy/cut/paste
    else if (k === 'Delete' || k === 'Backspace') this.borrarSel();
    else if (k === 'Escape') hecho = this.escape(); // sin nada que soltar: que el modal se cierre (y guarde)
    else if (k === 'Enter' && this.sel.size === 1) {
      const o = this.objSel()[0];
      if (o.t === 'texto') this.abrirTexto(o); else if (o.t === 'formula') this.editarFormula(o); else hecho = false;
    }
    else if (k.startsWith('Arrow') && this.sel.size) {
      const paso = e.shiftKey ? 10 : 1;
      const d = { ArrowLeft: [-paso, 0], ArrowRight: [paso, 0], ArrowUp: [0, -paso], ArrowDown: [0, paso] }[k];
      if (!this.empujando) this.historial();
      this.empujando = true;
      clearTimeout(this.tEmpujar);
      this.tEmpujar = setTimeout(() => { this.empujando = false; }, 600);
      for (const o of this.objSel()) G.mover(o, d[0], d[1]);
      this.pintar();
      const c = G.cajaVarios(this.objSel());
      const g = G.guiasDe(c, this.referencias(this.sel), this.lineasPagina());
      this.pintarGuias(g.guias, g.espacios);
      clearTimeout(this.tGuias);
      this.tGuias = setTimeout(() => this.pintarGuias(), 700);
    }
    else if (k === ' ') { this.espacio = true; this.cursor(); }
    else if (!e.altKey && ATAJOS[k.toLowerCase()]) this.elegirHerr(ATAJOS[k.toLowerCase()]);
    else hecho = false;
    if (hecho) { e.preventDefault(); e.stopPropagation(); }
  }

  alCopiar(e, cortar) {
    if (!this.activo() || this.editando || !this.sel.size) return;
    const t = document.activeElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !this.raiz.contains(t)) return;
    const objs = this.objSel().map((o) => { const c = clonar(o); if (o.t === 'imagen') c.src = o.src; return c; });
    e.clipboardData.setData('text/plain', 'lamina-objetos:' + JSON.stringify(objs));
    this.portapapeles = objs;
    e.preventDefault();
    if (cortar) this.borrarSel();
  }

  async alPegar(e) {
    if (!this.activo() || this.editando) return;
    const t = document.activeElement;
    if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA') && !this.raiz.contains(t)) return;
    const cd = e.clipboardData;
    if (!cd) return;
    const fichero = [...cd.items].find((i) => i.kind === 'file' && i.type.startsWith('image/'));
    e.preventDefault();
    if (fichero) {
      const im = await this.leerArchivoImagen(fichero.getAsFile());
      if (im) this.ponerImagen(im);
      return;
    }
    const txt = cd.getData('text/plain');
    if (!txt) return;
    if (txt.startsWith('lamina-objetos:')) {
      let objs;
      try { objs = JSON.parse(txt.slice(15)); } catch (err) { return; }
      this.historial();
      const nuevos = this.copiasDe(objs, 0, 0);
      // si se pega en la misma lámina, desplazar un poco
      const solapa = nuevos.some((n) => this.datos.objs.some((o) => Math.abs(G.caja(o).x - G.caja(n).x) < 1 && Math.abs(G.caja(o).y - G.caja(n).y) < 1));
      if (solapa) for (const n of nuevos) G.mover(n, 20, 20);
      else {
        const c = G.cajaVarios(nuevos);
        const { w, h } = this.tamEscenario();
        const vis = { x: this.vista.x, y: this.vista.y, w: w / this.vista.z, h: h / this.vista.z };
        if (!G.seCortan(c, vis)) for (const n of nuevos) G.mover(n, vis.x + vis.w / 2 - c.x - c.w / 2, vis.y + vis.h / 2 - c.y - c.h / 2);
      }
      this.datos.objs.push(...nuevos);
      this.elegirHerr('sel');
      this.seleccionar(nuevos.map((o) => o.id));
      this.pintar();
      return;
    }
    // texto normal: si es $...$ va como fórmula; si no, como texto
    const { w, h } = this.tamEscenario();
    const p = { x: this.vista.x + w / 2 / this.vista.z, y: this.vista.y + h / 2 / this.vista.z };
    const m = /^\s*\$\$?([\s\S]+?)\$?\$\s*$/.exec(txt);
    this.historial();
    let o;
    if (m) o = { id: nuevoId(), t: 'formula', x: p.x, y: p.y, s: this.estilo.s, c: this.estilo.c, tex: m[1].trim() };
    else o = { id: nuevoId(), t: 'texto', x: p.x, y: p.y, s: this.estilo.s, c: this.estilo.c, txt: txt.trim(), w: txt.length > 60 ? 360 : undefined };
    this.motor.preparar(o);
    G.mover(o, -o._w / 2, -o._h / 2);
    this.datos.objs.push(o);
    this.elegirHerr('sel');
    this.seleccionar([o.id]);
    this.pintar();
  }

  /* ================= Guardar ================= */

  exportar() {
    this.cerrarTexto();
    return aSvg(this.datos, this.motor);
  }
}

export { leerSvg, aSvg, Motor, esc };
