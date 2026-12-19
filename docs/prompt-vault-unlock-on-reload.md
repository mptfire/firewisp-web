# Task prompt — Firewisp.de: open the vault unlock prompt on reload instead of appearing logged out

You are implementing a focused fix in the Firewisp web client.

## Repository / rules

- Repo: `/home/mynameissteve/.zcode/workspace/default/firewisp-web` (branch `main`).
- Follow `docs/deployment-guide.md`: typecheck, tests, build under a cgroup memory cap
  (`systemd-run --user --scope --quiet -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G nice -n 10 -- env CI=1 NO_COLOR=1 npm test` / `npm run build`), lazy-WASM check
  (`grep -q "bergamot-translator" dist/assets/index-*.js` must FAIL), push **Gitea only**
  (`git push gitea main`) — never GitHub/ngit during the session — then run
  `./scripts/deploy.sh` (or `--skip-build` if dist is current) and report smoke results.
- Do NOT edit Caddy or anything outside the auth UI/auth store/tests.

## Bug

After a full reload of `https://firewisp.de/` (including returning from
`arcade.firewisp.de`), users signed in with a **local/encrypted-key vault** appear logged
out. Cause: `restoreSession()` in `src/lib/store/useAuthStore.ts` restores `readonly`,
`nip07`, and `bunker` sessions, but has **no `vault` branch** — for
`meta.method === 'vault'` it silently falls through and leaves `signer`/`pubkey` null.

The key must stay encrypted; we cannot auto-decrypt. The fix is UX: on reload for an
unlocked-vault session, open the existing **“Unlock saved encrypted key”** flow directly,
instead of showing the signed-out state.

## Read first

- `src/lib/store/useAuthStore.ts`:
  - `SESSION_META_KEY` (`firewisp_auth_meta_v1`), `ENCRYPTED_VAULT_KEY`
    (`firewisp_ncryptsec_vault_v1`), `SAVED_ACCOUNTS_KEY` (`firewisp_accounts_v1`)
  - `readMeta` / `writeMeta`, `restoreSession`, `getSavedVaultNcryptsecForPubkey`,
    `hasSavedVaultForPubkey`, `unlockEncryptedVault`, `softLogout` (sets `locked: true`)
- `src/components/AuthModal.tsx` (tabs `extension | bunker | key | create`; existing
  `hasVault` / `vaultPass` / `unlockEncryptedVault` unlock UI; `open`/`close` +
  `pendingMnemonic` flow; Escape/backdrop close)
- `src/App.tsx` (calls `restoreSession()` on mount)
- `src/lib/__tests__/step3AuthAndMultiAccount.test.ts` and any AuthModal tests

## Required behavior

1. **`restoreSession()` — vault branch (only when needed):**
   - Leave `readonly`, `nip07`, `bunker` behavior untouched.
   - If `meta.method === 'vault'`, `meta.locked !== true`, and a valid encrypted vault
     exists for `meta.pubkey` (legacy `ENCRYPTED_VAULT_KEY` or a saved account record
     with `method: 'vault'` + `ncryptsec`), set state so the UI opens the **vault unlock**
     view directly (see #2). Do NOT attempt decryption, do not prompt for/read/store any
     passphrase automatically, never log key material.
   - If `meta.locked === true` (explicit `softLogout`) or no matching vault exists, keep
     the current behavior (browse-only, no auto modal).
   - Still set `sessionRestored: true` in `finally`.
2. **AuthModal unlock view:**
   - Add store state (e.g. `vaultUnlockPrompt: { pubkey?: string } | null`, or similar)
     or an initial-tab mechanism consumed by `AuthModal`. When set, `AuthModal` opens on
     the existing saved-vault unlock UI (the section with “Unlock saved encrypted key” /
     passphrase input / “Unlock” button), with the passphrase input auto-focused and a
     short inline explanation: “Session locked — enter your passphrase to unlock your
     saved encrypted key.” Reuse `unlockEncryptedVault(vaultPass)` and the existing
     error handling. On success, normal auth flow (signer set, modal closes). Allow the
     user to dismiss with Escape/backdrop/X; dismissing must **not** reopen the prompt
     again in the same page session (a one-shot consumed flag is fine).
   - If multiple saved vault accounts exist, target `meta.pubkey` (or default to the
     single saved vault). Keep the generic Sign In tabs working as today.
   - Do not break `pendingMnemonic` backup flow or the existing manual “Sign In” flow.
3. **Edge cases:** no vault → no modal; soft-logged-out (`locked: true`) → no modal; after
   user closes the prompt → no loop; reload runs once; failed unlock → inline error and
   prompt stays usable; NIP-07/bunker/readonly sessions unchanged.

## Tests (vitest, follow existing patterns)

Add/extend tests covering:
- `meta.method === 'vault'`, `locked: false`, matching vault/account → unlock prompt
  state set; no automatic decryption/passphrase read; `sessionRestored` true.
- `meta.locked === true` → no prompt.
- vault meta with no stored vault → no prompt.
- readonly / nip07 / bunker restore paths unchanged.
- If AuthModal component tests exist/are cheap, verify the unlock view renders and calls
  `unlockEncryptedVault`.
Keep the existing 622 tests passing.

## Verification (paste exact commands, exit codes, results)

```bash
cd /home/mynameissteve/.zcode/workspace/default/firewisp-web
npm run typecheck
systemd-run --user --scope --quiet -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G nice -n 10 -- env CI=1 NO_COLOR=1 npm test
systemd-run --user --scope --quiet -p MemoryHigh=3G -p MemoryMax=4G -p MemorySwapMax=1G nice -n 10 -- env CI=1 NO_COLOR=1 npm run build
grep -q "bergamot-translator" dist/assets/index-*.js && echo FAIL || echo "OK: WASM lazy"
git add ... && git commit -m "..." && git push gitea main
./scripts/deploy.sh
```

Live check after deploy: open `https://firewisp.de/` with a vault-method session in
localStorage (`firewisp_auth_meta_v1` `{method:'vault',locked:false,pubkey:...}` +
saved vault) and confirm the unlock prompt opens directly; dismiss → browse-only; reload
after softLogout → no prompt. Note the Arcade links already open in a new tab
(`target="_blank"`) from commit `416da14` — do not revert that.

## Out of scope

- No Caddy changes, no auth-security changes, no private-key storage/logging, no auto
  decryption without a passphrase, no changes to soft/hard logout semantics, no GitHub or
  ngit pushes.

## Return packet

1. What changed + files touched. 2. Raw verification commands with exit codes and test
counts. 3. Commit hash + `git ls-remote gitea refs/heads/main`. 4. Deploy result
(“Deploy verified OK.”) + live evidence. 5. Deviations (none expected).
