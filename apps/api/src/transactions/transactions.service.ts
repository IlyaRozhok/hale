import { ConflictException, Inject, Injectable, NotFoundException, UnprocessableEntityException } from "@nestjs/common";
import type {
  AccountFilterKind,
  CashAnswerDto,
  RuleDto,
  RecipientLabelName,
  RecipientLabelResultDto,
  RecipientSummaryDto,
  TransactionDto,
  TransactionEditDto,
  TransactionPageDto,
  TransactionPatch,
  TransactionsQuery,
  TxTypeDto,
} from "@hale/contracts";
import { TRANSACTION_FILTERS, exchangeRate } from "@hale/contracts";
import { DataSource, type EntityManager } from "typeorm";
import { isCounterpartyName } from "../domain/counterparty";
import { creditPart } from "../domain/credit";
import { UNCATEGORIZED } from "../domain/insights";
import { type TxType, isWeakRuleValue, normaliseText, ruleMatches, typeCategory } from "../domain/classify";
import { binanceOnChange, cashAnswerOf } from "../domain/cash-answer";
import { outOfLimitPaymentSql } from "../domain/ledger";
import { canOverrideWant, categoryWantSql, effectiveWant, wantedSql } from "../domain/want";
import { PlanService } from "../plan/plan.service";
import { LimitService } from "../today/limit.service";
import { requireLiveCategory } from "../categories/live";
import { type CashAnswerRow, binanceEvent, cashAnswerColumnsSql, cashAnswerFacts, undoAnswer } from "../cash/cash-answer";
import { exchangeUsdcSql } from "../cash/cash-exchange";
import { cardCashAnsweredSql, cardCashSql, cardTransferSql, exchangedSql } from "../cash/wallet";
import { counterKeySql } from "./counter-key";
import { IN_LIMIT, SPEND_TAB, dayTotalsSql } from "./day-totals";
import { type ExchangeToRow, dropExchange, exchangeToColumnSql, isExchanged } from "./exchange";
import { PLAN_TYPES, ReclassifyService } from "./reclassify.service";

const KEY = counterKeySql("t");
const COLUMNS = `
  ${IN_LIMIT} AS in_limit,
  t.id, t.occurred_at, to_char(t.occurred_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US') AS ts,
  t.local_date::text AS local_date, t.description, t.amount::float8 AS amount, t.amount_uah::float8 AS amount_uah,
  t.fx_rate::float8 AS fx_rate, a.currency, t.type, t.category, t.hold, t.needs_label,
  t.balance_after::float8 AS balance_after, t.credit_limit_at::float8 AS credit_limit_at,
  ${KEY} AS counter_key, t.counter_iban, t.counter_name, a.kind AS account_kind, (a.kind = 'cash') AS manual,
  CASE WHEN ${cardTransferSql()} THEN ${cardCashSql()}::float8 END AS card_cash,
  CASE WHEN ${cardTransferSql()} THEN ${cardCashAnsweredSql()} END AS card_cash_answered,
  ${cashAnswerColumnsSql("t")},
  ${exchangeUsdcSql("t")},
  ${exchangeToColumnSql("t")},
  t.want_override, ${categoryWantSql("t")} AS category_want,
  COALESCE(
    (SELECT s.name FROM payment_links l JOIN scheduled_payments s ON s.id = l.payment_id WHERE l.transaction_id = t.id),
    (SELECT s.name FROM scheduled_payments s WHERE s.transaction_id = t.id ORDER BY s.id LIMIT 1)
  ) AS payment_name`;
const FROM = `FROM transactions t JOIN accounts a ON a.id = t.account_id`;

interface Row extends CashAnswerRow {
  id: number;
  occurred_at: Date;
  ts: string;
  local_date: string;
  description: string;
  amount: number;
  amount_uah: number | null;
  fx_rate: number | null;
  currency: string;
  type: TxTypeDto | null;
  category: string | null;
  hold: boolean;
  needs_label: boolean;
  counter_key: string;
  counter_iban: string | null;
  counter_name: string | null;
  account_kind: string;
  manual: boolean;
  card_cash: number | null;
  card_cash_answered: boolean | null;
  payment_name: string | null;
  balance_after: number | null;
  credit_limit_at: number | null;
  in_limit: boolean;
  exchange_usdc: number | null;
  exchange_to: ExchangeToRow | null;
  want_override: boolean | null;
  category_want: boolean | null;
}

/** A stored answer about a recipient. */
interface AnswerRule {
  matchKind: "merchant" | "iban" | "recipient";
  matchValue: string;
  direction: "in" | "out" | null;
  label: RecipientLabelName;
}

const answerFor = (
  rules: readonly AnswerRule[],
  r: { amount: number; description: string; counter_iban: string | null; counter_name: string | null },
): RecipientLabelName | null =>
  rules.find((rule) => ruleMatches(rule, { amount: r.amount, description: r.description, counterIban: r.counter_iban, counterName: r.counter_name }))?.label ?? null;

/** The answer to «Откуда наличные?» the card can change; `binanceOpen`: a received USDC income and a rate (see binanceEvent). */
function cashAnswerView(r: Row, binanceOpen: boolean): CashAnswerDto | null {
  const a = cashAnswerOf(cashAnswerFacts(r));
  if (!a) return null;
  return { answer: a.answer, canBinance: a.answer === "binance" || binanceOpen, binanceOnChange: binanceOnChange(a) };
}

const view = (r: Row, rules: readonly AnswerRule[], binanceOpen: boolean): TransactionDto => ({
  id: r.id,
  occurredAt: r.occurred_at.toISOString(),
  localDate: r.local_date,
  description: r.description,
  amount: r.amount,
  amountUah: r.amount_uah,
  fxRate: r.fx_rate,
  currency: r.currency,
  type: r.type,
  category: r.category,
  hold: r.hold,
  needsLabel: r.needs_label,
  counterKey: r.counter_key,
  counterName: r.counter_name,
  accountKind: r.account_kind,
  manual: r.manual,
  recipientLabel: answerFor(rules, r),
  cashOut: r.card_cash,
  cashOutAnswered: r.card_cash_answered,
  paymentName: r.payment_name,
  creditPart: creditPart({ amount: r.amount, balanceAfter: r.balance_after, creditLimit: r.credit_limit_at, currency: r.currency }),
  inLimit: r.in_limit,
  cashAnswer: cashAnswerView(r, binanceOpen),
  exchange: r.exchange_usdc === null ? null : { usdc: r.exchange_usdc, rate: exchangeRate(Math.abs(r.amount), r.exchange_usdc) },
  exchangeTo: r.exchange_to,
  want: effectiveWant(r.type, r.category_want, r.want_override),
  wantOverride: r.want_override,
});

const CURSOR = /^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6})\|(\d{1,10})$/;
const encodeCursor = (r: Row) => Buffer.from(`${r.ts}|${r.id}`).toString("base64url");
const MAX_INT4 = 2_147_483_647;
function decodeCursor(c: string): { ts: string; id: number } | null {
  const m = CURSOR.exec(Buffer.from(c, "base64url").toString("utf8"));
  if (!m) return null;
  const id = Number(m[2]);
  return id <= MAX_INT4 ? { ts: m[1]!, id } : null;
}

/** Owner label to the type it stands for: what it does to the limit follows from the type. */
const LABEL_TYPE: Record<RecipientLabelName, TxType> = {
  close_regular: "person_transfer",
  one_off: "person_transfer",
  service: "spend",
  debt_repayment: "debt_payment",
  lend: "loan_out",
  own_account: "own_transfer",
  skip: "person_transfer",
  obligation: "obligation",
  shared_budget: "person_transfer",
  help: "person_transfer",
};

/** Types an answer can have given a recipient's outgoing rows, so that it can be changed. */
const ANSWERED_TYPES = ["person_transfer", "obligation", "debt_payment", "spend", "loan_out", "own_transfer"];

/**
 * Types the «Доходы» list group shows. The «Траты» group is spendGroupSql in domain/ledger.ts.
 * own_transfer, loan_in, goal_contribution and untyped rows are only in "all".
 */
const INCOME_GROUP_TYPES: readonly string[] = ["income", "person_in", "cash_in"];

/** What «Операции» can be narrowed to by account (Д1): the own-money kinds, in the order they are offered. */
const ACCOUNT_FILTER_KINDS: readonly AccountFilterKind[] = ["black", "white", "fop", "cash"];

export class InvalidCursorError extends Error {}

@Injectable()
export class TransactionsService {
  constructor(
    @Inject(DataSource) private readonly ds: DataSource,
    @Inject(PlanService) private readonly plan: PlanService,
    @Inject(ReclassifyService) private readonly reclassify: ReclassifyService,
    @Inject(LimitService) private readonly limit: LimitService,
  ) {}

  async list(q: TransactionsQuery): Promise<TransactionPageDto> {
    const where: string[] = [];
    const args: unknown[] = [];
    const arg = (v: unknown) => `$${args.push(v)}`;
    if (q.type) where.push(`t.type = ${arg(q.type)}`);
    if (q.needsLabel !== undefined) where.push(`t.needs_label = ${arg(q.needsLabel)}`);
    // The «Траты» group is the ledger's: its types and the withdrawal rule live in domain/ledger.ts.
    if (q.group === "spend") where.push(SPEND_TAB.filter);
    if (q.group === "income") where.push(`t.type = ANY(${arg(INCOME_GROUP_TYPES)}::text[])`);
    // An empty category is «Без категории», as «Итоги» file it (domain/insights.ts), so the two show the same rows (В8).
    if (q.category) where.push(`COALESCE(t.category, '${UNCATEGORIZED}') = ${arg(q.category)}`);
    // Exactly the rows «Итоги» add up as «желаемое» (В6): purchases in the limit on that side.
    if (q.want) where.push(wantedSql("t", "a"));
    // By kind, not by account: a card's hryvnia and dollar accounts are one card to the person (Д1).
    if (q.account) where.push(`a.kind = ${arg(q.account)}`);
    // Exactly the rows «Итоги» add up as «Платежи вне лимита» (Я8): the payments outside the limit.
    if (q.other) where.push(outOfLimitPaymentSql("t", "a"));
    // Every row of one place (Я8), by the key «Итоги» name it with, whatever the owner has made of the row since:
    // a charge retyped to a planned payment is still that place's operation.
    if (q.place) where.push(`${KEY} = ${arg(q.place)}`);
    if (q.from) where.push(`t.local_date >= ${arg(q.from)}::date`);
    if (q.to) where.push(`t.local_date <= ${arg(q.to)}::date`);
    if (q.q) {
      const like = arg(`%${q.q.replace(/[\\%_]/g, "\\$&")}%`);
      where.push(`(t.description ILIKE ${like} ESCAPE '\\' OR t.counter_name ILIKE ${like} ESCAPE '\\')`);
    }
    const filters = [...where];
    const filterArgs = [...args];
    if (q.cursor) {
      const c = decodeCursor(q.cursor);
      if (!c) throw new InvalidCursorError("bad cursor");
      where.push(`(t.occurred_at, t.id) < (${arg(c.ts)}::timestamp AT TIME ZONE 'UTC', ${arg(c.id)}::int)`);
    }
    const rows: Row[] = await this.ds.query(
      `SELECT ${COLUMNS} ${FROM} ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
        ORDER BY t.occurred_at DESC, t.id DESC LIMIT ${arg(q.limit + 1)}`,
      args,
    );
    const page = rows.slice(0, q.limit);
    const rules = await this.answerRules();
    const binanceOpen = await this.binanceOpen(page);
    // Under «Траты» the totals are the limit's (Б2): the sum and count of the rows that count against it,
    // the same figure as «потрачено» on «Сегодня» and in the calendar. Payments, taxes, debts, loans out
    // and jar rows stay on the list, marked by inLimit, but do not add up. «Все» and «Доходы» sum every row.
    // The payments outside the limit add up under every group (Я8): their sum is the line of «Итоги», and none of
    // them counts against the limit, so under «Траты» they would otherwise sum to nothing.
    const counted = q.group === "spend" && !q.other ? SPEND_TAB.counted : "true";
    return {
      items: page.map((r) => view(r, rules, binanceOpen)),
      nextCursor: rows.length > q.limit ? encodeCursor(page[page.length - 1]!) : null,
      dayTotals: await this.dayTotals([...new Set(page.map((r) => r.local_date))], filters, filterArgs, counted),
      summary: q.category || q.want || q.account || q.other || q.place || q.from || q.to ? await this.summary(filters, filterArgs, counted) : null,
      ...(q.cursor ? {} : { accountKinds: await this.accountKinds(), filters: [...TRANSACTION_FILTERS] }),
    };
  }

  /** The kinds of the person's own-money accounts, in the order the filter offers them (Д1). Jars and 'other' are not offered. */
  private async accountKinds(): Promise<AccountFilterKind[]> {
    const rows: { kind: AccountFilterKind }[] = await this.ds.query(
      `SELECT DISTINCT kind FROM accounts WHERE kind = ANY($1::text[])`,
      [ACCOUNT_FILTER_KINDS],
    );
    const have = new Set(rows.map((r) => r.kind));
    return ACCOUNT_FILTER_KINDS.filter((k) => have.has(k));
  }

  /** The sum and count of the `counted` rows under the filters, ignoring the cursor. */
  private async summary(filters: string[], args: unknown[], counted: string): Promise<{ total: number; count: number }> {
    const r = (
      await this.ds.query(
        `SELECT COALESCE(SUM(t.amount_uah) FILTER (WHERE ${counted}), 0)::float8 AS total, COUNT(*) FILTER (WHERE ${counted})::int AS count
           ${FROM} ${filters.length ? `WHERE ${filters.join(" AND ")}` : ""}`,
        args,
      )
    )[0] as { total: number; count: number };
    return { total: r.total, count: r.count };
  }

  /**
   * Totals of the `counted` rows for whole days, ignoring the cursor, so a day split across pages still adds
   * up. The query is dayTotalsSql (day-totals.ts), which the ledger check runs too.
   */
  private async dayTotals(dates: string[], filters: string[], args: unknown[], counted: string): Promise<Record<string, number>> {
    if (dates.length === 0) return {};
    const rows: { local_date: string; total: number }[] = await this.ds.query(dayTotalsSql(filters, counted, `$${args.length + 1}`), [...args, dates]);
    return Object.fromEntries(rows.map((r) => [r.local_date, r.total]));
  }

  /**
   * Owner edit. With applyToSimilar the same change goes to every row of the same counterparty
   * (counterKey; a row without IBAN or name is keyed by its normalised description) and a rule
   * is stored for rows that arrive later. Every changed row becomes type_source 'owner', marked with the
   * rule when one is stored (deleting it gives them back); a row changed alone loses any mark (task Б36).
   * `want` (В6) is the side of this one row only, never with applyToSimilar (the contract refuses it); an edit of
   * only `want` changes nothing else about the row.
   * A type given by hand to a transfer that was an exchange (О1) ends the exchange first: its target loses what the
   * exchange added, as a new answer undoes a cash answer. Other exchanged transfers of the same counterparty are left
   * out of applyToSimilar (scopeWhere). A category alone leaves the exchange as it is, and with applyToSimilar it
   * reaches the counterparty's other rows but stores no rule and marks the exchanged row with none: the type the rule
   * would carry is the one an exchange is stored with, which says nothing about the counterparty.
   * Locks: the category first, as before О1 — deleting a category holds it and then changes its rows, so a category
   * taken after the rows would wait on that in a ring. Then the rows the edit will change, before anything else is
   * (lockScope): the edited row alone, or with applyToSimilar every row of its counterparty and direction in id
   * order, after the turn among bulk changes is taken (bulkTurn). ExchangeService locks its one row first too, so
   * neither waits on the other in a ring.
   * What the edit decides from — the row's type, whether it is an exchange, who its counterparty is — is read
   * after those locks, never before: a request that held the row (an exchange made or undone, another edit) has
   * finished by then. The read before the transaction only refuses what never changes and names the rows to lock.
   */
  async edit(id: number, p: TransactionPatch): Promise<TransactionEditDto> {
    const seen = await readBase(this.ds, id);
    if (!seen) throw new NotFoundException("transaction not found");
    // A wallet row is changed only through /cash/operations, which keeps what it did to the wallet and Binance
    // (an exchange, task Б22); retyped here it would leave that behind.
    if (seen.account_kind === "cash") throw new UnprocessableEntityException("an operation on the cash wallet is changed in the cash wallet");
    // Refused before the category is looked at, as it always was; asked again of the row under its lock.
    if (p.applyToSimilar && !(p.type ?? seen.type)) throw new UnprocessableEntityException("the row has no type to make a rule from");

    const changed = await this.ds.transaction(async (m) => {
      // Only a live category: an unknown or deleted one is refused (В5).
      if (p.category !== undefined) await requireLiveCategory(m, p.category);
      if (p.applyToSimilar) await bulkTurn(m);
      // With applyToSimilar: every row the scope could hold, whatever the row's type turns out to be under the lock.
      const locked = await lockScope(m, p.applyToSimilar ? similarScope(id, seen) : { id });
      const base = await readBase(m, id);
      if (!base) throw new NotFoundException("transaction not found");
      // The bank rewrote who the row is to while this waited: the rows locked are the earlier counterparty's.
      if (p.applyToSimilar && (base.counter_key !== seen.counter_key || Math.sign(base.amount) !== Math.sign(seen.amount))) {
        throw new ConflictException("the operation changed meanwhile");
      }
      const ruleType = p.type ?? base.type;
      if (p.applyToSimilar && !ruleType) throw new UnprocessableEntityException("the row has no type to make a rule from");
      const scope = p.applyToSimilar ? similarScope(id, base, ruleType!) : { id };
      let ids = [id];
      if (p.type !== undefined || p.category !== undefined) {
        let ruleId: number | null = null;
        // An exchange that stays (no type given) makes no rule (О1).
        const staysExchanged = p.type === undefined && (await isExchanged(m, id));
        if (p.applyToSimilar && ruleType && !staysExchanged) {
          // A name that is short or a generic bank text would catch strangers: rows are still
          // changed, but no rule is stored for it.
          const rule = ruleFor(base);
          if (rule.kind === "iban" || !isWeakRuleValue(rule.value)) {
            ruleId = await this.saveRule(m, rule.kind, rule.value, ruleType, p.category ?? null, null, base.amount < 0 ? "out" : "in");
          }
        }
        // The exchange is ended before a cash answer is undone: undoing an answer gives the row its earlier type, which
        // the database refuses while the exchange stands (migration 0045).
        const unexchanged = p.type ? await dropExchange(m, id) : false;
        const undone = p.type ? await this.undoCashAnswers(m, scope, p.type) : false;
        ids = await this.apply(m, scope, locked, p.type ?? null, p.category ?? null, ruleId);
        const freed = p.type ? await this.plan.unsettle(m, ids, p.type) : null;
        if (undone || freed || unexchanged) await this.limit.invalidate(freed ?? (unexchanged ? "exchange" : "cash"), m);
      }
      // After the type and the category: the side is checked against what the row has become (В6).
      if (p.want !== undefined) await this.setWant(m, id, p.want);
      return ids;
    });
    if (p.type) await this.settle(changed, p.type);
    const row = await this.one(id);
    return { transaction: row, updated: changed.length };
  }

  /**
   * The owner's «нужное» / «желаемое» for one purchase (В6); null gives it back to its category's side. Only a
   * purchase in a category with a side has one (422 otherwise, the whole edit undone). The type, category, type_source
   * and needs_label of the row stay: this is no retype, and no rule is stored. Money does not change.
   */
  private async setWant(m: EntityManager, id: number, want: boolean | null): Promise<void> {
    const r = (await m.query(`SELECT t.type, ${categoryWantSql("t")} AS category_want FROM transactions t WHERE t.id = $1 FOR UPDATE`, [id]))[0] as
      | { type: string | null; category_want: boolean | null }
      | undefined;
    if (!r) throw new NotFoundException("transaction not found");
    if (!canOverrideWant(r.type, r.category_want)) throw new UnprocessableEntityException("want: only a purchase in a category with a side");
    await m.query(`UPDATE transactions SET want_override = $2 WHERE id = $1`, [id, want]);
  }

  /** How many rows an edit with applyToSimilar to `type` (or the row's own type) would change. */
  async similar(id: number, type?: TxType): Promise<number> {
    const base = (await this.ds.query(`SELECT t.type, t.amount::float8 AS amount, ${KEY} AS counter_key ${FROM} WHERE t.id=$1`, [id]))[0] as
      | { type: string | null; amount: number; counter_key: string }
      | undefined;
    if (!base) throw new NotFoundException("transaction not found");
    const effective = type ?? base.type;
    if (!effective) return 1;
    const { where, args } = scopeWhere(similarScope(id, base, effective), 1);
    return (await this.ds.query(`SELECT count(*)::int AS n ${FROM} WHERE ${where}`, args))[0].n as number;
  }

  /** The owner's rules, oldest first, each with how many rows follow it. */
  async rules(): Promise<RuleDto[]> {
    const rules: StoredRule[] = await this.ds.query(`SELECT ${RULE_COLUMNS} FROM rules ORDER BY id`);
    if (rules.length === 0) return [];
    const rows: RuleRow[] = await this.ds.query(
      `SELECT id, type, amount::float8 AS amount, description, counter_iban, counter_name FROM transactions ORDER BY occurred_at DESC, id DESC`,
    );
    return rules.map((r) => {
      const named = rows.find((x) => matches(r, x) && x.counter_name?.trim())?.counter_name?.trim();
      return {
        id: r.id,
        matchKind: r.matchKind,
        title: r.matchKind === "iban" ? (named ?? `Счёт •${r.matchValue.slice(-4)}`) : r.matchValue,
        direction: r.direction,
        type: r.type,
        category: r.category,
        label: r.label,
        count: rowsUnder(r, rows).length,
      };
    });
  }

  /**
   * Deletes a rule. The rows it stands for go back to automatic recognition right away: those the rule
   * typed, and those the owner changed through it (the edited one included), but not one the owner changed
   * alone (task Б36). An owner row typed before that was recorded (owner_rule_id -1) goes back as it did
   * before. The limit follows by itself, it is computed from types.
   * A transfer that is an exchange (О1) is never given back: it is no spending while its exchange stands, whatever
   * rule its mark names.
   * It takes the turn among bulk changes first (bulkTurn): an edit with applyToSimilar holds rows and then replaces
   * this rule, while this holds the rule and then changes rows.
   */
  async deleteRule(id: number): Promise<{ updated: number }> {
    const ids = await this.ds.transaction(async (m) => {
      await bulkTurn(m);
      const rule = (await m.query(`SELECT ${RULE_COLUMNS} FROM rules WHERE id=$1 FOR UPDATE`, [id]))[0] as StoredRule | undefined;
      if (!rule) throw new NotFoundException("rule not found");
      await m.query(`DELETE FROM rules WHERE id=$1`, [id]);
      const rows: RuleRow[] = await m.query(
        `SELECT t.id, t.type, t.amount::float8 AS amount, t.description, t.counter_iban, t.counter_name ${FROM}
          WHERE (t.type_source = 'rule' OR (t.type_source = 'owner' AND t.owner_rule_id IN ($2, ${OWNER_RULE_UNKNOWN})))
            AND t.type = $1 AND a.kind <> 'cash'
            AND NOT ${exchangedSql("t")}
            AND NOT EXISTS (SELECT 1 FROM payment_links l WHERE l.transaction_id = t.id)`,
        [rule.type, id],
      );
      const under = rowsUnder(rule, rows).map((r) => r.id);
      if (under.length === 0) return under;
      // Locked first, in id order, so an exchange being made of one of them, or an edit of one of them alone,
      // finishes and is seen by the next statement, which leaves that row alone: it gives back only the rows that
      // are still under the rule as the rows were chosen above.
      await m.query(`SELECT id FROM transactions WHERE id = ANY($1::int[]) ORDER BY id FOR UPDATE`, [under]);
      const given = (await m.query(
        `UPDATE transactions SET type_source = NULL, owner_rule_id = NULL
          WHERE id = ANY($1::int[]) AND NOT ${exchangedSql("transactions")}
            AND type = $2 AND (type_source = 'rule' OR (type_source = 'owner' AND owner_rule_id IN ($3, ${OWNER_RULE_UNKNOWN})))
          RETURNING id`,
        [under, rule.type, id],
      )) as [{ id: number }[], number];
      return given[0].map((r) => r.id);
    });
    await this.reclassify.reclassifyIds(ids);
    return { updated: ids.length };
  }

  /**
   * Gives a recipient's whole history the type the answer stands for, and remembers it as a rule: by
   * account number when known, so that transfers with only a bank text follow it too. A later answer
   * replaces an earlier one. A transfer the owner said was an exchange (О1) is not the recipient's to retype: it
   * keeps its exchange whatever the answer becomes.
   * Locks as an edit with applyToSimilar: the turn among bulk changes, then the recipient's rows in id order.
   */
  async labelRecipient(counterKey: string, label: RecipientLabelName): Promise<RecipientLabelResultDto> {
    const sample = (
      await this.ds.query(
        `SELECT t.counter_iban, t.counter_name, t.description ${FROM} WHERE ${KEY} = $1
          ORDER BY (t.type = 'person_transfer') DESC, t.occurred_at DESC, t.id DESC LIMIT 1`,
        [counterKey],
      )
    )[0] as { counter_iban: string | null; counter_name: string | null; description: string } | undefined;
    if (!sample) throw new NotFoundException("recipient not found");
    const rule = ruleFor(sample);
    const type = LABEL_TYPE[label];
    const changed = await this.ds.transaction(async (m) => {
      const scope: Scope = { key: counterKey, relabel: true };
      await bulkTurn(m);
      const locked = await lockScope(m, scope);
      let ruleId: number | null = null;
      if (rule.kind === "iban" || !isWeakRuleValue(rule.value)) {
        await this.dropNameAnswer(m, sample);
        ruleId = await this.saveRule(m, rule.kind === "merchant" ? "recipient" : rule.kind, rule.value, type, null, label, "out");
      }
      const ids = await this.apply(m, scope, locked, type, null, ruleId);
      const freed = await this.plan.unsettle(m, ids, type);
      if (freed) await this.limit.invalidate(freed, m);
      return ids;
    });
    await this.settle(changed, type);
    return { updated: changed.length };
  }

  /** The answer by name that an answer by account number replaces: rules apply oldest first. */
  private async dropNameAnswer(m: EntityManager, r: { counter_name: string | null; description: string }): Promise<void> {
    await m.query(`DELETE FROM rules WHERE match_kind='recipient' AND label IS NOT NULL AND match_value=$1`, [
      normaliseText(r.counter_name?.trim() || r.description),
    ]);
  }

  /** Who a recipient is, what was sent to them in all, and the answer given about them. */
  async recipient(counterKey: string): Promise<RecipientSummaryDto> {
    const rows: { amount: number; amount_uah: number | null; local_date: string; description: string; counter_iban: string | null; counter_name: string | null }[] =
      await this.ds.query(
        `SELECT t.amount::float8 AS amount, t.amount_uah::float8 AS amount_uah, t.local_date::text AS local_date, t.description, t.counter_iban, t.counter_name
           ${FROM} WHERE ${KEY} = $1 AND t.amount < 0 ORDER BY t.occurred_at DESC, t.id DESC`,
        [counterKey],
      );
    const last = rows[0];
    if (!last) throw new NotFoundException("recipient not found");
    const labelOf = (r: (typeof rows)[number]) => r.counter_name?.trim() || r.description;
    const rules = await this.answerRules();
    return {
      name: labelOf(rows.find((r) => isCounterpartyName(labelOf(r))) ?? last),
      count: rows.length,
      total: rows.reduce((s, r) => s + Math.abs(r.amount_uah ?? 0), 0),
      lastOn: last.local_date,
      label: answerFor(rules, last),
    };
  }

  private answerRules(): Promise<AnswerRule[]> {
    return this.ds.query(
      `SELECT match_kind AS "matchKind", match_value AS "matchValue", direction, label FROM rules WHERE label IS NOT NULL ORDER BY id`,
    );
  }

  /**
   * The owner's change to the rows of `scope`. `ruleId`: the rule it is made through, marked on every row so
   * that deleting the rule gives them back; null for a change by hand alone, which deleting no rule undoes (Б36).
   * `locked`: the rows lockScope gave. Only they are changed, and only those still in the scope now: a row that
   * became an exchange while this waited for its lock is seen as one here and left alone.
   */
  private async apply(
    m: EntityManager,
    scope: Scope,
    locked: readonly number[],
    type: TxType | null,
    category: string | null,
    ruleId: number | null,
  ): Promise<number[]> {
    const { where, args: scopeArgs } = scopeWhere(scope, 6);
    const args: unknown[] = [type, category, type ? typeCategory(type) : null, ruleId, locked, ...scopeArgs];
    const rows: { id: number }[] = await m.query(
      `WITH u AS (UPDATE transactions SET
         category = CASE
           WHEN $2::text IS NOT NULL THEN $2
           WHEN $1::text IS NULL THEN transactions.category
           WHEN $1 = 'spend' AND transactions.type = 'spend' THEN COALESCE(transactions.category, 'uncategorized')
           ELSE $3 END,
         type = COALESCE($1::text, transactions.type), type_source = 'owner',
         owner_rule_id = CASE WHEN ${exchangedSql("transactions")} THEN NULL ELSE $4::int END, needs_label = false
       FROM transactions t WHERE transactions.id = t.id AND t.id = ANY($5::int[]) AND ${where} RETURNING transactions.id AS id)
       SELECT id FROM u`,
      args,
    );
    return rows.map((r) => r.id);
  }

  /** Rows given a type the plan cares about are matched to planned payments as after classification. */
  private async settle(ids: readonly number[], type: string): Promise<void> {
    if (ids.length === 0 || !PLAN_TYPES.has(type as TxType)) return;
    // The owner's hand: a loan recorded or a payment closed here fixes the day afresh at once (task Б35).
    for (const id of ids) await this.plan.onClassified(id, type, true);
  }

  private async saveRule(
    m: EntityManager,
    kind: "merchant" | "iban" | "recipient",
    value: string,
    type: string,
    category: string | null,
    label: string | null,
    direction: "in" | "out",
  ): Promise<number> {
    const replaced = (await m.query(
      `DELETE FROM rules WHERE match_kind=$1 AND lower(match_value)=lower($2) AND direction IS NOT DISTINCT FROM $3 RETURNING id`,
      [kind, value, direction],
    )) as [{ id: number }[], number];
    const id = (
      await m.query(
        `INSERT INTO rules (match_kind, match_value, type, category, label, direction) VALUES ($1,$2,$3,$4,$5,$6) RETURNING id`,
        [kind, value, type, category, label, direction],
      )
    )[0].id as number;
    // The rule replaced is the same rule under a new id: rows changed through it stay changed through it.
    const old = replaced[0].map((r) => r.id);
    if (old.length > 0) {
      await m.query(`UPDATE transactions SET owner_rule_id = $1 WHERE owner_rule_id = ANY($2::int[])`, [id, old]);
      // So does a transfer that was typed through it before it became an exchange (О1): undoing the exchange finds the rule.
      await m.query(`UPDATE transfer_exchanges SET owner_rule_id_before = $1 WHERE owner_rule_id_before = ANY($2::int[])`, [id, old]);
    }
    return id;
  }

  async one(id: number): Promise<TransactionDto> {
    const r = (await this.ds.query(`SELECT ${COLUMNS} ${FROM} WHERE t.id=$1`, [id]))[0] as Row;
    return view(r, await this.answerRules(), await this.binanceOpen([r]));
  }

  /** Whether «Вывод с Binance» can be chosen now; asked only when a row on the page has a cash answer. */
  private async binanceOpen(rows: readonly Row[]): Promise<boolean> {
    if (!rows.some((r) => cashAnswerOf(cashAnswerFacts(r)) !== null)) return false;
    return (await binanceEvent(this.ds.manager)) !== null;
  }

  /**
   * A type changed by hand on a row with an answer to «Откуда наличные?» or «Это вывод с Binance?» undoes
   * that answer first, as a new answer would (task Б21): the wallet, Binance and the income get back what
   * it did. Rows keeping their type keep their answer. True when anything was undone.
   */
  private async undoCashAnswers(m: EntityManager, scope: Scope, type: string): Promise<boolean> {
    const { where, args } = scopeWhere(scope, 2);
    const rows: { id: number }[] = await m.query(
      `SELECT t.id ${FROM} WHERE ${where} AND t.type IS DISTINCT FROM $1
          AND (t.from_wallet OR t.usdc_checked OR EXISTS (SELECT 1 FROM cash_answers c WHERE c.transaction_id = t.id))
        ORDER BY t.id FOR UPDATE OF t`,
      [type, ...args],
    );
    let undone = false;
    for (const r of rows) undone = (await undoAnswer(m, r.id)) || undone;
    return undone;
  }
}

type Scope = { id: number } | { key: string; relabel?: boolean; sign?: number; keepId?: number; type?: string };

/** What an edit decides from about its row. */
interface EditBase {
  type: string | null;
  amount: number;
  counter_iban: string | null;
  counter_name: string | null;
  description: string;
  counter_key: string;
  account_kind: string;
}

async function readBase(q: DataSource | EntityManager, id: number): Promise<EditBase | undefined> {
  const rows: EditBase[] = await q.query(
    `SELECT t.type, t.amount::float8 AS amount, t.counter_iban, t.counter_name, t.description, ${KEY} AS counter_key, a.kind AS account_kind
       ${FROM} WHERE t.id=$1`,
    [id],
  );
  return rows[0];
}

/**
 * Changes that reach many rows at once — an edit with applyToSimilar, an answer about a recipient, a deleted rule —
 * go one at a time, for the length of their transaction. They take rows and rules in different orders (an edit holds
 * its rows and then replaces the rule; a deleted rule holds the rule and then gives back its rows), so two of them
 * side by side could each wait for the other. An edit of one row and ExchangeService hold a single row of
 * transactions and do not take a turn.
 */
async function bulkTurn(m: EntityManager): Promise<void> {
  await m.query(`SELECT pg_advisory_xact_lock(hashtext('transactions_bulk_change'))`);
}

/**
 * Locks the rows of `scope` in id order and gives their ids, before anything is changed: whoever else holds one of
 * them (ExchangeService, an edit of that one row) finishes first, and what it did is seen by every later statement.
 * The rows are the scope's as this statement saw them; apply changes only those of them still in the scope.
 */
async function lockScope(m: EntityManager, scope: Scope): Promise<number[]> {
  const { where, args } = scopeWhere(scope, 1);
  const rows: { id: number }[] = await m.query(`SELECT t.id ${FROM} WHERE ${where} ORDER BY t.id FOR UPDATE OF t`, args);
  return rows.map((r) => r.id);
}

/**
 * Rows of the same counterparty and direction; their withdrawals only if the new type is a withdrawal. Without a
 * type the withdrawals are in: the widest the scope can be, for locking before the row's type is known.
 */
const similarScope = (id: number, base: { amount: number; counter_key: string }, type?: string): Scope => ({
  key: base.counter_key,
  sign: Math.sign(base.amount),
  keepId: id,
  type,
});

/** WHERE over `t` for a scope, with parameters numbered from `first`. */
function scopeWhere(scope: Scope, first: number): { where: string; args: unknown[] } {
  const args: unknown[] = [];
  const arg = (v: unknown) => `$${first + args.push(v) - 1}`;
  if ("id" in scope) return { where: `t.id = ${arg(scope.id)}`, args };
  const parts = [`${KEY} = ${arg(scope.key)}`];
  if (scope.sign) parts.push(`sign(t.amount) = ${arg(scope.sign)}`);
  if (scope.relabel) parts.push(`t.amount < 0 AND t.type = ANY('{${ANSWERED_TYPES.join(",")}}'::text[])`);
  // A transfer that was an exchange (О1) is changed by itself, never with its counterparty's other rows.
  if (scope.keepId === undefined) parts.push(`NOT ${exchangedSql("t")}`);
  if (scope.keepId !== undefined) {
    const keep = arg(scope.keepId);
    parts.push(`(t.id = ${keep} OR NOT ${exchangedSql("t")})`);
    // Rows that pay a planned payment stay with it; the owner changes them one by one.
    parts.push(`(t.id = ${keep} OR NOT EXISTS (SELECT 1 FROM payment_links l WHERE l.transaction_id = t.id))`);
    if (scope.type && scope.type !== "cash_out") parts.push(`(t.id = ${keep} OR t.type IS DISTINCT FROM 'cash_out')`);
  }
  return { where: parts.join(" AND "), args };
}

/** owner_rule_id of an owner row typed before rules were marked (migration 0030): how it was typed is unknown. */
const OWNER_RULE_UNKNOWN = -1;

const RULE_COLUMNS = `id, match_kind AS "matchKind", match_value AS "matchValue", direction, type, category, label`;
interface StoredRule {
  id: number;
  matchKind: "merchant" | "iban" | "recipient";
  matchValue: string;
  direction: "in" | "out" | null;
  type: TxTypeDto;
  category: string | null;
  label: RecipientLabelName | null;
}
interface RuleRow {
  id: number;
  type: string | null;
  amount: number;
  description: string;
  counter_iban: string | null;
  counter_name: string | null;
}
const matches = (r: StoredRule, x: RuleRow) =>
  ruleMatches(r, { amount: x.amount, description: x.description, counterIban: x.counter_iban, counterName: x.counter_name });
/** Rows a rule stands for: they match it and have its type. */
const rowsUnder = (r: StoredRule, rows: readonly RuleRow[]) => rows.filter((x) => x.type === r.type && matches(r, x));

/** The narrowest rule that still catches the row's counterparty. */
function ruleFor(r: { counter_iban: string | null; counter_name: string | null; description: string }): {
  kind: "iban" | "recipient" | "merchant";
  value: string;
} {
  if (r.counter_iban) return { kind: "iban", value: r.counter_iban };
  if (r.counter_name?.trim()) return { kind: "recipient", value: normaliseText(r.counter_name) };
  return { kind: "merchant", value: normaliseText(r.description) };
}
