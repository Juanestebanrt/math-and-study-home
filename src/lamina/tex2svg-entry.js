// Motor de fórmulas aislado: LaTeX -> SVG autónomo (trazos, sin fuentes externas).
// No toca window.MathJax, así que no interfiere con el MathJax que usa Obsidian.
import { mathjax } from 'mathjax-full/js/mathjax.js';
import { TeX } from 'mathjax-full/js/input/tex.js';
import { SVG } from 'mathjax-full/js/output/svg.js';
import { liteAdaptor } from 'mathjax-full/js/adaptors/liteAdaptor.js';
import { RegisterHTMLHandler } from 'mathjax-full/js/handlers/html.js';
import { AllPackages } from 'mathjax-full/js/input/tex/AllPackages.js';

const adaptor = liteAdaptor();
RegisterHTMLHandler(adaptor);
const paquetes = AllPackages.filter((p) => !['autoload', 'require', 'bussproofs'].includes(p));
const doc = mathjax.document('', {
  InputJax: new TeX({
    packages: paquetes,
    macros: {
      sen: '\\operatorname{sen}', tg: '\\operatorname{tg}', cotg: '\\operatorname{cotg}', cosec: '\\operatorname{cosec}',
      arcsen: '\\operatorname{arcsen}', placeholder: ['{#2}', 2, ''], differentialD: 'd', exponentialE: 'e', imaginaryI: 'i', degree: '^{\\circ}', arctg: '\\operatorname{arctg}', senh: '\\operatorname{senh}', tgh: '\\operatorname{tgh}',
    },
  }),
  OutputJax: new SVG({ fontCache: 'none' }),
});

// Devuelve { svg, w, h, base } en unidades de "em" (w, h) y base = profundidad bajo la línea base (em).
// error: texto del error si la fórmula no es válida.
export function tex2svg(latex, display) {
  const nodo = doc.convert(latex || '', { display: !!display, em: 16, ex: 8, containerWidth: 80 * 16 });
  let svg = adaptor.innerHTML(nodo);
  const err = /data-mjx-error="([^"]*)"/.exec(svg) || /<g data-mml-node="merror"[^>]*title="([^"]*)"/.exec(svg);
  const vb = /viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/.exec(svg);
  const [x0, y0, w, h] = vb ? vb.slice(1).map(Number) : [0, 0, 0, 0];
  // y0 es negativo: altura sobre la línea base. La profundidad es h + y0.
  svg = svg.replace(/ style="[^"]*"/, '').replace(/ role="img"| focusable="false"| aria-hidden="true"/g, '');
  return { svg, x0: x0 / 1000, y0: y0 / 1000, w: w / 1000, h: h / 1000, error: err ? err[1] : (/data-mml-node="mtext" fill="red"/.test(svg) ? 'Hay un comando que no existe (sale en rojo)' : null) };
}
