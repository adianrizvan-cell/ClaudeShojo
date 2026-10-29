# PSD2Live: what building it would involve

> **Update, 29 Oct 2026:** PSD2Live is now built and run in GitHub Actions on every release, at the pinned commit with the safety measures below; see [Rigging with PSD2Live in GitHub Actions](../notes/2026-10-29-rigging-psd2live-ci.md). The rest of this page is the original analysis.

PSD2Live is the only automatic rigger found so far that takes a layered PSD and writes a Cubism model (`.moc3` + `.model3.json`) without Cubism Editor. The pipeline's `rig` stage is **blocked** until you decide whether to build it. Nothing below has been run. The one attempt to start a build in this session was stopped by the session's safety check, and it has not been worked around.

## Source
- Repository: <https://github.com/tsunehimatoi/psd2live>, reviewed at commit `5695935`. Many forks exist. Use only this upstream repository, pinned to a reviewed commit, never a fork or a moving branch.
- It is a Kotlin/JVM desktop editor with a headless export path. It expects See-through layer names, which `shojo_art decompose` already writes (`layer_manifest_psd2live.json`).

## Build process
1. `git clone` the repository and `git checkout 5695935`.
2. `./gradlew build`. The Gradle wrapper downloads Gradle itself from `services.gradle.org`. The build then pulls dependencies from Maven Central, the Gradle Plugin Portal and JetBrains (Compose/Skiko native libraries).
3. By default the build also downloads a **prebuilt runtime binary from the project's GitHub releases**. Pass `-Ppsd2live.prebuiltRuntime=false` to build it from source instead. Prebuilt binaries count as "unverified binaries", so the plan disables them.

## Licensing
- Editor: **GPL-3.0**. Runtime part: MIT.
- If it is used as a separate tool that we run on our PSD, the GPL does not extend to this app or to your model. **Do not copy its code into this repository**: that would make the app a GPL derivative.
- The model files it outputs are your artwork plus generated rig data. Using them with the official Cubism SDK/Core is still governed by Live2D's own licence (already the case for the app).

## Security implications
- A Gradle build is code execution: build scripts and plugins run with your user's permissions, and so does every dependency download. "Just building" it trusts the authors and every artifact host listed above.
- Mitigations, if you approve it:
  - pin the commit;
  - verify `gradle-wrapper.jar` against Gradle's published checksum before the first run;
  - disable the prebuilt runtime download;
  - run the build and the exporter with a **sanitized environment** (no GitHub/Anthropic tokens, no SSH agent), ideally in a separate user account or VM on your Mac;
  - read the build scripts (`build.gradle.kts`, `settings.gradle.kts`, `buildSrc/`) before running them.
- The app never runs PSD2Live itself. The pipeline would call it as a separate process with the same sanitized environment the other external providers get (`shojo_art/providers.py`).
- Your artwork stays local. Neither the build nor the export uploads anything, but the build does contact the hosts above.

## Compatibility
| Item | Status |
|---|---|
| JDK | Needs JDK 21. One is installed in this cloud container; on macOS install Temurin 21. |
| OS | Linux x86_64 is supported (this container). macOS/Apple Silicon is not verified; it is a JVM app, so it is plausible, but untested. |
| Export target | Cubism 3.0–5.3 models; the default is 5.0. |
| This app's renderer | pixi-live2d-display (Cubism 4 framework) with the Cubism Core you supply. The app's tests use a Cubism 4 Core from 2019, which cannot load moc3 version 5 files. Export with a **4.0 target**, or put a Cubism 5 Core into the app (Settings → Cubism Core). |
| Input PSD | The decomposer's output (2048×2048, 25 layers, See-through names) passes `validate` with `layer_manifest_psd2live.json`. Whether PSD2Live accepts it is untested. |

## What I need from you
One sentence, for example "approve building PSD2Live at commit 5695935 with the prebuilt runtime disabled". Then the next steps are:
1. Clone, check out the pinned commit and verify the wrapper checksum.
2. Build in a sanitized environment.
3. Export `art/work/pipeline/claude-chan_bust_layers.psd` with a 4.0 target.
4. Load the export in the app with the existing E2E test (`SHOJO_TEST_MODEL=… npm run test:e2e`).
5. Report exactly what worked.

Until then `python -m shojo_art pipeline …` ends with `rig blocked` (exit code 3), on purpose.
