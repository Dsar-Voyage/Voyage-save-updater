# Implementation notes

## Releases and fetching

`tools/build_catalog.py` walks each reference clone's manifest history and selects the latest manifest-bearing commit for each release label. It verifies the source trigger entries against that commit's `releases/<label>.hashes.json`. Metadata is deterministic and has no private world IDs. Missing publication dates fall back to the release label's month/day and the commit's year.

The catalog's trigger recipes preserve the released field set, optional ECS envelope, and Python floating-point spelling. Detection reconstructs a save trigger in that released form and compares the original entry SHA-256. Typed location IDs are mapped through save names to release IDs. Definitions and attached runtime copies are both evidence. The UI lists every release's score. Fewer than ten comparable entries, a match below 80%, or a lead below 1.5 percentage points requires manual release selection.

The BASE/THEIRS hash manifests determine which entry files are needed. Read-only storage loaders are also requested because their constants are needed to refresh materialized tables. Legacy entity sections without entry files (realms and resources) are fetched as sections and merged per entry. Section aliases and changes from flat values to ECS records are normalized before merging. All public files are verified, including cached copies. A lexical numeric pass preserves Python's `1.0`/`1e-07` spelling during verification.

## Merge behavior

The core clones the input and preserves existing object insertion order. World settings use recursive three-way comparison and keep save values on overlapping changes. Authored entity fields favor THEIRS on overlapping changes, with conflicts reported. Explicit runtime fields keep OURS. Save-only characters, inventory, chat, engine counts, and party state are never merged with a world's starting state.

Protected world entities are kept when removed upstream; renames and area transfers are reported as needing a new game. New entries receive globally unused eight-character IDs, with references resolved before records are written. Independent name collisions retain the save's entry and report a conflict. Ambiguous duplicate names are refused.

Runtime triggers change only when they still match the normalized BASE definition. BASE triggers missing from a party remain absent. New triggers are excluded when fired or matched by world opt-out rules. New runtime copies have no `definitionId`; existing copies retain theirs. Party insertion order is preserved, with additions inserted before the next target-order trigger already present. Existing templates are merged separately; new templates use generated IDs.

Read-only loader data is extracted with JSON parsing; no released script is executed. MHA event chunks must provide complete, nonoverlapping coverage before a materialized `L_ev_` string is refreshed. Unknown or player-written storage keys retain their values. Every runtime trigger and definition is measured after removing `definitionId` and `phase`; an over-limit entry blocks the entire output.

## Layouts, UI, and remaining validation

The v38 adapter follows the observed All Sections layout. The provisional v39 adapter maps place/faction fields through their companion components, preserves unknown components and managed transform fields, and retains area parents. Alpha region placement changes are reported instead of invented. Both v39 variants are visibly untested until real saves are checked.

A dedicated module worker owns the original save and all heavy work. Progress messages carry strings/counts; export transfers UTF-8 bytes. The main thread holds a Blob for download/copy and a bounded preview. Reports show at most 250 entries per category on screen; the downloadable report contains every action and conflict. Cancellation terminates the worker. Changing input, world, or release clears stale exports.

No browser automation or Voyage requests were used. Real State Editor acceptance, browser rendering, clipboard permissions, and v39 saves require maintainer validation. See STATUS.md for the complete assumption list.
