# Math and Study Home

**Study math and physics in Obsidian without fighting LaTeX.** A visual formula editor, a drawing board
for diagrams and graphs (with smart alignment guides, a paint bucket and AI-described figures), a PDF
reader you can clip from, Word-like images, and a checker that finds the LaTeX Obsidian silently swallows.

The interface follows Obsidian's language: **English** or **Spanish** (*español*).

> Desktop only. No internet connection, no account and no external programs are needed: everything
> (formula engine, editor and fonts) ships inside the plugin.

![Drawing board](docs/drawing-board.png)

## Features

### Visual formula editor
- Click the **Σ** ribbon icon (or run *Insert or edit formula*) and build formulas with buttons:
  fractions, roots, integrals, limits, matrices, systems, sets (ℕ ℤ ℚ ℝ ℂ…), logic, arrows, Greek letters…
- Choose how it goes into the note: **inline** `$…$`, **big inline** `$\displaystyle …$` (full size, no gap)
  or **block** `$$…$$`. The last choice is remembered.
- **Shift+Enter** adds a new line (`\begin{gathered}`), and the **=↵** button writes steps aligned at the `=` sign.
- Ctrl+arrows jump out of fractions/roots/exponents; *Text* mode for comments with spaces.
- Works with Spanish keyboards (AltGr characters such as `|`, `\`, `@`).
- Your hand-written LaTeX is kept exactly as you wrote it if you don't change anything.
- **Click any formula in a note** (live preview): it stays rendered and a small bar offers
  **Visual** (open it in the editor) or **Code** (jump to its LaTeX).

![Formula editor](docs/formula-editor.png)

### Drawing board ("Lámina")
A canvas for diagrams that is saved as an **SVG image** in your vault and embedded in the note
(double-click the image to edit it again).
- Pencil that turns rough strokes into perfect lines, rectangles, ellipses and polygons.
- Lines, arrows (vectors), shapes, text with inline `$math$`, formulas, images.
- **Canva-like guides**: objects snap to edges, centers, equal spacing, equal sizes and symmetric positions.
- **Symmetry mode**: whatever you draw is mirrored across a movable axis.
- **Paint bucket**: fills any closed region (dashed lines count as closed; small gaps close themselves).
- Templates for physics and calculus: axes, Cartesian plane, unit circle, vector components,
  inclined plane, spring, function graph with **Riemann sums**.
- Group, lock, align, distribute, flip, duplicate; edit a single piece of a group with a second click;
  exact length and angle for lines.

### Draw with AI
Press **AI** on the board, copy the instructions into ChatGPT, Claude or Gemini and describe what you
want ("a standing wave with its nodes marked"). Paste the answer back and it is drawn. The AI only
writes a small JSON description in math units (curves `f(x)`, parametric curves, areas between curves,
lines, arrows, points, polygons, circles, LaTeX labels) — **no code is executed**; formulas go through
a safe parser. Double-click the result to tweak it. You can also just type `y = 3e^(-0.2x)sin(3x)`.

![AI panel](docs/ai-panel.png)

### Check symbols (what Obsidian swallows)
*Check symbols in this note* finds LaTeX that Obsidian renders wrong or hides: `\\` between equations
without an environment, spaces next to `$`, unpaired `$`, and `<text>` that looks like HTML.
Most problems are fixed with one click (Ctrl+Z to undo). There is also a vault-wide check.

### More
- **Book alongside**: open a PDF next to your notes and clip a region straight into the note.
- **Images like in Word**: drag them, resize from the corners, wrap text on the left or right.
- **Free-form sheets** (canvas) and **2- or 3-column sections** in notes.
- Highlight and color commands (right-click menu).
- A simple **graph bar**: one-click filters per top folder, *Colors* (one color per folder), show/hide
  unresolved notes, more/fewer labels, spread/pull topics, reset.
- Optional: start Obsidian with no tabs open; compact spacing around `$$` formulas.

![Graph bar](docs/graph-bar.png)

## Settings
- **Notes folder** — where sheets, clippings and drawings are saved.
- **Folders hidden from the graph** — left out by the graph bar's *All* button.
- **Compact block formulas**, **Start with no notes open**.

## Optional integrations
- If the **Excalidraw** plugin is enabled, an *Insert board here (Excalidraw)* command appears.
  Nothing else depends on other plugins.

## Privacy
The plugin does not connect to the internet and collects nothing. The *Draw with AI* feature only
copies text to your clipboard; you decide where to paste it.

## Building from source
```bash
npm install
node build.mjs        # writes dist/main.js, dist/styles.css, dist/manifest.json
```

## License
MIT © RT. Bundled third-party components are listed in [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

---

## En español

**Estudia matemáticas y física en Obsidian sin pelearte con LaTeX.** Editor visual de fórmulas, una
*lámina* para dibujar esquemas y gráficas (con guías de alineación, bote de pintura y figuras descritas
por IA), lector de PDF para recortar, imágenes como en Word y un revisor que encuentra el LaTeX que
Obsidian se traga.

- **Fórmulas**: botones para fracciones, integrales, matrices, conjuntos, flechas, letras griegas…
  Eliges `$…$`, `$\displaystyle …$` o `$$…$$`; Shift+Enter añade renglones; funciona con teclado español.
  Clic en una fórmula de la nota → barra con *Visual* o *Código*.
- **Lámina**: lápiz que convierte trazos en formas perfectas, guías tipo Canva, simetría, bote de pintura,
  plantillas de física y cálculo, gráficas con sumas de Riemann. Se guarda como SVG editable.
- **Dibujar con IA**: copias las instrucciones en ChatGPT, Claude o Gemini, pegas su respuesta y se dibuja.
  No se ejecuta código.
- **Revisar símbolos**: encuentra y arregla lo que Obsidian no muestra bien.
- **Libro al lado**, **imágenes como en Word**, **hojas libres**, **columnas**, **barra del grafo**.

La interfaz sale en español si Obsidian está en español.
