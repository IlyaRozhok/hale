import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type { ExchangeInput, TransactionDto } from "@hale/contracts";
import { DataSource, type EntityManager } from "typeorm";
import { internalTransferSql } from "../cash/wallet";
import type { TxType } from "../domain/classify";
import { ruleMatches, typeCategory } from "../domain/classify";
import {
  EXCHANGE_STORED_TYPE,
  type ExchangeFacts,
  type ExchangeRefusal,
  exchangeMove,
  exchangeRefusal,
  restoresExactly,
  sameExchange,
} from "../domain/exchange";
import type { AccountKind } from "../domain/ledger";
import { Clock } from "../time/clock";
import { LimitService } from "../today/limit.service";
import { CASH_TARGET_NAME, type RowBefore, keepExchange, lockExchange, raiseBalance, retargetExchange, takeBack } from "./exchange";
import { ReclassifyService } from "./reclassify.service";
import { TransactionsService } from "./transactions.service";

const REFUSAL: Record<ExchangeRefusal, string> = {
  not_outgoing: "only an outgoing transfer can be an exchange",
  account: "only a transfer from a bank account can be an exchange",
  not_transfer: "only a transfer to a person or to one's own account can be an exchange",
  internal: "a transfer between one's own accounts here is not an exchange",
  pays_planned: "the operation pays a planned payment",
};

interface LockedRow extends RowBefore {
  amount: number;
  account_kind: AccountKind;
  from_wallet: boolean;
  internal: boolean;
  pays_planned: boolean;
  description: string;
  counter_iban: string | null;
  counter_name: string | null;
}

/**
 * Task О1 (the owner's decision of 5 December 2026): «Обмен» about ONE outgoing transfer. The person says where the
 * value came back — the cash wallet or a balance kept by hand — and how much, in that target's currency. The transfer
 * stops being spending (it is stored as a transfer between own accounts, domain/exchange.ts) and the target grows by
 * what came. Nothing compares what was given with what came: when less came, all the money is lower by the
 * difference by itself.
 *
 * Only this transfer: the recipient's other transfers and the answer about the recipient («Это мой счёт» and the
 * rest) are not touched, and a later answer about the recipient leaves an exchanged transfer as it is.
 *
 * THE INVARIANT (domain/exchange.ts): a transaction that is an exchange is never spending. Here: the row is made an
 * own transfer typed by the owner BEFORE its exchange is kept, and its exchange is forgotten BEFORE the row is given
 * back its earlier type — the database refuses the other order (migration 0045).
 *
 * Locks: the transfer's row first, then the balances (by id), then the exchange (lockExchange).
 * TransactionsService.edit takes the transfer's row first too, and ends an exchange in the same order. Deleting a
 * balance takes the balance and then the exchanges that name it, which is the same order again.
 *
 * Every change here fixes the day afresh in the same transaction (LimitService), whatever the target: a balance set
 * aside does not move the limit, but the day's row of all the money (К1) is written by the same fixing, and the
 * transfer no longer counts as spent.
 */
@Injectable()
export class ExchangeService {
  constructor(
    @Inject(DataSource) private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(TransactionsService) private readonly tx: TransactionsService,
    @Inject(LimitService) private readonly limit: LimitService,
    @Inject(ReclassifyService) private readonly reclassify: ReclassifyService,
  ) {}

  /**
   * Makes the transfer an exchange, or gives its exchange another target or amount: what the earlier one added is
   * taken back first (takeBack), then the new one is added. The same request again changes nothing, so a repeated
   * request never adds twice. Neither does another amount for a balance that was re-entered in another currency since:
   * the exchange is recorded anew and the balance is left as the hand entered it (exchangeAdds).
   *
   * «Уже учтено» (`alreadyCounted`, task О1в): the person had raised the balance by hand for this purchase. The
   * exchange is recorded and the transfer is no spending, and the balance is not raised again; changing the flag, the
   * amount or the target of an exchange keeps the one transfer counted once in every direction (the table at
   * exchangeMove). Refused for cash (422): the wallet has no figure a hand could have raised — it is the sum of its
   * changes, and the cash received for a transfer from before the wallet started is already left out (`counted`).
   *
   * Cash: the wallet must be started (409 otherwise — there is nowhere to keep the cash). For a transfer from before
   * the wallet started the exchange is kept and the transfer is no spending, but the wallet does not grow: its
   * opening balance already holds that cash (`counted` false in the answer).
   */
  async set(id: number, p: ExchangeInput): Promise<TransactionDto> {
    await this.ds.transaction(async (m) => {
      const row = await this.lock(m, id);
      const kept = await lockExchange(m, id, [p.balanceId]);
      const refusal = exchangeRefusal({
        amount: row.amount,
        accountKind: row.account_kind,
        type: row.type as TxType | null,
        internal: row.internal,
        fromWallet: row.from_wallet,
        paysPlanned: row.pays_planned,
        exchanged: kept !== null,
      });
      if (refusal) throw new UnprocessableEntityException(REFUSAL[refusal]);

      const asked = await this.target(m, p);
      if (kept && sameExchange(kept, asked)) return;

      if (kept) {
        await takeBack(m, kept);
        await retargetExchange(m, id, asked);
      } else {
        // By the owner's hand alone: no rule stands behind it, so deleting or changing the recipient's answer leaves it.
        await m.query(
          `UPDATE transactions SET type = $2, category = $3, type_source = 'owner', owner_rule_id = NULL, needs_label = false WHERE id = $1`,
          [id, EXCHANGE_STORED_TYPE, typeCategory(EXCHANGE_STORED_TYPE)],
        );
        await keepExchange(m, id, asked, row, this.clock.now());
      }
      // What the earlier one added has been taken back above (takeBack looks at the same table).
      const { adds } = exchangeMove(kept, asked);
      if (adds !== 0) await raiseBalance(m, asked.balanceId!, adds);
      await this.limit.invalidate("exchange", m);
    });
    return this.tx.one(id);
  }

  /**
   * The transfer is no exchange any more: its target loses what the exchange added (a balance kept by hand never
   * goes below zero and keeps a hand edit made since; one deleted or re-entered in another currency is left alone;
   * an exchange «уже учтено» added nothing, so nothing is taken off)
   * and the row is what it was before. When the recipient's answer it was typed through has been changed or deleted
   * since, or the recipient was answered after the exchange with another type, the row is instead recognised afresh
   * under the answers of now, as a deleted rule's rows are (restoresExactly). Asked for a transfer that is no
   * exchange, nothing changes.
   */
  async undo(id: number): Promise<TransactionDto> {
    const afresh = await this.ds.transaction(async (m) => {
      const row = await this.lock(m, id);
      const kept = await lockExchange(m, id);
      if (!kept) return false;
      await takeBack(m, kept);
      const rule =
        kept.ownerRuleIdBefore !== null && kept.ownerRuleIdBefore > 0
          ? ((await m.query(`SELECT type FROM rules WHERE id = $1`, [kept.ownerRuleIdBefore]))[0] as { type: string } | undefined) ?? null
          : null;
      // Answers about recipients given since the exchange, oldest first as the classifier applies them.
      const since: { matchKind: "merchant" | "iban" | "recipient"; matchValue: string; direction: "in" | "out" | null; type: string }[] = await m.query(
        `SELECT match_kind AS "matchKind", match_value AS "matchValue", direction, type FROM rules WHERE label IS NOT NULL AND id > $1 ORDER BY id`,
        [kept.lastRuleIdBefore],
      );
      const answered =
        since.find((r) => ruleMatches(r, { amount: row.amount, description: row.description, counterIban: row.counter_iban, counterName: row.counter_name })) ?? null;
      const exact = restoresExactly(kept, rule, answered);
      // The exchange is forgotten first: while it stands the row cannot be given another type (the invariant).
      await m.query(`DELETE FROM transfer_exchanges WHERE transaction_id = $1`, [id]);
      await m.query(
        `UPDATE transactions SET type = $2, category = $3, type_source = $4, owner_rule_id = $5, needs_label = $6 WHERE id = $1`,
        [id, kept.typeBefore, kept.categoryBefore, exact ? kept.typeSourceBefore : null, exact ? kept.ownerRuleIdBefore : null, kept.needsLabelBefore],
      );
      await this.limit.invalidate("exchange", m);
      return !exact;
    });
    if (afresh) await this.reclassify.reclassifyIds([id]);
    return this.tx.one(id);
  }

  private async lock(m: EntityManager, id: number): Promise<LockedRow> {
    const row = (
      await m.query(
        `SELECT t.type, t.category, t.type_source, t.owner_rule_id, t.needs_label, t.amount::float8 AS amount, t.from_wallet,
                t.description, t.counter_iban, t.counter_name,
                a.kind AS account_kind, ${internalTransferSql("t")} AS internal,
                (EXISTS (SELECT 1 FROM payment_links l WHERE l.transaction_id = t.id)
                 OR EXISTS (SELECT 1 FROM scheduled_payments sp WHERE sp.transaction_id = t.id)) AS pays_planned
           FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.id = $1 FOR UPDATE OF t`,
        [id],
      )
    )[0] as LockedRow | undefined;
    if (!row) throw new NotFoundException("transaction not found");
    return row;
  }

  /** The target asked for, with its name and currency as they are now. */
  private async target(m: EntityManager, p: ExchangeInput): Promise<ExchangeFacts & { name: string }> {
    const alreadyCounted = p.alreadyCounted === true;
    if (p.target === "cash") {
      if (alreadyCounted) throw new UnprocessableEntityException("cash is counted by the wallet itself: only a balance kept by hand can be already counted");
      const s = (await m.query(`SELECT cash_start FROM settings WHERE id = 1`))[0] as { cash_start: string | null };
      if (s.cash_start === null) throw new ConflictException("the wallet is not started");
      return { target: "cash", balanceId: null, received: p.received, currency: "UAH", name: CASH_TARGET_NAME, alreadyCounted: false };
    }
    const b = (await m.query(`SELECT id, name, currency FROM manual_balances WHERE id = $1`, [p.balanceId]))[0] as
      | { id: number; name: string; currency: string }
      | undefined;
    if (!b) throw new UnprocessableEntityException("the balance does not exist");
    return { target: "manual", balanceId: b.id, received: p.received, currency: b.currency, name: b.name, alreadyCounted };
  }
}
