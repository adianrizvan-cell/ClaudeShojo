# Manual Verification Checklist

Automated coverage: `npm test` (unit, 84 tests) and `npm run test:e2e` (Electron end-to-end, 19 checks; 26 with a Live2D model). The items below need a real desktop and a human eye. Test on **Windows 10/11 first**.

## Install & launch
- [ ] `npm install`, then `npm run dev`: avatar appears bottom-right; no console errors.
- [ ] `npm run dist:win`: installer builds, installs, and launches; the tray icon appears.
- [ ] Launching a second instance shows the avatar and opens settings instead of starting twice.

## Avatar window
- [ ] No rectangular background: only the character, thought bubble and hover controls are visible, over light and dark wallpapers.
- [ ] Always on top of normal windows; toggle in Settings → Her or the right-click menu works.
- [ ] **Smart click-through:** clicking empty space around her reaches the app underneath; clicking her body does not.
- [ ] **Drag** her anywhere, including onto a second monitor; position persists after restart and is clamped back on-screen if a monitor is unplugged.
- [ ] Hover shows the toolbar (settings, lock, hide, quit); every button works.
- [ ] Lock (click-through) → she ignores all clicks; `Ctrl+Alt+Shift+L` or the tray unlocks.
- [ ] Size slider resizes around her feet.
- [ ] Clicking just above her head reaches the window behind her.
- [ ] Hide via toolbar, tray, or `Ctrl+Alt+Shift+H`; show again the same way.
- [ ] Right-click menu: size presets, click-through, reset position, quit.
- [ ] Single click = surprised “poke”.
- [ ] CPU usage at idle is modest (< ~5% on a typical laptop); no runaway memory over 30 min.

## Animation feel
- [ ] Idle: breathing, varied blinks (occasional double blink), gentle non-looping sway; nothing looks mechanical over 2–3 minutes.
- [ ] Eyes and head follow the cursor; after ~6 s without mouse movement she looks around naturally.
- [ ] Every state is distinct and transitions are smooth (no snapping).
- [ ] Set Sleepy after = 1 min, wait: drowsy eyes, droop, slow blinks, occasional yawn; moving to another state wakes her.

## Claude Code
- [ ] Settings → Claude Code → Connect; a backup file is created; existing hooks are untouched.
- [ ] *Test it* reports 3/3.
- [ ] In a new `claude` session: prompt → thinking; tool use → working with the tool name; permission prompt → waiting for approval (sweat drop, wide eyes); end of turn → success then listening.
- [ ] A failing tool (e.g. reading a missing file) → brief “oops”.
- [ ] Two terminals at once: an approval request in either takes priority.
- [ ] Quit Claude Shojo: Claude Code keeps working with no errors or delays.
- [ ] Advanced → *Remove hooks* restores `settings.json` (diff against the backup).

## Outfits
- [ ] Settings → Her → *Propeller cap & lollipop*: the cap turns with her head, the propeller spins faster while Claude works.
- [ ] When a Claude Code turn finishes, she bites the lollipop; about a second later it's whole again.

## Live2D
- [ ] A release build shows Claude-chan straight away (Core and model are bundled), with transparent edges.
- [ ] Physics: shaking the head (move the cursor quickly side to side) swings hair, twin tails and wing membranes.
- [ ] Expressions match the states (thinking, shy when waiting, sad on errors).
- [ ] Accent motion mapped to *success* plays at the end of a Claude Code turn.
- [ ] Click-through hit test follows the model silhouette.

## Settings & startup
- [ ] Launch at startup (Windows/macOS) registers and unregisters the login item.
- [ ] The global shortcuts listed in About work.
- [ ] Reset settings restores defaults.
- [ ] Corrupting `settings.json` by hand → app starts with defaults and keeps `settings.json.corrupt`.
