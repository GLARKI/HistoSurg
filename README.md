# HistoSurg

**In focus, even when the probe isn't.**

Live demo: <https://glarki.github.io/HistoSurg/>

An interactive concept mock-up. Your finger (or mouse) is a confocal endomicroscopy (pCLE) probe on a brain phantom, and the tissue read-out appears inside the surgical microscope view. Two use cases:

1. **Biopsy site.** Probe the planned target before the sample is taken, and sample only where pCLE confirms viable tumour.
2. **Margin check.** 5-ALA fluorescence fades at the edge. Trace the edge with the probe until the resection line is confirmed.

Works on phones, tablets and laptops. No build step, no dependencies: plain HTML, CSS and JavaScript.

## How to use it

- Touch (or click and hold) the tissue and hold still. A pin stays on every spot you checked.
- Move slowly. Fast movement lifts the probe, the image blurs and the confidence drops.
- **Lift probe** (slider, or scroll wheel) pulls the probe away from the tissue.
- **Contact-only** switches to a classifier that never saw a blurred image. Lift the probe over tumour and see what it claims.
- The chips are the voice commands. Tap them, or switch on **Voice** and say them (Web Speech API, experimental).
- **Auto demo** plays a scripted probe. `?case=margin` opens the second case, `?demo` starts the demo.
- Keys: `1` `2` case · `F` fluorescence · `E` enlarge · `C` clear · `M` classifier · `D` demo · `↑` `↓` lift.

## What is real and what is not

- **Real:** the microscope images are our own recordings of brain phantoms. The pCLE images are our own frames of three tissue proxies (two sponges and paper).
- **Scripted:** the position of the "tumour", every class and percentage, and the fluorescence (a colour transform of the red phantom structure). The blur follows a simple defocus model. No classifier runs in the page.
- The labels tumour, healthy and necrosis are assigned to the proxies for illustration only. This is a student concept, not a medical device.

## Files

| Path | What |
|---|---|
| `index.html`, `css/style.css`, `js/app.js` | The page |
| `js/scenes.js` | Generated: hidden tissue maps and outlines of the two scenes |
| `assets/` | Scene stills, simulated 5-ALA view, pCLE sprite sheets, icons |
| `tools/build_assets.py` | Regenerates `assets/` and `js/scenes.js` from the raw recordings (needs OpenCV, NumPy, Pillow, ffmpeg) |
| `sw.js`, `manifest.webmanifest` | Offline fallback and "add to home screen" |

Run locally: `python3 -m http.server` in this folder, then open <http://localhost:8000>.

## Who

Group 3 of the Hamlyn Winter School on Surgical Imaging and Vision 2026, London: Hela Hałas, Micol Bracco, Leon Kehler, Gijs Luijten. Project repository: <https://github.com/leonkeh/hws_group3>.
