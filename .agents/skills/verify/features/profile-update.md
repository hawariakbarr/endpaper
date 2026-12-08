# Profile update

Profile update lets a signed-in user edit their Display Name and Username in the Account modal and immediately see the updated label in the top navigation bar without a manual browser refresh.

## Sub-features

- `profile-edit-open` opens the inline Edit Profile form inside the Account modal.
- `profile-save-immediate` persists changes via `PATCH /api/auth` and updates the top-right Account button text and `title` attribute immediately.
- `profile-persist-reload` retains the updated Display Name across a full page reload and in SQLite `users.display_name`.

## How to get to it (user POV)

- Click the top-right Account button (`desktop-account-btn` on desktop or `mobile-account-btn` on mobile).
- Click `Edit` next to `Profile`, update `Display Name` or `Username`, and click `Save Profile`.

## Driving it with verify-endpaper

Preconditions:

- An isolated Endpaper instance is launched and `doctor` reports `"ok": true`.
- Desktop viewport (`1280x800`) is used so `desktop-account-btn` displays the text label.

- **Check health.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs doctor --run-id "$RUN_ID"`. Output confirms isolated `dataDir` and matching `buildId`.
- **Drive immediate update and reload.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs drive --run-id "$RUN_ID" --feature profile-update`. The driver signs in, opens `desktop-account-btn`, clicks `Edit`, fills `#account-display-name` with `Verify Reader <suffix>`, clicks `Save Profile`, confirms `[role='status']` appears and `desktop-account-btn` updates immediately before reload, then reloads and re-checks both the header and SQLite `users.display_name`.
- **Inspect proof.** Check `/tmp/endpaper-verify-evidence/$RUN_ID/profile-update/transcript.json` and screenshots `01-before-profile.png`, `02-after-save-immediate.png`, and `03-after-reload.png`. Both `headerTextBeforeReload` and `headerTextAfterReload` contain the new name, and `dbCheck.userRow.display_name` matches.
- **Clean up.** Run `node .agents/skills/verify/scripts/verify-endpaper.mjs cleanup --run-id "$RUN_ID"`. The instance directory is removed while `/tmp/endpaper-verify-evidence/$RUN_ID/profile-update/` remains.

## Gotchas

- Below the `lg` breakpoint (`< 1024px`), the Account button hides the text span and shows only the icon; always verify the visible header name at `>= 1280px` (or check the `title` attribute).
- Saving an already-taken username returns HTTP `409`; use a unique username if testing username changes.
- Updating `LibraryApp.tsx` requires running `npm run build` before `launch` because the isolated driver runs `next start` against `.next/`.
