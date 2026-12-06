import { Inject, Injectable } from "@nestjs/common";
import { CAPITAL_MAX_DAYS } from "@hale/contracts";
import { DataSource, type EntityManager } from "typeorm";
// First, and only for its order: see backfill.module.ts.
import "../plan/plan.service";
import { walletChangesSql } from "../cash/wallet";
import { type CapitalParts, capitalTotal } from "../domain/capital";
import {
  type CarriedPart, type DayRate, type ExchangedOff, type HistoryAccount, type HistoryExchange, type HistoryLoan, type HistoryMove, backfillDays, restoreCapital,
} from "../domain/capital-history";
import { countsAsOwnSql } from "../domain/ledger";
import { type Minor, kyivDate } from "../domain/money";
import { Clock, kyivDaySql } from "../time/clock";
import { TodayService } from "../today/today.service";

export interface BackfillOptions {
  /** At most this many days before the anchor; left out, back to the day tracking began. */
  days?: number;
  /** Compute and report, write nothing. */
  dryRun: boolean;
}

export interface BackfillDay {
  date: string;
  parts: CapitalParts;
  total: Minor;
  carried: CarriedPart[];
  /** What the exchanges made after the day took off its balances kept by hand (К2а); already inside `parts`. */
  exchanged: ExchangedOff;
  /** The day already had a row (a real one, or one restored by an earlier run): it is left exactly as it is. */
  kept: boolean;
}

export interface BackfillReport {
  dryRun: boolean;
  /**
   * The day the figures are worked back from; `real` when it is a stored row of a past day the server wrote on that
   * day, false when it is today's figures computed now (no real row yet, or the earliest real row is today's).
   */
  anchor: { date: string; real: boolean };
  /** Every day of the span, oldest first. */
  days: BackfillDay[];
  /** How many rows this run added; 0 on a dry run. */
  written: number;
}

/**
 * Task К2: fills the days of `capital_snapshots` from before the server kept them, worked back from the operations.
 * It writes to real data, so nothing in the server calls it: no controller, no job, no migration, no start-up hook.
 * Only the owner's command does (src/capital/backfill.ts), and the server's own module tree does not hold this class.
 *
 * It only adds rows for days that have none, each marked `restored`; a row that is already there — a real one or one
 * an earlier run restored — is never changed, so a second run adds nothing. A past anchor row holds the figures of its
 * last write that day: an operation of that day that came later (after the last 15-minute tick before midnight, or
 * while the server was down) is taken off the row though it is not in it, and shifts every restored day by its
 * amount. The balances kept by hand are carried back as the anchor has them, less what the exchanges on record (О1)
 * brought into them after the day (К2а); an exchange «уже учтено» (О1в) counts for that whenever it was recorded. The money itself is not computed here:
 * the reading is this class's, the figures are domain/capital-history.ts.
 */
@Injectable()
export class CapitalBackfillService {
  constructor(
    @Inject(DataSource) private readonly ds: DataSource,
    @Inject(Clock) private readonly clock: Clock,
    @Inject(TodayService) private readonly today: TodayService,
  ) {}

  async run(o: BackfillOptions): Promise<BackfillReport> {
    // A stored row is the anchor only when its day is over. Today's row holds the figures of its last write, and an
    // operation that came after it is not in it yet: worked back from that row, every restored day would carry that
    // operation's amount for good, and the next tick would take it off today a second time. So for today — with a row
    // or without one — the anchor is today's figures as fixing the day would store them now: computed, not stored.
    const earliest = await this.earliestReal(this.ds.manager);
    const real = earliest !== null && earliest.date !== kyivDate(this.clock.now()) ? earliest : null;
    const anchor = real ?? (await this.today.capitalNow());
    return this.ds.transaction(async (m) => {
      const settings = (await m.query(`SELECT tracking_start::text AS tracking_start, cash_start::text AS cash_start FROM settings WHERE id=1`))[0] as {
        tracking_start: string; cash_start: string | null;
      };
      const earliest = ((await m.query(`SELECT min(local_date)::text AS d FROM transactions`)) as { d: string | null }[])[0]!.d;
      const days = backfillDays({
        anchor: anchor.date, trackingStart: settings.tracking_start, earliestOperation: earliest, maxDays: CAPITAL_MAX_DAYS, days: o.days,
      });
      const report: BackfillReport = { dryRun: o.dryRun, anchor: { date: anchor.date, real: real !== null }, days: [], written: 0 };
      if (days.length === 0) return report;

      const accounts: HistoryAccount[] = await m.query(
        `SELECT a.id, a.kind, a.currency, (a.balance - a.credit_limit)::float8 AS net, ${countsAsOwnSql("a")} AS own
           FROM accounts a WHERE a.kind <> 'cash' ORDER BY a.id`,
      );
      // Every operation after the earliest day, up to now: the balances are those of now.
      const moves: HistoryMove[] = await m.query(
        `SELECT t.account_id AS "accountId", t.local_date::text AS date, SUM(t.amount)::float8 AS amount
           FROM transactions t JOIN accounts a ON a.id = t.account_id
          WHERE a.kind <> 'cash' AND t.local_date > $1 GROUP BY t.account_id, t.local_date`,
        [days[0]],
      );
      // The wallet's changes are walletBalance's own parts, by day; before the wallet starts it holds nothing.
      const cashByDay: { date: string; amount: number }[] =
        settings.cash_start === null
          ? []
          : await m.query(`SELECT w.d::text AS date, SUM(w.x)::float8 AS amount FROM (${walletChangesSql()}) w GROUP BY w.d`);
      const rates: DayRate[] = await m.query(
        `SELECT DISTINCT ON (r.currency, r.day) r.currency, r.day::text AS date, r.rate::float8 AS rate
           FROM (SELECT currency, ${kyivDaySql("fetched_at")} AS day, fetched_at, rate FROM fx_rates) r
          ORDER BY r.currency, r.day, r.fetched_at DESC`,
      );
      const loans: HistoryLoan[] = await m.query(
        `SELECT amount::float8 AS amount, repaid_amount::float8 AS "repaidAmount", received_on::text AS "receivedOn",
                repaid_at AS "repaidAt", repaid_date_unknown AS "repaidDateUnknown" FROM loans ORDER BY id`,
      );
      // Every exchange into a balance kept by hand that stands now (one undone has no row), with the balance as it is
      // now. One into the cash wallet is not read: it is among the wallet's changes above.
      const exchanges: HistoryExchange[] = (
        (await m.query(
          `SELECT t.local_date::text AS date, (${kyivDaySql("ex.created_at")})::text AS "recordedOn", ex.received::float8 AS received,
                  ex.currency, ex.already_counted AS "alreadyCounted", b.currency AS "balanceCurrency", b.counts_as_own AS "balanceOwn"
             FROM transfer_exchanges ex JOIN transactions t ON t.id = ex.transaction_id
             LEFT JOIN manual_balances b ON b.id = ex.manual_balance_id
            WHERE ex.target_kind = 'manual' ORDER BY ex.transaction_id`,
        )) as {
          date: string; recordedOn: string; received: number; currency: string; alreadyCounted: boolean; balanceCurrency: string | null; balanceOwn: boolean | null;
        }[]
      ).map((e) => ({
        date: e.date,
        recordedOn: e.recordedOn,
        received: e.received,
        currency: e.currency,
        alreadyCounted: e.alreadyCounted,
        balance: e.balanceCurrency === null ? null : { currency: e.balanceCurrency, own: e.balanceOwn === true },
      }));
      const restored = restoreCapital({ anchor, days, accounts, moves, cashByDay, rates, loans, exchanges });

      const have = new Set(
        ((await m.query(`SELECT local_date::text AS date FROM capital_snapshots WHERE local_date = ANY($1::date[])`, [days])) as { date: string }[]).map(
          (r) => r.date,
        ),
      );
      const now = this.clock.now();
      for (const d of restored) {
        const kept = have.has(d.date);
        report.days.push({ date: d.date, parts: d.parts, total: capitalTotal(d.parts), carried: d.carried, exchanged: d.exchanged, kept });
        if (kept || o.dryRun) continue;
        const p = d.parts;
        // DO NOTHING: a row that appeared meanwhile stays as it is, whoever wrote it.
        const added: unknown[] = await m.query(
          `INSERT INTO capital_snapshots (local_date, cards, fop, binance, cash, set_aside, credit_used, loans, items, written_at, restored, carried)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,'[]'::jsonb,$9,true,$10::jsonb)
           ON CONFLICT (local_date) DO NOTHING RETURNING local_date`,
          [d.date, p.cards, p.fop, p.binance, p.cash, p.setAside, p.creditUsed, p.loans, now, JSON.stringify(d.carried)],
        );
        report.written += added.length;
      }
      return report;
    });
  }

  /** The earliest row the server wrote on its own day; restored rows are never worked back from. */
  private async earliestReal(m: EntityManager): Promise<{ date: string; parts: CapitalParts } | null> {
    const r = (
      await m.query(
        `SELECT local_date::text AS date, cards::float8 AS cards, fop::float8 AS fop, binance::float8 AS binance, cash::float8 AS cash,
                set_aside::float8 AS "setAside", credit_used::float8 AS "creditUsed", loans::float8 AS loans
           FROM capital_snapshots WHERE NOT restored ORDER BY local_date LIMIT 1`,
      )
    )[0] as ({ date: string } & CapitalParts) | undefined;
    if (!r) return null;
    const { date, ...parts } = r;
    return { date, parts };
  }
}
