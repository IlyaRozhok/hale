import { useCallback, useEffect, useMemo, useState } from "react";
import { Modal, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens } from "@hale/tokens";
import type { CapitalDto, TodayDto } from "@hale/contracts";
import { DEFAULT_PERIOD, capitalChange, capitalRange, capitalRows, capitalToday, changeLine, type CapitalRowKey, type PeriodKey } from "../capital";
import { dayPhrase, type PhraseAction } from "../dayPhrase";
import { useCapital, useCategoryList, useInsights, useToday } from "../api/queries";
import { PaymentPaidSheet } from "../components/PaymentPaidSheet";
import { BadCaseCard } from "../components/BadCaseCard";
import { LAYOUT } from "../components/layout";
import { LimitCalendar } from "../components/LimitCalendar";
import { LoansSheet } from "../components/LoansSheet";
import { PaceSheet } from "../components/PaceSheet";
import { Sheet } from "../components/Sheet";
import { TodaySkeleton } from "../components/TodaySkeleton";
import { BridgePlanRow } from "../components/today/BridgePlanRow";
import { BridgeSheet } from "../components/today/BridgeSheet";
import { CapitalChart } from "../components/today/CapitalChart";
import { CapitalHead } from "../components/today/CapitalHead";
import { CapitalPartsSheet } from "../components/today/CapitalPartsSheet";
import { CapitalRows } from "../components/today/CapitalRows";
import { DailyHint } from "../components/today/DailyHint";
import { DayPhraseRow } from "../components/today/DayPhraseRow";
import { Freshness } from "../components/today/Freshness";
import { LimitCard } from "../components/today/LimitCard";
import { LimitSheet } from "../components/today/LimitSheet";
import { LoadError } from "../components/today/LoadError";
import { MonthSection } from "../components/today/MonthSection";
import { PaymentsSection } from "../components/today/PaymentsSection";
import { PeriodSwitch } from "../components/today/PeriodSwitch";
import { QuestionsSheet, openQuestions } from "../components/today/QuestionsSheet";
import { TodayHeader, TodayHeaderProfileOnly } from "../components/today/TodayHeader";
import { TodayTabs } from "../components/today/TodayTabs";
import { UntilIncomeCard } from "../components/today/UntilIncomeCard";
import { limitSheet } from "../limitSheet";
import { monthSection } from "../monthSection";
import { paymentsSection } from "../paymentsSection";
import { useEntrance } from "../useEntrance";
import { usePullRefresh } from "../usePullRefresh";
import { Settings } from "./Settings";

const { space } = tokens;
/** The tabs under the sum (task Н1б), in their order on the screen. */
type TabKey = "until" | "payments" | "month";
type Props = {
  /** Opens the operations; with a date, those of that one day. */
  onOpenActivity: (day?: string) => void;
  /** Opens the «План» tab, from «Ещё N» under the payments (task ЧЛ6); without it that row is plain text. */
  onOpenPlan?: () => void;
  /** Opens the «Итоги» tab, from the month's panel (tasks ЧЛ7, Н1б); without it that panel is plain. */
  onOpenInsights?: () => void;
  /** Test seam for the current moment. */
  now?: () => Date;
};

/** The sheets of «Сегодня»; the last four belong to the capital screen (task К3). */
type SheetName = "bridge" | "questions" | "calendar" | "loans" | "pace" | "limit" | "parts" | CapitalRowKey;

/** Whole phrases, so they can be translated as they are: the titles of the rows' sheets. */
const UNTIL_TITLE = "До дохода";
const PAYMENTS_TITLE = "Платежи до дохода";

/**
 * «Сегодня», the shell: the data hooks, the state several sections share (which sheet is open, the answers hidden
 * while their call runs, the payment being marked paid, the settings) and the figures more than one section reads.
 * Each section lives in its own file in `components/today/` and says its contract there.
 *
 * Under the sum stands at most one line (task Н1в): the phrase of the day, only on a day that asks for something; on
 * an ordinary day nothing is written there. Today's observation (В7) is not said here: it stands in «Итоги» (task
 * Н1д). Under the line stand three tabs (task Н1б) — «До дохода», «Платежи», the month — with one panel shown at a time:
 * - A tab exists only when its section would draw something today: no runway (an older server) — no «До дохода»; no
 *   payments before the income — no «Платежи»; no «Итоги» or nothing spent — no month. With one tab the row is still
 *   drawn; with none there is no row and no panel.
 * - The first existing tab is chosen when the screen opens. The choice lives while the screen is mounted; a chosen
 *   tab that is gone after a refresh gives way to the first existing one.
 * - Choosing a tab plays no entrance: a panel drawn by a touch is simply there.
 * - The notes stand right under the panel, whatever tab is chosen.
 *
 * The capital screen (task К3, variant А of the mockup) takes the place of the limit's arc and the tabs whenever the
 * server has a capital row for the day shown (`GET /capital`): «Капитал» with the day's total and its change over the
 * chosen period, one chart (the past solid, dashes to the income), the period switch, the line of action, and up to
 * three rows that open the sections above in a sheet. The figure opens «Из чего состоит».
 * - An older server (no `GET /capital`), a failed request and a day with no row leave the screen exactly as it was.
 * - A screen that can be drawn is never replaced by the skeleton: the skeleton is only for «Сегодня» itself having
 *   nothing to draw. While the first answer about the capital is on its way the screen is the one it was, and it
 *   gives way when the answer comes. The capital of the opening period is kept on the device with «Сегодня»
 *   (`api/persist.ts`), so a cold start usually has both and draws the capital screen at once.
 * - A period whose request is still running, or failed, is drawn from the rows last received: the screen never
 *   falls back to the old one because of a switch.
 * - A new day (the next `GET /today` names another date) asks for a new span. Until that answer comes the capital
 *   screen stays as it is, with the last day's figure; if the request fails or the answer has no row for the new
 *   day, the screen is the one it was — never yesterday's figure left under today's name.
 * - The capital screen plays no entrance.
 */
export function Today({ onOpenActivity, onOpenPlan, onOpenInsights, now = () => new Date() }: Props) {
  const insets = useSafeAreaInsets();
  const today = useToday();
  // «Итоги» of the current month, for the month section (ЧЛ7). The screen never waits for it: no answer, a failed
  // one or an older server's is just no month section.
  const insights = useInsights();
  const refetchInsights = insights.refetch;
  // The capital by day (task К3), for the period chosen under the chart. The span ends on the day the server named
  // in `GET /today`, so nothing is asked for before that answer.
  const [period, setPeriod] = useState<PeriodKey>(DEFAULT_PERIOD);
  const day = today.data?.date;
  const range = useMemo(() => (day === undefined ? null : capitalRange(day, period)), [day, period]);
  const capital = useCapital(range);
  const refetchCapital = capital.refetch;
  // The answer last received and the day it was for, whatever its period: an older server's null is an answer too.
  const [received, setReceived] = useState<{ dto: CapitalDto | null; day: string } | null>(null);
  if (capital.data !== undefined && day !== undefined && (received?.dto !== capital.data || received.day !== day)) setReceived({ dto: capital.data, day });
  // What the capital screen is drawn from. The span's own answer when there is one. Without it, the last answer:
  // for the same day always (another period is loading, or its request failed); for a day before only while the new
  // day's request is still running — after that yesterday's figure is not shown as today's.
  const capitalOf =
    capital.data !== undefined && day !== undefined
      ? { dto: capital.data, day }
      : received !== null && (received.day === day || capital.isLoading)
        ? received
        : null;
  const capitalDto = capitalOf?.dto ?? null;
  /** The day the capital on the screen is for: «Сегодня»'s own, but for the moments a new day's capital is on its way. */
  const capitalDate = capitalOf?.day ?? "";
  const capitalDay = capitalToday(capitalDto, capitalDate);
  // A pull asks for the month and the capital again as well; the spinner follows «Сегодня» alone.
  const refetchAll = useCallback(() => {
    void refetchInsights();
    if (range !== null) void refetchCapital();
    return today.refetch();
  }, [refetchInsights, refetchCapital, range, today.refetch]);
  const pull = usePullRefresh(refetchAll);
  // The entrance (task ЧЛ8): its key is new once when the data is first shown and once after a pull that brought
  // data, and 0 the rest of the time — on a background refetch, a sheet, a re-render, under reduce motion. The tab
  // stays mounted while another is open, so coming back to it is none of these moments. The month has a key of its
  // own: its request is separate and may answer later than the rest.
  const entrance = useEntrance({ shown: today.data !== undefined, stamp: today.dataUpdatedAt, pulling: pull.refreshing, fetching: today.isFetching });
  const monthEntrance = useEntrance({ shown: insights.data != null, stamp: insights.dataUpdatedAt, pulling: pull.refreshing, fetching: insights.isFetching });
  const [answered, setAnswered] = useState<ReadonlySet<string>>(new Set());
  const [sheet, setSheet] = useState<SheetName | null>(null);
  const [paying, setPaying] = useState<TodayDto["upcoming"][number] | null>(null);
  // The tab the owner chose; null until a touch, and until then the first existing tab is the one shown.
  const [chosen, setChosen] = useState<TabKey | null>(null);
  // The entrance keys that were live when a tab was last chosen: a panel that a touch brought in does not play them.
  const [stale, setStale] = useState({ screen: 0, month: 0 });
  // Task ЯМ7 (the owner's «Все А»): settings open from the profile button in the header, not from «План».
  const [settingsOpen, setSettingsOpen] = useState(false);

  const hide = (id: string, on: boolean) =>
    setAnswered((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const data = today.data;
  const categories = useCategoryList();
  // What the «Платежи» and the month's panels would draw, asked here only to know whether their tabs exist and what
  // the month is called: the panels ask the same pure functions for what they show.
  const hasPayments = useMemo(() => paymentsSection(data?.runway, data?.upcoming ?? [], data?.date ?? "") !== null, [data?.runway, data?.upcoming, data?.date]);
  const monthTitle = useMemo(() => monthSection(insights.data, categories)?.title ?? null, [insights.data, categories]);
  const rows = useMemo(
    () => capitalRows({ free: data?.state.free ?? 0, runway: data?.runway, upcoming: data?.upcoming ?? [], today: data?.date ?? "", insights: insights.data, categories }),
    [data?.state.free, data?.runway, data?.upcoming, data?.date, insights.data, categories],
  );
  const top = insets.top + space.sm;
  const closeSheet = () => setSheet(null);
  /** Closes the sheet only if it is still the one open: a late answer must not close another. */
  const closeIfOpen = (name: "bridge" | "questions") => setSheet((s) => (s === name ? null : s));
  // Task Я9: once the server lists no questions (a refresh while the list is open), the list closes rather than stays
  // empty. Answers hidden here while their call runs do not count: a failed call brings its card back into the list.
  const listed = data ? openQuestions(data, new Set()).length : 0;
  useEffect(() => {
    if (listed === 0) closeIfOpen("questions");
  }, [listed]);
  const openSettings = () => setSettingsOpen(true);
  const settings = settingsOpen && (
    <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => setSettingsOpen(false)}>
      <Settings onClose={() => setSettingsOpen(false)} />
    </Modal>
  );

  if (!data) {
    return (
      <View style={styles.root}>
        <View style={[styles.content, { paddingTop: top }]}>
          {/* Settings, and «Выйти» with them, stay reachable when the data does not load. */}
          {today.isError && <TodayHeaderProfileOnly onOpenSettings={openSettings} />}
          {today.isError ? <LoadError onRetry={() => void today.refetch()} /> : <TodaySkeleton />}
        </View>
        {settings}
      </View>
    );
  }

  const { state } = data;
  // The day the shortage mode came on, while it still runs on the limit it began with: what is already spent
  // is not set against the new one. Once the day's limit is the new one the server names none for tomorrow.
  const nextLimit = state.shortageStart?.nextLimit;
  const offlineSince = today.isError ? today.dataUpdatedAt : null;
  const questions = openQuestions(data, answered);
  // Loans live in Plan: the server still lists each open one here, and Today leaves them out.
  const notes = data.badCases.filter((b) => !b.id.startsWith("loan:"));
  // Task А24: the sand line about the pace. The note that the minus went over the bridge plan already names the day
  // the money runs out, so with it on the screen the line is left out (loan notes are not shown here).
  const pace = data.pace && !notes.some((b) => b.id.startsWith("bridge_over_plan:")) ? data.pace : null;
  const runway = data.runway ?? null;
  // The limit the runway is drawn for: on the day the shortage came on it is tomorrow's new one, not the morning's (А23).
  const runwayLimit = nextLimit ?? state.dailyLimit;
  // Task ЧЛ4: what the limit is made of. Null from an older server (no `state.parts`) and with no limit: then there
  // is no «Как посчитано» and the limit section opens the calendar itself (Н1а).
  const limitParts = limitSheet(state, runway, data.date);
  const phrase = dayPhrase({
    today: data.date,
    needsPlan: state.mode === "bridge" && state.bridge !== null && !state.bridge.confirmed,
    questions: questions.length,
    upcoming: data.upcoming,
    loansDue: data.loansDue,
    // Several payments due today are said in one phrase that opens the «Платежи» tab, when there is one.
    paymentsTab: hasPayments,
  });
  /** «Оплачено» for a payment of `upcoming`; one it does not list opens nothing. */
  const pay = (id: string) => setPaying(data.upcoming.find((p) => p.id === id) ?? null);
  // The confirmed plan of the shortage mode: «План до дохода» stands in the «До дохода» tab, next to «не хватает».
  const plan = state.mode === "bridge" && state.bridge?.confirmed ? { dailyLimit: state.dailyLimit, onOpen: () => setSheet("bridge") } : null;
  const tabs: { key: TabKey; title: string }[] = [
    ...(runway ? [{ key: "until" as const, title: "До дохода" }] : []),
    ...(hasPayments ? [{ key: "payments" as const, title: "Платежи" }] : []),
    ...(monthTitle !== null ? [{ key: "month" as const, title: monthTitle }] : []),
  ];
  const tab = tabs.find((t) => t.key === chosen)?.key ?? tabs[0]?.key ?? null;
  // A chosen tab that is gone is forgotten, so it does not come back by itself later.
  if (chosen !== null && tab !== chosen) setChosen(null);
  const choose = (key: TabKey) => {
    setChosen(key);
    setStale({ screen: entrance, month: monthEntrance });
  };
  const panelEntrance = entrance === stale.screen ? 0 : entrance;
  const monthPanelEntrance = monthEntrance === stale.month ? 0 : monthEntrance;
  const act = (action: PhraseAction) => {
    if (action.kind === "pay") setPaying(action.payment);
    // Several payments due today: their tab, or on the capital screen their sheet.
    else if (action.kind === "payments" && capitalDay) setSheet("payments");
    else if (action.kind === "payments") choose("payments");
    else setSheet(action.kind);
  };
  // From a row's sheet «Оплачено» takes the sheet's place: two sheets are never open at once.
  const payFromSheet = (id: string) => {
    closeSheet();
    pay(id);
  };
  const delta = capitalDay && capitalDto && range ? capitalChange(capitalDto.days, range.from, capitalDate) : null;

  return (
    <View style={styles.root}>
      <ScrollView
        testID="today-scroll"
        style={{ marginTop: insets.top }}
        contentContainerStyle={[styles.content, { paddingTop: space.sm, paddingBottom: LAYOUT.tabBar + insets.bottom }]}
        refreshControl={<RefreshControl {...pull} />}
      >
        <TodayHeader questions={questions.length} onOpenQuestions={() => setSheet("questions")} onOpenSettings={openSettings} />
        <Freshness data={data} offlineSince={offlineSince} now={now()} />
        {capitalDay && capitalDto && range ? (
          <>
            <CapitalHead total={capitalDay.total} change={delta === null ? null : changeLine(delta, period)} onOpenParts={() => setSheet("parts")} />
            <CapitalChart days={capitalDto.days} from={range.from} today={capitalDate} runway={runway} />
            <PeriodSwitch chosen={period} onChoose={setPeriod} />
          </>
        ) : (
          <LimitCard
            state={state}
            streak={data.streak ?? 0}
            onOpenCalendar={() => setSheet("calendar")}
            onOpenParts={limitParts ? () => setSheet("limit") : undefined}
            entrance={entrance}
          />
        )}
        {phrase && <DayPhraseRow phrase={phrase} onAct={act} />}
        {capitalDay && <CapitalRows rows={rows} onOpen={setSheet} />}
        {/* With no runway (an older server) there is no «До дохода» section to hold the plan's row: it stays here. */}
        {plan && !runway && <BridgePlanRow dailyLimit={plan.dailyLimit} onPress={plan.onOpen} />}

        {!capitalDay && tab !== null && <TodayTabs tabs={tabs} chosen={tab} onChoose={choose} />}
        {!capitalDay && tab === "until" && runway && (
          <UntilIncomeCard
            runway={runway}
            pace={pace}
            daysLeft={state.daysLeft}
            today={data.date}
            plan={plan}
            onOpenPace={() => setSheet("pace")}
            onPay={pay}
            entrance={panelEntrance}
          />
        )}
        {!capitalDay && tab === "payments" && (
          <PaymentsSection runway={runway} upcoming={data.upcoming} today={data.date} onPay={pay} onOpenPlan={onOpenPlan} entrance={panelEntrance} />
        )}
        {!capitalDay && tab === "month" && <MonthSection insights={insights.data} categories={categories} onOpenInsights={onOpenInsights} entrance={monthPanelEntrance} />}
        {/* A note is a warning: it stands right under the panel (under the rows of the capital screen), whatever tab is chosen. */}
        {notes.map((b) => (
          <BadCaseCard key={b.id} text={b.text} />
        ))}
      </ScrollView>

      {/* The capital screen's sheets (task К3): what the sum is made of, and each row's section as it is. */}
      {sheet === "parts" && capitalDay && <CapitalPartsSheet day={capitalDay} onClose={closeSheet} />}
      {sheet === "until" && capitalDay && runway && (
        <Sheet title={UNTIL_TITLE} onClose={closeSheet}>
          <UntilIncomeCard runway={runway} pace={pace} daysLeft={state.daysLeft} today={data.date} plan={plan} onOpenPace={() => setSheet("pace")} onPay={payFromSheet} />
          {/* The day's amount is a hint here, not the screen's main figure; it leads to how the limit is counted. */}
          <DailyHint dailyLimit={runwayLimit} onOpenLimit={limitParts ? () => setSheet("limit") : undefined} />
        </Sheet>
      )}
      {sheet === "payments" && capitalDay && hasPayments && (
        <Sheet title={PAYMENTS_TITLE} onClose={closeSheet}>
          <PaymentsSection
            runway={runway}
            upcoming={data.upcoming}
            today={data.date}
            onPay={payFromSheet}
            onOpenPlan={
              onOpenPlan &&
              (() => {
                closeSheet();
                onOpenPlan();
              })
            }
          />
        </Sheet>
      )}
      {sheet === "month" && capitalDay && monthTitle !== null && (
        <Sheet title={monthTitle} onClose={closeSheet}>
          <MonthSection
            insights={insights.data}
            categories={categories}
            onOpenInsights={
              onOpenInsights &&
              (() => {
                closeSheet();
                onOpenInsights();
              })
            }
          />
        </Sheet>
      )}
      {/* A loan to return opens the same list as in Plan (task Б7). */}
      {sheet === "loans" && <LoansSheet onClose={closeSheet} />}
      {sheet === "pace" && pace && <PaceSheet pace={pace} dailyLimit={runwayLimit} reserve={runway?.reserve ?? null} today={data.date} onClose={closeSheet} />}
      {sheet === "calendar" && (
        <LimitCalendar
          today={data.date}
          streak={data.streak ?? 0}
          onClose={closeSheet}
          onOpenDay={(date) => {
            closeSheet();
            onOpenActivity(date);
          }}
        />
      )}
      {sheet === "limit" && limitParts && (
        // The line about the plan leads to the plan's own sheet, which takes this one's place.
        // So does the calendar, from the sheet's last row (Н1а).
        <LimitSheet
          sheet={limitParts}
          onClose={closeSheet}
          onOpenPlan={state.bridge ? () => setSheet("bridge") : undefined}
          onOpenCalendar={() => setSheet("calendar")}
          streak={data.streak ?? 0}
        />
      )}
      <BridgeSheet open={sheet === "bridge"} data={data} onClose={closeSheet} onDone={() => closeIfOpen("bridge")} />
      <QuestionsSheet
        open={sheet === "questions"}
        questions={questions}
        today={data.date}
        onHide={hide}
        onClose={closeSheet}
        onLastAnswered={() => closeIfOpen("questions")}
        onOpenActivity={() => onOpenActivity()}
      />
      {paying && <PaymentPaidSheet payment={paying} today={data.date} onClose={() => setPaying(null)} />}
      {settings}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: space.xl, gap: space.md },
});
