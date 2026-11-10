# Called it — the build contract

> **Changed 2026-10-02:** the slip offers up to seven lines (migration 124, 7674a7f) and saved lines are not pushed (3a57d21), so Contract 3's push line is retired; the app marks the lines that came up from the full-time result alone.
> The rest of this contract stands, with up to seven lines wherever it says three (the bands stay three).

Anton, 2026-09-23: she picks two or three lines before kick-off, and the app tells her when the
moment came. **The app never asks whether she said it.** It knows what happened; that is enough.
Delivery rides the goal push that already goes out — no new notification.

This file fixes the shapes so the three workstreams cannot drift. Read it before touching
anything below.

## What is actually resolvable

Only moments that already push can resolve, because the push is the delivery. That is kickoff,
every goal, half-time and full-time. Within those, the feed gives us:

| Trigger | Fields we can read |
|---|---|
| `goal` | which side, scorer name, scorer's `players.position`, penalty, own goal, minute |
| `halftime` | ahead / level / behind, whether we have conceded |
| `fulltime` | win / draw / loss, clean sheet, comeback from behind at half-time |

**Not resolvable, do not write lines about it:** which foot, headers, corners, crosses,
possession, chances, anything about how a goal was built. API-Football's event `detail` is only
`Normal Goal | Penalty | Own Goal | Missed Penalty`. A line whose trigger is not in the table
above cannot ship.

That is roughly a dozen distinct moments. It is enough for a slip of three, and it is the ceiling.

## The three bands, and the rule that keeps the game alive

A round of three that all miss is the failure mode that kills this feature. So an offer is always
**one banker, one likely, one longshot**:

- `banker` — happens in the large majority of matches (someone scores; it is level at some point)
- `likely` — happens often enough to be worth picking
- `longshot` — a penalty, an own goal, a late winner. This is the fun one.

The offer function refuses to return a slip without a banker.

## Contract 1: content, in `lingo.json` under `calls`

```json
{
  "id": "opp-forward-scores",
  "line": "We have given him far too much space there.",
  "trigger": { "kind": "goal", "side": "them", "scorerRole": "Attacker" },
  "band": "longshot",
  "when": ["any", "opp-set-piece"],
  "termId": "space"
}
```

`side`: `us | them | any`. `scorerRole`: `Goalkeeper | Defender | Midfielder | Attacker | any`
— the four values `players.position` actually holds, per the `PlayerSlots` refusal to invent a
fifth. Optional `penalty`, `ownGoal` booleans and `minuteFrom` / `minuteTo`. `halftime` takes
`state: ahead|level|behind` and optional `conceded: 0`; `fulltime` takes `state: win|draw|loss`
and optional `cleanSheet` / `comeback`.

`when` uses the Overheard tag vocabulary unchanged, so a slip is fixture-aware for free: against
a set-piece side the offer can reach for set-piece lines.

`termId` is optional and links the call back to a Lingo term she has met, which is the whole
point — the words she learned are the words she gets to use.

### `lineTemplate` (2026-11-10)

Anton: the sayings were generic and never named the game. An optional `lineTemplate` is `line`
with `{opp}` (the opponent, as she says it: "Palace", "Man Utd"), `{us}` (her club) and `{oppStar}`
(their top one to watch, surname only) in it, filled on the phone from the fixture
(`LingoCalls.personalised`). `line` stays as the plain fallback and is what a template falls back to
when a name is missing or the filled text is over 50 characters: builds from before the field read the
same file and must never show a raw `{opp}`. The filled text is what the card draws, what the slip
stores (`MatchCalls.lines`) and what `save_match_calls` uploads.

`{oppStar}` is only allowed where nothing was conceded (half-time `conceded: 0`, full-time
`cleanSheet`): the grammar has no scorer, so "{oppStar} scores" would be wrong whenever somebody else
did, and "he has been quiet" cannot be. `validate_calls.py` enforces it, and checks the template with
sample names under the same rules as `line`.

### `situation` and `cue` (2026-09-23)

Anton looked at the card and could not tell **when** he would get the line or **why** he would
want it. Two optional authored strings answer those, in that order:

| field | job | cap | warn |
|---|---|---|---|
| `situation` | what has to happen, in living-room English, one line above the quote | 72 | 54 |
| `cue` | the beat she says it on, **and the bit of why it lands** | 110 | 88 |

`situation` falls back to `LingoCalls.moment(trigger:)` when absent, so all 59 have a when from
day one; `cue` simply draws nothing. Twelve are hand-written — one weekend's worth of offer,
across all three bands — and the other 47 are on the fallback.

A `cue` that only restates its situation is worth nothing, and that is the failure this field
walks into: "when they score" answers the question the line above it already answered.
`validate_calls.py` refuses it (normalised equality plus a content-word subset test), but the rule
is a writing rule. *"As it hits the net, before he's said a word. Sounds like you saw it coming
rather than like you're gloating"* is doing the job.

Three machine gates ride on `situation`, and they exist because it is the first prose in this file
that is **about** the trigger rather than beside it:

1. **The unresolvable-vocabulary banlist**, the ten casualties below turned into words: header,
   corner, cross, free kick, red card, booking, sub, VAR, offside, brace or hat-trick, save or
   howler, possession, nil-nil, margin. A line that promises her a corner now has to say so.
2. **Agreement with the trigger**, one row per facet with a required and a forbidden half. The
   forbidden half is the important one: "their striker scores from the spot" on a trigger with no
   `penalty` key would fire on every open-play goal for the rest of the season.
3. **The minute window.** Each allowed time phrase claims a window; it must sit inside the
   trigger's, a trigger that narrows must say so, and a phrase on a trigger with no minute key is
   refused. The phrase vocabulary is `LingoCalls.window(from:to:)`'s, so the written and the
   derived say the same thing about the same trigger.

Note one over-reach kept on purpose: full-time `state: draw` + `cleanSheet` does prove nil-nil,
but the banlist refuses the word anyway, because casualty 5 below makes it a lie everywhere else.
Write it as a draw with nothing at our end, or carve the exception when that card gets a
situation.

## Contract 2: device to server

Writes go through a SECURITY DEFINER RPC, never a table upsert — anon has no access to
`device_tokens` (SEC-1/2, migration 071). New RPC, same shape as `register_device_token`:

```sql
save_match_calls(p_apns_token text, p_fixture_id bigint, p_picks jsonb)
```

Stored on a new `device_tokens.match_calls jsonb` column, **not a new table**, so
`delete-my-data` keeps working untouched — the row it already deletes is the row the picks live
on.

**The stored pick carries its own text**, `{ id, line, trigger }`, not just an id. The content
bundle ships in the binary and the server has no copy of it; the server must not need one.

## Contract 3: resolution and the push line

`_shared/match-calls.ts`, pure and tested:

```ts
export function matchedCalls(stored: unknown, fixtureId: number, outcome: Outcome): CallPick[]
export function appendCallLine(body: string, pick: CallPick): string
```

Wired into `sendPlayingTeamPush`'s per-device loop in `match-watcher`, immediately after
`const body = args.copy.bodies[country]`. Add `match_calls` to that function's `device_tokens`
select. A stale fixture id resolves to nothing.

**Her line replaces the flavour line, it does not sit after it.** The push body has a 90-character
budget and the random pool line already spends most of it. When a pick lands, the pool line is the
least valuable text in the body and her own called line is the most valuable, so the pool line is
what goes. The scorer lead stays, because it names the player. The rendered-worst-case measurement
stays as a backstop and should now never fire.

That is what caps a call line at **50 characters**, not a stylistic preference. The arithmetic:
90 budget, less 27 for the worst-case scorer lead (`Calvert-Lewin 90+3' (pen).`), less 13 for the
wrapper `Called it: "…"`. Half-time and full-time carry no scorer lead and so allow 77, but the
cap is the worst case.

Sixty was reachable only by deleting the framing words and pushing a bare sentence in quotes, with
nothing saying it was hers. The framing is the feature, so the lines got shorter instead.

Scorer position comes from a `players` lookup by `playerApiId`, which `enrichPhotos` already
performs. Extend that one query; do not add a second.

`sendPlayingTeamPush` takes `outcomeByTeam` keyed by playing-team slug, the same shape
`copy.bodies` already has, **not** one shared `Outcome`. `state` mirrors between the two sides but
`conceded`, `cleanSheet` and `comeback` do not, so a single outcome cannot be flipped per device.

Three cases resolve to nothing on purpose: a tick where both sides scored (no single side, scorer
or minute, so nothing can be said honestly), a stale fixture id, and a goal whose scorer the feed
has not yet published. When two picks land on one event only the first is named; the body has room
for one line.

## Contract 4: the app

`LingoCall` on `MyTurnContent`, every field `decodeIfPresent` — all My Turn state is one
UserDefaults blob and an old build must survive a new key.

`LingoCalls.offer(context:) -> [LingoCall]` is pure: `MatchContext` in, three calls out, seeded by
`fixtureKey` so a paused slip never reshuffles. `MyTurnStore` gains
`matchCalls { fixtureId, pickedIds, pickedAt }`.

After the match the app resolves locally against the fixture's stored events rather than waiting
for a push it may never have received. That means the trigger logic exists in Deno and in Swift.
**Both read the same test vectors** from `tools/myturn/call_vectors.json`, so the two cannot
disagree without a test going red.

## What is out of scope

Substitutions, bookings and VAR, because no push carries them. The competition clause on a
full-time push (`Through to the last 16.`) goes with the pool line when a pick lands; the title
still carries the scoreline and the tap still opens the result. Asking her to confirm she said it.
Any line about how a goal was built. A leaderboard, a streak, or a reminder to come back — the
store header rule stands: she did not choose this hobby.

## What the feed cannot say, and what it would cost to fix

The content pass cut ten kinds of line. Every casualty was the feed, not the voice. Ranked by
what I would pay for them:

1. **A keeper howler.** No event carries a mistake. The best living-room line in the deck and it
   cannot ship at any price.
2. **Red cards, ten men, substitutions.** The events exist in `/fixtures/events`. No push carries
   them, and the push is the delivery. Fixable only by sending a notification we have decided not
   to send.
3. **A brace or a hat-trick.** Needs a running per-scorer tally across the match; the goal push
   knows one scorer and no history.
4. **Shot quality, placement, how the goal was built.** `detail` is `Normal Goal | Penalty | Own
   Goal` and nothing else. This is the one the matchup card most tempts you into, because
   `opp-set-piece` and `opp-aerial` are live tags with no event-level counterpart.
5. **A goalless first half.** `halftime` carries ahead / level / behind and `conceded`, but not
   whether *we* have scored, so "nil-nil at half-time" is inexpressible. `level` plus
   `conceded: 0` is close and is not the same thing.
6. **A margin.** `fulltime` carries win / draw / loss and clean sheet, no goal difference, so
   nothing can fire on the four-nil the moment it happens.

**5 and 6 are the cheap ones**, and they are the next thing to do: a `scored` field on the
half-time outcome and a `goalDifference` on full-time. Both numbers are already inside the payload
match-watcher polls every minute, so neither costs an API call. Deferred only because three agents
were holding this contract open at the time.
