import { useCallback, useEffect, useMemo, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Modal, RefreshControl, ScrollView, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens } from "@hale/tokens";
import type { CapitalDto, TodayDto } from "@hale/contracts";
import type { CapitalAnswer } from "../capital";
import { DEFAULT_PERIOD, PERIODS, capitalChange, capitalRange, capitalRows, changeLine, knownDays, partsNote, type CapitalRowKey, type PeriodKey } from "../capital";
import { dayPhrase, type PhraseAction } from "../dayPhrase";
import { CAPITAL_KEY, useCapital, useCategoryList, useInsights, useToday } from "../api/queries";
import { PaymentPaidSheet } from "../components/PaymentPaidSheet";
import { BadCaseCard } from "../components/BadCaseCard";
import { IncomeDateForm, NewIncomeForm } from "../components/IncomesSheet";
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
import { DayPhraseRow } from "../components/today/DayPhraseRow";
import { FirstLaunch } from "../components/today/FirstLaunch";
import { Freshness } from "../components/today/Freshness";
import { LimitCard } from "../components/today/LimitCard";
import { LimitRow } from "../components/today/LimitRow";
import { LimitSheet } from "../components/today/LimitSheet";
import { LoadError } from "../components/today/LoadError";
import { MonthSection } from "../components/today/MonthSection";
import { PaymentsSection } from "../components/today/PaymentsSection";
import { PeriodSwitch } from "../components/today/PeriodSwitch";
import { QuestionsFeed } from "../components/today/QuestionsFeed";
import { QuestionsSheet, openQuestions } from "../components/today/QuestionsSheet";
import { useQuestionAnswers } from "../components/today/useQuestionAnswers";
import { TodayHeader, TodayHeaderProfileOnly } from "../components/today/TodayHeader";
import { TodayTabs } from "../components/today/TodayTabs";
import { UntilIncomeCard } from "../components/today/UntilIncomeCard";
import { limitSheet } from "../limitSheet";
import { monthSection } from "../monthSection";
import { paymentsSection } from "../paymentsSection";
import { useEntrance } from "../useEntrance";
import { usePullRefresh } from "../usePullRefresh";
import { useAmountsHidden } from "../privacy";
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
 * The capital screen («Обзор», task К3) takes the place of the limit's arc and the tabs whenever any capital is known:
 * «Мои деньги» with a day's total and its change over the chosen period, one chart of the past, the period switch,
 * the line of action, and up to three rows. The figure opens «Из чего состоит».
 * - What is shown is everything known about the capital, one row a day (`knownDays`): from the answer for the current
 *   span and from every other answer of `GET /capital` in memory or restored from the device (`api/persist.ts`). Of
 *   two rows of one day the one the server wrote later is taken, so a total renewed under one period is not undone by
 *   the other period's older answer. The figure, its change, the chart and «Из чего состоит» all read these same rows.
 *   They are derived on every render from the query cache, with no state of the screen's own, so a refetch, a failure
 *   or a hung request cannot bring back something else.
 * - When that row is not of the day «Сегодня» names — the new day's request is running, failed, or the server has no
 *   row for the day yet — the figure stays and is named with its own date («Мои деньги на 2 ноя»), the chart ends on
 *   that date, and the change is counted inside the span that ends on it. An earlier figure is never shown as the
 *   day's, in any state.
 * - The arc screen is the fallback only when no capital was ever received: an older server (no `GET /capital`), or
 *   the first answer is still on its way or failed with nothing in memory or on the device.
 * - A screen that can be drawn is never replaced by the skeleton: that is only for «Сегодня» itself having nothing.
 * - Each row opens its section in a sheet; the payments' sheet lists the nearest ones, each one touch from «Оплачено»,
 *   and its «Ещё N» leads on to «Впереди». The capital screen plays no entrance.
 *
 * «Для вас» (task СБ6): the open questions stand on the screen as cards (`QuestionsFeed`), the last thing in the
 * scroll on both screens — under the tabs' panel and the notes, and on the capital screen under its rows and the
 * notes. With no questions the line «На сегодня всё» stands there. The bell and the «Вопросы» list stay; the phrase of
 * the day no longer counts the questions. The first launch (below) has no feed.
 *
 * Before the first income (`notSetUp`, task ЯВ20) the screen is the header and `FirstLaunch` alone, whatever else the
 * answer holds; its button opens the form «Новый доход».
 *
 * With no income date (task ЯВ20б) «До дохода» — the tab, and the sheet of the capital screen's first row — holds a
 * line about the date instead of the head and the chart; the line opens the income's form (`IncomeDateForm`), and in
 * the sheet that form takes the sheet's place.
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
  // Every answer about the capital at hand — this span's, another period's, an earlier day's, what the device kept —
  // as one row a day, the freshest of each. The last row is the screen's figure, under its own date.
  const client = useQueryClient();
  // The hook's own answer goes first: reading it here is also what draws the screen again when it changes.
  const answers: CapitalAnswer[] = [
    { dto: capital.data, updatedAt: capital.dataUpdatedAt },
    ...client
      .getQueryCache()
      .findAll({ queryKey: CAPITAL_KEY })
      .map((query) => ({ dto: query.state.data as CapitalDto | null | undefined, updatedAt: query.state.dataUpdatedAt })),
  ];
  // Counted on every render: a few dozen rows.
  const capitalDays = day === undefined ? [] : knownDays(answers, day);
  const capitalDay = capitalDays[capitalDays.length - 1] ?? null;
  /** The span on the screen: the chosen period ending on the day of the figure, which is not always «Сегодня»'s day. */
  const span = useMemo(() => (capitalDay ? capitalRange(capitalDay.date, period) : null), [capitalDay, period]);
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
  // Task ЯВ20: the form «Новый доход», opened from the first launch.
  const [addingIncome, setAddingIncome] = useState(false);
  // Task ЯВ20б: the form of the income with no date, opened from the line in «До дохода».
  const [datingIncome, setDatingIncome] = useState(false);

  const hide = (id: string, on: boolean) =>
    setAnswered((prev) => {
      const next = new Set(prev);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  const data = today.data;
  const categories = useCategoryList();
  // «Скрыть суммы» (Н5): the rows below are written once and kept, so they are written anew when the switch changes.
  const hidden = useAmountsHidden();
  // What the «Платежи» and the month's panels would draw, asked here only to know whether their tabs exist and what
  // the month is called: the panels ask the same pure functions for what they show.
  const hasPayments = useMemo(() => paymentsSection(data?.runway, data?.upcoming ?? [], data?.date ?? "") !== null, [data?.runway, data?.upcoming, data?.date]);
  const monthTitle = useMemo(() => monthSection(insights.data, categories)?.title ?? null, [insights.data, categories]);
  const rows = useMemo(
    () => capitalRows({ free: data?.state.free ?? 0, noIncomeDate: data?.state.needsIncomeDate, runway: data?.runway, upcoming: data?.upcoming ?? [], today: data?.date ?? "", insights: insights.data, categories }),
    [data?.state.free, data?.state.needsIncomeDate, data?.runway, data?.upcoming, data?.date, insights.data, categories, hidden],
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
  // The open questions, for the bell, the «Для вас» feed and the «Вопросы» sheet; the calls that answer them live
  // here, so they outlast the sheet and both places show a card whose answer was not saved (task СБ6).
  const questions = data ? openQuestions(data, answered) : [];
  const questionAnswers = useQuestionAnswers({ questions, onHide: hide, onLastAnswered: () => closeIfOpen("questions") });
  // The card of «Снял наличными?» whose amount form the list opens with: «Да, часть» on the screen's card (СБ6).
  const [cashPart, setCashPart] = useState<string | null>(null);
  /** Opens the «Вопросы» list; every opening says anew whether a card's amount form is open in it. */
  const openList = (partOf?: string) => {
    setCashPart(partOf ?? null);
    setSheet("questions");
  };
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
  const questionsSheet = (
    <QuestionsSheet
      open={sheet === "questions"}
      questions={questions}
      today={data.date}
      answers={questionAnswers}
      cashPart={cashPart}
      onHide={hide}
      onClose={closeSheet}
      onLastAnswered={() => closeIfOpen("questions")}
      onOpenActivity={() => onOpenActivity()}
    />
  );

  // Task ЯВ20 (the owner's option А): no income was ever added. Instead of the limit, one phrase and one button; no
  // sync line, chart, tabs, capital, line of the day or notes. An older server sends no `notSetUp`: the usual screen.
  // Saving the income refreshes «Сегодня», and the server's answer ends this state.
  if (data.notSetUp === true) {
    return (
      <View style={styles.root}>
        <ScrollView
          testID="today-scroll"
          style={{ marginTop: insets.top }}
          contentContainerStyle={[styles.content, { paddingTop: space.sm, paddingBottom: LAYOUT.tabBar + insets.bottom }]}
          refreshControl={<RefreshControl {...pull} />}
        >
          <TodayHeader questions={questions.length} onOpenQuestions={() => openList()} onOpenSettings={openSettings} />
          <FirstLaunch onAddIncome={() => setAddingIncome(true)} />
        </ScrollView>
        {questionsSheet}
        {addingIncome && <NewIncomeForm onClose={() => setAddingIncome(false)} />}
        {settings}
      </View>
    );
  }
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
    // The questions stand on the screen as the «Для вас» feed, so the phrase does not count them (СБ6).
    feed: true,
    upcoming: data.upcoming,
    loansDue: data.loansDue,
    // Several payments due today are said in one phrase that opens the «Платежи» tab, when there is one.
    paymentsTab: hasPayments,
  });
  /** «Оплачено» for a payment of `upcoming`; one it does not list opens nothing. */
  const pay = (id: string) => setPaying(data.upcoming.find((p) => p.id === id) ?? null);
  // The confirmed plan of the shortage mode: «План до дохода» stands in the «До дохода» tab, next to «не хватит к доходу».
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
    else if (action.kind === "questions") openList();
    else setSheet(action.kind);
  };
  // From a row's sheet «Оплачено» takes the sheet's place: two sheets are never open at once.
  const payFromSheet = (id: string) => {
    closeSheet();
    pay(id);
  };
  const change = span ? capitalChange(capitalDays, span.from, span.to) : null;
  /** The figure's own day, when it is not the day shown: said beside the figure. */
  const capitalOn = capitalDay && capitalDay.date !== data.date ? capitalDay.date : null;
  const capitalEstimate = capitalDay?.restored === true;

  return (
    <View style={styles.root}>
      <ScrollView
        testID="today-scroll"
        style={{ marginTop: insets.top }}
        contentContainerStyle={[styles.content, { paddingTop: space.sm, paddingBottom: LAYOUT.tabBar + insets.bottom }]}
        refreshControl={<RefreshControl {...pull} />}
      >
        <TodayHeader questions={questions.length} onOpenQuestions={() => openList()} onOpenSettings={openSettings} />
        <Freshness data={data} offlineSince={offlineSince} now={now()} />
        {capitalDay && span ? (
          <>
            <CapitalHead
              total={capitalDay.total}
              on={capitalOn}
              estimate={capitalEstimate}
              change={change === null ? null : changeLine(change, period)}
              onOpenParts={() => setSheet("parts")}
            />
            <CapitalChart days={capitalDays} from={span.from} to={span.to} />
            <PeriodSwitch periods={PERIODS} chosen={period} onChoose={setPeriod} />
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
            onAddIncomeDate={() => setDatingIncome(true)}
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
        {/* «Для вас» (СБ6): the questions as cards, the last thing on the screen, under the rows, the panel and the notes. */}
        <QuestionsFeed questions={questions} today={data.date} answers={questionAnswers} onHide={hide} onOpenList={openList} />
      </ScrollView>

      {/* The capital screen's sheets (task К3): what the sum is made of, and each row's section as it is. */}
      {sheet === "parts" && capitalDay && <CapitalPartsSheet day={capitalDay} note={partsNote(capitalOn, capitalEstimate)} onClose={closeSheet} />}
      {sheet === "until" && capitalDay && (
        <Sheet title={UNTIL_TITLE} onClose={closeSheet}>
          {runway && (
            <UntilIncomeCard
              runway={runway}
              pace={pace}
              daysLeft={state.daysLeft}
              today={data.date}
              plan={plan}
              onOpenPace={() => setSheet("pace")}
              onPay={payFromSheet}
              // The income's form takes this sheet's place: two sheets are never open at once.
              onAddIncomeDate={() => {
                closeSheet();
                setDatingIncome(true);
              }}
            />
          )}
          {/* The day's limit is here, not the screen's main figure: the row says what the arc said and opens what it opened. */}
          <LimitRow state={state} streak={data.streak ?? 0} onOpenCalendar={() => setSheet("calendar")} onOpenParts={limitParts ? () => setSheet("limit") : undefined} />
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
      {questionsSheet}
      {paying && <PaymentPaidSheet payment={paying} today={data.date} onClose={() => setPaying(null)} />}
      {datingIncome && <IncomeDateForm onClose={() => setDatingIncome(false)} />}
      {settings}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: space.xl, gap: space.md },
});
