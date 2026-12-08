// Idioma de la interfaz: el de Obsidian. En español se ven los textos originales; en cualquier
// otro idioma, la traducción inglesa (si falta alguna, sale el texto en español).
import EN from './en.js';

let ingles = null;
export function idioma() {
  if (ingles === null) {
    let l = 'en';
    if (typeof window === 'undefined') l = 'es'; // pruebas fuera de Obsidian
    else {
      // Obsidian marca su idioma en <html lang="…">; también puede estar guardado en localStorage.
      let guardado = null;
      try { guardado = window.localStorage.getItem('language'); } catch (e) { /* sin almacenamiento */ }
      const html = document.documentElement && document.documentElement.lang;
      const moment = window.moment && typeof window.moment.locale === 'function' ? window.moment.locale() : '';
      l = guardado || html || moment || 'en';
    }
    ingles = !l.toLowerCase().startsWith('es');
  }
  return ingles ? 'en' : 'es';
}

// tr("Texto {0}", valor): traduce y rellena {0}, {1}…
export function tr(texto, ...args) {
  let s = idioma() === 'en' && Object.prototype.hasOwnProperty.call(EN, texto) ? EN[texto] : texto;
  if (args.length) s = s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] === undefined ? m : String(args[+i])));
  return s;
}
