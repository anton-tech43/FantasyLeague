# tools

Content and asset tooling run by hand. Edit the SOURCE, never the generated file. Behind each rule: `tools/myturn/CONTENT_PRINCIPLES.md`, `tools/audit/README.md`.

## myturn: the app's Study content

Source to generated file (all under `ios/GoalDigger/Resources/MyTurn/`):
- `myturn/saythis_src.py` -> saythis.json, built by `myturn/build_saythis.py`.
- `myturn/quiz_src/general.py`, `myturn/quiz_src/clubs_a.py`, `myturn/quiz_src/clubs_b.py`, `myturn/quiz_src/clubs_c.py`, `myturn/quiz_src/clubs_d.py` (package file `myturn/quiz_src/__init__.py`) -> quiz.json, built by `myturn/build_quiz.py`.
- `myturn/lingo_src.py` (terms and levels), `myturn/lingo_calls.py` (Called It lines), `myturn/lingo_overheard/culture.py`, `myturn/lingo_overheard/match_situations.py`, `myturn/lingo_overheard/rules.py`, `myturn/lingo_overheard/tactics.py` (collected by `myturn/lingo_overheard/__init__.py`) -> lingo.json, built by `myturn/build_lingo.py` using `myturn/lingo_match.py`.
- `myturn/hype_src.py` -> hype.json, built by `myturn/build_hype.py`.

Checks:
- `myturn/validate_content.py`: the gate for all four JSON files, using `myturn/validate_overheard.py` and `myturn/validate_calls.py`.
- `myturn/validate_club_history.py`: the hand-written `ios/GoalDigger/Resources/ClubHistory` files (run by `./scripts/check.sh`).
- `myturn/test_validate_calls.py`: test for the call rules.
- `myturn/call_vectors.json`: hand-written test vectors shared by the Swift and Deno call resolvers (`myturn/CALLED_IT_CONTRACT.md`).

Change and publish:
1. Edit the source, bump `VERSION` in its build script (the app downloads only newer versions).
2. `python3 tools/myturn/build_<module>.py` then `python3 tools/myturn/validate_content.py`.
3. `myturn/publish_content.sh` upserts into `my_turn_content`: prod WRITE, run with `backend/.env` sourced (command in its header). It refuses to drop an id that is live.

## portraits: player, manager and ground stickers (write into `ios/GoalDigger/Resources/Assets.xcassets`)
- `portraits/import_sheet.py`: one club's sheet (preview with `--out`; see `tools/audit/README.md`). The other sheet importers build on it.
- `portraits/import_mixed.py`: a sheet of players from any clubs.
- `portraits/import_managers.py`: a sheet of managers.
- `portraits/import_grounds.py`: stadium stickers into `Grounds`.
- `portraits/import.py`: a zip or folder of single stickers; `--manifest` regenerates `portraits/manifest/` (generated, do not edit).
- `portraits/cap_top_outline.py`: repairs a sticker whose outline was cut flat at the top.
- `portraits/ocr.swift`, `portraits/ocr_boxes.swift`: macOS OCR helpers the importers call.

The importers read the database and write nothing to it.

## audit: fact check of what Study shows, per club ($0; see `tools/audit/README.md`)
- `audit/export.sh`: exports the truth from the database and the league's squad lists to a scratch dir (prod read).
- `audit/dump.sh`: dumps what the app shows per club from a booted simulator.
- `audit/check.py`: compares the two.
- `audit/standings_2025.json`: fixed last-season table used by the check.
- `audit/REVIEW_BRIEF.md`: rubric for reviewer agents.
