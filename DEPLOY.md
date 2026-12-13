# Deploy to Vercel

This is a static site: no build step, no dependencies.

**Dashboard:** push this folder to GitHub, then Vercel -> Add New -> Project -> import it.
Leave Framework Preset = Other; build/output settings are already in vercel.json.
`.vercelignore` keeps the tests, scripts, archive and the 6 MB `yolov8n.pt` out of the upload.

**CLI:** `npm i -g vercel && vercel --prod` (run inside this folder).

Webcam and WebGPU both need HTTPS, which Vercel provides. Multi-threaded WebAssembly (`?threads=4`) works because
vercel.json sends the COOP/COEP headers.

After the first deploy, check on the live URL:
1. The status pill reads `yolov8n.onnx ready · WebGPU` (or `· WASM` on a machine without WebGPU).
2. Models -> *Run speed test* completes for both backends. Copy the numbers into the README table.
3. Add the URL to the top of README.md. (No live link exists until you deploy; this repo cannot do that for you.)

If the browser console shows blocked cross-origin requests, remember that COEP is `require-corp`: every file must be
served from the same origin (nothing is loaded from a CDN, keep it that way).
