# Third-party software

The released `main.js` and `styles.css` bundle the following open-source components.

| Component | Used for | License |
|---|---|---|
| [MathJax](https://github.com/mathjax/MathJax-src) 3.2 (`mathjax-full`) | Rendering formulas inside drawings (LaTeX → SVG) | Apache License 2.0 |
| [MathLive](https://github.com/arnog/mathlive) 0.101 | Visual formula editor | MIT License |
| [KaTeX](https://github.com/KaTeX/KaTeX) fonts | Math fonts used by the visual editor (embedded in `styles.css`) | MIT License (KaTeX); fonts under the SIL Open Font License 1.1 |

The full license texts are available in each project's repository. No component was modified,
except for packaging them into a single file with esbuild.
