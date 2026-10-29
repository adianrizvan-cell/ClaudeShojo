# docs

Design and technical documents. Session notes (what was built, when and why) are in [notes](../notes/README.md).

- [Architecture & Animation State System](ARCHITECTURE.md): how the app is put together; start here before changing code.
- [Claude Code Integration](CLAUDE_CODE_INTEGRATION.md): hooks, the event mapping, troubleshooting.
- [Character Design](CHARACTER_DESIGN.md): who Claude-chan is and how she looks.
- [Production Pipeline (macOS-first)](ART_PIPELINE.md): from design image to layered PSD; §6 covers separately drawn parts.
- [Layered PSD & Live2D Rigging Specification](RIGGING_WORKFLOW.md): layer names and the parameters the app drives.
- [PSD2Live](PSD2LIVE.md): the auto-rigger, its licence and safety measures (now run in CI).
- [Layer decomposition audit](DECOMPOSITION_AUDIT.md): the single-image fallback path and why it is not rig-ready.
- [Manual Verification Checklist](MANUAL_TEST_CHECKLIST.md): what to click through before a release.
