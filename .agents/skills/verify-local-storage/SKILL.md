---
name: verify-local-storage
description: Verify local JSON store concurrency, idempotent Birthday Edition backfill, journal immutability, and referential integrity in src/lib/storage.ts. Use whenever modifying withLocalStoreLock, readLocalStoreRaw, ensureBirthdayEditionBackfillLocked, getLibrarySnapshot, createBook, updateBook, deleteBook, or restoreLibraryBackup.
---

# Verify Local Storage Invariants

## When to use

Run this check whenever a change touches:
- `src/lib/storage.ts` (`withLocalStoreLock`, `readLocalStoreRaw`, `ensureBirthdayEditionBackfillLocked`, `getLibrarySnapshot`, `createBook`, `updateBook`, `deleteBook`, `restoreLibraryBackup`)
- `src/config/birthday.ts` (`BIRTHDAY_EDITION_BOOK_ID`, `buildBirthdayEditionBook`)

## What is verified

1. **No lost updates under concurrency**: Concurrent `createBook` and `deleteBook` calls serialized through `withLocalStoreLock` never overwrite each other's writes. Harm if broken: Mila's newly added books or notes silently vanish.
2. **Idempotent Birthday Edition backfill**: Once `settings.birthdayBookSeeded` is `true`, deleting `For Mila` (`milas-birthday-edition`) stays permanent across any sequence of `getLibrarySnapshot` and `createBook` calls. Harm if broken: a deleted collector book keeps respawning on every page load.
3. **Personal Journal immutability**: `deleteBook("milas-journal")` never removes `Mila's Journal` (`isPersonalJournal: true`). Harm if broken: Mila loses her personal journal.
4. **Referential integrity on delete**: Deleting a book removes its `journalPages`, `readingSessions`, and `readerAnnotations`. Harm if broken: orphan records accumulate in `.data/library.json`.

## Scope and bounds

- Runs directly against the real local-store code in `src/lib/storage.ts` using isolated temporary `.data` directories.
- Checks all 6 permutations of 3-operation sequences (`snapshot`, `create`, `deleteBirthday`) plus 40 seeded concurrent `Promise.all` batches of 5 to 8 operations.
- Does not cover the Supabase backend branch (`getSupabaseAdmin() !== null`) or multi-process OS file locking.

## How to run

```powershell
npx vitest run src/lib/__tests__/storage-invariants.formal.test.ts
```

## Interpreting results

- **Real bug**: An assertion fails on `snap.books.some(...)` (lost concurrent write, respawned `milas-birthday-edition`, missing `milas-journal`, or orphan annotation/session/page). Inspect `withLocalStoreLock` or the mutation function that bypassed the lock.
- **Test/environment issue**: Failures in `fs.mkdtemp` or `process.chdir` cleanup.

## Updating the verification

If you intentionally change any of the 4 invariants above, update `src/lib/__tests__/storage-invariants.formal.test.ts` to match, re-run the command, and move `sync_commit` below forward only after confirming the test describes the code at the new commit.

## Coverage record

- `src/lib/storage.ts`: `withLocalStoreLock`, `readLocalStoreRaw`, `ensureBirthdayEditionBackfillLocked`, `getLibrarySnapshot`, `createBook`, `deleteBook`
- `src/lib/sqlite-store.ts`: `openLibraryDb`, `ensureMigratedFromJsonOrSeed`, `readStoreFromSqlite`, `writeStoreToSqlite`
- `src/lib/__tests__/storage-invariants.formal.test.ts`
- `sync_commit`: `83c38bd157827cacc2905186bb95b68339e753f8`
