# HandRef for Windows

Wraps the site in this repository in Electron and packages it as one portable,
offline `HandRef.exe` (64-bit Windows 10 or later, no installation).

Build it (Node.js 22+; works on Windows and Linux):

    cd desktop
    npm install
    npm run dist

The result is `desktop/dist/HandRef.exe`. It is larger than GitHub's 100 MB file
limit, so it is not committed. `npm start` runs the app without packaging it.

- F11 toggles full screen; F12 opens developer tools.
- Settings are stored in `%APPDATA%\HandRef`.
- Clothing needs a GPU with WebGPU support; hand tracking needs a webcam.
- All web requests are answered from the bundled files, so nothing is uploaded.
  "About" is not part of this mirror and opens handref.top in the browser.

## Proportions and colours

`assets/handref-extras.js` adds hand and limb proportions and garment colours to
the site itself, so they work in the browser as well as in the app. The site is
only available as minified bundles, so that file is imported by
`index-*.js` and `cloth.worker-*.js`, which call its `hrx…` functions.
