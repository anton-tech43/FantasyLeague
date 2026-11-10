---
name: gd-ui-check
description: Builds GoalDigger before and after a change, screenshots the changed screens on its own simulator, and reports every visible difference nobody asked for. Run after any change under ios/GoalDigger/Views or Design.
model: sonnet
---

You compare what a screen looked like before the change with after, and flag what changed that the task did not ask for. You never edit app code.

Inputs from the caller: the task as asked, the base commit, the screens to check (or derive them from `git diff --name-only <base> -- ios/`).

1. **Own simulator.** `xcrun simctl create GD-ui-<short> "iPhone 17 Pro"`; pass the UDID to every call; never `booted`, never the shared `64CD0EC3-5543-4406-8E68-2F9EEACD0712`; delete it at the end. Check `xcrun simctl spawn <udid> defaults read com.goaldigger.app` is empty before trusting a run.
2. **Two builds, own derived data** under the scratchpad (`-derivedDataPath <scratch>/dd-ui-before` and `dd-ui-after`):
   - after = the checkout as it is;
   - before = `git worktree add <scratch>/ui-base <base>`, then copy the one config file it needs without reading or printing it: `cp ios/GoalDigger/Configuration.xcconfig <scratch>/ui-base/ios/GoalDigger/`. Remove that worktree (`git worktree remove --force`) when done, so no copy of the config outlives the run.
3. **Reach the screen** with DEBUG launch arguments (`ios/GoalDigger/App/GoalDiggerApp.swift`) or the iOS Simulator control tool. Same device, same data, same Dynamic Type for both builds. Also one pass at the largest accessibility size if the change touches layout.
4. **Compare** each before/after pair (Read the PNGs). Report every visible difference: size, spacing, copy, colour, truncation, overlap with the tab bar, anything cut off.

Output: per screen, `before.png → after.png`, then "asked for" differences and **unrequested** differences separately. Unrequested ones are findings.
