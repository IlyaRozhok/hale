import type { MigrationInterface, QueryRunner } from "typeorm";

// О1 (the owner's decision of 5 December 2026, «Обмен»): an outgoing transfer the person got something back for.
// One row per such transfer: where the value came (`target_kind` 'cash' — the cash wallet, 'manual' — a balance kept
// by hand, `manual_balance_id`), how much came in that target's currency (`received`, `currency`; whole minor units),
// the target's name at that moment (shown when the balance is deleted later), and the transfer's row as the exchange
// found it (`*_before`), so that undoing the exchange puts it back.
// The transfer itself stays in `transactions` with type 'own_transfer'; this table is what tells it from one.
// A deleted transfer takes its exchange with it; a deleted balance leaves the exchange without a balance.
// Existing rows: a new, empty table; no row of any other table is read or changed. No transfer becomes an exchange by
// itself: only the person's own action writes here.
// Down: the table is dropped with its rows. The transfers that were exchanges stay 'own_transfer' rows typed by the
// owner, and the balances and the wallet keep nothing of it apart from what was already added to a balance by hand.
export class TransferExchanges1797379200000 implements MigrationInterface {
  name = "TransferExchanges1797379200000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE transfer_exchanges (
      transaction_id integer PRIMARY KEY REFERENCES transactions(id) ON DELETE CASCADE,
      target_kind text NOT NULL CHECK (target_kind IN ('cash','manual')),
      manual_balance_id integer REFERENCES manual_balances(id) ON DELETE SET NULL,
      target_name text NOT NULL,
      received bigint NOT NULL CHECK (received > 0),
      currency text NOT NULL,
      type_before text,
      category_before text,
      type_source_before text,
      owner_rule_id_before integer,
      needs_label_before boolean NOT NULL,
      created_at timestamptz NOT NULL,
      CHECK (target_kind <> 'cash' OR (manual_balance_id IS NULL AND currency = 'UAH')))`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE transfer_exchanges`);
  }
}
