# Debug menu

Development-only window with in-game checks for the HUD.

## Opening

- Chat command: `/hud-debug`
- Aliases: `/wod5e-hud-debug` and `/wod5e-hud debug`
- Keybinding: `Alt+Shift+D`
- Console API: `game.wod5eHud.openDebugMenu()`
- GM path: **Settings → System → Open debug menu**

Any user can open the window. Actions that change world data are marked with a
**GM** tag and stay disabled for players.

## Actions

### Notifications

- **Simulate update notice** — shows the module notification with a fake remote
  version. Replaces the old `simulateUpdateAvailable` console command.
- **Check for updates** — runs the real GitHub release check.
- **Create test purchase request** — adds a test request to the GM notification
  panel. Approving or rejecting it never changes an actor.
- **Clear test requests** — removes only requests created by this menu.

### Interface

- **Refresh HUD** — rebuilds the combat HUD for the active actor.
- **Open settings** — opens the module settings window.
- **Open store** — opens the store for the active actor.

### Data and client

- **Clear catalog cache** — forces the next store open to reload the catalog.
- **Copy diagnostics** — copies the environment summary.
- **Reload client** — reloads Foundry after confirmation.

## Adding a test

Register a new action when the module loads:

```js
import { registerDebugAction } from './ui/debug-menu-app.mjs'

registerDebugAction({
  id: 'my-test',
  section: 'interface', // notifications, interface or data
  label: 'WOD5E_HUD.Debug.MyTest',
  hint: 'WOD5E_HUD.Debug.MyTestHint',
  icon: 'fa-solid fa-flask',
  gmOnly: true,
  run: async ({ app, version }) => {
    // Run the check and return a string or { tone, text }.
    return 'Test finished.'
  }
})
```

Actions can also be listed with `listDebugActions()`.

## Test requests

Test requests use `type: 'test'` and `payload.kind: 'test'`. The approval path
removes the request without purchasing anything, so the menu is safe to use in a
live world. Real pending requests are never touched by **Clear test requests**.
