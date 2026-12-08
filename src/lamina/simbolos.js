// Revisor de símbolos: encuentra en el texto de una nota lo que Obsidian "se traga" o pinta mal.
//  - $$ … \\ … $$ sin entorno: MathJax ignora ese salto y junta las ecuaciones en una sola línea.
//  - $ x $ con espacios pegados a los $: Obsidian no lo toma como fórmula y enseña los $.
//  - $ sin pareja en un párrafo: se come el texto hasta el siguiente $.
//  - < seguido de letra fuera de fórmulas: Obsidian lo toma por una etiqueta HTML y lo esconde.
// Devuelve { arreglos: [{desde, hasta, texto, motivo, linea}], avisos: [{desde, linea, motivo, muestra}] }.
import { tr } from '../i18n.js';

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

export function revisar(t) {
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

export function aplicar(t, arreglos) {
  let s = t;
  for (const r of [...arreglos].sort((x, y) => y.desde - x.desde)) s = s.slice(0, r.desde) + r.texto + s.slice(r.hasta);
  return s;
}
