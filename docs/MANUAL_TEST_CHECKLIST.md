# Manual Verification Checklist

Automated coverage: `npm test` (unit, 84 tests) and `npm run test:e2e` (Electron end-to-end, 19 checks; 26 with a Live2D model). The items below need a real desktop and a human eye. Test on **Windows 10/11 first**.

## Install & launch
- [ ] `npm install`, then `npm run dev`: avatar appears bottom-right; no console errors.
- [ ] `npm run dist:win`: installer builds, installs, and launches; the tray icon appears.
- [ ] Launching a second instance shows the avatar and opens settings instead of starting twice.

## Avatar window
- [ ] No rectangular background: only the character, bubble and hover controls are visible, over light and dark wallpapers.
- [ ] Always on top of normal windows; toggle in Appearance or the right-click menu works.
- [ ] **Smart click-through:** clicking empty space around her reaches the app underneath; clicking her body does not.
- [ ] **Drag** her anywhere, including onto a second monitor; position persists after restart and is clamped back on-screen if a monitor is unplugged.
- [ ] Hover shows the toolbar (settings, chat, lock, hide, quit); every button works.
- [ ] Lock (click-through) → she ignores all clicks; `Ctrl+Alt+Shift+L` or the tray unlocks.
- [ ] Size slider resizes around her feet; opacity slider works.
- [ ] Hide via toolbar, tray, or `Ctrl+Alt+Shift+H`; show again the same way.
- [ ] Right-click menu: size presets, interaction modes, reset position, quit.
- [ ] Single click = surprised “poke”; double click opens chat.
- [ ] CPU usage at idle is modest (< ~5% on a typical laptop); no runaway memory over 30 min.

## Animation feel
- [ ] Idle: breathing, varied blinks (occasional double blink), gentle non-looping sway; nothing looks mechanical over 2–3 minutes.
- [ ] Eyes and head follow the cursor; after ~6 s without mouse movement she looks around naturally.
- [ ] Status → State tester: every state is distinct and transitions are smooth (no snapping).
- [ ] Set Sleepy after = 1 min, wait: drowsy eyes, droop, slow blinks, occasional yawn; moving to another state wakes her.

## Claude Code
- [ ] Settings → Claude Code → Install hooks; a backup file is created; existing hooks are untouched.
- [ ] Self-test reports 3/3.
- [ ] In a new `claude` session: prompt → thinking; tool use → working with the tool name; permission prompt → waiting for approval (sweat drop, wide eyes); end of turn → success then listening.
- [ ] A failing tool (e.g. reading a missing file) → brief “oops”.
- [ ] Two terminals at once: an approval request in either takes priority.
- [ ] Quit Claude Shojo: Claude Code keeps working with no errors or delays.
- [ ] Uninstall hooks restores `settings.json` (diff against the backup).

## Chat (optional, needs an API key)
- [ ] Save an API key with “Remember”; restart; it is still configured; `secrets.json` contains no plain-text key.
- [ ] Send a message: thinking → speaking with text-driven mouth → bubble shows the reply → listening.
- [ ] Stop mid-reply works. A wrong key shows a clear 401 message and the error face.
- [ ] Speak replies aloud: voice is heard; mouth moves with the words; bubble labels it “text-driven mouth”.
- [ ] Audio lip sync test with a voice recording: mouth follows the audio; label says “audio lip sync”.
- [ ] Microphone lip sync: mouth follows your voice; turning it off releases the microphone.

## Live2D
- [ ] Import the Cubism Core from the Cubism SDK for Web; status shows the Core banner.
- [ ] Import a Cubism sample (e.g. Hiyori, Haru) and then the commissioned model; both render with transparent edges.
- [ ] Physics: shaking the head (move the cursor quickly side to side) swings hair, twin tails and wing membranes.
- [ ] Expressions auto-map (▶ preview buttons); manual remapping takes effect immediately.
- [ ] Accent motion mapped to *success* plays at the end of a Claude Code turn.
- [ ] Click-through hit test follows the model silhouette.
- [ ] Removing the Core falls back to the placeholder in Auto mode, and shows a clear error in “Live2D only” mode.

## Settings & startup
- [ ] Launch at startup (Windows/macOS) registers and unregisters the login item.
- [ ] Custom global shortcuts work; an invalid accelerator does not crash the app.
- [ ] Reset settings restores defaults but keeps models and the API key.
- [ ] Corrupting `settings.json` by hand → app starts with defaults and keeps `settings.json.corrupt`.
