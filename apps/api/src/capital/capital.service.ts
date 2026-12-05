import { Inject, Injectable } from "@nestjs/common";
import { capitalItemDto, type CapitalDayDto, type CapitalDto } from "@hale/contracts";
import { DataSource } from "typeorm";
import { z } from "zod";
import { capitalTotal } from "../domain/capital";

const storedItems = z.array(capitalItemDto);
const storedCarried = z.array(z.string());

interface Row {
  date: string;
  cards: number;
  fop: number;
  binance: number;
  cash: number;
  set_aside: number;
  credit_used: number;
  loans: number;
  items: unknown;
  written_at: Date;
  restored: boolean;
  carried: unknown;
}

/**
 * Task К1: all the money by day, for a graph. Reads the rows `TodayService` writes when it fixes a day — and the past
 * days the owner's command restored (К2), marked as such — and puts the total on each by the one rule of
 * domain/capital.ts; writes nothing and computes no money itself.
 */
@Injectable()
export class CapitalService {
  constructor(@Inject(DataSource) private readonly ds: DataSource) {}

  /** The days from `from` to `to` (both counted) that have a row, oldest first. */
  async span(from: string, to: string): Promise<CapitalDto> {
    const rows: Row[] = await this.ds.query(
      `SELECT local_date::text AS date, cards::float8 AS cards, fop::float8 AS fop, binance::float8 AS binance, cash::float8 AS cash,
              set_aside::float8 AS set_aside, credit_used::float8 AS credit_used, loans::float8 AS loans, items, written_at,
              restored, carried
         FROM capital_snapshots WHERE local_date BETWEEN $1 AND $2 ORDER BY local_date`,
      [from, to],
    );
    return {
      days: rows.map((r): CapitalDayDto => {
        const parts = { cards: r.cards, fop: r.fop, binance: r.binance, cash: r.cash, setAside: r.set_aside, creditUsed: r.credit_used, loans: r.loans };
        // Items that do not read as such (a row changed by hand) are left out: the figures still stand.
        const items = storedItems.safeParse(r.items);
        const day: CapitalDayDto = { date: r.date, ...parts, total: capitalTotal(parts), items: items.success ? items.data : [], writtenAt: r.written_at.toISOString() };
        if (!r.restored) return day;
        // A day the owner's command worked back (К2) says so, and names what it could not work back. A real day
        // carries neither field: it reads as it did before there were restored days.
        const carried = storedCarried.safeParse(r.carried);
        return { ...day, restored: true, carried: carried.success ? carried.data : [] };
      }),
    };
  }
}
