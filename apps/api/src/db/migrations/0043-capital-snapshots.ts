import type { MigrationInterface, QueryRunner } from "typeorm";

// К1 (the owner's «Да» of 5 December to «Деньги: было и будет»): all the money by Kyiv day, so a graph of it can be
// drawn later. One row a day with the day's latest figures in whole hryvnia kopecks, kept apart by kind: own money as
// the limit counts it (`cards` — bank accounts other than fop, balance less credit limit, so below zero by the used
// credit; `fop`; `binance` — Binance and other own balances kept by hand; `cash` — the wallet), money set aside,
// `credit_used` (how far the accounts are below zero: already inside `cards`), and `loans` (what is left to repay of
// every loan taken and not repaid). The total is not stored: its rule is the one function in domain/capital.ts (the
// owner's decision of 5 December: own money + set aside − loans taken; the card's debt counted once).
// `items` is the day's places (group, kind, name, hryvnias): no ids, no account numbers.
// Existing rows: a new empty table; no other table is touched. History starts on the day this is deployed.
// Down: the table is dropped with its rows; nothing else changes.
export class CapitalSnapshots1797206400000 implements MigrationInterface {
  name = "CapitalSnapshots1797206400000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE capital_snapshots (
      local_date date PRIMARY KEY,
      cards bigint NOT NULL,
      fop bigint NOT NULL,
      binance bigint NOT NULL,
      cash bigint NOT NULL,
      set_aside bigint NOT NULL,
      credit_used bigint NOT NULL,
      loans bigint NOT NULL,
      items jsonb NOT NULL DEFAULT '[]'::jsonb,
      written_at timestamptz NOT NULL)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE capital_snapshots`);
  }
}
