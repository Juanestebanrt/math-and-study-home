/* Cuaderno: mod personal para Obsidian.
 * - Libro PDF al lado, con recorte que se pega en la hoja o nota activa.
 * - Fórmulas con editor visual (MathLive) y botones de símbolos.
 * - Recuadros de dibujo (SVG editable) que se mueven y agrandan.
 * - Subrayador y colores con clic derecho.
 * - Imágenes con texto alrededor, que se arrastran y se agrandan como en Word.
 */
const {
  Plugin, ItemView, Modal, Notice, FuzzySuggestModal, TFile, MarkdownView,
  PluginSettingTab, Setting, Menu, setIcon, loadPdfJs, loadMathJax, normalizePath, arrayBufferToBase64,
} = require('obsidian');
const { tr } = require('./i18n.js');

const VISTA_LIBRO = 'cuaderno-libro';
const AJUSTES = { carpeta: tr('Apuntes'), ultimaPagina: {}, empezarVacio: false, modoFormula: 'aparte', formulasCompactas: true, grafoOcultar: '' };
const LADOS = ['izquierda', 'derecha', 'centro', 'fila'];

function boton(padre, icono, titulo, alPulsar, texto) {
  const b = padre.createEl('button', { cls: 'cuaderno-boton', attr: { 'aria-label': titulo, title: titulo } });
  if (icono) setIcon(b.createSpan(), icono);
  if (texto) b.createSpan({ text: texto });
  b.addEventListener('click', alPulsar);
  return b;
}

function limpiarNombre(s) {
  return s.replace(/[\\/:*?"<>|#^\[\]]/g, '').trim() || 'archivo';
}

function sello() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/* ---------- Incrustaciones ![[ruta|lado|ancho]] ---------- */

const RE_EMB = /!\[\[([^\]|#]+)((?:#[^\]|]*)?)((?:\|[^\]|]*)*)\]\]/g;

function leerEmb(texto) {
  const m = new RegExp(RE_EMB.source).exec(texto);
  if (!m) return null;
  const partes = m[3].split('|').slice(1);
  let lado = null, ancho = null;
  const resto = [];
  for (const p of partes) {
    if (LADOS.includes(p)) lado = p;
    else if (/^\d+(x\d+)?$/.test(p)) ancho = p;
    else if (p) resto.push(p);
  }
  return { ruta: m[1], sub: m[2], lado, ancho, resto };
}

function escribirEmb(e) {
  const partes = [];
  if (e.lado) partes.push(e.lado);
  partes.push(...e.resto);
  if (e.ancho) partes.push(e.ancho);
  return `![[${e.ruta}${e.sub || ''}${partes.map((p) => '|' + p).join('')}]]`;
}

// Dentro de una columna o cita, cada línea empieza por "> " o "> > ": lo que se inserte
// tiene que llevar el mismo comienzo para no salirse de ella.
function prefijoCita(linea) {
  return (/^(\s*>\s?)+/.exec(linea) || [''])[0];
}

function insertarEnEditor(ed, texto) {
  const pre = prefijoCita(ed.getLine(ed.getCursor('from').line));
  ed.replaceSelection(pre ? texto.replace(/\n/g, '\n' + pre) : texto);
}

/* ---------- Vista del libro ---------- */

class LibroView extends ItemView {
  constructor(leaf, plugin) {
    super(leaf);
    this.plugin = plugin;
    this.file = null;
    this.pdf = null;
    this.scale = 1;
    this.recortando = false;
    this.paginaActual = 1;
  }

  getViewType() { return VISTA_LIBRO; }
  getDisplayText() { return this.file ? this.file.basename : tr('Libro'); }
  getIcon() { return 'book-open'; }
  getState() { return { file: this.file ? this.file.path : null, page: this.paginaActual }; }

  async setState(state, result) {
    if (state && state.file) await this.cargar(state.file, state.page);
    return super.setState(state, result);
  }

  async onOpen() { this.construir(); }

  async onClose() {
    if (this.observador) this.observador.disconnect();
    if (this.pdf) await this.pdf.destroy();
  }

  construir() {
    if (this.scroller) return;
    const c = this.contentEl;
    c.empty();
    c.addClass('cuaderno-libro');
    const barra = c.createDiv('cuaderno-barra');
    boton(barra, 'library', tr('Abrir otro libro'), () => this.plugin.elegirLibro(this.leaf));
    this.titulo = barra.createSpan({ cls: 'cuaderno-titulo' });
    boton(barra, 'chevron-up', tr('Página anterior'), () => this.irA(this.paginaActual - 1));
    this.inputPagina = barra.createEl('input', { type: 'number', cls: 'cuaderno-pagina-num' });
    this.inputPagina.addEventListener('change', () => this.irA(parseInt(this.inputPagina.value, 10)));
    this.total = barra.createSpan({ cls: 'cuaderno-total' });
    boton(barra, 'chevron-down', tr('Página siguiente'), () => this.irA(this.paginaActual + 1));
    boton(barra, 'zoom-out', tr('Alejar'), () => this.zoom(1 / 1.2));
    boton(barra, 'zoom-in', tr('Acercar'), () => this.zoom(1.2));
    boton(barra, 'move-horizontal', tr('Ajustar al ancho'), () => this.ajustarAncho());
    this.btnRecorte = boton(barra, 'scissors', tr('Recortar un trozo y pegarlo en tu hoja o nota'), () => this.alternarRecorte(), tr('Recortar'));
    this.scroller = c.createDiv('cuaderno-paginas');
    this.scroller.addEventListener('scroll', () => this.alDesplazar());
    this.scroller.addEventListener('pointerdown', (e) => this.empezarRecorte(e));
  }

  async cargar(ruta, pagina) {
    const f = this.app.vault.getAbstractFileByPath(ruta);
    if (!(f instanceof TFile)) { new Notice(tr('No encuentro el libro: ') + ruta); return; }
    this.construir();
    this.file = f;
    const pdfjs = await loadPdfJs();
    const datos = await this.app.vault.readBinary(f);
    if (this.pdf) await this.pdf.destroy();
    this.pdf = await pdfjs.getDocument({ data: new Uint8Array(datos) }).promise;
    this.titulo.setText(f.basename);
    this.total.setText('/ ' + this.pdf.numPages);
    const p1 = await this.pdf.getPage(1);
    const v = p1.getViewport({ scale: 1 });
    this.base = { w: v.width, h: v.height };
    this.scale = this.escalaAncho();
    this.maquetar();
    const destino = pagina || this.plugin.settings.ultimaPagina[ruta] || 1;
    requestAnimationFrame(() => this.irA(destino));
    if (this.leaf.updateHeader) this.leaf.updateHeader();
  }

  escalaAncho() {
    const ancho = this.scroller.clientWidth - 24;
    return ancho > 100 ? ancho / this.base.w : 1.2;
  }

  maquetar() {
    if (this.observador) this.observador.disconnect();
    this.scroller.empty();
    this.paginas = [];
    this.observador = new IntersectionObserver((entradas) => {
      for (const en of entradas) if (en.isIntersecting) this.pintar(en.target);
    }, { root: this.scroller, rootMargin: '800px 0px' });
    for (let i = 1; i <= this.pdf.numPages; i++) {
      const d = this.scroller.createDiv({ cls: 'cuaderno-pagina' });
      d.dataset.num = String(i);
      d.style.width = this.base.w * this.scale + 'px';
      d.style.height = this.base.h * this.scale + 'px';
      this.paginas.push(d);
      this.observador.observe(d);
    }
  }

  async pintar(div) {
    const clave = String(this.scale);
    if (div.dataset.pintada === clave) return;
    div.dataset.pintada = clave;
    const pagina = await this.pdf.getPage(parseInt(div.dataset.num, 10));
    const vp = pagina.getViewport({ scale: this.scale });
    const dpr = window.devicePixelRatio || 1;
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.floor(vp.width * dpr);
    lienzo.height = Math.floor(vp.height * dpr);
    lienzo.style.width = vp.width + 'px';
    lienzo.style.height = vp.height + 'px';
    div.style.width = vp.width + 'px';
    div.style.height = vp.height + 'px';
    const ctx = lienzo.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    await pagina.render({ canvasContext: ctx, viewport: vp }).promise;
    if (div.dataset.pintada !== clave) return;
    div.querySelectorAll('canvas').forEach((c) => c.remove());
    div.prepend(lienzo);
  }

  irA(n) {
    if (!this.pdf || !n) return;
    n = Math.max(1, Math.min(this.pdf.numPages, n));
    this.paginas[n - 1].scrollIntoView({ block: 'start' });
    this.marcarPagina(n);
  }

  marcarPagina(n) {
    this.paginaActual = n;
    this.inputPagina.value = String(n);
    if (this.file) {
      this.plugin.settings.ultimaPagina[this.file.path] = n;
      this.plugin.guardarAjustesLuego();
    }
  }

  alDesplazar() {
    if (!this.paginas) return;
    const medio = this.scroller.scrollTop + this.scroller.clientHeight / 3;
    let n = 1;
    for (const d of this.paginas) { if (d.offsetTop <= medio) n = parseInt(d.dataset.num, 10); else break; }
    if (n !== this.paginaActual) this.marcarPagina(n);
  }

  zoom(f) {
    if (!this.pdf) return;
    const n = this.paginaActual;
    this.scale = Math.max(0.3, Math.min(5, this.scale * f));
    this.maquetar();
    this.irA(n);
  }

  ajustarAncho() {
    if (!this.pdf) return;
    const n = this.paginaActual;
    this.scale = this.escalaAncho();
    this.maquetar();
    this.irA(n);
  }

  alternarRecorte() {
    this.recortando = !this.recortando;
    this.scroller.toggleClass('recortando', this.recortando);
    this.btnRecorte.toggleClass('is-active', this.recortando);
    if (this.recortando) new Notice(tr('Arrastra sobre el libro para marcar el trozo que quieres pegar.'));
  }

  empezarRecorte(e) {
    if (!this.recortando || e.button !== 0) return;
    const pag = e.target.closest('.cuaderno-pagina');
    if (!pag) return;
    e.preventDefault();
    const caja = pag.getBoundingClientRect();
    const x0 = e.clientX - caja.left, y0 = e.clientY - caja.top;
    const sel = pag.createDiv('cuaderno-seleccion');
    let r = { x: x0, y: y0, w: 0, h: 0 };
    const mover = (ev) => {
      const x1 = Math.max(0, Math.min(caja.width, ev.clientX - caja.left));
      const y1 = Math.max(0, Math.min(caja.height, ev.clientY - caja.top));
      r = { x: Math.min(x0, x1), y: Math.min(y0, y1), w: Math.abs(x1 - x0), h: Math.abs(y1 - y0) };
      Object.assign(sel.style, { left: r.x + 'px', top: r.y + 'px', width: r.w + 'px', height: r.h + 'px' });
    };
    const soltar = async () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', soltar);
      sel.remove();
      if (r.w > 8 && r.h > 8) await this.recortar(parseInt(pag.dataset.num, 10), r);
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
  }

  async recortar(num, r) {
    const pagina = await this.pdf.getPage(num);
    const q = 2.5; // resolución del recorte respecto a lo que ves
    const vp = pagina.getViewport({ scale: this.scale * q, offsetX: -r.x * q, offsetY: -r.y * q });
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(r.w * q);
    lienzo.height = Math.round(r.h * q);
    const ctx = lienzo.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, lienzo.width, lienzo.height);
    await pagina.render({ canvasContext: ctx, viewport: vp }).promise;
    const blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/png'));
    const ruta = `${this.plugin.carpeta('adjuntos/recortes')}/${limpiarNombre(this.file.basename)}-p${num}-${sello()}.png`;
    const archivo = await this.plugin.guardar(ruta, await blob.arrayBuffer());
    const pie = `[[${this.file.path}#page=${num}|${this.file.basename}, p. ${num}]]`;
    await this.plugin.insertarEnHoja(archivo, r.w, r.h, pie);
  }
}

/* ---------- Elegir libro ---------- */

class ElegirLibro extends FuzzySuggestModal {
  constructor(plugin, alElegir) {
    super(plugin.app);
    this.alElegir = alElegir;
    this.setPlaceholder(tr('Escribe el nombre del libro (PDF de tu bóveda)'));
  }
  getItems() { return this.app.vault.getFiles().filter((f) => f.extension === 'pdf'); }
  getItemText(f) { return f.path; }
  onChooseItem(f) { this.alElegir(f); }
}

/* ---------- Pedir un nombre ---------- */

class PedirNombre extends Modal {
  constructor(app, titulo, inicial, alAceptar) {
    super(app);
    this.titulo = titulo;
    this.inicial = inicial;
    this.alAceptar = alAceptar;
  }
  onOpen() {
    this.titleEl.setText(this.titulo);
    const input = this.contentEl.createEl('input', { type: 'text', value: this.inicial, cls: 'cuaderno-nombre' });
    const aceptar = () => { const v = input.value.trim(); if (v) { this.close(); this.alAceptar(v); } };
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') aceptar(); });
    boton(this.contentEl, 'check', tr('Crear'), aceptar, tr('Crear'));
    setTimeout(() => input.select(), 0);
  }
  onClose() { this.contentEl.empty(); }
}

/* ---------- Fórmulas ---------- */

const PALETA = [
  [tr('Estructuras'), [
    ['a/b', tr('Fracción'), '\\frac{#0}{#?}'], ['√', tr('Raíz'), '\\sqrt{#0}'], ['ⁿ√', tr('Raíz n-ésima'), '\\sqrt[#?]{#0}'],
    ['xⁿ', tr('Potencia'), '#@^{#?}'], ['xₙ', tr('Subíndice'), '#@_{#?}'], ['( )', tr('Paréntesis'), '\\left(#0\\right)'],
    ['|x|', tr('Valor absoluto / módulo'), '\\left|#0\\right|'], ['v⃗', tr('Vector'), '\\vec{#0}'], ['x̄', tr('Barra / conjugado'), '\\overline{#0}'],
    ['û', tr('Vector unitario (gorro)'), '\\hat{#0}'], ['ẋ', tr('Derivada respecto al tiempo'), '\\dot{#0}'], ['ẍ', tr('Segunda derivada respecto al tiempo'), '\\ddot{#0}'],
    ['‖v‖', tr('Norma / módulo de un vector'), '\\left\\|#0\\right\\|'], [tr('Texto'), tr('Texto normal con espacios (para comentarios). Vuelve a las fórmulas con $ o con →'), 'TEXTO'],
    [tr('↵ Renglón'), tr('Nuevo renglón \\\\ (también Shift+Enter): varias líneas una debajo de otra'), 'RENGLON'], [tr('= Pasos'), tr('Pasos alineados en el signo =: Shift+Enter añade otro paso y Tab salta al lado derecho del ='), '\\begin{aligned}#0 &= #?\\end{aligned}'],
  ]],
  [tr('Cálculo'), [
    ['∫', tr('Integral'), '\\int #0\\,d#?'], ['∫ₐᵇ', tr('Integral definida'), '\\int_{#?}^{#?} #0\\,dx'], ['∑', tr('Sumatorio'), '\\sum_{#?}^{#?} #0'],
    ['lim', tr('Límite'), '\\lim_{#?\\to #?} #0'], ['d/dx', tr('Derivada'), '\\frac{d#0}{d#?}'], ['∂', tr('Derivada parcial'), '\\frac{\\partial #0}{\\partial #?}'],
    ['∞', tr('Infinito'), '\\infty'], ['∇', tr('Nabla'), '\\nabla'], ['ln', tr('Logaritmo neperiano'), '\\ln\\left(#0\\right)'],
    [tr('sen'), tr('Seno'), '\\sin\\left(#0\\right)'], ['cos', tr('Coseno'), '\\cos\\left(#0\\right)'], [tr('tg'), tr('Tangente'), '\\tan\\left(#0\\right)'],
    ['eˣ', tr('Exponencial'), 'e^{#0}'], ['log', tr('Logaritmo en base b'), '\\log_{#?}\\left(#0\\right)'], ['∬', tr('Integral doble'), '\\iint_{#?} #0\\,dA'],
    ['∮', tr('Integral de línea cerrada'), '\\oint_{#?} #0\\,d\\vec{r}'], ['d²/dx²', tr('Segunda derivada'), '\\frac{d^{2}#0}{d#?^{2}}'], ['|ₐᵇ', tr('Evaluar entre a y b'), '\\left.#0\\right|_{#?}^{#?}'],
  ]],
  [tr('Matrices y sistemas'), [
    ['[2×2]', tr('Matriz 2×2'), '\\begin{pmatrix}#? & #?\\\\ #? & #?\\end{pmatrix}'],
    ['[3×3]', tr('Matriz 3×3'), '\\begin{pmatrix}#? & #? & #?\\\\ #? & #? & #?\\\\ #? & #? & #?\\end{pmatrix}'],
    ['|det|', tr('Determinante 2×2'), '\\begin{vmatrix}#? & #?\\\\ #? & #?\\end{vmatrix}'],
    [tr('{ sistema'), tr('Sistema de ecuaciones'), '\\begin{cases}#?\\\\ #?\\end{cases}'],
  ]],
  [tr('Operaciones y relaciones'), [
    ['±', tr('Más menos'), '\\pm'], ['∓', tr('Menos más'), '\\mp'], ['·', tr('Por (punto)'), '\\cdot'], ['×', tr('Por (aspa) / vectorial'), '\\times'], ['÷', tr('Dividido'), '\\div'],
    ['≤', tr('Menor o igual'), '\\le'], ['≥', tr('Mayor o igual'), '\\ge'], ['≠', tr('Distinto'), '\\ne'], ['≈', tr('Aproximadamente'), '\\approx'], ['≡', tr('Equivalente / idéntico'), '\\equiv'],
    ['∼', tr('Semejante / del orden de'), '\\sim'], ['≅', tr('Congruente'), '\\cong'], ['∝', tr('Proporcional a'), '\\propto'], ['≪', tr('Mucho menor'), '\\ll'], ['≫', tr('Mucho mayor'), '\\gg'],
    ['≔', tr('Se define como'), ':='], ['≜', tr('Igual por definición'), '\\triangleq'], ['°', tr('Grados'), '^{\\circ}'], ['n!', tr('Factorial'), '#@!'], ['(ⁿₖ)', tr('Número combinatorio'), '\\binom{#?}{#?}'],
    ['∏', tr('Productorio'), '\\prod_{#?}^{#?} #0'], ['⌊x⌋', tr('Parte entera (suelo)'), '\\left\\lfloor #0\\right\\rfloor'], ['⌈x⌉', tr('Techo'), '\\left\\lceil #0\\right\\rceil'], ['⟨,⟩', tr('Producto escalar'), '\\left\\langle #0\\right\\rangle'], ['a|b', tr('Divide a'), '\\mid'],
    ['mod', tr('Módulo'), '\\bmod'], ['Re', tr('Parte real'), '\\mathrm{Re}\\left(#0\\right)'], ['Im', tr('Parte imaginaria'), '\\mathrm{Im}\\left(#0\\right)'], ['⋯', tr('Puntos suspensivos'), '\\cdots'], ['…', tr('Puntos (abajo)'), '\\ldots'],
  ]],
  [tr('Flechas'), [
    ['→', tr('Tiende a'), '\\to'], ['←', tr('Flecha izquierda'), '\\leftarrow'], ['↔', tr('Flecha doble'), '\\leftrightarrow'], ['↦', tr('Se aplica en'), '\\mapsto'],
    ['⇒', tr('Implica'), '\\Rightarrow'], ['⇐', tr('Implicado por'), '\\Leftarrow'], ['⇔', tr('Si y solo si'), '\\Leftrightarrow'], ['↑', tr('Arriba'), '\\uparrow'], ['↓', tr('Abajo'), '\\downarrow'],
    ['⇌', tr('Equilibrio (química)'), '\\rightleftharpoons'], ['→ᵃ', tr('Flecha con texto encima'), '\\xrightarrow{#?}'],
  ]],
  [tr('Conjuntos y lógica'), [
    ['ℕ', tr('Naturales'), '\\mathbb{N}'], ['ℤ', tr('Enteros'), '\\mathbb{Z}'], ['ℚ', tr('Racionales'), '\\mathbb{Q}'], ['ℝ', tr('Reales'), '\\mathbb{R}'], ['ℂ', tr('Complejos'), '\\mathbb{C}'],
    ['𝕀', tr('Irracionales'), '\\mathbb{I}'], ['ℙ', tr('Primos / probabilidad'), '\\mathbb{P}'], ['𝕂', tr('Cuerpo K'), '\\mathbb{K}'], ['𝔽', tr('Cuerpo F'), '\\mathbb{F}'], ['ℍ', tr('Cuaterniones'), '\\mathbb{H}'],
    ['ℝⁿ', tr('Espacio ℝⁿ'), '\\mathbb{R}^{#?}'], ['𝔸', tr('Letra de pizarra (\\mathbb): selecciona letras o pulsa y escribe'), tr('ESTILO:double-struck')], ['𝒜', tr('Letra caligráfica (\\mathcal): selecciona letras o pulsa y escribe'), tr('ESTILO:calligraphic')], ['𝔄', tr('Letra gótica (\\mathfrak): selecciona letras o pulsa y escribe'), tr('ESTILO:fraktur')], ['A', tr('Letra recta (\\mathrm): selecciona letras o pulsa y escribe'), tr('ESTILO:normal')],
    ['∈', tr('Pertenece'), '\\in'], ['∉', tr('No pertenece'), '\\notin'], ['∋', tr('Contiene al elemento'), '\\ni'], ['⊂', tr('Subconjunto'), '\\subset'], ['⊆', tr('Subconjunto o igual'), '\\subseteq'],
    ['⊊', tr('Subconjunto estricto'), '\\subsetneq'], ['⊄', tr('No es subconjunto'), '\\not\\subset'], ['⊃', tr('Contiene'), '\\supset'], ['⊇', tr('Contiene o igual'), '\\supseteq'], ['∅', tr('Conjunto vacío'), '\\emptyset'],
    ['∪', tr('Unión'), '\\cup'], ['∩', tr('Intersección'), '\\cap'], ['⋃', tr('Unión grande'), '\\bigcup_{#?}^{#?}'], ['⋂', tr('Intersección grande'), '\\bigcap_{#?}^{#?}'], ['∖', tr('Diferencia de conjuntos'), '\\setminus'],
    ['Aᶜ', tr('Complementario'), '#@^{c}'], ['{ | }', tr('Conjunto por comprensión'), '\\left\\{#0\\mid #?\\right\\}'], ['∀', tr('Para todo'), '\\forall'], ['∃', tr('Existe'), '\\exists'], ['∄', tr('No existe'), '\\nexists'],
    ['∃!', tr('Existe un único'), '\\exists!'], ['∧', tr('Y (lógico)'), '\\land'], ['∨', tr('O (lógico)'), '\\lor'], ['¬', tr('No (lógico)'), '\\neg'], ['∴', tr('Por tanto'), '\\therefore'], ['∵', tr('Porque'), '\\because'],
  ]],
  [tr('Geometría y física'), [
    ['⊥', tr('Perpendicular'), '\\perp'], ['∥', tr('Paralelo'), '\\parallel'], ['∠', tr('Ángulo'), '\\angle'], ['△', tr('Triángulo'), '\\triangle'], ['∘', tr('Composición'), '\\circ'],
    ['AB⃗', tr('Vector entre dos puntos'), '\\overrightarrow{#0}'], ['AB̅', tr('Segmento'), '\\overline{#0}'], ['⊕', tr('Suma directa'), '\\oplus'], ['⊗', tr('Producto tensorial'), '\\otimes'], ['⊙', tr('Saliendo del plano'), '\\odot'],
    ['ℏ', tr('h barra'), '\\hbar'], ['ℓ', 'ele', '\\ell'], ['†', tr('Daga / adjunta'), '^{\\dagger}'], ['x′', tr('Prima'), "#@'"], ['x″', tr('Doble prima'), "#@''"],
  ]],
  [tr('Letras griegas'), [
    ['α', 'alfa', '\\alpha'], ['β', 'beta', '\\beta'], ['γ', 'gamma', '\\gamma'], ['δ', 'delta', '\\delta'], ['ε', tr('épsilon'), '\\varepsilon'],
    ['θ', 'theta', '\\theta'], ['λ', 'lambda', '\\lambda'], ['μ', 'mu', '\\mu'], ['π', 'pi', '\\pi'], ['ρ', 'rho', '\\rho'],
    ['σ', 'sigma', '\\sigma'], ['τ', 'tau', '\\tau'], ['φ', 'fi', '\\varphi'], ['ω', 'omega', '\\omega'],
    ['η', 'eta', '\\eta'], ['κ', 'kappa', '\\kappa'], ['ξ', 'xi', '\\xi'], ['ψ', 'psi', '\\psi'], ['χ', 'ji', '\\chi'], ['ν', 'nu', '\\nu'],
    ['Δ', tr('Delta'), '\\Delta'], ['Σ', tr('Sigma'), '\\Sigma'], ['Ω', tr('Omega'), '\\Omega'], ['Γ', tr('Gamma'), '\\Gamma'], ['Θ', tr('Theta'), '\\Theta'], ['Φ', 'Fi', '\\Phi'], ['Λ', tr('Lambda'), '\\Lambda'], ['Ψ', tr('Psi'), '\\Psi'],
    ['ζ', 'dseta', '\\zeta'], ['ι', 'iota', '\\iota'], ['υ', tr('ípsilon'), '\\upsilon'], ['ϵ', tr('épsilon (otra)'), '\\epsilon'], ['ϕ', tr('fi (otra)'), '\\phi'], ['ϑ', tr('theta (otra)'), '\\vartheta'],
    ['Π', 'Pi', '\\Pi'], ['Ξ', 'Xi', '\\Xi'], ['Υ', tr('Ípsilon'), '\\Upsilon'],
  ]],
];

// Ajustes del editor visual (MathLive): sin atajos que convierten trozos de palabras en símbolos
// («in» → ∈, «del» → ∂, «xi» → ξ…), «dx» como letras normales, espacio que sí escribe y
// Ctrl+flechas para moverse por fracciones, raíces y exponentes.
function configurarMathfield(mf) {
  const quitar = ['in','xin','sint','ii','ee','jj','dx','dy','dt','and','or','not','sub','sup','sube','supe','th','ch','sh','cth','ctg','coth','mm','cm','km','kg','lt','gt','vv','vvv','nn','nnn','uu','uuu','mean','fft','erf','erfc','prop','iff','lg','lb','mod','xi','nu','mu','eta','chi','del','grad','oo'];
  const atajos = { ...mf.inlineShortcuts };
  for (const k of quitar) delete atajos[k];
  Object.assign(atajos, { sen: '\\sin', tg: '\\tan', cotg: '\\cot', arcsen: '\\arcsin', arctg: '\\arctan', senh: '\\sinh', deg: { after: 'digit+space', value: '^{\\circ}' } });
  mf.inlineShortcuts = atajos;
  mf.mathModeSpace = '\\ ';
  // Ctrl+flechas: ←/→ salen de la fracción, raíz o exponente (si no hay nada que salir, saltan
  // una palabra); ↑/↓ suben al numerador o exponente y bajan al denominador o subíndice.
  // (Ctrl+)Enter lo usa el modal para insertar: que MathLive no meta un salto de línea.
  mf.keybindings = mf.keybindings.filter((k) => !/^(shift\+)?ctrl\+\[Arrow(Left|Right|Up|Down)\]$/.test(k.key) && !/^(ctrl\+|cmd\+)?\[(Enter|Return)\]$/.test(k.key));
  // Teclas con AltGr (teclado español: | @ # ~ € [ ] { } \) y la barra |: MathLive las confunde
  // con atajos o con «\» y entra en el modo de comandos LaTeX (lo que se escribe no aparece y
  // borrar parece no hacer nada). Se escribe directamente el carácter que marca el teclado.
  mf.addEventListener('keydown', (e) => {
    if (e.key.length !== 1 || e.metaKey || e.isComposing) return;
    const altGr = e.ctrlKey && e.altKey;
    if (!altGr && e.key !== '|') return;
    e.preventDefault();
    e.stopImmediatePropagation();
    if (e.key === '\\') {
      // \ = empezar un comando LaTeX (\alpha…), como la tecla \ de un teclado inglés
      if (mf.mode !== 'latex') mf.executeCommand(['switchMode', 'latex']);
      mf.executeCommand(['typedText', '\\']);
    } else mf.executeCommand(['typedText', e.key]);
  }, true);
  // Ctrl+Retroceso / Ctrl+Supr: borrar un trozo entero (una palabra, un número o una fracción, raíz…)
  mf.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey || (e.key !== 'Backspace' && e.key !== 'Delete')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const atras = e.key === 'Backspace';
    if (mf.selectionIsCollapsed) {
      // El trozo de al lado: una estructura entera (fracción, raíz, potencia…) o una palabra/número.
      const pos = mf.position, fin = mf.lastOffset;
      const txt = (a, b) => mf.getValue(a, b, 'latex');
      const equilibrado = (t) => { let n = 0; for (const c of t) { if (c === '{') n++; else if (c === '}' && --n < 0) return false; } return n === 0; };
      const base = atras ? txt(0, pos) : txt(pos, fin);
      let hasta = pos, alnum = null;
      for (let p = atras ? pos - 1 : pos + 1; atras ? p >= 0 : p <= fin; p += atras ? -1 : 1) {
        const otro = atras ? txt(0, p) : txt(p, fin);
        if (atras ? !base.startsWith(otro) : !base.endsWith(otro)) continue; // p está dentro de una estructura
        const trozo = atras ? base.slice(otro.length) : base.slice(0, base.length - otro.length);
        if (!trozo || !equilibrado(trozo)) continue;
        const esPalabra = /^[A-Za-z0-9.,]+$/.test(trozo);
        if (alnum === null) { alnum = esPalabra; hasta = p; if (!esPalabra) break; continue; }
        if (!esPalabra) break;
        hasta = p;
      }
      if (hasta !== pos) mf.selection = { ranges: [[Math.min(pos, hasta), Math.max(pos, hasta)]] };
    }
    mf.executeCommand(atras ? 'deleteBackward' : 'deleteForward');
  }, true);
  mf.addEventListener('keydown', (e) => {
    if (!e.ctrlKey || e.altKey || e.metaKey || !e.key.startsWith('Arrow')) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    const antes = mf.position;
    const sel = e.shiftKey;
    if (e.key === 'ArrowUp') mf.executeCommand(sel ? 'extendSelectionUpward' : 'moveUp');
    else if (e.key === 'ArrowDown') mf.executeCommand(sel ? 'extendSelectionDownward' : 'moveDown');
    else {
      const der = e.key === 'ArrowRight';
      if (sel) { mf.executeCommand(der ? 'extendToNextWord' : 'extendToPreviousWord'); return; }
      // ¿Estamos dentro de una fracción, raíz, exponente…? (moveAfterParent solo se mueve si lo estamos)
      mf.executeCommand('moveAfterParent');
      const dentro = mf.position !== antes;
      if (der) { if (!dentro) mf.executeCommand('moveToNextWord'); return; }
      mf.position = antes;
      if (dentro) { mf.executeCommand('moveToGroupStart'); mf.executeCommand('moveToPreviousChar'); } // (moveBeforeParent de MathLive 0.101 va hacia delante)
      else mf.executeCommand('moveToPreviousWord');
    }
  }, true);

};
function limpiarLatex(t) {
  return t
  .replace(/\\placeholder(\[[^\]]*\])?\{([^{}]*)\}/g, '$2')
  .replace(/\\differentialD\b\s*/g, 'd').replace(/\\exponentialE\b\s*/g, 'e').replace(/\\imaginaryI\b\s*/g, 'i')
  .replace(/\\degree\b/g, '^{\\circ}').trim()
  // varios renglones: MathLive los guarda como {\displaylines a\\ b}; Obsidian y la lámina, mejor con gathered
  .replace(/^\{\\displaylines\s*([\s\S]*)\}$/, '\\begin{gathered}$1\\end{gathered}')
  .replace(/^\\displaylines\s*\{([\s\S]*)\}$/, '\\begin{gathered}$1\\end{gathered}');
}

/* ---------- Revisor de símbolos ---------- */
// Revisor de símbolos: encuentra en el texto de una nota lo que Obsidian "se traga" o pinta mal.
//  - $$ … \\ … $$ sin entorno: MathJax ignora ese salto y junta las ecuaciones en una sola línea.
//  - $ x $ con espacios pegados a los $: Obsidian no lo toma como fórmula y enseña los $.
//  - $ sin pareja en un párrafo: se come el texto hasta el siguiente $.
//  - < seguido de letra fuera de fórmulas: Obsidian lo toma por una etiqueta HTML y lo esconde.
// Devuelve { arreglos: [{desde, hasta, texto, motivo, linea}], avisos: [{desde, linea, motivo, muestra}] }.

const ETIQUETAS = new Set(('a abbr b big blockquote br center code del details div em font h1 h2 h3 h4 h5 h6 hr i img ins kbd li mark ol p pre q s small span strike strong sub summary sup table tbody td th thead tr u ul video audio iframe svg').split(' '));

function lineaDe(texto, pos) {
  let n = 0;
  for (let i = 0; i < pos && i < texto.length; i++) if (texto.charCodeAt(i) === 10) n++;
  return n;
}

// Zonas donde no se toca nada: propiedades, bloques de código y código en línea.
function zonasProtegidas(t) {
  const z = [];
  const fm = /^---\r?\n[\s\S]*?\r?\n---\s*(\r?\n|$)/.exec(t);
  if (fm) z.push([0, fm[0].length]);
  const re = /^([ \t]*)(```|~~~)[^\n]*\n[\s\S]*?^\1\2[ \t]*$/gm;
  let m;
  while ((m = re.exec(t))) z.push([m.index, m.index + m[0].length]);
  // bloque de código sin cerrar: hasta el final
  const reIn = /(`+)([^`\n][\s\S]*?)\1/g;
  while ((m = reIn.exec(t))) {
    if (z.some(([a, b]) => m.index >= a && m.index < b)) continue;
    if (m[0].includes('\n\n')) continue;
    z.push([m.index, m.index + m[0].length]);
  }
  return z.sort((a, b) => a[0] - b[0]);
}

const dentro = (zonas, p) => zonas.some(([a, b]) => p >= a && p < b);

// ¿Hay un \\ fuera de cualquier \begin{…}…\end{…} y fuera de llaves?
function barraSuelta(c) {
  let prof = 0, entorno = 0;
  for (let i = 0; i < c.length; i++) {
    if (c.startsWith('\\begin{', i)) { entorno++; i += 6; continue; }
    if (c.startsWith('\\end{', i)) { entorno--; i += 4; continue; }
    const ch = c[i];
    if (ch === '\\' && c[i + 1] === '\\') { if (!prof && !entorno) return i; i++; continue; }
    if (ch === '\\') { i++; continue; }
    if (ch === '{') prof++;
    else if (ch === '}') prof--;
  }
  return -1;
}

function revisarSimbolos(t) {
  const arreglos = [], avisos = [];
  const zonas = zonasProtegidas(t);
  const mates = []; // zonas de fórmula (para no tocar < dentro)

  // 1. Fórmulas en bloque $$ … $$
  const reDisp = /\$\$([\s\S]*?)\$\$/g;
  let m;
  while ((m = reDisp.exec(t))) {
    if (dentro(zonas, m.index)) continue;
    const ini = m.index, fin = m.index + m[0].length;
    mates.push([ini, fin]);
    const c = m[1];
    const pos = barraSuelta(c);
    if (pos < 0) continue;
    const resto = c.slice(pos + 2);
    const desde = ini + 2, hasta = fin - 2;
    if (!resto.trim() && barraSuelta(c.slice(0, pos)) < 0) {
      // \\ solo al final: sobra
      arreglos.push({ desde: desde + pos, hasta: desde + pos + 2, texto: '', linea: lineaDe(t, desde + pos), motivo: tr('Salto \\\\ al final de una fórmula (no hace nada)') });
      continue;
    }
    const multilinea = c.includes('\n');
    const dentroTxt = multilinea ? c.replace(/^\s*\n/, '').replace(/\n\s*$/, '') : c.trim();
    const nuevo = multilinea ? `\n\\begin{gathered}\n${dentroTxt}\n\\end{gathered}\n` : `\\begin{gathered}${dentroTxt}\\end{gathered}`;
    arreglos.push({ desde, hasta, texto: nuevo, linea: lineaDe(t, ini), motivo: tr('Varias ecuaciones separadas por \\\\: Obsidian las junta en una línea. Se ponen una debajo de otra') });
  }

  // 2. Fórmulas en línea $ … $, párrafo a párrafo
  const parrafos = [];
  let a = 0;
  const reBlanco = /\n[ \t]*\n/g;
  while ((m = reBlanco.exec(t))) { parrafos.push([a, m.index]); a = m.index + m[0].length; }
  parrafos.push([a, t.length]);
  for (const [p0, p1] of parrafos) {
    const dolares = [];
    for (let i = p0; i < p1; i++) {
      if (t[i] !== '$') continue;
      if (dentro(zonas, i) || mates.some(([x, y]) => i >= x && i < y)) continue;
      if (t[i - 1] === '\\') continue;
      if (t[i + 1] === '$') { i++; continue; } // $$ suelto
      dolares.push(i);
    }
    for (let k = 0; k + 1 < dolares.length; k += 2) {
      const i = dolares[k], j = dolares[k + 1];
      mates.push([i, j + 1]);
      const c = t.slice(i + 1, j);
      if (c.trim() && c !== c.trim() && !c.includes('\n')) {
        arreglos.push({ desde: i + 1, hasta: j, texto: c.trim(), linea: lineaDe(t, i), motivo: tr('Espacio pegado al $: Obsidian no lo muestra como fórmula') });
      }
    }
    if (dolares.length % 2) {
      // el $ sin pareja suele ser el de la pareja cuyo "interior" parece texto normal
      let sospechoso = dolares[dolares.length - 1];
      for (let k = 0; k + 1 < dolares.length; k += 2) {
        const c = t.slice(dolares[k] + 1, dolares[k + 1]);
        if (/(\b[a-záéíóúñ]{3,}\b[ ,.]+){3,}/i.test(c) && !/\\[a-z]/.test(c)) { sospechoso = dolares[k]; break; }
      }
      const ini = Math.max(p0, sospechoso - 40), fin = Math.min(p1, sospechoso + 40);
      avisos.push({ desde: sospechoso, linea: lineaDe(t, sospechoso), motivo: tr('Un $ sin pareja: Obsidian se come el texto hasta el siguiente $. Cierra la fórmula o escribe \\$ si es un dólar'), muestra: t.slice(ini, fin).replace(/\n/g, ' ') });
    }
  }

  // 3. "<" de texto que Obsidian toma por etiqueta HTML
  // Solo lo que parece una etiqueta completa (<palabra …> o </palabra>): eso es lo que se esconde.
  const reMenor = /<\/?([A-Za-zÁÉÍÓÚáéíóúñÑ][\w-]*)(\s[^<>\n]*)?\/?>/g;
  while ((m = reMenor.exec(t))) {
    const i = m.index;
    if (dentro(zonas, i) || mates.some(([x, y]) => i >= x && i < y)) continue;
    if (ETIQUETAS.has(m[1].toLowerCase())) continue;
    if (/^https?:|^mailto:/.test(t.slice(i + 1, i + 9))) continue;
    arreglos.push({ desde: i, hasta: i + 1, texto: '&lt;', linea: lineaDe(t, i), motivo: tr('Texto entre < y > que Obsidian esconde porque cree que es HTML') });
  }

  arreglos.sort((x, y) => x.desde - y.desde);
  avisos.sort((x, y) => x.desde - y.desde);
  return { arreglos, avisos };
}

// Fórmulas de una nota: [{ desde, hasta, tex, bloque }] (mismas reglas que Obsidian: $$…$$ y $…$ por párrafo).
function formulasDe(t) {
  const out = [];
  const zonas = zonasProtegidas(t);
  const reDisp = /\$\$([\s\S]*?)\$\$/g;
  let m;
  while ((m = reDisp.exec(t))) { if (!dentro(zonas, m.index)) out.push({ desde: m.index, hasta: m.index + m[0].length, tex: m[1], bloque: true }); }
  const tapado = (i) => dentro(zonas, i) || out.some((f) => i >= f.desde && i < f.hasta);
  const reBlanco = /\n[ \t]*\n/g;
  const parrafos = [];
  let a = 0;
  while ((m = reBlanco.exec(t))) { parrafos.push([a, m.index]); a = m.index + m[0].length; }
  parrafos.push([a, t.length]);
  for (const [p0, p1] of parrafos) {
    const d = [];
    for (let i = p0; i < p1; i++) {
      if (t[i] !== '$' || t[i - 1] === '\\' || tapado(i)) continue;
      if (t[i + 1] === '$') { i++; continue; }
      d.push(i);
    }
    for (let k = 0; k + 1 < d.length; k += 2) out.push({ desde: d[k], hasta: d[k + 1] + 1, tex: t.slice(d[k] + 1, d[k + 1]), bloque: false });
  }
  return out.sort((x, y) => x.desde - y.desde);
}

// 'frase' $…$ · 'grande' $\displaystyle …$ · 'aparte' $$…$$
function modoDeFormula(f) {
  if (f.bloque) return 'aparte';
  return /^\s*\\displaystyle\b/.test(f.tex) ? 'grande' : 'frase';
}

// La misma fórmula escrita en otro modo. Dentro de una frase no caben saltos de línea del
// texto (ni los "> " de una cita), así que se juntan en una sola línea.
function envolverFormula(tex, modo) {
  let t = tex.replace(/^\s*\\displaystyle\b\s*/, '').trim();
  if (modo === 'aparte') return `$$${t}$$`;
  t = t.replace(/\s*\n[\s>]*/g, ' ');
  return modo === 'grande' ? `$\\displaystyle ${t}$` : `$${t}$`;
}

function aplicarArreglos(t, arreglos) {
  let s = t;
  for (const r of [...arreglos].sort((x, y) => y.desde - x.desde)) s = s.slice(0, r.desde) + r.texto + s.slice(r.hasta);
  return s;
}


// Lista lo que Obsidian se traga en la nota y lo arregla de una vez (Ctrl+Z lo deshace).
class RevisarModal extends Modal {
  constructor(plugin, editor, archivo) {
    super(plugin.app);
    this.plugin = plugin;
    this.editor = editor;
    this.archivo = archivo;
  }

  onOpen() {
    const ed = this.editor;
    const texto = ed.getValue();
    const { arreglos, avisos } = revisarSimbolos(texto);
    this.titleEl.setText(tr('Revisar símbolos'));
    const c = this.contentEl;
    c.addClass('cuaderno-revisar');
    if (!arreglos.length && !avisos.length) {
      c.createEl('p', { text: tr('Todo bien: no hay nada que Obsidian se esté tragando en esta nota.') });
      boton(c.createDiv('cuaderno-pie'), 'check', tr('Cerrar'), () => this.close(), tr('Cerrar')).addClass('mod-cta');
      return;
    }
    if (arreglos.length) {
      c.createEl('h4', { text: tr("Se pueden arreglar solos ({0})", arreglos.length) });
      const ul = c.createEl('ul');
      for (const r of arreglos) {
        const li = ul.createEl('li');
        li.createSpan({ cls: 'cuaderno-revisar-linea', text: tr("Línea {0}: ", r.linea + 1) });
        li.appendText(r.motivo);
        const antes = texto.slice(r.desde, r.hasta).replace(/\s+/g, ' ').trim();
        if (antes) li.createDiv({ cls: 'cuaderno-revisar-muestra', text: antes.length > 90 ? antes.slice(0, 90) + '…' : antes });
      }
    }
    if (avisos.length) {
      c.createEl('h4', { text: tr("Para revisar a mano ({0})", avisos.length) });
      const ul = c.createEl('ul');
      for (const a of avisos) {
        const li = ul.createEl('li');
        li.createSpan({ cls: 'cuaderno-revisar-linea', text: tr("Línea {0}: ", a.linea + 1) });
        li.appendText(a.motivo + ' ');
        const ir = li.createEl('a', { text: tr('Ir allí'), href: '#' });
        ir.addEventListener('click', (e) => {
          e.preventDefault();
          this.close();
          const pos = ed.offsetToPos(a.desde);
          ed.setCursor(pos);
          ed.scrollIntoView({ from: pos, to: pos }, true);
          ed.focus();
        });
        li.createDiv({ cls: 'cuaderno-revisar-muestra', text: '…' + a.muestra + '…' });
      }
    }
    const pie = c.createDiv('cuaderno-pie');
    boton(pie, 'x', tr('Cerrar'), () => this.close(), tr('Cerrar'));
    if (arreglos.length) {
      boton(pie, 'wand-2', tr('Arreglar todo'), () => {
        // de atrás hacia delante para que las posiciones sigan valiendo
        const cambios = [...arreglos].sort((x, y) => y.desde - x.desde)
          .map((r) => ({ from: ed.offsetToPos(r.desde), to: ed.offsetToPos(r.hasta), text: r.texto }));
        ed.transaction({ changes: cambios });
        new Notice(tr("{0} arreglo{1} hecho{2} (Ctrl+Z para deshacer).", arreglos.length, arreglos.length > 1 ? 's' : '', arreglos.length > 1 ? 's' : ''));
        this.close();
      }, tr("Arreglar {0}", arreglos.length)).addClass('mod-cta');
    }
  }

  onClose() { this.contentEl.empty(); }
}

// Resumen de toda la bóveda: qué notas tienen algo que revisar.
class RevisarTodoModal extends Modal {
  constructor(plugin) { super(plugin.app); this.plugin = plugin; }
  async onOpen() {
    this.titleEl.setText(tr('Revisar símbolos en todas las notas'));
    const c = this.contentEl;
    c.addClass('cuaderno-revisar');
    c.setText(tr('Revisando…'));
    const filas = [];
    for (const f of this.app.vault.getMarkdownFiles()) {
      if (f.path.startsWith('.')) continue;
      const r = revisarSimbolos(await this.app.vault.cachedRead(f));
      if (r.arreglos.length || r.avisos.length) filas.push({ f, r });
    }
    c.empty();
    if (!filas.length) { c.createEl('p', { text: tr('Todo bien en todas las notas.') }); return; }
    c.createEl('p', { text: tr('Abre una nota y usa «Revisar símbolos» para ver el detalle y arreglarla.') });
    const ul = c.createEl('ul');
    for (const { f, r } of filas) {
      const li = ul.createEl('li');
      const a = li.createEl('a', { text: f.basename, href: '#' });
      a.addEventListener('click', async (e) => {
        e.preventDefault();
        this.close();
        const leaf = this.app.workspace.getLeaf(false);
        await leaf.openFile(f);
        if (leaf.view.editor) new RevisarModal(this.plugin, leaf.view.editor, f).open();
      });
      li.appendText(tr(" — {0} se arregla{1} sola{2}, {3} a mano", r.arreglos.length, r.arreglos.length === 1 ? '' : 'n', r.arreglos.length === 1 ? '' : 's', r.avisos.length));
    }
  }
  onClose() { this.contentEl.empty(); }
}

// Comandos en español y restos del editor visual que MathJax no conoce: se definen una vez
// para que se vean bien en todas las notas (\sen x, \tg x…).
const PREAMBULO = [
  '\\newcommand{\\sen}{\\operatorname{sen}}', '\\newcommand{\\tg}{\\operatorname{tg}}', '\\newcommand{\\cotg}{\\operatorname{cotg}}',
  '\\newcommand{\\cosec}{\\operatorname{cosec}}', '\\newcommand{\\arcsen}{\\operatorname{arcsen}}', '\\newcommand{\\arctg}{\\operatorname{arctg}}',
  '\\newcommand{\\senh}{\\operatorname{senh}}', '\\newcommand{\\tgh}{\\operatorname{tgh}}',
  '\\newcommand{\\differentialD}{d}', '\\newcommand{\\exponentialE}{e}', '\\newcommand{\\imaginaryI}{i}', '\\newcommand{\\degree}{^{\\circ}}',
].join('');

class FormulaModal extends Modal {
  // opciones.alDevolver: en vez de insertar en la nota, devuelve el LaTeX (lo usa la lámina).
  constructor(plugin, editor, opciones = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.editor = editor;
    this.opciones = opciones;
    // Cómo se pone en la nota: 'frase' $…$ · 'grande' $\displaystyle …$ · 'aparte' $$…$$
    this.modo = plugin.settings.modoFormula || 'aparte';
  }

  async onOpen() {
    this.modalEl.addClass('cuaderno-formula');
    this.titleEl.setText(tr('Fórmula'));
    const ML = await this.plugin.cargarMathLive();
    const c = this.contentEl;

    let inicial = '';
    const sel = this.editor ? this.editor.getSelection() : '';
    const m = /^\s*(\$\$?)([\s\S]*?)\1\s*$/.exec(sel);
    if (m) {
      inicial = m[2].trim();
      if (m[1] === '$$') this.modo = 'aparte';
      else if (/^\\displaystyle\b/.test(inicial)) { this.modo = 'grande'; inicial = inicial.replace(/^\\displaystyle\s*/, ''); }
      else this.modo = 'frase';
    }
    if (this.opciones.alDevolver) inicial = this.opciones.inicial || '';
    // Editando una fórmula que ya está en la nota: se parte del modo que tiene.
    const conModo = !this.opciones.alDevolver || !!this.opciones.modo;
    if (this.opciones.modo) {
      this.modo = this.opciones.modo;
      inicial = inicial.replace(/^\s*\\displaystyle\b\s*/, '');
    }

    if (conModo) {
      const fila = c.createDiv('cuaderno-modo-formula');
      fila.createSpan({ cls: 'cuaderno-modo-etq', text: tr('En la nota:') });
      const botones = [];
      for (const [modo, texto, ayuda] of [
        ['frase', tr('$x$  En la frase'), tr('Pequeña, dentro del texto: $…$')],
        ['grande', tr('$\\displaystyle$  Grande en la frase'), tr('Tamaño grande pero sin el hueco de $$: se puede escribir texto al lado. $\\displaystyle …$')],
        ['aparte', tr('$$x$$  Aparte'), tr('En su propia línea, centrada: $$…$$')],
      ]) {
        const b = fila.createEl('button', { cls: 'cuaderno-modo-btn', text: texto, attr: { title: ayuda, 'aria-label': ayuda } });
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => {
          this.modo = modo;
          botones.forEach(([x, m2]) => x.toggleClass('is-active', m2 === modo));
          if (this.opciones.modo) return; // cambiar una fórmula concreta no cambia el modo por defecto
          this.plugin.settings.modoFormula = modo;
          this.plugin.saveData(this.plugin.settings);
        });
        botones.push([b, modo]);
      }
      botones.forEach(([x, m2]) => x.toggleClass('is-active', m2 === this.modo));
    }

    this.mf = new ML.MathfieldElement();
    this.mf.mathVirtualKeyboardPolicy = 'manual';
    this.mf.value = inicial;
    c.appendChild(this.mf);
    configurarMathfield(this.mf);
    // Cómo queda tu LaTeX tras pasar por el editor visual: si al final no cambias nada,
    // se deja tal cual lo escribiste (el editor reescribe \dfrac, \left( … a su manera).
    this.original = inicial;
    this.sinCambios = limpiarLatex(this.mf.getValue('latex'));

    const paleta = c.createDiv('cuaderno-paleta');
    for (const [grupo, items] of PALETA) {
      paleta.createDiv({ cls: 'cuaderno-grupo', text: grupo });
      const fila = paleta.createDiv('cuaderno-fila');
      for (const [etiqueta, ayuda, latex] of items) {
        const b = fila.createEl('button', { text: etiqueta, attr: { title: ayuda } });
        b.addEventListener('mousedown', (e) => e.preventDefault());
        b.addEventListener('click', () => {
          if (latex === 'TEXTO') { this.mf.focus(); this.mf.executeCommand(['switchMode', 'text']); return; }
          if (latex === 'RENGLON') { this.mf.focus(); this.mf.executeCommand('addRowAfter'); return; }
          if (latex.startsWith('ESTILO:')) {
            // Con letras seleccionadas les cambia el estilo; si no, las próximas letras salen con él.
            if (!this.mf.hasFocus()) this.mf.focus();
            const variante = latex.slice(7);
            if (this.mf.value === '') {
              // MathLive olvida el estilo en una caja vacía: se aplica a la primera letra al escribirla.
              const mf = this.mf;
              const comando = { 'double-struck': 'mathbb', calligraphic: 'mathcal', fraktur: 'mathfrak', normal: 'mathrm' }[variante];
              const alTeclear = (e) => {
                if (e.key.length !== 1 || e.ctrlKey || e.metaKey || e.altKey) {
                  if (!['Shift', 'CapsLock'].includes(e.key)) mf.removeEventListener('keydown', alTeclear, true);
                  return;
                }
                mf.removeEventListener('keydown', alTeclear, true);
                if (!/^[A-Za-z0-9]$/.test(e.key)) return;
                e.preventDefault(); e.stopImmediatePropagation();
                mf.insert(`\\${comando}{${e.key}}`);
                mf.applyStyle({ variant: variante });
              };
              mf.addEventListener('keydown', alTeclear, true);
              return;
            }
            this.mf.applyStyle({ variant: variante });
            return;
          }
          this.mf.insert(latex, { selectionMode: 'placeholder', focus: true });
        });
      }
    }

    c.createDiv({ cls: 'cuaderno-ayuda-formula', text: tr('Espacio: escribe un espacio · Tab: siguiente hueco · Ctrl+←/→: salir de fracciones, raíces y exponentes · Ctrl+↑/↓: numerador/denominador · «Texto» para comentarios · Shift+Enter: nuevo renglón · Ctrl+Retroceso: borrar un trozo · Enter: insertar') });
    const pie = c.createDiv('cuaderno-pie');
    pie.createSpan({ cls: 'cuaderno-pie-hueco' });
    boton(pie, 'keyboard', tr('Teclado de símbolos'), () => {
      const t = window.mathVirtualKeyboard;
      if (t.visible) t.hide(); else { this.mf.focus(); t.show(); }
    }, tr('Teclado'));
    boton(pie, 'check', tr('Insertar'), () => this.insertar(), tr('Insertar')).addClass('mod-cta');
    this.mf.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault(); e.stopImmediatePropagation();
        // con un comando LaTeX a medio escribir (\alpha…), Enter lo termina; otro Enter inserta
        if (this.mf.mode === 'latex') this.mf.executeCommand('complete'); else this.insertar();
      }
      else if (e.key === 'Enter' && e.shiftKey) { e.preventDefault(); e.stopImmediatePropagation(); this.mf.executeCommand('addRowAfter'); }
    }, true);
    setTimeout(() => this.mf.focus(), 50);
  }

  insertar() {
    if (this.mf.mode === 'latex') this.mf.executeCommand('complete');
    // Huecos vacíos (\placeholder) y símbolos propios de MathLive (\differentialD…) a LaTeX normal.
    let latex = limpiarLatex(this.mf.getValue('latex'));
    const intacta = this.original && latex === this.sinCambios;
    if (intacta) latex = this.original;
    if (this.opciones.alDevolver) { this.devuelto = latex; this.close(); return; }
    if (intacta && this.editor && this.editor.getSelection()) { this.close(); return; } // nada que cambiar en la nota
    if (!latex) { this.close(); return; }
    const variasLineas = /\\\\/.test(latex);
    const modo = variasLineas && this.modo === 'frase' ? 'aparte' : this.modo;
    const texto = modo === 'aparte' ? `\n$$\n${latex}\n$$\n` : modo === 'grande' ? `$\\displaystyle ${latex}$` : `$${latex}$`;
    const ed = this.editor || this.plugin.editorDeObjetivo();
    if (ed) insertarEnEditor(ed, texto);
    else if (!this.plugin.tarjetaEnHoja(`$$\n${latex}\n$$`)) new Notice(tr('Abre una nota o una hoja para insertar la fórmula.'));
    this.close();
  }

  onClose() {
    if (window.mathVirtualKeyboard) window.mathVirtualKeyboard.hide();
    this.contentEl.empty();
    if (this.opciones.alDevolver) this.opciones.alDevolver(this.devuelto === undefined ? null : this.devuelto, this.modo);
  }
}

/* ---------- Lámina: dibujo, formas, texto y fórmulas (editor en lamina.js) ---------- */

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', bmp: 'image/bmp', svg: 'image/svg+xml' };

function leerImagenComoDatos(app, f) {
  return app.vault.readBinary(f).then(async (buf) => {
    const src = `data:${MIME[f.extension.toLowerCase()] || 'image/png'};base64,${arrayBufferToBase64(buf)}`;
    const im = new Image();
    im.src = src;
    await im.decode().catch(() => {});
    let w = im.naturalWidth || 400, h = im.naturalHeight || 300;
    if (w > 900) { h = (h * 900) / w; w = 900; }
    return { src, w, h };
  });
}

class ElegirImagen extends FuzzySuggestModal {
  constructor(app, alElegir) {
    super(app);
    this.alElegir = alElegir;
    this.elegido = false;
    this.setPlaceholder(tr('Busca una imagen de la bóveda…'));
  }
  getItems() { return this.app.vault.getFiles().filter((f) => MIME[f.extension.toLowerCase()]); }
  getItemText(f) { return f.path; }
  onChooseItem(f) { this.elegido = true; this.alElegir(f); }
  onClose() { setTimeout(() => { if (!this.elegido) this.alElegir(null); }, 0); }
}

// Ventana a pantalla casi completa con el editor de láminas. Al cerrarla (Esc, clic fuera o
// «Listo») se guarda sola, como en Notas de Apple; «Descartar» cierra sin guardar.
class LaminaModal extends Modal {
  constructor(plugin, archivo, opciones = {}) {
    super(plugin.app);
    this.plugin = plugin;
    this.archivo = archivo || null;
    this.opciones = opciones;
  }

  async onOpen() {
    this.modalEl.addClass('cuaderno-lamina-modal');
    this.contentEl.setText(tr('Cargando…'));
    const { L, tex2svg } = await this.plugin.cargarLamina();
    let datos = null;
    if (this.archivo) {
      datos = L.leerSvg(await this.app.vault.read(this.archivo));
      if (!datos) datos = { fondo: 'nada', ancho: 800, objs: [{ t: 'imagen', x: 0, y: 0, ...(await leerImagenComoDatos(this.app, this.archivo)), fijo: true }] };
    } else if (this.opciones.imagen) {
      datos = { fondo: 'nada', ancho: 800, objs: [{ t: 'imagen', x: 0, y: 0, ...(await leerImagenComoDatos(this.app, this.opciones.imagen)), fijo: true }] };
    }
    this.contentEl.empty();
    const deps = {
      tex2svg,
      icono: (el, nombre, texto) => {
        if (nombre) setIcon(el, nombre);
        const conIcono = !!el.querySelector('svg');
        if (texto && (!conIcono || /^[A-Za-zÁÉÍÓÚáéíóúñ¿][a-záéíóúñ ?]{2,}/.test(texto))) el.createSpan({ text: texto });
      },
      editarFormula: (tex) => new Promise((ok) => new FormulaModal(this.plugin, null, { inicial: tex, alDevolver: ok }).open()),
      elegirImagen: () => new Promise((ok) => new ElegirImagen(this.app, (f) => (f ? leerImagenComoDatos(this.app, f).then(ok) : ok(null))).open()),
      alListo: () => this.close(),
      alDescartar: () => { this.descartar = true; this.close(); },
      aviso: (m) => new Notice(m),
    };
    this.editor = new L.LaminaEditor(this.contentEl, deps, datos);
    // Atajos que Obsidian usaría para otra cosa (Ctrl+G abre el grafo, etc.): los coge el editor.
    for (const [mods, tecla] of [[[tr('Mod')], 'z'], [[tr('Mod'), tr('Shift')], 'z'], [[tr('Mod')], 'y'], [[tr('Mod')], 'a'], [[tr('Mod')], 'd'], [[tr('Mod')], 'g'],
      [[tr('Mod'), tr('Shift')], 'g'], [[tr('Mod')], '0'], [[tr('Mod')], '='], [[tr('Mod')], '+'], [[tr('Mod')], '-'], [[tr('Mod')], tr('Enter')], [[tr('Mod')], '['], [[tr('Mod')], ']']]) {
      this.scope.register(mods, tecla, (evt) => { this.editor.alTecla(evt); return !evt.defaultPrevented; });
    }
  }

  // Esc: primero suelta la selección o la herramienta; si no hay nada, cierra (y guarda).
  onEscapeKey() {
    if (this.editor && this.editor.escape()) return;
    this.close();
  }

  onClose() {
    const ed = this.editor;
    this.editor = null;
    if (!ed) { this.contentEl.empty(); return; }
    const resultado = !this.descartar && ed.cambiado ? ed.exportar() : undefined;
    ed.destruir();
    this.contentEl.empty();
    if (resultado !== undefined) this.guardar(resultado).catch((e) => { console.error(e); new Notice(tr('No se pudo guardar la lámina: ') + e.message); });
  }

  async guardar(res) {
    if (!res) { new Notice(tr('La lámina está vacía: no se guardó.')); return; }
    if (this.archivo) {
      // Obsidian guarda la imagen en memoria por su nombre: al renombrar se vuelve a pintar
      // y, como renameFile actualiza los enlaces, notas y hojas apuntan al archivo nuevo.
      await this.app.vault.modify(this.archivo, res.svg);
      const nueva = `${this.archivo.parent ? this.archivo.parent.path : ''}/lamina-${sello()}-${Math.random().toString(36).slice(2, 6)}.svg`;
      await this.app.fileManager.renameFile(this.archivo, normalizePath(nueva));
      new Notice(tr('Lámina guardada.'));
      return;
    }
    const base = this.opciones.imagen ? limpiarNombre(this.opciones.imagen.basename) + '-anotada' : 'lamina';
    const archivo = await this.plugin.guardar(`${this.plugin.carpeta('adjuntos/dibujos')}/${base}-${sello()}.svg`, res.svg);
    if (this.opciones.alGuardar) this.opciones.alGuardar(archivo);
    else await this.plugin.insertarEnHoja(archivo, res.w, res.h, null, res.w > 700 ? 700 : null);
  }
}

/* ---------- Ajustes ---------- */

class Ajustes extends PluginSettingTab {
  constructor(app, plugin) { super(app, plugin); this.plugin = plugin; }
  display() {
    const c = this.containerEl;
    c.empty();
    new Setting(c)
      .setName(tr('Carpeta de apuntes'))
      .setDesc(tr('Aquí van las hojas, los recortes del libro y los dibujos.'))
      .addText((t) => t.setValue(this.plugin.settings.carpeta).onChange(async (v) => {
        this.plugin.settings.carpeta = v.trim() || tr('Apuntes');
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(c)
      .setName(tr('Empezar sin notas abiertas'))
      .setDesc(tr('Al abrir Obsidian se cierran las pestañas de la última vez y queda una pestaña vacía.'))
      .addToggle((t) => t.setValue(this.plugin.settings.empezarVacio).onChange(async (v) => {
        this.plugin.settings.empezarVacio = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(c)
      .setName(tr('Carpetas que no salen en el grafo'))
      .setDesc(tr('Separadas por comas. El botón «Todo» de la barra del grafo las deja fuera.'))
      .addText((t) => t.setPlaceholder(tr('Por ejemplo: Plantillas, Archivo')).setValue(this.plugin.settings.grafoOcultar || '').onChange(async (v) => {
        this.plugin.settings.grafoOcultar = v;
        await this.plugin.saveData(this.plugin.settings);
      }));
    new Setting(c)
      .setName(tr('Fórmulas aparte compactas'))
      .setDesc(tr('Menos espacio en blanco encima y debajo de las fórmulas $$…$$.'))
      .addToggle((t) => t.setValue(this.plugin.settings.formulasCompactas).onChange(async (v) => {
        this.plugin.settings.formulasCompactas = v;
        document.body.toggleClass('cuaderno-compacto', v);
        await this.plugin.saveData(this.plugin.settings);
      }));
  }
}

/* ---------- Plugin ---------- */

module.exports = class Cuaderno extends Plugin {
  async onload() {
    this.settings = Object.assign({}, AJUSTES, await this.loadData());
    this.contador = 0;
    document.body.toggleClass('cuaderno-compacto', !!this.settings.formulasCompactas);
    this.register(() => document.body.removeClass('cuaderno-compacto'));
    this.registerView(VISTA_LIBRO, (leaf) => new LibroView(leaf, this));
    this.addSettingTab(new Ajustes(this.app, this));

    this.addRibbonIcon('book-open', tr('Abrir libro al lado'), () => this.elegirLibro());
    this.addRibbonIcon('layout-dashboard', tr('Nueva hoja libre'), () => this.nuevaHoja());
    this.addRibbonIcon('sigma', tr('Insertar fórmula'), () => this.abrirFormula());
    this.addRibbonIcon('pencil', tr('Nueva lámina: dibujo, formas, texto y fórmulas'), () => new LaminaModal(this).open());
    // El tablero de Excalidraw solo aparece si ese complemento está activo.
    this.app.workspace.onLayoutReady(() => {
      if (this.hayExcalidraw()) this.addRibbonIcon('presentation', tr('Insertar tablero aquí (Excalidraw)'), () => this.insertarTablero());
    });
    this.addRibbonIcon('columns-2', tr('Insertar zona en 2 columnas'), () => {
      const ed = (this.app.workspace.activeEditor && this.app.workspace.activeEditor.editor) || this.editorDeObjetivo();
      if (ed) this.insertarColumnas(ed, 2); else new Notice(tr('Abre una nota para insertar las columnas.'));
    });

    this.addCommand({ id: 'abrir-libro', name: tr('Abrir libro al lado'), callback: () => this.elegirLibro() });
    this.addCommand({ id: 'nueva-hoja', name: tr('Nueva hoja libre'), callback: () => this.nuevaHoja() });
    this.addCommand({ id: 'formula', name: tr('Insertar o editar fórmula'), callback: () => this.abrirFormula() });
    this.addCommand({ id: 'dibujo', name: tr('Nueva lámina (dibujo, formas, texto y fórmulas)'), callback: () => new LaminaModal(this).open() });
    this.addCommand({ id: 'tablero', name: tr('Insertar tablero aquí (Excalidraw)'), checkCallback: (comprobar) => {
      if (!this.hayExcalidraw()) return false;
      if (!comprobar) this.insertarTablero();
      return true;
    } });
    this.addCommand({ id: 'revisar-simbolos', name: tr('Revisar símbolos de esta nota (lo que Obsidian se traga)'), editorCallback: (ed, vista) => new RevisarModal(this, ed, vista.file).open() });
    this.addCommand({ id: 'revisar-simbolos-todo', name: tr('Revisar símbolos en todas las notas'), callback: () => new RevisarTodoModal(this).open() });
    this.addCommand({ id: 'columnas-2', name: tr('Insertar zona en 2 columnas'), editorCallback: (ed) => this.insertarColumnas(ed, 2) });
    this.addCommand({ id: 'columnas-3', name: tr('Insertar zona en 3 columnas'), editorCallback: (ed) => this.insertarColumnas(ed, 3) });
    for (const [id, nombre] of FORMATOS) {
      this.addCommand({ id, name: nombre, editorCallback: (ed) => this.darFormato(ed, id) });
    }

    // Recordar la última nota u hoja donde estuviste, para saber dónde pegar.
    this.registerEvent(this.app.workspace.on('active-leaf-change', (leaf) => {
      const t = leaf && leaf.view && leaf.view.getViewType();
      if (t === 'canvas' || t === 'markdown') this.objetivo = leaf;
    }));

    this.registerEvent(this.app.workspace.on('editor-menu', (menu, editor) => this.menuEditor(menu, editor)));
    this.registerEvent(this.app.workspace.on('file-menu', (menu, file) => {
      if (!(file instanceof TFile)) return;
      if (file.extension === 'pdf') menu.addItem((i) => i.setTitle(tr('Abrir al lado para recortar')).setIcon('book-open').onClick(() => this.abrirLibro(file)));
      if (this.esDibujo(file)) menu.addItem((i) => i.setTitle(tr('Editar lámina')).setIcon('pencil').onClick(() => new LaminaModal(this, file).open()));
      else if (MIME[file.extension.toLowerCase()]) {
        menu.addItem((i) => i.setTitle(tr('Escribir o dibujar encima (copia)')).setIcon('type').onClick(() => new LaminaModal(this, null, { imagen: file }).open()));
      }
    }));
    this.registerEvent(this.app.workspace.on('canvas:node-menu', (menu, node) => {
      if (node && node.file && this.esDibujo(node.file)) {
        menu.addItem((i) => i.setTitle(tr('Editar lámina')).setIcon('pencil').onClick(() => new LaminaModal(this, node.file).open()));
      }
    }));

    // Imágenes en notas: menú propio, arrastrar y agrandar.
    this.registerDomEvent(document, 'contextmenu', (e) => this.menuImagen(e), { capture: true });
    this.registerDomEvent(document, 'pointerdown', (e) => this.arrastrarImagen(e), { capture: true });
    this.registerDomEvent(document, 'dragstart', (e) => { if (this.imagenDeNota(e.target)) e.preventDefault(); }, { capture: true });
    // Obsidian abre su visor de imágenes al hacer clic; en las notas el clic es para seleccionar.
    // (Para ver la imagen en grande sigue estando su botón de lupa.)
    for (const tipo of ['click', 'dblclick', 'mousedown', 'mouseup']) {
      this.registerDomEvent(window, tipo, (e) => {
        if (e.button === 0 && !e.ctrlKey && !e.metaKey && this.imagenDeNota(e.target)) { e.preventDefault(); e.stopPropagation(); }
      }, { capture: true });
    }
    // Al abrir Obsidian (no al activar el complemento más tarde): sin las notas de la última vez.
    // Obsidian puede cargar los complementos antes o después de restaurar las pestañas, así que
    // se mira el tiempo desde que se abrió la ventana.
    const arranque = performance.now() < 25000;
    this.app.workspace.onLayoutReady(() => {
      this.definirMacros();
      if (arranque && this.settings.empezarVacio) { this.cerrarPestanas(); setTimeout(() => this.cerrarPestanas(), 800); }
      this.barrasGrafo();
    });
    this.registerEvent(this.app.workspace.on('layout-change', () => this.barrasGrafo()));
    // Fórmulas en las notas: clic = se queda como imagen y sale una barrita (editor visual / código).
    this.registerDomEvent(document, 'mousedown', (e) => this.clicFormula(e), { capture: true });
    // Obsidian abre el código de la fórmula con el "click" (no solo con mousedown): también se para.
    for (const tipo of ['mouseup', 'click', 'dblclick']) {
      this.registerDomEvent(document, tipo, (e) => {
        if (this.tragarClic && e.target.closest && e.target.closest('.math')) { e.preventDefault(); e.stopPropagation(); }
        if (tipo === 'click') this.tragarClic = false;
      }, { capture: true });
    }
    this.registerDomEvent(document, 'keydown', () => this.cerrarBarraFormula(), { capture: true });
    this.registerDomEvent(document, 'scroll', () => this.cerrarBarraFormula(), { capture: true });
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.cerrarBarraFormula()));
    this.registerDomEvent(document, 'pointermove', (e) => this.cursorImagen(e));
    this.registerDomEvent(document, 'keydown', (e) => this.teclaImagen(e), { capture: true });
    this.registerEvent(this.app.workspace.on('active-leaf-change', () => this.deseleccionar()));
  }

  onunload() {
    this.deseleccionar();
    this.cerrarBarraFormula();
    if (window.mathVirtualKeyboard) window.mathVirtualKeyboard.hide();
  }

  guardarAjustesLuego() {
    clearTimeout(this.tAjustes);
    this.tAjustes = setTimeout(() => this.saveData(this.settings), 1500);
  }

  carpeta(sub) { return normalizePath(`${this.settings.carpeta}/${sub}`); }

  // Dibujos hechos con Cuaderno (SVG con sus trazos guardados dentro).
  esTablero(f) { return f.extension === 'excalidraw' || f.path.endsWith('.excalidraw.md'); }
  // Láminas y dibujos de Cuaderno: SVG en una carpeta adjuntos/dibujos (aunque la carpeta de apuntes se haya movido).
  esDibujo(f) { return f.extension === 'svg' && (/(^|\/)adjuntos\/dibujos\//.test(f.path) || /^(lamina|dibujo)-/.test(f.basename)); }

  async asegurarCarpeta(ruta) {
    let acc = '';
    for (const parte of ruta.split('/')) {
      acc = acc ? `${acc}/${parte}` : parte;
      if (!this.app.vault.getAbstractFileByPath(acc)) await this.app.vault.createFolder(acc).catch(() => {});
    }
  }

  async guardar(ruta, contenido) {
    ruta = normalizePath(ruta);
    await this.asegurarCarpeta(ruta.split('/').slice(0, -1).join('/'));
    return typeof contenido === 'string'
      ? this.app.vault.create(ruta, contenido)
      : this.app.vault.createBinary(ruta, contenido);
  }

  /* --- Libro --- */

  elegirLibro(leaf) {
    new ElegirLibro(this, (f) => this.abrirLibro(f, leaf)).open();
  }

  async abrirLibro(file, leaf) {
    if (!leaf) {
      const abiertas = this.app.workspace.getLeavesOfType(VISTA_LIBRO);
      leaf = abiertas[0] || this.app.workspace.getLeaf('split', 'vertical');
    }
    await leaf.setViewState({ type: VISTA_LIBRO, active: false, state: { file: file.path } });
    this.app.workspace.revealLeaf(leaf);
  }

  async nuevaHoja() {
    new PedirNombre(this.app, tr('Nombre de la hoja'), tr('Hoja ') + new Date().toLocaleDateString('es-ES'), async (nombre) => {
      let ruta = `${this.carpeta(tr('Hojas'))}/${limpiarNombre(nombre)}.canvas`;
      for (let i = 2; this.app.vault.getAbstractFileByPath(ruta); i++) ruta = `${this.carpeta('Hojas')}/${limpiarNombre(nombre)} ${i}.canvas`;
      const f = await this.guardar(ruta, '{"nodes":[],"edges":[]}');
      const leaf = this.app.workspace.getLeaf(false);
      await leaf.openFile(f);
      this.objetivo = leaf;
      if (!this.app.workspace.getLeavesOfType(VISTA_LIBRO).length) this.elegirLibro();
    }).open();
  }

  /* --- Insertar en la hoja o nota activa --- */

  hojaObjetivo() {
    const vivas = [...this.app.workspace.getLeavesOfType('canvas'), ...this.app.workspace.getLeavesOfType('markdown')];
    if (this.objetivo && vivas.includes(this.objetivo)) return this.objetivo;
    return vivas[0] || null;
  }

  editorDeObjetivo() {
    const leaf = this.hojaObjetivo();
    return leaf && leaf.view.getViewType() === 'markdown' ? leaf.view.editor : null;
  }

  centroCanvas(canvas) {
    let c;
    if (typeof canvas.getViewportBBox === 'function') {
      const b = canvas.getViewportBBox();
      c = { x: (b.minX + b.maxX) / 2, y: (b.minY + b.maxY) / 2 };
    } else c = { x: canvas.x || 0, y: canvas.y || 0 };
    const d = (this.contador++ % 6) * 30;
    return { x: c.x + d, y: c.y + d };
  }

  tarjetaEnHoja(texto) {
    const leaf = this.hojaObjetivo();
    const canvas = leaf && leaf.view.getViewType() === 'canvas' && leaf.view.canvas;
    if (!canvas || !canvas.createTextNode) return false;
    const c = this.centroCanvas(canvas);
    canvas.createTextNode({ pos: { x: c.x - 150, y: c.y - 50 }, size: { width: 300, height: 100 }, text: texto, save: true, focus: false });
    if (canvas.requestSave) canvas.requestSave();
    return true;
  }

  async insertarEnHoja(archivo, ancho, alto, pie, anchoNota) {
    const leaf = this.hojaObjetivo();
    if (!leaf) { new Notice(tr('Guardado en ') + archivo.path + tr('. Abre una nota u hoja para pegarlo.')); return; }
    const vista = leaf.view;
    const w = Math.round(Math.min(ancho, 600));
    const h = Math.round(alto * w / ancho);

    if (vista.getViewType() === 'markdown') {
      const an = anchoNota === undefined ? `|${Math.min(w, 400)}` : anchoNota ? `|${anchoNota}` : '';
      insertarEnEditor(vista.editor, `![[${archivo.path}${an}]]\n` + (pie ? `*${pie}*\n` : ''));
      new Notice(tr('Pegado en ') + vista.file.basename);
      return;
    }

    const canvas = vista.canvas;
    const c = this.centroCanvas(canvas);
    const pos = { x: Math.round(c.x - w / 2), y: Math.round(c.y - h / 2) };
    if (canvas && canvas.createFileNode) {
      canvas.createFileNode({ file: archivo, pos, size: { width: w, height: h }, save: true, focus: false });
      if (pie && canvas.createTextNode) {
        canvas.createTextNode({ pos: { x: pos.x, y: pos.y + h + 10 }, size: { width: w, height: 50 }, text: pie, save: true, focus: false });
      }
      if (canvas.requestSave) canvas.requestSave();
    } else {
      const id = () => Math.random().toString(16).slice(2, 18).padEnd(16, '0');
      await this.app.vault.process(vista.file, (txt) => {
        const d = JSON.parse(txt || '{}');
        d.nodes = d.nodes || [];
        d.edges = d.edges || [];
        d.nodes.push({ id: id(), type: 'file', file: archivo.path, x: pos.x, y: pos.y, width: w, height: h });
        if (pie) d.nodes.push({ id: id(), type: 'text', text: pie, x: pos.x, y: pos.y + h + 10, width: w, height: 50 });
        return JSON.stringify(d, null, '\t');
      });
    }
    new Notice(tr('Pegado en la hoja ') + vista.file.basename);
  }

  /* --- Fórmulas --- */

  async cargarMathLive() {
    if (window.MathLive) return window.MathLive;
    // MathLive va dentro de main.js; sus letras (KaTeX) van dentro de styles.css.
    const ML = require('../vendor/mathlive.min.js');
    ML.MathfieldElement.fontsDirectory = null;
    ML.MathfieldElement.soundsDirectory = null;
    window.MathLive = ML;
    return ML;
  }

  cerrarPestanas() {
    const hojas = [];
    this.app.workspace.iterateRootLeaves((leaf) => hojas.push(leaf));
    for (const leaf of hojas) if (leaf.view && leaf.view.getViewType() !== 'empty') leaf.detach();
  }

  /* --- Barra sencilla para el grafo --- */

  // Encima del grafo: asignaturas con un clic, notas por crear, más o menos nombres, juntar o separar.
  barrasGrafo() {
    for (const leaf of this.app.workspace.getLeavesOfType('graph')) {
      const v = leaf.view;
      const motor = v && v.dataEngine;
      if (!motor || typeof motor.getOptions !== 'function' || typeof motor.setOptions !== 'function') continue;
      if (!v.contentEl || v.contentEl.querySelector('.cuaderno-grafo')) continue;
      try { this.crearBarraGrafo(v); } catch (e) { console.warn('Math and Study Home: barra del grafo no disponible', e); }
    }
  }

  crearBarraGrafo(v) {
    const motor = v.dataEngine;
    const barra = v.contentEl.createDiv('cuaderno-grafo');
    const ocultas = (this.settings.grafoOcultar || '').split(',').map((x) => x.trim()).filter(Boolean);
    const BASE = ocultas.map((x) => `-path:"${x}"`).join(' ');
    const carpetas = this.app.vault.getRoot().children
      .filter((f) => f.children && !f.name.startsWith('.') && !f.name.startsWith('_') && !ocultas.includes(f.name))
      .map((f) => f.name).sort((a, b) => a.localeCompare(b, 'es'));
    const leer = () => motor.getOptions();
    const poner = (cambios) => {
      const o = Object.assign(leer(), cambios);
      motor.setOptions(o);
      if (motor.requestUpdateSearch) motor.requestUpdateSearch.run();
      motor.onOptionsChange && motor.onOptionsChange();
      pintar();
    };
    const colorDe = (nombre) => {
      const g = (leer().colorGroups || []).find((c) => c.query.replace(/"/g, '') === 'path:' + nombre);
      return g ? '#' + g.color.rgb.toString(16).padStart(6, '0') : null;
    };
    const filaA = barra.createDiv('cuaderno-grafo-fila');
    const filaB = barra.createDiv('cuaderno-grafo-fila');
    const chips = [];
    const chip = (texto, busqueda, color) => {
      const b = filaA.createEl('button', { cls: 'cuaderno-grafo-chip', text: texto });
      if (color) b.style.setProperty('--chip', color);
      b.addEventListener('click', () => poner({ search: busqueda }));
      chips.push([b, busqueda]);
    };
    chip(tr('Todo'), BASE);
    for (const c of carpetas) chip(c.charAt(0) + c.slice(1).toLowerCase(), `path:"${c}"`, colorDe(c));
    let destino = filaB;
    const grupo = () => { destino = filaB.createDiv('cuaderno-grafo-grupo'); };
    const etiqueta = (t) => destino.createSpan({ cls: 'cuaderno-grafo-etq', text: t });
    const boton2 = (icono, titulo, alPulsar, texto) => {
      const b = destino.createEl('button', { cls: 'cuaderno-grafo-btn', attr: { 'aria-label': titulo, title: titulo } });
      setIcon(b.createSpan(), icono);
      if (texto) b.createSpan({ text: texto });
      b.addEventListener('click', alPulsar);
      return b;
    };
    grupo();
    const pendientes = boton2('circle-dashed', tr('Mostrar u ocultar las notas que aún no existen (nodos grises)'), () => poner({ hideUnresolved: !leer().hideUnresolved }), tr('Por crear'));
    grupo();
    boton2('minus', tr('Menos nombres'), () => poner({ textFadeMultiplier: Math.max(-3, (leer().textFadeMultiplier || 0) - 0.7) }));
    etiqueta(tr('Nombres'));
    boton2('plus', tr('Más nombres'), () => poner({ textFadeMultiplier: Math.min(3, (leer().textFadeMultiplier || 0) + 0.7) }));
    grupo();
    boton2('minimize-2', tr('Juntar los temas'), () => { const o = leer(); poner({ linkDistance: Math.max(30, Math.round(o.linkDistance * 0.75)), repelStrength: Math.max(2, Math.round(o.repelStrength * 0.8)) }); });
    etiqueta(tr('Espacio'));
    boton2('maximize-2', tr('Separar los temas'), () => { const o = leer(); poner({ linkDistance: Math.min(500, Math.round(o.linkDistance * 1.33)), repelStrength: Math.min(20, Math.round(o.repelStrength * 1.25)) }); });
    grupo();
    // Colores por carpeta (sin tener que configurarlos a mano en los grupos del grafo)
    boton2('palette', tr('Dar un color a cada carpeta'), () => {
      const PALETA_GRAFO = [0x4a90e2, 0x7ed321, 0xf5a623, 0xd0021b, 0x9013fe, 0x50e3c2, 0xe0559a, 0x8b572a];
      const o = leer();
      const otros = (o.colorGroups || []).filter((g) => !carpetas.some((c) => g.query.replace(/"/g, '') === 'path:' + c));
      const nuevos = carpetas.map((c, i) => ({ query: `path:"${c}"`, color: { a: 1, rgb: PALETA_GRAFO[i % PALETA_GRAFO.length] } }));
      poner({ colorGroups: [...nuevos, ...otros] });
      barra.remove();
      this.crearBarraGrafo(v);
    }, tr('Colorear'));
    grupo();
    boton2('rotate-ccw', tr('Volver a como estaba al principio'), () => poner({ search: BASE, hideUnresolved: false, textFadeMultiplier: 0.6, nodeSizeMultiplier: 1.25, linkDistance: 120, repelStrength: 12, centerStrength: 0.5, linkStrength: 1 }), tr('Reiniciar'));
    const pintar = () => {
      const o = leer();
      for (const [b, q] of chips) b.toggleClass('is-active', (o.search || '') === q);
      pendientes.toggleClass('is-active', !o.hideUnresolved);
    };
    pintar();
    // el panel de ajustes original queda cerrado (sigue en la rueda de arriba a la derecha)
    if (motor.controlsEl) motor.controlsEl.addClass('is-close');
  }

  async definirMacros() {
    try {
      await loadMathJax();
      if (!window.MathJax || !window.MathJax.tex2chtml) return;
      window.MathJax.tex2chtml(PREAMBULO);
      // volver a pintar lo que ya estuviera abierto
      for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
        if (leaf.view.previewMode && leaf.view.previewMode.rerender) leaf.view.previewMode.rerender(true);
      }
    } catch (e) { console.warn(tr('Cuaderno: no se pudieron definir los comandos de fórmulas'), e); }
  }

  // Editor de láminas y motor de fórmulas a SVG: se cargan la primera vez que hacen falta.
  async cargarLamina() {
    if (this.lamina) return this.lamina;
    // Todo va dentro de main.js; cada parte se prepara la primera vez que hace falta.
    // El motor de fórmulas de la lámina trae su propio MathJax. Si ve el de Obsidian (cargado
    // para \\sen y compañía) intenta usarlo y falla; mientras se carga, se le esconde.
    const L = require('./lamina/lamina-entry.js');
    const mjObsidian = window.MathJax;
    let T;
    try {
      window.MathJax = undefined;
      T = require('./lamina/tex2svg-entry.js');
    } finally {
      window.MathJax = mjObsidian;
    }
    this.lamina = { L, tex2svg: T.tex2svg };
    return this.lamina;
  }

  abrirFormula() {
    const ed = this.app.workspace.activeEditor && this.app.workspace.activeEditor.editor;
    new FormulaModal(this, ed || null).open();
  }

  /* --- Zonas en columnas --- */

  // Una zona es un bloque [!columnas] con un recuadro [!col] por columna: el título del
  // recuadro es el tema y dentro va el texto, las fórmulas y las imágenes de ese tema.
  insertarColumnas(ed, n) {
    const cols = Array.from({ length: n }, (_, i) => tr("> > [!col] Tema {0}\n> > Escribe aquí.", i + 1)).join('\n>\n');
    const linea = ed.getLine(ed.getCursor('from').line);
    ed.replaceSelection(`${linea.trim() ? '\n\n' : ''}> [!columnas]\n${cols}\n\n`);
  }

  /* --- Subrayar y colorear --- */

  darFormato(ed, id) {
    const sel = ed.getSelection();
    if (id === 'quitar-formato') {
      ed.replaceSelection(sel.replace(/==/g, '').replace(/<\/?(mark|span)[^>]*>/g, ''));
      return;
    }
    if (!sel) { new Notice(tr('Selecciona primero el texto.')); return; }
    const f = FORMATO_HTML[id];
    ed.replaceSelection(f ? f.replace('$', () => sel) : sel);
  }

  menuEditor(menu, editor) {
    menu.addItem((i) => i.setTitle(tr('Insertar fórmula…')).setIcon('sigma').onClick(() => new FormulaModal(this, editor).open()));
    menu.addItem((i) => i.setTitle(tr('Insertar lámina (dibujo, texto, fórmulas)…')).setIcon('pencil').onClick(() => new LaminaModal(this).open()));
    menu.addItem((i) => i.setTitle(tr('Revisar símbolos de la nota')).setIcon('wand-2').onClick(() => new RevisarModal(this, editor).open()));
    menu.addItem((i) => i.setTitle(tr('Insertar zona en 2 columnas')).setIcon('columns-2').onClick(() => this.insertarColumnas(editor, 2)));
    menu.addItem((i) => i.setTitle(tr('Insertar zona en 3 columnas')).setIcon('columns-3').onClick(() => this.insertarColumnas(editor, 3)));
    if (!editor.getSelection()) return;
    const agregar = (m) => {
      for (const [id, nombre] of FORMATOS) m.addItem((i) => i.setTitle(nombre).onClick(() => this.darFormato(editor, id)));
    };
    menu.addItem((i) => {
      i.setTitle(tr('Subrayar o colorear')).setIcon('highlighter');
      if (typeof i.setSubmenu === 'function') agregar(i.setSubmenu());
      else i.onClick((e) => { const m = new Menu(); agregar(m); m.showAtMouseEvent(e); });
    });
  }

  /* --- Tablero de Excalidraw dentro de la nota --- */

  // Crea un dibujo de Excalidraw, lo incrusta donde está el cursor y lo abre al lado para dibujar.
  // Complementos y funciones internas de Obsidian: se comprueban antes de usarlas, por si faltan
  // o cambian en otra versión (entonces esa parte simplemente no aparece).
  hayExcalidraw() {
    try { return !!this.app.plugins.enabledPlugins.has('obsidian-excalidraw-plugin'); } catch (e) { return false; }
  }

  async insertarTablero() {
    if (!this.hayExcalidraw()) {
      new Notice(tr('Activa el complemento Excalidraw para usar tableros.')); return;
    }
    if (this.objetivo && this.objetivo.view.getViewType() === 'markdown') this.app.workspace.setActiveLeaf(this.objetivo, { focus: true });
    if (!this.app.workspace.activeEditor) { new Notice(tr('Abre una nota y pon el cursor donde quieres el tablero.')); return; }
    try { this.app.commands.executeCommandById('obsidian-excalidraw-plugin:excalidraw-autocreate-and-embed'); }
    catch (e) { new Notice(tr('Activa el complemento Excalidraw para usar tableros.')); }
  }

  /* --- Fórmulas de las notas: barrita al hacer clic --- */

  clicFormula(e) {
    if (e.target.closest && e.target.closest('.cuaderno-barra-formula')) return;
    const m = e.button === 0 && e.target.closest ? e.target.closest('.math') : null;
    if (!m || !m.closest('.markdown-source-view') || e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) { this.cerrarBarraFormula(); return; }
    const vista = this.vistaDe(m);
    const cm = vista && vista.getMode() === 'source' && vista.editor && vista.editor.cm;
    if (!cm) return;
    let pos;
    try { pos = cm.posAtDOM(m); } catch (err) { return; }
    const texto = vista.editor.getValue();
    // la fórmula del texto que corresponde a la que se ha pulsado
    const f = formulasDe(texto).filter((q) => q.desde <= pos + 2 && q.hasta >= pos - 2)
      .sort((x, y) => Math.abs(x.desde - pos) - Math.abs(y.desde - pos))[0];
    if (!f) return;
    e.preventDefault();
    e.stopPropagation();
    this.tragarClic = true;
    this.mostrarBarraFormula(m, vista, f);
  }

  mostrarBarraFormula(m, vista, f) {
    this.cerrarBarraFormula();
    const ed = vista.editor;
    const barra = document.body.createDiv('cuaderno-barra-formula');
    m.addClass('cuaderno-formula-marcada');
    const original = ed.getValue().slice(f.desde, f.hasta);
    const visual = boton(barra, 'sigma', tr('Editar en el editor visual'), () => {
      this.cerrarBarraFormula();
      new FormulaModal(this, null, {
        inicial: f.tex.trim(),
        modo: modoDeFormula(f),
        alDevolver: (nuevo, modo) => {
          if (nuevo === null || nuevo === undefined) return;
          const antes = f.tex.trim().replace(/^\\displaystyle\b\s*/, '');
          if (nuevo === antes && modo === modoDeFormula(f)) return;
          // la nota puede haber cambiado: se busca de nuevo el texto original
          const t = ed.getValue();
          let desde = t.slice(f.desde, f.hasta) === original ? f.desde : t.indexOf(original);
          if (desde < 0) { new Notice(tr('La fórmula cambió mientras la editabas; no se ha tocado.')); return; }
          const envoltura = modo === 'aparte' && f.bloque && original.includes('\n') ? `$$\n${nuevo}\n$$` : envolverFormula(nuevo, modo);
          ed.replaceRange(envoltura, ed.offsetToPos(desde), ed.offsetToPos(desde + original.length));
        },
      }).open();
    }, tr('Visual'));
    boton(barra, 'code-2', tr('Ver y editar el código LaTeX'), () => {
      this.cerrarBarraFormula();
      const p = ed.offsetToPos(f.desde + (f.bloque ? 2 : 1));
      ed.setCursor(p);
      ed.focus();
    }, tr('Código'));
    // Cambiar cómo se ve en la nota sin reescribirla: $…$ · $\displaystyle …$ · $$…$$
    const actual = modoDeFormula(f);
    barra.createSpan('cuaderno-barra-sep');
    for (const [modo, texto, titulo] of [
      ['frase', '$x$', tr('Pequeña, dentro de la frase ($…$)')],
      ['grande', tr('Grande'), tr('Grande pero dentro de la frase ($\\displaystyle …$)')],
      ['aparte', '$$', tr('Aparte, en su propio bloque ($$…$$)')],
    ]) {
      const b = boton(barra, null, titulo, () => {
        this.cerrarBarraFormula();
        if (modo === actual) return;
        const t = ed.getValue();
        const desde = t.slice(f.desde, f.hasta) === original ? f.desde : t.indexOf(original);
        if (desde < 0) { new Notice(tr('La fórmula cambió; vuelve a hacer clic en ella.')); return; }
        ed.replaceRange(envolverFormula(f.tex, modo), ed.offsetToPos(desde), ed.offsetToPos(desde + original.length));
      }, texto);
      if (modo === actual) b.addClass('is-active');
    }
    const r = m.getBoundingClientRect();
    const b = barra.getBoundingClientRect();
    const arriba = r.top - b.height - 6 > 40;
    barra.style.top = (arriba ? r.top - b.height - 6 : r.bottom + 6) + 'px';
    barra.style.left = Math.max(8, Math.min(window.innerWidth - b.width - 8, r.right - b.width)) + 'px';
    this.barraFormula = { barra, m };
    visual.focus({ preventScroll: true });
  }

  cerrarBarraFormula() {
    if (!this.barraFormula) return;
    this.barraFormula.barra.remove();
    this.barraFormula.m.removeClass('cuaderno-formula-marcada');
    this.barraFormula = null;
  }

  /* --- Imágenes con texto alrededor --- */

  imagenDeNota(el) {
    if (!el || !el.closest) return null;
    // Los tableros de Excalidraw se ven como <svg class="excalidraw-svg">; se tratan igual que una imagen.
    const img = el.closest('.internal-embed.image-embed img, .internal-embed.image-embed svg.excalidraw-svg');
    if (!img || !img.closest('.markdown-source-view, .markdown-reading-view')) return null;
    return img;
  }

  vistaDe(el) {
    for (const leaf of this.app.workspace.getLeavesOfType('markdown')) {
      if (leaf.view.containerEl.contains(el)) return leaf.view;
    }
    return null;
  }

  // Busca en el texto de la nota la incrustación ![[...]] que corresponde a la imagen.
  localizar(vista, img) {
    const emb = img.closest('.internal-embed');
    const src = emb && emb.getAttribute('src');
    if (!src) return null;
    const ed = vista.editor;
    const texto = ed.getValue();
    const candidatos = [];
    for (const m of texto.matchAll(new RegExp(RE_EMB.source, 'g'))) {
      if (m[1] + m[2] === src || m[1] === src.split('#')[0]) candidatos.push({ desde: m.index, hasta: m.index + m[0].length, texto: m[0] });
    }
    if (!candidatos.length) return null;
    const cm = ed.cm;
    if (cm && vista.getMode() === 'source') {
      try {
        const pos = cm.posAtDOM(emb);
        candidatos.sort((a, b) => Math.abs(a.desde - pos) - Math.abs(b.desde - pos));
      } catch (_) { /* sin posición: el primero vale */ }
    }
    return candidatos[0];
  }

  cambiarImagen(vista, img, cambio) {
    const loc = this.localizar(vista, img);
    if (!loc) { new Notice(tr('No encuentro esa imagen en el texto de la nota.')); return; }
    const e = leerEmb(loc.texto);
    Object.assign(e, cambio);
    const ed = vista.editor;
    ed.replaceRange(escribirEmb(e), ed.offsetToPos(loc.desde), ed.offsetToPos(loc.hasta));
  }

  /* --- Imágenes lado a lado ---
     Dos incrustaciones en el mismo renglón de texto se ven una junto a otra (en lectura y en
     edición). «fila» solo les da separación y las alinea por arriba; el ancho se reparte para
     que quepan en el ancho de la nota. */

  // El renglón de la nota donde está la imagen y todas las incrustaciones que hay en él.
  filaDe(vista, img) {
    const loc = this.localizar(vista, img);
    if (!loc) return null;
    const ed = vista.editor;
    const n = ed.offsetToPos(loc.desde).line;
    const texto = ed.getLine(n);
    const embs = [...texto.matchAll(new RegExp(RE_EMB.source, 'g'))].map((m) => ({ i: m.index, f: m.index + m[0].length, texto: m[0] }));
    const yo = embs.findIndex((e) => ed.posToOffset({ line: n, ch: e.i }) === loc.desde);
    return { n, texto, embs, yo };
  }

  anchoNota(vista) {
    const c = vista.containerEl.querySelector(vista.getMode() === 'source' ? '.cm-content' : '.markdown-preview-sizer');
    return Math.max(300, Math.floor((c && c.getBoundingClientRect().width) || 700) - 8);
  }

  // Reescribe el renglón con las incrustaciones en fila y el ancho repartido.
  escribirFila(vista, n, prefijo, embs, extra = '') {
    const hueco = 12, total = this.anchoNota(vista);
    const cada = Math.floor((total - hueco * (embs.length - 1)) / embs.length);
    const partes = embs.map((t) => {
      const e = leerEmb(t);
      if (embs.length > 1) {
        e.lado = 'fila';
        const actual = e.ancho ? parseInt(e.ancho, 10) : Infinity;
        if (actual > cada) e.ancho = String(cada);
      } else if (e.lado === 'fila') e.lado = null;
      return escribirEmb(e);
    });
    const ed = vista.editor;
    ed.replaceRange(prefijo + partes.join(' ') + extra, { line: n, ch: 0 }, { line: n, ch: ed.getLine(n).length });
  }

  juntarImagen(vista, img) {
    const fila = this.filaDe(vista, img);
    if (!fila) { new Notice(tr('No encuentro esa imagen en el texto de la nota.')); return; }
    const ed = vista.editor;
    const prefijo = prefijoCita(fila.texto);
    let embs = fila.embs.map((e) => e.texto);
    let ultima = fila.n;
    if (fila.yo < fila.embs.length - 1) {
      // ya hay otra a su derecha en el mismo renglón: basta con repartir el ancho
    } else {
      // la siguiente imagen tiene que venir justo después, solo con líneas vacías en medio
      let m = fila.n + 1;
      while (m < ed.lineCount() && !ed.getLine(m).replace(/^[\s>]*/, '')) m++;
      const sig = m < ed.lineCount() ? ed.getLine(m) : '';
      const solo = sig.replace(/^[\s>]*/, '');
      const otras = [...solo.matchAll(new RegExp(RE_EMB.source, 'g'))].map((x) => x[0]);
      if (!otras.length || solo.replace(new RegExp(RE_EMB.source, 'g'), '').trim()) {
        new Notice(tr('Pon otra imagen justo debajo de esta y vuelve a probar.'));
        return;
      }
      embs = embs.concat(otras);
      ultima = m;
    }
    const resto = fila.texto.slice(fila.embs[fila.embs.length - 1].f);
    if (ultima !== fila.n) ed.replaceRange('', { line: fila.n, ch: ed.getLine(fila.n).length }, { line: ultima, ch: ed.getLine(ultima).length });
    this.escribirFila(vista, fila.n, prefijo, embs, resto.trim() ? resto : '');
    this.deseleccionar();
  }

  separarImagen(vista, img) {
    const fila = this.filaDe(vista, img);
    if (!fila || fila.embs.length < 2) return;
    const prefijo = prefijoCita(fila.texto);
    const yo = fila.embs[fila.yo].texto;
    const otras = fila.embs.filter((_, k) => k !== fila.yo).map((e) => e.texto);
    const e = leerEmb(yo);
    if (e.lado === 'fila') e.lado = null;
    this.escribirFila(vista, fila.n, prefijo, otras);
    const ed = vista.editor;
    ed.replaceRange('\n' + prefijo + '\n' + prefijo + escribirEmb(e), { line: fila.n, ch: ed.getLine(fila.n).length });
    this.deseleccionar();
  }

  menuImagen(ev) {
    const enMarco = this.sel && ev.target.closest && ev.target.closest('.cuaderno-marco');
    const img = enMarco ? this.sel.img : this.imagenDeNota(ev.target);
    if (!img) return;
    const vista = enMarco ? this.sel.vista : this.vistaDe(img);
    if (!vista) return;
    ev.preventDefault();
    ev.stopPropagation();
    const menu = new Menu();
    const op = (titulo, icono, cambio) => menu.addItem((i) => i.setTitle(titulo).setIcon(icono).onClick(() => this.cambiarImagen(vista, img, cambio)));
    op(tr('Texto alrededor, imagen a la izquierda'), 'align-left', { lado: 'izquierda' });
    op(tr('Texto alrededor, imagen a la derecha'), 'align-right', { lado: 'derecha' });
    op(tr('Centrada, sin texto al lado'), 'align-center', { lado: 'centro' });
    op(tr('En línea (normal)'), 'text', { lado: null });
    menu.addSeparator();
    menu.addItem((i) => i.setTitle(tr('Poner al lado de la imagen siguiente')).setIcon('columns-2').onClick(() => this.juntarImagen(vista, img)));
    if (this.filaDe(vista, img)?.embs.length > 1) {
      menu.addItem((i) => i.setTitle(tr('Sacar de la fila de imágenes')).setIcon('rows-2').onClick(() => this.separarImagen(vista, img)));
    }
    menu.addSeparator();
    op(tr('Pequeña'), 'minimize-2', { ancho: '200' });
    op(tr('Mediana'), 'square', { ancho: '350' });
    op(tr('Grande'), 'maximize-2', { ancho: '550' });
    const src = img.closest('.internal-embed').getAttribute('src') || '';
    const f = this.app.metadataCache.getFirstLinkpathDest(src.split('#')[0], vista.file.path);
    if (f) {
      menu.addSeparator();
      if (this.esTablero(f)) {
        menu.addItem((i) => i.setTitle(tr('Abrir el tablero para dibujar')).setIcon('presentation').onClick(() => this.app.workspace.getLeaf('split').openFile(f)));
      } else if (this.esDibujo(f)) {
        menu.addItem((i) => i.setTitle(tr('Editar lámina (o doble clic en ella)')).setIcon('pencil').onClick(() => new LaminaModal(this, f).open()));
      } else {
        // Se crea una copia anotada y la nota pasa a mostrarla; la imagen original no se toca.
        const ancho = String(Math.round(img.getBoundingClientRect().width));
        menu.addItem((i) => i.setTitle(tr('Escribir o dibujar encima')).setIcon('type').onClick(() => new LaminaModal(this, null, {
          imagen: f,
          alGuardar: (nuevo) => this.cambiarImagen(vista, img, { ruta: nuevo.path, sub: '', ancho }),
        }).open()));
      }
    }
    menu.addSeparator();
    menu.addItem((i) => {
      i.setTitle(tr('Eliminar imagen')).setIcon('trash-2').onClick(() => this.eliminarImagen(vista, img));
      if (i.setWarning) i.setWarning(true);
    });
    menu.showAtMouseEvent(ev);
  }

  /* Imagen seleccionada: marco con tiradores que la sigue aunque el editor la vuelva a pintar. */

  seleccionar(img, vista) {
    this.deseleccionar();
    const marco = document.body.createDiv('cuaderno-marco');
    marco.createDiv('cuaderno-asa'); // zona de agarre más grande que la imagen
    const borrar = marco.createEl('button', { cls: 'cuaderno-borrar', attr: { 'aria-label': tr('Eliminar imagen'), title: tr('Eliminar imagen') } });
    setIcon(borrar, 'trash-2');
    borrar.addEventListener('pointerdown', (e) => { e.preventDefault(); e.stopPropagation(); });
    borrar.addEventListener('click', () => this.eliminarImagen(this.sel.vista, this.sel.img));
    for (const esq of ['nw', 'ne', 'sw', 'se']) {
      const t = marco.createDiv({ cls: tr('cuaderno-tirador ') + esq });
      t.addEventListener('pointerdown', (e) => this.redimensionar(e, esq));
    }
    marco.createDiv({
      cls: 'cuaderno-ayuda',
      text: vista.getMode() === 'source'
        ? tr('Arrastra para mover · esquinas: tamaño · Supr o 🗑: eliminar · clic derecho: más')
        : tr('Esquinas: tamaño · clic derecho: más (para moverla, pasa a modo edición)'),
    });
    this.sel = { img, vista, marco, src: img.closest('.internal-embed').getAttribute('src') };
    const seguir = () => {
      if (!this.sel) return;
      this.colocarMarco();
      if (this.sel) this.sel.raf = requestAnimationFrame(seguir);
    };
    seguir();
  }

  colocarMarco() {
    const s = this.sel;
    if (!s.img.isConnected) {
      const otra = this.buscarImagen(s.vista, s.src);
      if (!otra) { this.deseleccionar(); return; }
      s.img = otra;
    }
    const r = s.img.getBoundingClientRect();
    if (!r.width) { s.marco.style.display = 'none'; return; }
    Object.assign(s.marco.style, { display: '', left: r.left + 'px', top: r.top + 'px', width: r.width + 'px', height: r.height + 'px' });
    const zona = s.vista.containerEl.querySelector(s.vista.getMode() === 'source' ? '.cm-scroller' : '.markdown-preview-view');
    const z = zona && zona.getBoundingClientRect();
    if (z && z.height) {
      let arriba = z.top;
      for (const b of s.vista.containerEl.querySelectorAll('.view-header, [class*="oolbar"]')) {
        const rb = b.getBoundingClientRect();
        if (rb.height && rb.height < 80 && rb.bottom > arriba && rb.top < z.top + 120) arriba = rb.bottom;
      }
      s.marco.style.clipPath = `inset(${arriba - r.top}px ${r.right - z.right}px ${r.bottom - z.bottom}px ${z.left - r.left}px)`;
    }
  }

  buscarImagen(vista, src) {
    for (const e of vista.containerEl.querySelectorAll('.internal-embed.image-embed')) {
      if (e.getAttribute('src') === src) { const i = e.querySelector('img, svg.excalidraw-svg'); if (i) return i; }
    }
    return null;
  }

  deseleccionar() {
    if (!this.sel) return;
    cancelAnimationFrame(this.sel.raf);
    this.sel.marco.remove();
    this.sel = null;
  }

  reseleccionar(vista, src) {
    setTimeout(() => { const i = this.buscarImagen(vista, src); if (i) this.seleccionar(i, vista); }, 200);
  }

  teclaImagen(ev) {
    if (!this.sel) return;
    // escribiendo en otro sitio (calculadora, buscador, una ventana…): la imagen no se toca
    const t = ev.target;
    if (document.querySelector('.modal-container') || (t && (t.closest && t.closest('input, textarea, math-field, [contenteditable="true"]') || t.tagName === 'MATH-FIELD'))) {
      if (ev.key === 'Delete' || ev.key === 'Backspace') { this.deseleccionar(); }
      return;
    }
    if (ev.key === 'Escape') { this.deseleccionar(); return; }
    if (ev.key === 'Delete' || ev.key === 'Backspace') {
      ev.preventDefault();
      ev.stopPropagation();
      this.eliminarImagen(this.sel.vista, this.sel.img);
    }
  }

  // Quita la imagen de la nota. Si era un recorte o dibujo de Cuaderno que ya no se usa
  // en ningún otro sitio, el archivo va a la papelera (se puede recuperar).
  async eliminarImagen(vista, img) {
    const loc = this.localizar(vista, img);
    this.deseleccionar();
    if (!loc) { new Notice(tr('No encuentro esa imagen en el texto de la nota.')); return; }
    const ed = vista.editor;
    const doc = { lineAt: (o) => { const l = ed.offsetToPos(o).line; const t = ed.getLine(l); const from = ed.posToOffset({ line: l, ch: 0 }); return { from, to: from + t.length, text: t }; }, length: ed.getValue().length, sliceString: (a, b) => ed.getRange(ed.offsetToPos(a), ed.offsetToPos(b)) };
    const r = this.rangoParaQuitar(doc, loc);
    ed.replaceRange('', ed.offsetToPos(r.from), ed.offsetToPos(r.to));

    const ruta = leerEmb(loc.texto).ruta;
    const archivo = this.app.metadataCache.getFirstLinkpathDest(ruta, vista.file.path);
    if (!archivo || !archivo.path.startsWith(this.carpeta('adjuntos') + '/')) { new Notice(tr('Imagen quitada de la nota.')); return; }
    await new Promise((ok) => setTimeout(ok, 600)); // que se guarde la nota antes de contar enlaces
    const usos = this.app.vault.getFiles().filter((f) => f !== archivo && ['md', 'canvas'].includes(f.extension));
    for (const f of usos) {
      if ((await this.app.vault.cachedRead(f)).includes(archivo.name)) { new Notice(tr('Imagen quitada de la nota (se usa en otra nota u hoja).')); return; }
    }
    await this.app.fileManager.trashFile(archivo);
    new Notice(tr('Imagen eliminada (está en la papelera por si la necesitas).'));
  }

  // Tirar de una esquina: cambia el ancho (el alto sigue la proporción).
  redimensionar(ev, esq) {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    const { vista } = this.sel;
    const r0 = this.sel.img.getBoundingClientRect();
    const x0 = ev.clientX;
    const signo = esq.includes('w') ? -1 : 1;
    let w = Math.round(r0.width);
    const mover = (e) => {
      w = Math.max(40, Math.round(r0.width + signo * (e.clientX - x0)));
      if (!this.sel) return;
      this.sel.img.style.width = w + 'px';
      this.sel.img.style.maxWidth = 'none';
      this.sel.img.style.height = 'auto';
    };
    const soltar = () => {
      window.removeEventListener('pointermove', mover, true);
      window.removeEventListener('pointerup', soltar, true);
      if (!this.sel) return;
      const { img, src } = this.sel;
      this.cambiarImagen(vista, img, { ancho: String(w) });
      img.style.width = img.style.maxWidth = img.style.height = '';
      this.reseleccionar(vista, src);
    };
    window.addEventListener('pointermove', mover, true);
    window.addEventListener('pointerup', soltar, true);
  }

  cursorImagen(ev) {
    const img = this.imagenDeNota(ev.target);
    if (img) img.style.cursor = img.closest('.markdown-source-view') ? 'grab' : 'pointer';
  }

  // Clic: selecciona. Arrastrar (modo edición): la suelta junto a la palabra que elijas;
  // el tercio izquierdo/central/derecho de la columna decide cómo queda respecto al texto.
  arrastrarImagen(ev) {
    if (ev.button !== 0 || ev.ctrlKey || ev.metaKey) return;
    const enMarco = ev.target.closest && ev.target.closest('.cuaderno-marco');
    if (enMarco && !ev.target.classList.contains('cuaderno-asa')) return; // tiradores
    const img = enMarco ? this.sel.img : this.imagenDeNota(ev.target);
    if (!img) { this.deseleccionar(); return; }
    const vista = enMarco ? this.sel.vista : this.vistaDe(img);
    if (!vista) return;
    ev.preventDefault();
    ev.stopPropagation();

    const cm = vista.getMode() === 'source' && vista.editor.cm;
    const src = img.closest('.internal-embed').getAttribute('src');
    const x0 = ev.clientX, y0 = ev.clientY;
    const r0 = img.getBoundingClientRect();
    let movido = false, destino = null, fantasma = null, cursor = null;

    const mover = (e) => {
      if (!cm) return;
      if (!movido && Math.hypot(e.clientX - x0, e.clientY - y0) < 5) return;
      if (!movido) {
        movido = true;
        this.deseleccionar();
        img.style.opacity = '0.35';
        fantasma = document.body.createDiv('cuaderno-fantasma');
        cursor = document.body.createDiv('cuaderno-cursor');
      }
      const doc = cm.state.doc;
      let pos = cm.posAtCoords({ x: e.clientX, y: e.clientY }, false);
      const linea = doc.lineAt(pos);
      let i = pos - linea.from;
      while (i > 0 && !/\s/.test(linea.text[i - 1])) i--; // al principio de la palabra
      pos = linea.from + i;
      const zona = cm.contentDOM.getBoundingClientRect();
      const tercio = (e.clientX - zona.left) / zona.width;
      const lado = tercio < 1 / 3 ? 'izquierda' : tercio > 2 / 3 ? 'derecha' : 'centro';
      if (lado === 'centro') pos = linea.from;
      destino = { pos, lado };

      const c = cm.coordsAtPos(pos) || { top: e.clientY, bottom: e.clientY + 20, left: e.clientX };
      const w = lado === 'centro' ? Math.min(r0.width, zona.width) : Math.min(r0.width, zona.width * 0.6);
      const izq = lado === 'izquierda' ? zona.left : lado === 'derecha' ? zona.right - w : zona.left + (zona.width - w) / 2;
      Object.assign(fantasma.style, { top: c.top + 'px', left: izq + 'px', width: w + 'px', height: r0.height * (w / r0.width) + 'px' });
      fantasma.setText(lado === 'centro' ? tr('Centrada') : lado === 'izquierda' ? tr('Texto a la derecha') : tr('Texto a la izquierda'));
      Object.assign(cursor.style, { top: c.top + 'px', left: c.left - 1 + 'px', height: c.bottom - c.top + 'px' });
    };

    const soltar = () => {
      window.removeEventListener('pointermove', mover, true);
      window.removeEventListener('pointerup', soltar, true);
      img.style.opacity = '';
      if (fantasma) fantasma.remove();
      if (cursor) cursor.remove();
      if (!movido) {
        // segundo clic seguido sobre la misma lámina: abrir el editor
        const ahora = Date.now();
        if (this.ultimoClic && this.ultimoClic.src === src && ahora - this.ultimoClic.t < 450) {
          this.ultimoClic = null;
          const f = this.app.metadataCache.getFirstLinkpathDest((src || '').split('#')[0], vista.file.path);
          if (f && this.esDibujo(f)) { this.deseleccionar(); new LaminaModal(this, f).open(); return; }
        }
        this.ultimoClic = { src, t: ahora };
        this.seleccionar(img, vista);
        return;
      }
      if (destino) { this.moverImagen(vista, img, destino); this.reseleccionar(vista, src); }
    };

    window.addEventListener('pointermove', mover, true);
    window.addEventListener('pointerup', soltar, true);
  }

  // Qué hay que borrar para quitar la imagen de su sitio actual.
  rangoParaQuitar(doc, loc) {
    const linea = doc.lineAt(loc.desde);
    if (linea.text.slice(prefijoCita(linea.text).length).trim() === loc.texto) return { from: linea.from, to: Math.min(doc.length, linea.to + 1) };
    let from = loc.desde, to = loc.hasta;
    if (doc.sliceString(to, to + 1) === ' ') to++;
    else if (from > linea.from && doc.sliceString(from - 1, from) === ' ') from--;
    return { from, to };
  }

  moverImagen(vista, img, { pos, lado }) {
    const loc = this.localizar(vista, img);
    if (!loc) return;
    const cm = vista.editor.cm;
    const doc = cm.state.doc;
    const e = leerEmb(loc.texto);
    e.lado = lado;
    if (!e.ancho) e.ancho = String(Math.round(img.getBoundingClientRect().width) || 300);
    const nuevo = escribirEmb(e);
    const quitar = this.rangoParaQuitar(doc, loc);

    // Soltada encima de sí misma: solo cambia el lado.
    if (pos >= quitar.from && pos <= quitar.to) {
      cm.dispatch({ changes: { from: loc.desde, to: loc.hasta, insert: nuevo } });
      return;
    }
    const linea = doc.lineAt(pos);
    const pre = prefijoCita(linea.text);
    const inicio = linea.from + pre.length;
    const resto = linea.text.slice(pre.length);
    if (pos < inicio) pos = inicio;
    // Nunca dentro de una fórmula $...$: se lleva al principio de la fórmula.
    const antes = linea.text.slice(0, pos - linea.from);
    if ((antes.match(/\$/g) || []).length % 2 === 1) pos = linea.from + antes.lastIndexOf('$');
    let insert;
    if (/^\s*#{1,6}\s/.test(resto)) { pos = linea.to; insert = '\n' + pre + nuevo; } // un título no se parte: va debajo
    else if (lado === 'centro' || resto.trim() === '' || /^\s*(\[!|\$\$|```|\|)/.test(resto)) { pos = inicio; insert = nuevo + '\n' + pre; }
    else if (pos === inicio) insert = nuevo;
    else insert = (doc.sliceString(pos - 1, pos) === ' ' ? '' : ' ') + nuevo + ' ';
    if (pos > quitar.from && pos < quitar.to) {
      cm.dispatch({ changes: { from: loc.desde, to: loc.hasta, insert: nuevo } });
      return;
    }
    cm.dispatch({ changes: [quitar, { from: pos, insert }] });
  }
};

const FORMATOS = [
  ['subrayar-amarillo', tr('Subrayar normal (marcador verde suave)')],
  ['subrayar-verde', tr('Subrayar en verde')],
  ['subrayar-azul', tr('Subrayar en azul')],
  ['subrayar-rosa', tr('Subrayar en rosa')],
  ['letra-roja', tr('Letra roja')],
  ['letra-azul', tr('Letra azul')],
  ['negrita', tr('Negrita')],
  ['quitar-formato', tr('Quitar subrayado y color')],
];

const FORMATO_HTML = {
  'subrayar-amarillo': '==$==',
  'subrayar-verde': '<mark style="background:#b7f0c0">$</mark>',
  'subrayar-azul': '<mark style="background:#bfe0ff">$</mark>',
  'subrayar-rosa': '<mark style="background:#ffc8e3">$</mark>',
  'letra-roja': '<span style="color:#d62828">$</span>',
  'letra-azul': '<span style="color:#1e5bd8">$</span>',
  'negrita': '**$**',
};
