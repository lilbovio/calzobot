# Economy

Virtual-coin economy for the Discord bot. Coins have no real-world value and cannot be bought or redeemed. Members earn coins with `/work`, take them from each other with `/steal` and `/transfer`, and wager them in staff-run markets (see [betting.md](betting.md)).

Source of truth for the design: [PLAN.md](../PLAN.md). Where the code differs from it, this document says so.

## Overview

| Piece | File |
|---|---|
| Balance, cooldown and transfer rules, ledger writes | `services/economyService.js` |
| Command handlers | `commands/economy/{balance,work,steal,transfer}.js` |
| Error text | `utils/economyErrors.js` |
| Wallet and ledger models | `models/walletSchema.js`, `models/economyLedgerSchema.js` |

Rules that hold everywhere:

- Balances are whole, non-negative numbers, scoped by `guildId` and `userId`.
- Every coin movement runs in a MongoDB transaction. This requires a replica set or sharded cluster. On a standalone `mongod`, commands answer with a configuration error.
- Every coin movement writes one or more ledger rows.
- Cooldowns are stored as timestamps in the wallet. Nothing uses timers.
- Staff-only actions check `isStaff()` (owner or a role in `MOD_ROLES`, from `config.json`).

## Commands

Every command is available as a slash command and as a prefix command. The default prefix is `c!`, and a guild can override it. The prefix form accepts the same options, positional or keyed (`monto=500`). See PLAN.md, "Prefix Command Support".

### `/balance [usuario]`

| | |
|---|---|
| Usage | `/balance`, `/balance usuario:@member`, `c!balance @member` |
| Options | `usuario` (member, optional). Default: the caller. |
| Permissions | Everyone. |
| Cooldown | None. |
| Visibility | Ephemeral. |

Shows the balance. When the caller checks their own balance, it also shows when `/work` and `/steal` are available again (`Ahora` if they are available now). Other members' cooldowns are not shown.

Side effect: viewing a balance creates the wallet (with balance 0) if it does not exist yet (verified: `getCooldowns` -> `getWallet` inserts). This also applies to users who never used the bot and to bot accounts (`balance.js` does not refuse bots). PLAN.md does not address it. It is harmless for balances, but there is no cleanup, so every looked-up user gets a permanent row.

Example: `/balance` shows the balance in server coins (for example 1.240), `Próximo /work` as a relative time (for example "in 42 minutes"), and `Próximo /steal` as `Ahora` when it is available.

### `/work`

| | |
|---|---|
| Usage | `/work`, `c!work` |
| Options | None. |
| Permissions | Everyone. |
| Cooldown | 1 hour (`ECONOMY.work.cooldownMs`). |
| Visibility | Public: the reply is visible in the channel. |

Pays a random reward between 100 and 250 coins (both inclusive, whole numbers). The reward is credited together with the new cooldown, in one transaction. If the cooldown has not expired, the command shows how long to wait and nothing changes.

Example: a member with 1.000 coins runs `/work` and gets 180. Balance becomes 1.180. `Próximo cobro` is set to one hour from now.

### `/steal usuario:@member`

| | |
|---|---|
| Usage | `/steal usuario:@member`, `c!steal @member` |
| Options | `usuario` (member, required). |
| Permissions | Everyone. The target must be a non-bot member of the server, and not the caller. |
| Cooldown | 2 hours (`ECONOMY.steal.cooldownMs`). Spent on every attempt that passes the pre-checks, success or failure. Self-target and empty-target refusals do not spend it. |
| Visibility | Ephemeral. |

Rules, in order:

1. The target must not be a bot. The target must be in the guild member cache, which the command checks.
2. Self-steal is refused, and the cooldown is not spent.
3. A target with no coins (or no wallet) is refused, and the cooldown is not spent.
4. The steal cooldown is claimed.
5. The steal amount is `min(max(floor(targetBalance * rate), 25), 500, targetBalance)`, where `rate` is drawn uniformly from 10% to 20% in whole-percent steps.
6. Success chance is 40%.
   - **Success:** the amount moves from the target to the caller.
   - **Failure:** the caller pays a fine of `min(floor(amount * 10%), 100)`, capped at the caller's balance. The fine is removed from circulation. It is not paid to the target.

Example: the target has 1.000 coins. The rolled rate is 15%, so `floor(150)` gives an amount of 150 (inside the 25-500 clamp). On success, the caller gains 150 and the target goes to 850. On failure, the fine is `floor(150 * 0.10) = 15`. If the caller has only 9 coins, the fine is 9.

Small targets (verified math): the 25-coin floor is applied before the cap at the target's balance. A target with 20 coins rolls `floor(20 * 0.10..0.20) = 2..4`, the floor raises it to 25, and the balance cap brings it to 20: **a successful steal takes all 20 coins.** Any target with 25 coins or fewer loses everything on a successful steal, and targets up to 249 coins always lose at least 25. PLAN.md ("min 25, max 500", "do not allow a target's balance to fall below zero") allows this reading: the balance never goes negative, and PLAN.md does not say a minimum balance must be left.

Fine cap (verified math): the stolen amount is at most 500, so the fine is at most `floor(500 * 0.10) = 50`. The `maxFine` of 100 from PLAN.md can never be reached with the current constants.

Note: when the target has fewer than 25 coins, the minimum of 25 is still capped by their balance, so the target can lose all of it. For example, a target with 20 coins loses 20 on success.

### `/transfer usuario:@member monto:<n>`

| | |
|---|---|
| Usage | `/transfer usuario:@member monto:100`, `c!transfer @member 100` |
| Options | `usuario` (member, required), `monto` (whole number, min 1, required). |
| Permissions | Everyone. Target must be a non-bot member of the server and not the caller. |
| Cooldown | None. |
| Fee | None. |
| Visibility | Ephemeral. |

Debits the caller and credits the target in one transaction. The sender must have enough coins. The receiver's wallet is created if it does not exist yet. Two ledger rows are written (`transfer_sent` and `transfer_received`).

Example: `/transfer usuario:@Ana monto:50` moves 50 coins. The reply shows both new balances.

## Constants

All tunable values live at the top of `services/economyService.js` in the `ECONOMY` object. The betting constants are in `BET` in `services/betService.js` (see [betting.md](betting.md#constants)).

| Constant | Value | Location | Meaning |
|---|---|---|---|
| `ECONOMY.work.minReward` | 100 | `services/economyService.js` | Smallest `/work` payout. |
| `ECONOMY.work.maxReward` | 250 | `services/economyService.js` | Largest `/work` payout. |
| `ECONOMY.work.cooldownMs` | 3600000 (1 h) | `services/economyService.js` | Time between `/work` claims. |
| `ECONOMY.steal.successRate` | 0.4 | `services/economyService.js` | Chance a steal succeeds. |
| `ECONOMY.steal.minRate` | 0.1 | `services/economyService.js` | Lowest share of the target's balance that can be stolen. |
| `ECONOMY.steal.maxRate` | 0.2 | `services/economyService.js` | Highest share of the target's balance that can be stolen. |
| `ECONOMY.steal.minAmount` | 25 | `services/economyService.js` | Floor on the stolen amount (capped by the target's balance). |
| `ECONOMY.steal.maxAmount` | 500 | `services/economyService.js` | Ceiling on the stolen amount. |
| `ECONOMY.steal.cooldownMs` | 7200000 (2 h) | `services/economyService.js` | Time between steal attempts. |
| `ECONOMY.steal.fineRate` | 0.1 | `services/economyService.js` | Fine on a failed steal, as a share of the attempted amount. |
| `ECONOMY.steal.maxFine` | 100 | `services/economyService.js` | Cap on the failed-steal fine. |

Changing a constant takes effect after the bot restarts. Some values are repeated in text: the message strings in `utils/economyErrors.js` and the command descriptions in `commands/economy/*.js` are not generated from these constants.

## Data models

### Wallet (`models/walletSchema.js`)

One document per `(guildId, userId)`. Unique index on `(guildId, userId)`.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `guildId` | String, required | | Discord server ID. |
| `userId` | String, required | | Discord user ID. |
| `balance` | Number, required, min 0 | 0 | Whole coins. The `min` validator only runs on save or validated updates. The non-negative guarantee comes from the `balance >= amount` filter in `debitWallet`. |
| `workAvailableAt` | Date | `null` | End of the `/work` cooldown. `null` = never claimed. |
| `stealAvailableAt` | Date | `null` | End of the `/steal` cooldown. Set on every attempt. |
| `createdAt`, `updatedAt` | Date | auto | Mongoose timestamps. |

Wallets are created lazily, on the first use that needs one.

### EconomyLedger (`models/economyLedgerSchema.js`)

Append-only. Rows are never updated.

| Field | Type | Default | Meaning |
|---|---|---|---|
| `guildId` | String, required | | Discord server ID. |
| `userId` | String | `null` | Member whose balance changed. `null` for `bet_fee`. |
| `amount` | Number, required | | Signed coins. Negative = the wallet lost coins. |
| `type` | String, required, enum | | One of the types listed below. |
| `balanceAfter` | Number | `null` | Wallet balance right after the change. `null` for `bet_fee`. |
| `relatedUserId` | String | `null` | The other member in a transfer or steal. |
| `marketId` | String | `null` | Market ID for `bet_*` rows. |
| `reference` | String, required, **unique** | | Idempotency key. See below. |
| `createdAt` | Date | auto | Only `createdAt` exists. |

Indexes: unique `reference`; `(guildId, userId, createdAt desc)` for member history; `(guildId, marketId)` for market audits.

## Ledger and auditing

### Types

| Type | Amount sign | Written by |
|---|---|---|
| `work_reward` | + | `/work` |
| `steal_gain` | + | Thief on a successful steal |
| `steal_loss` | - | Target on a successful steal, **or** the thief's failed-steal fine (the fine reuses this type, with `relatedUserId` = target) |
| `transfer_sent` | - | `/transfer` sender |
| `transfer_received` | + | `/transfer` receiver |
| `bet_stake`, `bet_refund`, `bet_payout`, `bet_fee` | see [betting.md](betting.md#ledger-rows) | Betting |

### Reference format

`reference` is what makes each write idempotent. Two writes with the same reference cannot both commit: the second one fails on the unique index, which aborts the whole transaction.

- Economy commands use the Discord interaction ID plus a suffix, for example `<interactionId>:work`, `<interactionId>:sent` / `:received`, `<interactionId>:gain` / `:loss`, `<interactionId>:fine`.
- Prefix commands use `prefix-<messageId>` as the interaction ID, so the same rule applies.
- Betting uses other forms, listed in [betting.md](betting.md#ledger-rows).

A duplicate reference is not reported with a specific message. It reaches `describeError` as an unknown error and gets the generic "unexpected error" text. This is acceptable: references are built from the interaction ID (or `prefix-<messageId>`), so a duplicate means the same interaction or message was processed twice, which is exactly what the unique index is there to block. A transaction retried by `withTransaction` does not trigger it, because the aborted attempt's ledger insert is rolled back.

### Auditing

- A member's history can be read with `getHistory(guildId, userId, limit)` in `services/economyService.js`. No command exposes it yet (PLAN.md step 6).
- Per member, the sum of `amount` over their rows equals the change in their wallet balance, since every balance change has a row.
- The sum of all rows does not reconcile to wallet balances for betting markets, because of the fee row. See [betting.md](betting.md#known-issues).

## Concurrency and atomicity

- `runTransaction` runs work in a session and retries on transient conflicts. The callback must be safe to run again.
- `debitWallet` uses `findOneAndUpdate` with `balance: {$gte: amount}`. Two simultaneous debits cannot overspend.
- `claimCooldown` uses one conditional update. The cooldown is claimed only when it is `null`, missing, or expired. Two simultaneous commands cannot both claim.
- `creditWallet` upserts, so a recipient without a wallet still works.
- `ensureWallet` handles the duplicate-key race when two requests create the same wallet.

## Error handling

Expected failures throw `EconomyError` with a code. `describeError` in `utils/economyErrors.js` maps the code to a message.

| Code | Shown when |
|---|---|
| `work_cooldown` | `/work` is still on cooldown (shows the remaining time). |
| `steal_cooldown` | `/steal` is still on cooldown. |
| `self_steal`, `self_transfer` | Target is the caller. |
| `target_empty` | Steal target has no coins. |
| `invalid_amount` | Amount is not a positive whole number. |
| `insufficient_funds` | Caller cannot cover the amount. |
| `credit_failed` | Defensive check, should not happen. |
| `not_staff`, `not_in_guild` | Command used without permission or outside a server. |

Any other error is logged to the console with its full stack, and the user sees a generic message. The message for a configuration problem (no transactions support) is explicit.

## Known issues

These come from reading the code. They are not fixed here.

- `services/economyService.js` `steal`: the fine has no dedicated ledger type. It is recorded as `steal_loss` (verified), with the thief as `userId` and the target as `relatedUserId`, so the type is ambiguous in audits: a `steal_loss` row can mean "was robbed by `relatedUserId`" or "paid a fine for trying to rob `relatedUserId`". PLAN.md lists the ledger types (`steal_gain`, `steal_loss`, ...) without a fine type and calls the fine "a coin sink, not a transfer", so it neither requires nor forbids this. The `reference` suffix (`:loss` vs `:fine`) is the only way to tell them apart. A dedicated `steal_fine` type would be clearer.
- `commands/economy/steal.js` and `transfer.js`: the membership check uses the gateway cache (`interaction.guild.members.cache`). The cache is not fully populated in a guild above 50 members (discord.js `large_threshold`), but in **slash mode** the target from the user option is added to the cache before `execute` runs, so a real member passes. In **prefix mode** a mention is also cached, but a raw user ID of an offline member that the bot has not seen is refused.
- `utils/permissions.js` `requireStaff` throws a plain `Error('not_staff')`, not an `EconomyError`. `describeError` would show the generic message. No economy file calls it today.
- `services/economyService.js` `getWallet` creates wallets for any user ID it is given. Viewing a balance adds a row, even for bots.
- The betting-related issues (odds display, fee ledger row, staff checks) are listed in [betting.md](betting.md#known-issues).
