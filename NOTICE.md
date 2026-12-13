# Licenses and notices

**This file is a summary, not legal advice. Read the linked licenses before you publish or sell anything.**

## The model is AGPL-3.0

`models/yolov8n.onnx` and `yolov8n.pt` are YOLOv8n weights from Ultralytics, licensed under the
[GNU AGPL-3.0](https://www.gnu.org/licenses/agpl-3.0.html) (the file's own metadata says the same). The AGPL has a
network clause: if you run a modified version of AGPL software and let people use it over a network, you must offer
them the corresponding source. Ultralytics also sells an Enterprise License for closed-source or commercial use.
Because this site ships the model to the visitor's browser, treat the whole deployed project as covered by the AGPL
unless you have a different license for the model. A public demo or portfolio project with its source published on
GitHub is the simple, compliant case.

## This project's own code

No license has been chosen for the code in this repository yet. Until you add a `LICENSE` file, nobody else has
permission to reuse it. If the repository is public and ships the AGPL model, **AGPL-3.0** is the least
surprising choice; permissive licenses (MIT, Apache-2.0) are fine for the code alone but do not change the model's terms.

## Bundled third-party files (all in `vendor/`, served from this site)

| Component | Version | License | Files |
|---|---|---|---|
| ONNX Runtime Web (Microsoft) | 1.17.3 | MIT | `vendor/ort/` (`ort.min.js`, `ort.webgpu.min.js`, `ort-wasm-simd.wasm`, `ort-wasm-simd.jsep.wasm`, `ort-wasm-simd-threaded.wasm`) |
| Chart.js | 4.4.7 | MIT | `vendor/chart/` (license in `LICENSE.md`) |
| Hanken Grotesk (font) | – | SIL Open Font License 1.1 | `vendor/fonts/` (license in `LICENSE`) |

Python tooling (`export_model.py`) uses `ultralytics` (AGPL-3.0) and `onnx` (Apache-2.0); it is not part of the deployed site.
