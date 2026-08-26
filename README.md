# acid

One click, one acid track. Built on the openDAW SDK: a Playfield drum machine with Euclidean patterns
and launched clips, a Cubed 303 line with free-running random modulators on every knob, and a VHS
shader fed by the engine's peak meters.

## Run

    npm install
    npm run dev

Then open https://localhost:8082 (drop a mkcert pair into `certs/localhost.pem` + `certs/localhost-key.pem`
for https, otherwise it serves http).

## Deploy

Pushing to `main` builds and publishes to GitHub Pages. GitHub Pages sends no COOP/COEP headers, so
`public/coi-sw.js` adds them through a service worker on the first visit (one reload).

## After publishing a new SDK

    npm run update-sdk

Bumps every `@opendaw/*` dependency to its latest npm release, reinstalls and builds. `--dry` only reports.
Commit `package.json` and `package-lock.json`, push to `main`, the workflow deploys.

## Artwork

"Acid Smiley Free" by tomroberts101 (https://tomroberts101.com/design), licensed CC BY-NC-SA 3.0.
See `LICENSE-ARTWORK.txt`.
