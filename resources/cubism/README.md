# Live2D Cubism Core (not included)

`live2dcubismcore.min.js` is Live2D's **proprietary** runtime and is intentionally not part of this repository.

Release builds download the official file from Live2D in CI (`.github/workflows/release.yml`) and bundle it here. For a local build, place `live2dcubismcore.min.js` in this folder before `npm run dist:mac`.
Only do this if your use complies with the Live2D Proprietary Software License Agreement (and, for published apps, Live2D's SDK Release License terms).

Download: https://www.live2d.com/en/sdk/download/web/ → *Cubism SDK for Web* → `Core/live2dcubismcore.min.js`.
This folder's contents (other than this README) are git-ignored.
