# Freehand showcase

Public showcase page for [cobusgreyling/FreeHand](https://github.com/cobusgreyling/FreeHand): brand-first landing, live ink stroke demo, idea comparison, and five-minute install.

## Open locally

```bash
cd demo
python3 -m http.server 8765 --bind 127.0.0.1
# http://127.0.0.1:8765/
```

## Files

| File | Role |
|---|---|
| `index.html` | Showcase page |
| `showcase.css` | Layout and motion |
| `showcase.js` | Hero + scrub/replay controls |
| `pen.js` / `ink.js` | Vendored from `src/freehand/web/` |
| `mark.svg` | Splash mark for the stroke |

Keep `pen.js` / `ink.js` in sync with `src/freehand/web/` (Fork CI checks they match).

## Hosting

- Cursor publish: mirrored under sand-forge `freehand-ink/`
- GitHub Pages: workflow `.github/workflows/pages-demo.yml` (requires Pages enabled on the fork)

Showcase page mirrored from cobusgreyling/FreeHand demo/.
