import type { MigrationInterface, QueryRunner } from "typeorm";

// ЯВ22а: a monthly payment made one-off loses its series, and with it which months were already paid, deleted or left
// as payments of their own. `payment_settled_months` keeps them with each unpaid payment the series leaves, one row a
// month by its due date in the series. Made monthly again, the payment gives them to the new series as `recurring_skips`, so that no
// such month is generated a second time. Nothing else reads the table.
// Existing rows: one new empty table; nothing else is touched. A payment made one-off before it has no memory.
// Down drops the table: the payments stay, and a month settled before a switch may be generated again after it.
export class PaymentSettledMonths1797638400000 implements MigrationInterface {
  name = "PaymentSettledMonths1797638400000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`CREATE TABLE payment_settled_months (
      payment_id integer NOT NULL REFERENCES scheduled_payments(id) ON DELETE CASCADE,
      due_on date NOT NULL,
      PRIMARY KEY (payment_id, due_on))`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`DROP TABLE payment_settled_months`);
  }
}
