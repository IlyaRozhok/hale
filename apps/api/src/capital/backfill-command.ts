import type { CarriedPart } from "../domain/capital-history";
import { formatMoney as uah } from "../domain/text-format";
import type { BackfillOptions, BackfillReport } from "./capital-backfill.service";

// The words of the owner's backfill command (task К2): its arguments and what it prints. The owner reads the output,
// so it is in Russian; each line is one whole string.

export const BACKFILL_USAGE =
  "Запуск: backfill.ts [--days=N] [--dry-run]. --dry-run — показать дни и ничего не записать; --days=N — не дальше N дней назад (целое число от 1). " +
  "Адрес базы берётся из переменной DATABASE_URL. Ничего не записано.";
export const BACKFILL_NO_DATABASE = "Не задана переменная DATABASE_URL: неизвестно, к какой базе подключаться. Ничего не записано.";

/** The command's arguments, or null when they do not read: the caller prints the usage and writes nothing. */
export function parseBackfillArgs(argv: readonly string[]): BackfillOptions | null {
  const out: BackfillOptions = { dryRun: false };
  for (const a of argv) {
    // pnpm hands the separator through.
    if (a === "--") continue;
    if (a === "--dry-run") {
      out.dryRun = true;
      continue;
    }
    const days = /^--days=([1-9]\d{0,3})$/.exec(a);
    if (!days) return null;
    out.days = Number(days[1]);
  }
  return out;
}


const CARRIED: Record<CarriedPart, string> = {
  binance: "Binance и свои ручные счета",
  setAsideManual: "отложенное на ручных счетах",
  fxRate: "курс валюты",
  exchangeNotApplied: "сумма более позднего обмена — не вычтена",
};

/** What the command prints: the anchor, a line a day, and how many rows were added. */
export function backfillLines(r: BackfillReport): string[] {
  const lines = [
    r.anchor.real
      ? `Опора: ${r.anchor.date}, самый ранний настоящий снимок.`
      : `Опора: ${r.anchor.date}, сегодняшний расчёт; строка за сегодня не пишется.`,
  ];
  if (r.days.length === 0) return [...lines, "Восстанавливать нечего: до опоры нет дней с операциями в пределах учёта."];
  for (const d of r.days) {
    const p = d.parts;
    const state = d.kept ? "строка уже есть, не тронута" : r.dryRun ? "будет записан" : "записан";
    // К2а: said only on the days an exchange made later changed, so the other days read as they did.
    const exchanged =
      d.exchanged.binance !== 0 || d.exchanged.setAside !== 0
        ? `по записям об обменах вычтено: из Binance и своих ручных счетов ${uah(d.exchanged.binance)}, из отложенного ${uah(d.exchanged.setAside)}  `
        : "";
    lines.push(
      `${d.date}  всего ${uah(d.total)}  карты ${uah(p.cards)}  ФОП ${uah(p.fop)}  наличные ${uah(p.cash)}  Binance ${uah(p.binance)}  ` +
        `отложено ${uah(p.setAside)}  займы ${uah(p.loans)}  из них долг по кредитке ${uah(p.creditUsed)}  ` +
        `перенесено без восстановления: ${d.carried.map((c) => CARRIED[c]).join(", ")}  ${exchanged}[${state}]`,
    );
  }
  const kept = r.days.filter((d) => d.kept).length;
  lines.push(
    r.dryRun
      ? `Пробный запуск: ничего не записано. Было бы записано дней: ${r.days.length - kept}; уже есть и не будут тронуты: ${kept}.`
      : `Записано дней: ${r.written}; уже были и не тронуты: ${kept}.`,
  );
  return lines;
}
