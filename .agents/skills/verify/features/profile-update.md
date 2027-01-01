# Profile update

Profile update lets a signed-in user edit their Display Name and optional Username in the Account modal and immediately see the updated label in the desktop top navigation bar without a manual browser refresh.

## Sub-features

- `profile-edit-open` opens the inline Edit Profile form (`#account-display-name` and `Username (optional)`) inside the Account modal.
- `profile-save-immediate` persists changes via `PATCH /api/auth` and updates `desktop-account-btn` text and `title` attribute (`displayName || email`) immediately.
- `profile-persist-reload` retains the updated Display Name across a full page reload and in SQLite `users.display_name`.

## How to get to it (user POV)

- Open the Account modal from the top-right desktop Account button (`desktop-account-btn`, `>= 768px`) or the bottom mobile navigation dock (`mobile-dock` -> `mobile-account-btn`, `< 768px`, static `Account` label with no `title`).
- Click `Edit` next to `Profile`, update `Display Name` or `Username (optional)`, and click `Save Profile`.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.
- Desktop viewport (`1280x800`, `>= 1024px`) is used so `desktop-account-btn` renders the visible text span (`lg:inline`).

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output confirms isolated `dataDir` and matching `buildId`.
- **Drive immediate update and reload.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature profile-update`. The driver signs in, opens `desktop-account-btn`, clicks `Edit`, fills `#account-display-name` with `Verify Reader <suffix>`, clicks `Save Profile`, confirms `[role='status']` appears and `desktop-account-btn` updates immediately before reload, then reloads and asserts both `desktop-account-btn` text and SQLite `users.display_name` match the new name.
- **Inspect proof.** Check `/tmp/endpaper-verify-evidence/$RUN_ID/profile-update/transcript.json` and screenshots `01-before-profile.png`, `02-after-save-immediate.png`, and `03-after-reload.png`. Both `headerTextBeforeReload` and `headerTextAfterReload` contain the new name, and `dbCheck.userRow.display_name` matches.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`. The instance directory is removed while `/tmp/endpaper-verify-evidence/$RUN_ID/profile-update/` remains.

## Gotchas

- Viewport breakpoints differ across three ranges: `>= 1024px` (`lg:inline`) shows icon plus Display Name on `desktop-account-btn`; `768px–1023px` shows icon-only with `title={displayName || email}`; `< 768px` hides `desktop-account-btn` and renders `mobile-account-btn` in the bottom `mobile-dock` with static `Account` text.
- Because `desktop-account-btn` sets `title={displayName || email}`, updating only `Username (optional)` while Display Name is empty leaves `title` as the email address.
- `AccountModal` has two `[role='status']` elements (profile save and password change); target `.first()` or match the status text when both forms are active.
- `PATCH /api/auth` lowercases usernames, returns HTTP `400` on invalid length/characters, and returns HTTP `409` if the username is already taken.
- Editing any application source file requires running `npm run build` before `launch` because the isolated driver runs `next start` against `.next/`.
