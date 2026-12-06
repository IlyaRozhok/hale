import type { MigrationInterface, QueryRunner } from "typeorm";

// О1 (the owner's decision of 5 December 2026, «Обмен»): an outgoing transfer the person got something back for.
// One row per such transfer: where the value came (`target_kind` 'cash' — the cash wallet, 'manual' — a balance kept
// by hand, `manual_balance_id`), how much came in that target's currency (`received`, `currency`; whole minor units),
// the target's name at that moment (shown when the balance is deleted later), and the transfer's row as the exchange
// found it (`*_before`), so that undoing the exchange puts it back.
// `last_rule_id_before` is the newest rule there was at that moment: an answer about the recipient given since has a
// higher id, which is how an undo knows the recipient was answered after the exchange.
// The transfer itself stays in `transactions` with type 'own_transfer'; this table is what tells it from one.
//
// THE INVARIANT: a transaction with a row here is never spending. It holds because such a transaction is always a
// transfer between own accounts typed by the owner (type 'own_transfer', type_source 'owner'): the limit never counts
// that type, and the classifier never rewrites an owner's row. Two triggers keep it in the database itself, so a code
// path that forgets the rule fails instead of counting the same money as spent and as an asset:
// - `exchanged_transfer_keeps_type` refuses an UPDATE of transactions.type or type_source that would leave an exchanged
//   row anything else (end the exchange first: delete its row here);
// - `exchange_needs_own_transfer` refuses an exchange for a transaction that is not such a row.
// Rows that are no exchange are typed exactly as before: the first trigger only looks a row up here by primary key.
// A deleted transfer takes its exchange with it; a deleted balance leaves the exchange without a balance.
// Existing rows: a new, empty table; no row of any other table is read or changed. No transfer becomes an exchange by
// itself: only the person's own action writes here.
// Down: the table is dropped with its rows, both triggers and their functions. The transfers that were exchanges stay 'own_transfer' rows typed by the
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
      last_rule_id_before integer NOT NULL DEFAULT 0,
      created_at timestamptz NOT NULL,
      CHECK (target_kind <> 'cash' OR (manual_balance_id IS NULL AND currency = 'UAH')))`);
    await q.query(`CREATE FUNCTION exchanged_transfer_keeps_type() RETURNS trigger AS $$
      BEGIN
        IF EXISTS (SELECT 1 FROM transfer_exchanges e WHERE e.transaction_id = NEW.id) THEN
          RAISE EXCEPTION 'transaction % is an exchange: it stays an own transfer typed by the owner until the exchange is ended', NEW.id
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q.query(`CREATE TRIGGER exchanged_transfer_keeps_type BEFORE UPDATE OF type, type_source ON transactions
      FOR EACH ROW WHEN (NEW.type IS DISTINCT FROM 'own_transfer' OR NEW.type_source IS DISTINCT FROM 'owner')
      EXECUTE FUNCTION exchanged_transfer_keeps_type()`);
    await q.query(`CREATE FUNCTION exchange_needs_own_transfer() RETURNS trigger AS $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM transactions t WHERE t.id = NEW.transaction_id AND t.type = 'own_transfer' AND t.type_source = 'owner') THEN
          RAISE EXCEPTION 'transaction % cannot be an exchange: only a transfer between own accounts typed by the owner', NEW.transaction_id
            USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
      END $$ LANGUAGE plpgsql`);
    await q.query(`CREATE TRIGGER exchange_needs_own_transfer BEFORE INSERT OR UPDATE OF transaction_id ON transfer_exchanges
      FOR EACH ROW EXECUTE FUNCTION exchange_needs_own_transfer()`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TRIGGER exchanged_transfer_keeps_type ON transactions`);
    await q.query(`DROP FUNCTION exchanged_transfer_keeps_type()`);
    await q.query(`DROP TABLE transfer_exchanges`);
    await q.query(`DROP FUNCTION exchange_needs_own_transfer()`);
  }
}
