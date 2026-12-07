# Freehand ink demo

A **no-clone** browser demo of Freehand’s pen-stroke / ink renderer (`pen.js`) and the convenience wrappers in `ink.js`.

## Open without installing

Once GitHub Pages is enabled for this fork:

**https://cobusgreyling.github.io/FreeHand/**

Or locally:

```bash
cd demo
python3 -m http.server 8765
# open http://127.0.0.1:8765/
```

## Files

| File | Role |
|---|---|
| `index.html` | Demo UI |
| `app.js` | Scrub / replay controls |
| `pen.js` | Vendored copy of `src/freehand/web/pen.js` |
| `ink.js` | Vendored copy of `src/freehand/web/ink.js` |
| `mark.svg` | Vendored splash mark for the stroke |

Keep `pen.js` / `ink.js` in sync with `src/freehand/web/` when those change (CI checks they match).

Published from cobusgreyling/FreeHand demo/ for live hosting.
