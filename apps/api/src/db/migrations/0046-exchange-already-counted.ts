import type { MigrationInterface, QueryRunner } from "typeorm";

// О1в (the owner's answer of 6 December 2026: he had raised the Solana balance by hand for the purchases made before
// that day): an exchange can be recorded «уже учтено» — the transfer stops being spending, and the balance kept by
// hand is NOT raised, because it already holds what came. `already_counted` says which exchanges are such: ending or
// changing one takes nothing off its balance (domain/exchange.ts exchangeMove), and the history restoration takes it
// off the days before the transfer whenever it was recorded (domain/capital-history.ts exchangesOff).
// Only a balance kept by hand: the cash wallet is the sum of its changes and has no figure a hand could have raised,
// so the check `exchange_cash_not_already_counted` refuses the flag on a cash exchange.
// Existing rows: every exchange gets already_counted = false, which is what happened — each of them raised its target
// when it was made. No other column and no other table is touched; no balance moves.
// Down: the check and the column are dropped. Exchanges recorded «уже учтено» then read as ordinary ones: undoing or
// changing one after the down would take its amount off a balance the exchange never raised. Undo such exchanges
// before going down (`SELECT transaction_id FROM transfer_exchanges WHERE already_counted`) if that matters.
export class ExchangeAlreadyCounted1797465600000 implements MigrationInterface {
  name = "ExchangeAlreadyCounted1797465600000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE transfer_exchanges
      ADD COLUMN already_counted boolean NOT NULL DEFAULT false,
      ADD CONSTRAINT exchange_cash_not_already_counted CHECK (target_kind <> 'cash' OR NOT already_counted)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE transfer_exchanges DROP CONSTRAINT exchange_cash_not_already_counted, DROP COLUMN already_counted`);
  }
}
