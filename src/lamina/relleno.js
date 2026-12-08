// Bote de pintura: a partir de una imagen de «paredes» (las líneas dibujadas, las discontinuas como
// continuas) busca la zona cerrada que contiene un punto y devuelve su contorno como un polígono.

// Dilatación con un cuadrado de lado 2r+1 (dos pasadas separables).
export function dilatar(m, w, h, r) {
  if (r <= 0) return m.slice();
  const t = new Uint8Array(w * h), out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    const f = y * w;
    let ultimo = -1e9;
    for (let x = 0; x < w; x++) { if (m[f + x]) ultimo = x; if (x - ultimo <= r) t[f + x] = 1; }
    ultimo = 1e9;
    for (let x = w - 1; x >= 0; x--) { if (m[f + x]) ultimo = x; if (ultimo - x <= r) t[f + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let ultimo = -1e9;
    for (let y = 0; y < h; y++) { if (t[y * w + x]) ultimo = y; if (y - ultimo <= r) out[y * w + x] = 1; }
    ultimo = 1e9;
    for (let y = h - 1; y >= 0; y--) { if (t[y * w + x]) ultimo = y; if (ultimo - y <= r) out[y * w + x] = 1; }
  }
  return out;
}

// Relleno por inundación (4 vecinos) desde (sx, sy) sobre lo que no es pared.
// Devuelve { zona, toca } (toca = la zona llega al borde: no está cerrada).
export function inundar(pared, w, h, sx, sy) {
  const zona = new Uint8Array(w * h);
  if (sx < 0 || sy < 0 || sx >= w || sy >= h || pared[sy * w + sx]) return { zona, toca: false, vacia: true };
  const pila = [sy * w + sx];
  zona[sy * w + sx] = 1;
  let toca = false, n = 0;
  while (pila.length) {
    const i = pila.pop();
    n++;
    const x = i % w, y = (i - x) / w;
    if (x === 0 || y === 0 || x === w - 1 || y === h - 1) toca = true;
    if (x > 0 && !zona[i - 1] && !pared[i - 1]) { zona[i - 1] = 1; pila.push(i - 1); }
    if (x < w - 1 && !zona[i + 1] && !pared[i + 1]) { zona[i + 1] = 1; pila.push(i + 1); }
    if (y > 0 && !zona[i - w] && !pared[i - w]) { zona[i - w] = 1; pila.push(i - w); }
    if (y < h - 1 && !zona[i + w] && !pared[i + w]) { zona[i + w] = 1; pila.push(i + w); }
  }
  return { zona, toca, n };
}

// Zona rellenable alrededor de (sx, sy). hueco: radio (px) de los huecos que se cierran solos
// (extremos que casi se tocan, separaciones entre trazos). debajo: px extra que el relleno se mete
// bajo las líneas para que no quede un hilo blanco.
export function zonaCerrada(pared, w, h, sx, sy, hueco, debajo) {
  const muro = dilatar(pared, w, h, hueco);
  let { zona, toca, vacia } = inundar(muro, w, h, sx, sy);
  if (vacia) {
    // se pulsó justo encima de una línea o pegado a ella: probar alrededor
    for (let r = 1; r <= hueco + 3 && vacia; r++) {
      for (const [dx, dy] of [[r, 0], [-r, 0], [0, r], [0, -r]]) {
        const x = sx + dx, y = sy + dy;
        if (x >= 0 && y >= 0 && x < w && y < h && !muro[y * w + x]) { ({ zona, toca, vacia } = inundar(muro, w, h, x, y)); break; }
      }
    }
  }
  if (vacia) return { vacia: true };
  if (toca) return { abierta: true };
  // Recuperar lo que se comió el cierre de huecos, sin pasar al otro lado de las líneas.
  const crece = dilatar(zona, w, h, hueco + debajo);
  for (let i = 0; i < zona.length; i++) if (!zona[i] && crece[i] && muro[i]) zona[i] = 1;
  return { zona };
}

// Contornos de una máscara siguiendo los bordes entre píxeles. Devuelve anillos [[x,y],...] en
// coordenadas de píxel (esquinas). El exterior va en un sentido y los huecos en el contrario.
export function contornos(m, w, h) {
  const en = (x, y) => x >= 0 && y >= 0 && x < w && y < h && m[y * w + x] === 1;
  // aristas dirigidas con la zona a la izquierda (en coordenadas de pantalla, y hacia abajo)
  const sale = new Map(); // "x,y" -> lista de [x2,y2]
  const poner = (x1, y1, x2, y2) => { const k = x1 + ',' + y1; (sale.get(k) || sale.set(k, []).get(k)).push([x2, y2]); };
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (!en(x, y)) continue;
    if (!en(x, y - 1)) poner(x + 1, y, x, y);         // borde de arriba: hacia la izquierda
    if (!en(x - 1, y)) poner(x, y, x, y + 1);         // izquierda: hacia abajo
    if (!en(x, y + 1)) poner(x, y + 1, x + 1, y + 1); // abajo: hacia la derecha
    if (!en(x + 1, y)) poner(x + 1, y + 1, x + 1, y); // derecha: hacia arriba
  }
  const anillos = [];
  for (const [k0, lista0] of sale) {
    while (lista0.length) {
      const [sx, sy] = k0.split(',').map(Number);
      const anillo = [[sx, sy]];
      let [px, py] = [sx, sy];
      let [qx, qy] = lista0.pop();
      let seguridad = 0;
      while (!(qx === sx && qy === sy) && seguridad++ < 4e6) {
        anillo.push([qx, qy]);
        const lista = sale.get(qx + ',' + qy);
        if (!lista || !lista.length) break;
        let j = 0;
        if (lista.length > 1) {
          // en una esquina compartida, girar a la izquierda (mantiene separadas las piezas)
          const dx = qx - px, dy = qy - py;
          const izq = [dy, -dx];
          j = lista.findIndex(([nx, ny]) => nx - qx === izq[0] && ny - qy === izq[1]);
          if (j < 0) j = 0;
        }
        const [nx, ny] = lista.splice(j, 1)[0];
        px = qx; py = qy; qx = nx; qy = ny;
      }
      if (anillo.length >= 4) anillos.push(anillo);
    }
  }
  return anillos;
}

export function area(p) {
  let a = 0;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += (p[j][0] * p[i][1] - p[i][0] * p[j][1]);
  return a / 2;
}

function rdp(p, eps) {
  if (p.length < 3) return p;
  const [ax, ay] = p[0], [bx, by] = p[p.length - 1];
  const L = Math.hypot(bx - ax, by - ay) || 1;
  let max = -1, k = 0;
  for (let i = 1; i < p.length - 1; i++) {
    const d = L > 1e-9 ? Math.abs((bx - ax) * (ay - p[i][1]) - (ax - p[i][0]) * (by - ay)) / L : Math.hypot(p[i][0] - ax, p[i][1] - ay);
    if (d > max) { max = d; k = i; }
  }
  if (max <= eps) return [p[0], p[p.length - 1]];
  return rdp(p.slice(0, k + 1), eps).slice(0, -1).concat(rdp(p.slice(k), eps));
}

// Simplifica un anillo cerrado (lo parte por el punto más lejano del primero).
export function simplificarAnillo(p, eps) {
  if (p.length < 8) return p;
  let k = 0, max = -1;
  for (let i = 1; i < p.length; i++) { const d = Math.hypot(p[i][0] - p[0][0], p[i][1] - p[0][1]); if (d > max) { max = d; k = i; } }
  const a = rdp(p.slice(0, k + 1), eps), b = rdp(p.slice(k).concat([p[0]]), eps);
  return a.slice(0, -1).concat(b.slice(0, -1));
}

// Une los huecos al contorno exterior con un corte de ida y vuelta (un solo polígono que se
// pinta bien con un relleno normal y que el resto del editor ya sabe mover, voltear…).
export function unirHuecos(exterior, huecos) {
  let r = exterior.slice();
  for (const h of huecos) {
    let best = Infinity, bi = 0, bj = 0;
    for (let i = 0; i < r.length; i++) for (let j = 0; j < h.length; j++) {
      const d = (r[i][0] - h[j][0]) ** 2 + (r[i][1] - h[j][1]) ** 2;
      if (d < best) { best = d; bi = i; bj = j; }
    }
    const vuelta = h.slice(bj).concat(h.slice(0, bj + 1));
    r = r.slice(0, bi + 1).concat(vuelta, [r[bi]], r.slice(bi + 1));
  }
  return r;
}

// Todo junto: máscara de zona -> polígono (coordenadas de píxel). null si no sale nada.
export function poligonoDeZona(zona, w, h, eps = 0.9) {
  const anillos = contornos(zona, w, h).map((a) => ({ a, s: area(a) }));
  if (!anillos.length) return null;
  // el exterior es el de mayor área absoluta; los huecos tienen el signo contrario
  anillos.sort((p, q) => Math.abs(q.s) - Math.abs(p.s));
  const ext = anillos[0];
  const huecos = anillos.slice(1).filter((x) => Math.sign(x.s) !== Math.sign(ext.s) && Math.abs(x.s) > 6).map((x) => simplificarAnillo(x.a, eps));
  return unirHuecos(simplificarAnillo(ext.a, eps), huecos);
}
