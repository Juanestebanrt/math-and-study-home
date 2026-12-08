// Construye la extensión: un solo main.js (con la Lámina, MathJax y MathLive dentro) y un
// styles.css con las letras matemáticas incluidas. Uso: node build.mjs [--dev]
import esbuild from 'esbuild';
import fs from 'fs';

const dev = process.argv.includes('--dev');
fs.mkdirSync('dist', { recursive: true });

await esbuild.build({
  entryPoints: ['src/main.js'],
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: 'es2020',
  external: ['obsidian', 'electron', '@codemirror/*', '@lezer/*'],
  outfile: 'dist/main.js',
  minify: !dev,
  legalComments: 'eof',
  logLevel: 'warning',
  define: { PACKAGE_VERSION: '"3.2.2"' }, // MathJax: así no busca su package.json en disco
  banner: { js: '/* Math and Study Home — Obsidian plugin by RT. MIT License. Source: see README. Bundles MathJax (Apache-2.0) and MathLive (MIT). */' },
});

// Letras KaTeX que usa el editor visual (MathLive), metidas en el CSS: así no hacen falta archivos aparte.
const caras = [
  ['AMS', 'Regular'], ['Caligraphic', 'Bold'], ['Caligraphic', 'Regular'], ['Fraktur', 'Bold'], ['Fraktur', 'Regular'],
  ['Main', 'Bold'], ['Main', 'BoldItalic'], ['Main', 'Italic'], ['Main', 'Regular'], ['Math', 'BoldItalic'], ['Math', 'Italic'],
  ['SansSerif', 'Bold'], ['SansSerif', 'Italic'], ['SansSerif', 'Regular'], ['Script', 'Regular'],
  ['Size1', 'Regular'], ['Size2', 'Regular'], ['Size3', 'Regular'], ['Size4', 'Regular'], ['Typewriter', 'Regular'],
];
const fuentes = caras.map(([fam, var_]) => {
  const datos = fs.readFileSync(`fonts/KaTeX_${fam}-${var_}.woff2`).toString('base64');
  const peso = var_.includes('Bold') ? 700 : 400;
  const estilo = var_.includes('Italic') ? 'italic' : 'normal';
  return `@font-face{font-family:KaTeX_${fam};src:url(data:font/woff2;base64,${datos}) format("woff2");font-weight:${peso};font-style:${estilo};font-display:block}`;
}).join('\n');
fs.writeFileSync('dist/styles.css', fs.readFileSync('src/styles.css', 'utf8') + '\n/* ---- Letras matemáticas KaTeX (MIT) para el editor visual ---- */\n' + fuentes + '\n');
fs.copyFileSync('manifest.json', 'dist/manifest.json');
// Copia personal opcional (id «cuaderno»), solo si existe manifest.cuaderno.json
if (fs.existsSync('manifest.cuaderno.json')) {
  fs.mkdirSync('dist-cuaderno', { recursive: true });
  for (const f of ['main.js', 'styles.css']) fs.copyFileSync('dist/' + f, 'dist-cuaderno/' + f);
  fs.copyFileSync('manifest.cuaderno.json', 'dist-cuaderno/manifest.json');
}
const tam = (f) => (fs.statSync(f).size / 1024).toFixed(0) + ' KB';
console.log('main.js', tam('dist/main.js'), '· styles.css', tam('dist/styles.css'));
