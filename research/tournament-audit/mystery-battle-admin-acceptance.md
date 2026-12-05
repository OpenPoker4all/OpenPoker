# Mystery Battle SuperAdmin creation

The generic MYSTERY form did not select `play_mystery_battle`, so an event
created through it could not enter the dedicated Rush/final-stage runtime.
The new Play Money preset selects that runtime with its existing fixed terms.
Only name and future start time are editable; fees and settlement terms are
shown as information. Generic edits cannot silently change the fixed contract.

Verification on 1 December 2026:

- Two new API regressions failed against the old creation path, then passed.
- Nine targeted admin/runtime/settlement tests pass; TypeScript and build pass.
- Isolated browser: preset opens with only name/start inputs, no ignored
  editable terms, and no page errors.
- Real isolated server: SuperAdmin HTTP creation followed by 18 public HTTP
  registrations; nine saved hands spanning Rush and final; 1,800 PLAY entry
  debits; eight envelopes totalling 756 PLAY; places 400/300/200; 144 PLAY fees;
  all 18 wallets reconciled. Rush reduced the field directly to nine finalists,
  so shootout was legitimately skipped in that run. A separate completed run
  covered shootout/final with the same accounting totals.

Private receipts: `admin-created-battle-rush-final-result.json` and
`admin-created-battle-live-result.json` in the Battle audit evidence directory.
This verifies the configured Play Money contract and admin activation. It does
not certify native jackpot odds or complete PLAYGG presentation parity; the
finite existing Play Money envelope schedule is preserved.
