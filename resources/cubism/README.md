# Live2D Cubism Core (not included)

`live2dcubismcore.min.js` is Live2D's **proprietary** runtime and is intentionally not part of this repository.

Two ways to provide it:

1. **At runtime (recommended):** Settings → Model → *Locate live2dcubismcore.min.js…*. The file is copied to the app's user-data folder.
2. **At build time:** place `live2dcubismcore.min.js` in this folder before `npm run dist:win`. It is then bundled under `resources/cubism/`.
   Only do this if your use complies with the Live2D Proprietary Software License Agreement (and, for published apps, Live2D's SDK Release License terms).

Download: https://www.live2d.com/en/sdk/download/web/ → *Cubism SDK for Web* → `Core/live2dcubismcore.min.js`.
This folder's contents (other than this README) are git-ignored.
