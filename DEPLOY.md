# Deploy to Vercel

This is a static site: no build step, no dependencies.

**Dashboard:** push this folder to GitHub, then Vercel -> Add New -> Project -> import it.
Leave Framework Preset = Other; build/output settings are already in vercel.json.

**CLI:** `npm i -g vercel && vercel --prod` (run inside this folder).

Webcam needs HTTPS, which Vercel provides. Multi-threading (`?threads=4`) works because
vercel.json sends the COOP/COEP headers.
