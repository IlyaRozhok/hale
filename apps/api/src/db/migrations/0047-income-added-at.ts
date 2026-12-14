import type { MigrationInterface, QueryRunner } from "typeorm";

// ЯВ20а (the owner's decision of 2 December 2026, option А): «Сегодня» shows the first launch until the first income is
// added, and never again after that — not when the income's date has passed, not when the only income is deleted. An
// income is deleted outright (with its events), so nothing else remembers that one was ever there: `income_added_at`
// is the moment the first income was added through the app, kept when incomes are deleted.
// Existing rows: the one settings row gets the moment of the migration if an income is there (the owner's database:
// he is set up, the first launch never shows for him), and stays NULL otherwise. Nothing else is touched; no figure of
// the day reads the column.
// Down: the column is dropped and the mark is lost: run up again, a person who had added an income and deleted every
// one would read as not set up. An older server does not read the column.
export class IncomeAddedAt1797552000000 implements MigrationInterface {
  name = "IncomeAddedAt1797552000000";

  async up(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE settings ADD COLUMN income_added_at timestamptz`);
    await q.query(`UPDATE settings SET income_added_at = now() WHERE EXISTS (SELECT 1 FROM expected_incomes)`);
  }

  async down(q: QueryRunner): Promise<void> {
    await q.query(`ALTER TABLE settings DROP COLUMN income_added_at`);
  }
}
