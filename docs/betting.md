# Betting

Staff-run prediction markets. Members stake virtual coins on one outcome, and the winners share the losing side's coins in proportion to their stakes (pari-mutuel). Coins have no real value. See [economy.md](economy.md) for the coin economy and [PLAN.md](../PLAN.md) for the original design.

Source files:

| Piece | File |
|---|---|
| Market rules, wagers, odds, settlement, cancel and refunds | `services/betService.js` |
| `/bet` command, embeds, autocomplete | `commands/economy/bet.js` |
| Market model | `models/betMarketSchema.js` |
| Wager model | `models/wagerSchema.js` |
| Coin movement helpers (shared) | `services/economyService.js` (the `ledger` group) |

## Market lifecycle

```mermaid
stateDiagram-v2
    [*] --> open: /bet create
    open --> closed: /bet close (staff)
    open --> settled: /bet resolve (payout)
    open --> cancelled: /bet cancel, or resolve that refunds
    closed --> settled: /bet resolve (payout)
    closed --> cancelled: /bet cancel, or resolve that refunds
    settled --> [*]
    cancelled --> [*]
```

| Status | Accepts wagers | Can be closed | Can be resolved | Can be cancelled |
|---|---|---|---|---|
| `open` | Yes, until `closesAt` | Yes | Yes | Yes |
| `closed` | No | No (already closed) | Yes | Yes |
| `settled` | No | No | No (`already_settled`) | No (`already_settled`) |
| `cancelled` | No | No | No (`already_settled`) | No (`already_settled`) |

Notes:

- The `open` to `closed` transition is explicit (`/bet close`). When `closesAt` passes, the status stays `open`, but `placeWager` refuses wagers (`market_closed`). Lists and autocomplete still show the market as open, with a "Cierra" time in the past. This follows PLAN.md ("must reject wagers once the stored closing time has passed. This avoids relying on an in-memory timer"), which only requires refusing wagers; the stale label is a display issue (issue 8).
- Resolve and cancel accept both `open` and `closed`. Resolve does not check `closesAt` (verified in `resolveMarket`), so a staff member can resolve a market that is still open and before its close time. Wagers placed concurrently conflict on the market row, and once the status is `settled`/`cancelled` no further wager is accepted, so the money stays consistent. PLAN.md ("After the result is known, staff selects the winning outcome") neither requires nor forbids a close-time check; whether to add one is an owner decision (issue 9).
- `settled` and `cancelled` are terminal. Every transition is a conditional update on the current status, so a market is finished exactly once, even under concurrent staff commands.
- A resolve can end in `cancelled` instead of `settled`, when nobody backed the winning outcome, or when only one outcome was funded. See [Refunds and cancellation](#refunds-and-cancellation).

## Constants

All values are in `BET` at the top of `services/betService.js`.

| Constant | Value | Meaning |
|---|---|---|
| `feeRate` | 0.05 | Fee taken from the losing pool on settlement (5%). |
| `minOutcomes` / `maxOutcomes` | 2 / 5 | Outcomes per market. |
| `minStake` | 1 | Smallest wager, in whole coins. |
| `maxQuestionLength` | 200 | Question length. Also the Discord option limit in `bet.js`. |
| `maxDescriptionLength` | 1000 | Rules text length. Also the Discord option limit in `bet.js`. |
| `maxOutcomeLength` | 50 | Outcome label length. Also the Discord option limit in `bet.js`. |
| `maxReasonLength` | 300 | Cancel reason length. Also the Discord option limit in `bet.js`. |

The error messages in `utils/economyErrors.js` repeat these lengths as text. They are not generated from the constants.

## Commands

All `/bet` subcommands are also available with the prefix (`c!bet wager A1B2C3 o1 500`). Options are positional or keyed (`monto=500`), as described in PLAN.md. Market IDs are 6 uppercase hex characters.

Staff means `isStaff()`: the owner, or a role in `MOD_ROLES` from `config.json`. Each staff subcommand checks this in its handler. The command as a whole is open to everyone.

Visibility: `create`, `close`, `resolve` and `cancel` reply publicly. `list`, `view` and `wager` reply ephemerally.

### `/bet create` (staff)

| Option | Required | Rules |
|---|---|---|
| `pregunta` | Yes | 2 to 200 characters. `@` mentions are neutralized. |
| `opcion1`, `opcion2` | Yes | 1 to 50 characters each. |
| `opcion3`, `opcion4`, `opcion5` | No | Same rules. Empty ones are dropped. |
| `duracion` | Yes | Choice: 30 minutes, 1, 3, 6 or 12 hours, 1, 3, 7 or 14 days. Market closes this long after creation. |
| `descripcion` | No | Up to 1000 characters. Shown as the embed description. |

Validation: at least 2 and at most 5 outcomes after trimming and dropping empties. Labels must be distinct, case-insensitively. The close time must be in the future. The market ID is random, and the service retries up to 5 times on a collision.

Example: `/bet create pregunta:"¿Quién gana, Lakers o Knicks?" opcion1:Lakers opcion2:Knicks opcion3:Empate duracion:"3 horas"`

Errors: `min_outcomes`, `max_outcomes`, `duplicate_outcome`, `outcome_too_long`, `question_too_long`, `description_too_long`, `invalid_question`, `close_time_past`, `market_id_generation_failed`.

### `/bet list` (everyone)

Shows up to 5 of the 10 newest markets with status `open` or `closed`, one embed each (verified: `listMarkets(..., { limit: 10 })`, then `slice(0, 5)`). Settled and cancelled markets are not listed. The embed shows the ID, the total pool, the outcomes, and the close time. When more than 5 are found, the reply says "Mostrando 5 de N", where N is at most 10 even if more markets are open, and there is no way to see the rest from `list` (use `/bet view` with the ID or autocomplete).

To see history, use `/bet view` with `estado:todas`. `list` has no history option.

### `/bet view id:<market> [estado]` (everyone)

Shows one market in detail, ephemeral. The embed includes:

- Status, close time, total pool, number of bettors.
- One field per outcome: pool, share of the total, a bar, and the estimated odds for 1 coin.
- The caller's own position, if they have a wager: stake, projected payout if that outcome wins, and the result once the market is settled.
- The settlement summary (pools, fee, payout total, number of winners) once settled.
- The cancellation reason once cancelled.

`estado`: `activas` refuses settled and cancelled markets with `market_not_open`. `todas`, or leaving it out, shows a market in any status. Autocomplete for `id` follows the same rule (verified): with `estado` omitted it searches every status, exactly like `todas`; only `activas` limits it to `open` and `closed`. Note that the creation footer and the market footer contain `<@creatorId>`, but Discord does not render mentions in embed footers, so the raw `<@...>` text is shown.

### `/bet wager id:<market> opcion:<outcome> monto:<n>` (everyone)

| Option | Rules |
|---|---|
| `id` | Market ID. Autocomplete offers open and closed markets. |
| `opcion` | Outcome, typed as its label or its id (`o1` to `o5`). Autocomplete lists the market's outcomes. |
| `monto` | Whole number, at least 1. |

Steps (all in one transaction, in `placeWager`):

1. Amount must be a whole number of at least `minStake`.
2. The market must exist, be `open`, and have `closesAt` in the future.
3. The outcome must exist.
4. The market row is claimed with a conditional update (status still open, close time still ahead). This also serializes concurrent wagers and settlement on the same market.
5. If the caller already has a wager on a different outcome, it is refused (`outcome_locked`). If it is the same outcome, the wager is a top-up.
6. The stake is debited with `balance >= monto`. A short balance gives `insufficient_funds`.
7. The wager is created or incremented, and a `bet_stake` ledger row is written.

Rules:

- One selection per member per market. Members can add more coins to the same outcome before the close, but cannot switch or hedge.
- A wager at or after `closesAt` is refused, even if the status is still `open`.
- The reply shows the new balance, the caller's total on that outcome, the projected payout, and the current pool split.

Example: `c!bet wager A1B2C3 o1 500`.

Errors: `invalid_amount`, `market_not_found`, `market_not_open`, `market_closed`, `invalid_outcome`, `outcome_locked`, `insufficient_funds`.

### `/bet close id:<market>` (staff)

Closes an `open` market early. No more wagers are accepted. The market can still be resolved or cancelled. The reply is public and shows the total pool.

This is one conditional update (`open` to `closed`), so only one caller can close a market. It is not in a transaction, because nothing else needs to change.

Errors: `market_not_found`, `market_not_open`.

### `/bet resolve id:<market> resultado:<outcome>` (staff)

Settles the market with the winning outcome. The creator of a market cannot resolve it (`creator_cannot_resolve`). Another staff member has to do it.

The result is one of:

- **Payout** (the normal case): the market becomes `settled`. Winners are paid. See [Pari-mutuel payout math](#pari-mutuel-payout-math).
- **Refund** (`reason: no_winning_wagers`): nobody backed the winning outcome. Every wager is refunded in full, and the market becomes `cancelled`, with `winningOutcomeId` set.
- **Refund** (`reason: single_outcome`): every wager is on one outcome. There is no opposing side, so everything is refunded with no fee, and the market becomes `cancelled`.

The reply says which one happened.

Errors: `market_not_found`, `invalid_outcome`, `creator_cannot_resolve`, `already_settled`.

### `/bet cancel id:<market> motivo:<text>` (staff)

Cancels an `open` or `closed` market. Every wager is refunded in full, with no fee. `motivo` is required (3 to 300 characters). The creator may cancel their own market; only resolve is restricted.

Errors: `reason_required`, `reason_too_long`, `market_not_found`, `already_settled`.

## Pari-mutuel payout math

There is no fixed price. All stakes on the winning outcome form the winning pool. All stakes on the other outcomes form the losing pool. Winners share the losing pool in proportion to their stake.

```
winningPool   = sum of stakes on the winning outcome
losingPool    = totalPool - winningPool
fee           = floor(losingPool * feeRate)            feeRate = 0.05
distributable = losingPool - fee
payout(user)  = stake + floor(stake / winningPool * distributable)
roundingRemainder = distributable - sum(floor shares)  (not paid, not in the ledger)
```

Settlement uses the final pools at the moment of resolve. These figures are stored on the market in `settlement`.

### Worked example

Market "Lakers or Knicks". Options: `o1` Lakers, `o2` Knicks.

| Member | Outcome | Stake |
|---|---|---|
| Ana | Lakers | 300 |
| Ben | Lakers | 100 |
| Caro | Knicks | 100 |

Staff resolve with Lakers winning.

- `totalPool` = 500
- `winningPool` = 400 (Lakers)
- `losingPool` = 100 (Knicks)
- `fee` = floor(100 * 0.05) = 5
- `distributable` = 100 - 5 = 95
- Ana: 300 + floor(300 / 400 * 95) = 300 + floor(71.25) = **371**
- Ben: 100 + floor(100 / 400 * 95) = 100 + floor(23.75) = **123**
- `payoutTotal` = 494
- `roundingRemainder` = 95 - (494 - 400) = 1

Check: 494 paid + 5 fee + 1 remainder = 500. Caro loses her 100 stake.

Ledger rows for this market: `bet_stake` -300 (Ana), -100 (Ben), -100 (Caro), `bet_payout` +371 (Ana), +123 (Ben), `bet_fee` -5 (no user). See [Known issues](#known-issues) for how the fee row affects the ledger totals.

### Estimated odds

Before settlement, odds are estimates. They use the same formula, applied to the current pools. The embeds show two kinds of numbers:

- **Projected payout** for the caller's own stake, and the estimated payout in the wager reply. These use the real stake, so they are accurate to the coin. They change as other members wager.
- **Odds for 1 coin** per outcome, shown in `/bet view` and in the outcome fields. This uses a stake of 1 coin, and the result is floored. See [Known issues](#known-issues): most markets show a whole-number multiplier, which is wrong.

`estimatePayout` returns `null` when the winning pool is 0. The embeds then show `—`.

## Refunds and cancellation

A cancelled market refunds every wager in full, with no fee. Cancellation happens in three ways:

| Trigger | Status | Fee | Recorded reason |
|---|---|---|---|
| `/bet cancel` (staff) | `cancelled` | None | The staff reason |
| `/bet resolve`, no wagers on the winning outcome | `cancelled` | None | Fixed text: nobody backed the winning outcome |
| `/bet resolve`, wagers on a single outcome only | `cancelled` | None | Fixed text: all wagers on one outcome |

Refunds are one `bet_refund` ledger row per member, with reference `refund:<marketId>:<userId>`. The market stores `refundedTotal` and `refundsCount`.

The market is refunded at most once. The status claim at the end of the transaction makes a second attempt fail with `already_settled`, and the transaction is rolled back.

## Ledger rows

| Type | Amount | userId | Reference | Written when |
|---|---|---|---|---|
| `bet_stake` | negative | bettor | `<interactionId>:stake` | Wager placed or topped up |
| `bet_refund` | positive | bettor | `refund:<marketId>:<userId>` | Cancel, or a refund-type resolve |
| `bet_payout` | positive | winner | `settle:<marketId>:<userId>` | Payout settlement (stake plus winnings) |
| `bet_fee` | negative | `null` | `fee:<marketId>` | Payout settlement, if the fee is above 0 |

`bet_stake` references use the Discord interaction ID, or `prefix-<messageId>` for prefix commands.

`bet_fee` has `balanceAfter: null`, because no wallet is involved.

## Data models

### BetMarket (`models/betMarketSchema.js`)

Unique `(guildId, marketId)`. Index `(guildId, status, closesAt)`.

| Field | Type | Meaning |
|---|---|---|
| `guildId` | String | Discord server ID. |
| `marketId` | String | 6 uppercase hex characters. Unique per guild. |
| `creatorId` | String | Staff member who created the market. Cannot resolve it. |
| `question` | String | Title. `@` neutralized. |
| `description` | String, default `""` | Rules. `@` neutralized. |
| `outcomes` | Array of `{id, label}`, 2 to 5 | Positional ids `o1` to `o5`. |
| `status` | Enum, default `open` | `open`, `closed`, `settled`, `cancelled`. |
| `wagerCount` | Number, default 0 | Count of successful wager placements, top-ups included (verified: `$inc: 1` inside the `placeWager` transaction, so a wager that later fails, for example on `insufficient_funds`, is rolled back and not counted). It is not the number of distinct bettors. Not displayed. |
| `createdAt` | Date | Creation time. |
| `closesAt` | Date, required | Wagers are refused at or after this time. |
| `closedAt` | Date, default null | Set on `/bet close`, or when resolved or cancelled while open. |
| `resolvedAt`, `resolvedBy` | Date, String, default null | Set on settlement and on refund-type resolve. |
| `winningOutcomeId` | String, default null | Set on settlement and on refund-type resolve. |
| `cancelledAt`, `cancelledBy`, `cancellationReason` | default null | Set on cancel. Also set on refund-type resolve, where `cancelledBy` is the resolving staff member. |
| `settlement` | Embedded, default all zeros | See below. |

`settlement` fields: `totalPool`, `winningPool`, `losingPool`, `feeRate`, `feeAmount`, `distributable`, `payoutTotal`, `roundingRemainder`, `winnersCount`, `refundedTotal`, `refundsCount`, `note`.

### Wager (`models/wagerSchema.js`)

Unique `(guildId, marketId, userId)`: one selection per member per market. Index `(guildId, marketId, outcomeId)` for pool totals.

| Field | Type | Meaning |
|---|---|---|
| `guildId`, `marketId`, `userId` | String | Keys. `marketId` is the human ID. |
| `outcomeId` | String | Outcome the member backed. |
| `stake` | Number, min 1 | Total coins on this market. Grows with top-ups. |
| `createdAt`, `updatedAt` | Date | `updatedAt` is set on top-ups. There is no Mongoose timestamps option. |

## Edge cases

- **Wager at the close time:** refused. The check is `closesAt <= now`.
- **Wager after close, status still open:** refused with `market_closed`.
- **Top-up on the same outcome:** allowed until close.
- **Different outcome after a first wager:** refused with `outcome_locked`.
- **Creator resolves their own market:** refused. Creator can still close or cancel it.
- **Resolve twice, or cancel after settle:** refused with `already_settled`.
- **Zero wagers, then resolve:** a refund-type resolve with `refundedTotal` 0 and `refundsCount` 0. The market ends `cancelled`.
- **Everyone on the winning outcome:** a single-outcome refund, no fee.
- **Winners' shares that do not divide evenly:** the floor leaves a few coins unpaid (`roundingRemainder`). They are not recorded in the ledger.
- **Concurrent wagers:** the market row claim conflicts, so one is retried. A wager cannot land after a close or a settlement that has committed.
- **Concurrent resolve and wager:** one of them wins the conflict. The other sees the new status and fails cleanly.
- **Insufficient balance:** `insufficient_funds`. Nothing is written.
- **Autocomplete:** the typed text is uppercased and matched as an ID prefix. It returns at most 25 results.

## Known issues

These come from reading the code, and were not fixed here. Each one is also in the relevant source file.

1. **Odds for 1 coin are floored, so they are wrong in most markets (verified).** `buildMarketEmbed` in `commands/economy/bet.js` calls `estimatePayout(1, ...)`. `estimatePayout` in `services/betService.js` floors the share, so the multiplier becomes `1 + floor(distributable / winningPool)`. Running the installed code with pools 400 (Lakers) and 100 (Knicks): fee `floor(100 * 0.05) = 5`, distributable 95, `estimatePayout(1, 400, 100) = 1 + floor(95/400) = 1` -> **`1.00x`**, true value `1 + 95/400 = 1.2375` (1.24x). For Knicks, `fee = floor(400 * 0.05) = 20`, distributable 380, `estimatePayout(1, 100, 400) = 1 + floor(380/100) = 4` -> **`4.00x`**, true value 4.80x. The projected payouts for real stakes are correct (`estimatePayout(400, 400, 100) = 495` -> 1.24x; `estimatePayout(100, 100, 400) = 480` -> 4.80x). Fix: compute the display multiplier without flooring, `1 + (losingPool - fee) / winningPool`.
2. **The fee ledger row double-counts the fee (verified).** In `resolveMarket` (`services/betService.js`, the `bet_fee` write), the stakes are already debited in full by the `bet_stake` rows, and the fee is simply the part of the losing stakes that is not paid back. Writing `bet_fee` as a further negative amount means the sum of all rows for a market is `-(fee + roundingRemainder) - fee`, while the real change in wallet balances is `-(fee + roundingRemainder)`. Example with the 400/100 market above, Lakers win: rows `bet_stake` -400 and -100, `bet_payout` +495, `bet_fee` -5. Ledger sum **-10**; sum of wallet deltas (+95 for the Lakers bettor, -100 for the Knicks bettor) **-5**. Per-member sums are correct, because `bet_fee` has `userId: null`. Only guild-wide totals are off. Fix: exclude `bet_fee` from balance reconciliation (treat it as a memo row), or store the fee in a separate field with `amount: 0`.
3. **The rounding remainder is not in the ledger.** Coins left by flooring leave circulation silently. This is intended by PLAN.md, but it is not recorded anywhere except `settlement.roundingRemainder`.
4. **Staff permission is only checked in the command.** `closeMarket`, `resolveMarket` and `cancelMarket` in `services/betService.js` do not check roles. Any future caller that skips the command would bypass the check. PLAN.md asked for checks at the command/service boundary. The command check does cover prefix use (verified): `handleCreate`, `handleClose`, `handleResolve` and `handleCancel` call `isStaff(interaction)`, and the prefix stub carries `message.member`, so `c!bet resolve ...` is refused for non-staff. PLAN.md's "Prefix Command Support" section says `events/messageCreate.js` checks `isStaff`; it does not, the handlers do.
5. **No `deferReply`, and long settlements.** `execute` in `commands/economy/bet.js` never defers (verified). `resolve` and `cancel` on a market with many members run inside one transaction, with one wallet update and one ledger insert awaited per member. On a large market this can pass Discord's 3-second response window (the user then sees "application did not respond" even though the settlement committed), and MongoDB's transaction lifetime limit (`transactionLifetimeLimitSeconds`, 60 s by default). Needs runtime check: the limit on the Atlas deployment. Deferring the reply would fix the first problem; batching the writes (`bulkWrite`, `insertMany`) would shorten the transaction.
6. **A duplicate ledger reference shows a generic error.** If a ledger write collides on `reference`, the transaction aborts (which is the safe result), but the user sees "unexpected error" and the console logs it.
7. **`wagerCount` is written and never read.** It counts placements, not bettors, which is easy to misread.
8. **Status stays `open` after `closesAt`.** Lists and autocomplete keep showing "Abierto" with a close time in the past. Only wagers are refused.
9. **Resolve before the close time is allowed (verified).** The service does not check `closesAt` in `resolveMarket`, and the market does not need to be `closed` first. PLAN.md does not require such a check. Owner decision: if early resolution should be blocked, require `status === 'closed' || closesAt <= now`.
10. **Outcome labels and cancellation reasons are not sanitized.** PLAN.md asks to avoid untrusted text that triggers mentions. The question and description are sanitized with `sanitizeText`. Labels and reasons are shown in embeds, which do not ping, so the risk is low.
11. **Misleading text in `/bet view`.** With `estado:activas` on a settled market, the reply is "Ese mercado no está abierto." (`market_not_open`), which does not say the market is finished.
12. **Refund-type resolve records the resolver as the canceller.** `cancelledBy` is set to the resolving staff member, so audits show a cancellation by someone who did not cancel.
13. **`/bet list` shows only the 5 newest of 10 (verified).** It does not page, and the "Mostrando 5 de N" counter is capped at 10. PLAN.md only says "List open markets". Owner decision whether to page; at minimum the counter should use a real count.
14. **Mentions in embed footers do not render.** `handleCreate` and `buildMarketEmbed` put `Creado por <@id>` in the footer, which Discord shows as raw text.

## Differences from PLAN.md

| Topic | PLAN.md | Code |
|---|---|---|
| Wager unique key | `(guildId, betId, userId)` | `(guildId, marketId, userId)`. Naming only. |
| Odds | Gross multiplier `1 + losingPool * (1 - fee) / winningPool`, unrounded | Same formula with floors. The 1-coin display inherits the floor (issue 1). |
| Rounding | Remainder "stays a small coin sink" | Same, and recorded only in `settlement.roundingRemainder` (issue 3). |
| Fee ledger row | Listed as `bet_fee` | Written with `userId: null` and `balanceAfter: null`. PLAN.md "Build Status" records this. Adds the extra row described in issue 2. |
| Staff check | Each staff action checks `MOD_ROLES`, in the command or service | Command only (issue 4). The owner ID also passes `isStaff`, which PLAN.md does not mention. |
| Market history | "Past markets through a status filter or history command later" | Available as `estado:todas` on `/bet view`. `/bet list` only shows open and closed. |
| Refund-type resolve | Not specified | Ends `cancelled` with `winningOutcomeId` and `resolvedBy` set. |
| Resolve before close | Not specified | Allowed (issue 9). |
| `wagerCount`, `settlement.note` | Not in PLAN.md | Added. |
| Close time | "Stored timestamp, no timers" | Same. Status is not changed when the time passes (issue 8). |
| Cancel by creator | Only resolve is restricted | Same. |
| Testing | A test list is in PLAN.md | No test files exist in the repo (verified: no `*.test.js`, `*.spec.js` or test folder, and no `test` script in `package.json`). |

## Open decisions for the owner

These are verified facts that need a decision, not open questions about the code:

- Whether `resolve` before `closesAt` should be blocked (issue 9).
- Whether the fee ledger row should carry an amount at all (issue 2).
- Whether `/bet list` should page through more than 5 markets (issue 13).

Needs runtime check: the MongoDB transaction lifetime on the deployment, against long settlements (issue 5).
