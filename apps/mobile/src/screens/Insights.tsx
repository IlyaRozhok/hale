import { Fragment, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, AppState, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens } from "@hale/tokens";
import { useQueryClient } from "@tanstack/react-query";
import type { CapitalDto, InsightsMonthDto, ObservationRef, TransactionDto } from "@hale/contracts";
import type { TransactionsFilter } from "../api/client";
import {
  CAPITAL_KEY,
  useAllTransactions,
  useCapital,
  useCategories,
  useDismissObservation,
  useFrequentCategories,
  useInsights,
  useMarkObservationShown,
  useNotSubscription,
  useObservation,
  useTransactionFilters,
} from "../api/queries";
import { usePullRefresh } from "../usePullRefresh";
import { DEFAULT_PERIOD, capitalRange, chartPeriods, chartRequest, knownDays, type CapitalAnswer, type ChartPeriodKey } from "../capital";
import { formatMoney, inMonth, kyivDate, monthTitle } from "../format";
import { categoryName, type CategoryList, wantLabel } from "../labels";
import { categoryIconOf } from "../categoryIcon";
import { firstAsked, isMonthStart, isShown, monthOf, openedOn, openingMonth, pickMonth, reopened, shiftMonth } from "../insightsMonth";
import { observationRef, observationText } from "../observation";
import { CategoriesSheet } from "../components/CategoriesSheet";
import { ErrorText } from "../components/ErrorText";
import { Glass } from "../components/Glass";
import { Icon } from "../components/Icon";
import { LAYOUT } from "../components/layout";
import { InsetList, ListRow } from "../components/ListRow";
import { loadFailed, RetryBlock } from "../components/LoadRetry";
import { PlacesCard } from "../components/PlacesCard";
import { PrimaryButton } from "../components/PrimaryButton";
import { Segmented } from "../components/Segmented";
import {
  isActive,
  type NotSubscription,
  type OpenPlace,
  SubscriptionsList,
  SubscriptionsSheet,
  subscriptionsSummary,
} from "../components/SubscriptionsSheet";
import { TriageRow, TriageSheet } from "../components/TriageSheet";
import { CapitalChart } from "../components/today/CapitalChart";
import { PeriodSwitch } from "../components/today/PeriodSwitch";
import { UNCATEGORIZED } from "../triage";

const { color, radius, space, touchMin, type } = tokens;

type Category = InsightsMonthDto["categories"][number];
type Tab = "categories" | "places" | "subscriptions";

const lastDayOf = (month: string): number => new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
const monthNumber = (month: string): number => Number(month.slice(5, 7));
const dayNumber = (iso: string): number => Number(iso.slice(8, 10));

/** «Ноябрь, 1–16» while the month runs, «Октябрь» once it is whole; the year only when it is not this one. */
function subtitle(month: string, through: string | null, thisYear: string): string {
  const name = monthTitle(Number(month.slice(0, 4)), monthNumber(month));
  const titled = month.slice(0, 4) === thisYear ? name.replace(/ \d{4}$/, "") : name;
  if (!through || dayNumber(through) === lastDayOf(month)) return titled;
  return dayNumber(through) === 1 ? `${titled}, 1` : `${titled}, 1–${dayNumber(through)}`;
}

/** «потрачено · в октябре за те же дни 17 900 ₴», or «в сентябре» when the month before is counted whole. */
function comparison(d: InsightsMonthDto): string {
  if (d.previousSpent === 0) return "потрачено";
  const before = d.previous.from.slice(0, 7);
  const whole = dayNumber(d.previous.to) === lastDayOf(before);
  return `потрачено · в ${inMonth(monthNumber(before))}${whole ? "" : " за те же дни"} ${formatMoney(d.previousSpent)}`;
}

/** The running month over an earlier one in its first days (Н4): whole phrases, so they can be translated as they are. */
const RUNNING_SPENT = "{month}: потрачено {sum}";
const RUNNING_NOTHING = "{month}: трат пока нет";

/** «Январь: потрачено 1 240 ₴»; the name alone while the sum is not known, never a zero in its place. */
function runningText(month: string, d: InsightsMonthDto | undefined): string {
  const name = subtitle(month, null, month.slice(0, 4));
  if (!d) return name;
  if (!d.categories.some(isShown)) return RUNNING_NOTHING.replace("{month}", name);
  return RUNNING_SPENT.replace("{month}", name).replace("{sum}", formatMoney(d.spent));
}

/** One function for every render: the effect that listens to the app follows it. */
const clock = () => new Date();

type Props = {
  /** Test seam for the current moment. */
  now?: () => Date;
  /** Leads to the operations of a category over the shown days of its month. */
  onOpenCategory?: (category: string, from: string, to: string) => void;
  /** Leads to the purchases «для себя» over the same days (task В6). */
  onOpenWanted?: (from: string, to: string) => void;
  /** Leads to the payments outside the limit over the same days (task Я8). */
  onOpenOther?: (from: string, to: string) => void;
  /** Leads to every operation of a subscription's place (task Я8), or to a place's over the same days (task ЯВ23а). */
  onOpenPlace?: OpenPlace;
  /** Leads to the operations of the category and days of today's observation, as arrived from it (tasks В7, Н1д). */
  onOpenObservation?: (category: string, from: string, to: string) => void;
  /**
   * Whether «Итоги» are the tab on the screen. Every tab is mounted at launch, so the observation's line may be drawn
   * long before anyone sees it: the server is told it was shown only while this is true. On its own the screen is seen.
   */
  focused?: boolean;
  /**
   * A lead to the running month, from its panel on «Обзор» (Н4). The moment of the arrival: each new one is followed
   * once, over whatever month is shown, as if the person had gone there; the same one seen again means nothing.
   */
  runningAt?: number;
};

/**
 * «Итоги» (task В2), in the iOS manner of the mockup's variant А: a large title with «Править» in the corner, the
 * month under it with its arrows, the month's sum, then a switch «Категории · Места · Подписки» over one list.
 * Earlier months are a step back with the arrows.
 *
 * In the first days of a month (task Н4) the screen opens on the month before, with the running one as a line of text
 * over it; a month before with nothing in it is not opened on. Only an opening finds the month: the first draw, the
 * tab or the app coming back on another day. In between, midnight included, the month shown stays.
 *
 * Today's observation (task В7) is said here, not on «Сегодня» (task Н1д): one line between the month and its sum,
 * only on the current month and only once the month is on the screen. It is drawn whatever kind of day «Сегодня» has.
 * A spike leads to its category's operations over its own days; the subscriptions to come open their list in a sheet
 * that ends with «Не показывать такое». No observation, an older server, a request still out or failed: no line.
 *
 * The capital's chart (task СБ5) stands at the top, under the title: the chart of «Обзор» as it is, on the screen
 * itself, and under it a switch of periods of its own — «Неделя», «Месяц», and «3 мес» and «Год» once there are days
 * for them (`chartPeriods`). It does not follow the month shown: it is the capital up to its last known day.
 * - One request, for the longest period ending today, once «Итоги» have been on the screen; every period is drawn
 *   from the rows known (`knownDays`: that answer and whatever else of `GET /capital` is in memory, as on «Обзор»), so
 *   the switch asks for nothing.
 * - The periods end on the day of the last row known, and the chart says that date under its end.
 * - No rows — an older server, a request out or failed, a server with no days yet: no chart, no switch and no words
 *   about it; the screen is the one it was before.
 */
export function Insights({ now = clock, onOpenCategory, onOpenWanted, onOpenOther, onOpenPlace, onOpenObservation, focused = true, runningAt }: Props) {
  const insets = useSafeAreaInsets();
  const today = kyivDate(now());
  const thisMonth = monthOf(today);
  const [lastOpened, setOpened] = useState(() => openedOn(today));
  const [wasFocused, setWasFocused] = useState(focused);
  // Done while rendering, so the month of the last opening is not shown for a frame.
  if (wasFocused !== focused) setWasFocused(focused);
  const [followed, setFollowed] = useState<number | undefined>(undefined);
  const led = runningAt !== undefined && runningAt !== followed;
  if (led) setFollowed(runningAt);
  const opened = led ? pickMonth(thisMonth, today) : focused && wasFocused ? lastOpened : reopened(lastOpened, today);
  if (opened !== lastOpened) setOpened(opened);
  useEffect(() => {
    const sub = AppState.addEventListener("change", (s) => {
      if (s === "active") setOpened((o) => reopened(o, kyivDate(now())));
    });
    return () => sub.remove();
  }, [now]);
  const month = opened.month ?? firstAsked(opened.day);
  const past = month < thisMonth;
  const [tab, setTab] = useState<Tab>("categories");
  const [editing, setEditing] = useState(false);
  // The current month is asked for without a month, as the server counts it.
  const asked = past ? month : undefined;
  const query = useInsights(asked);
  const monthStart = isMonthStart(opened.day);
  const running = useInsights(undefined, monthStart && past);
  const categories = useCategories();
  const list = categories.data;
  // Task ЯВ9: «Править» stays when the list did not load; its sheet asks for it again. `isFetched` rather than
  // `isError`: a retry of a list never loaded is "pending" again, and the button would blink away. Before the first
  // answer there is no button, so it does not flash on an older server (null), which has no list to change.
  const canEdit = list !== null && categories.isFetched;
  // Task Я8: a way to these filters of «Операции» only once a page of them has said the server takes them; an older
  // server refuses them. «Операции» are mounted at launch, so their first page has usually said it by now.
  const filters = useTransactionFilters();
  // A pull asks for the categories as well (ЯВ9); the spinner waits for both, and neither failing stops the other.
  const refetchMonth = query.refetch;
  const refetchCategories = categories.refetch;
  // In the first days the phone may still keep last month under "current": it is not the month asked for, so it is
  // loading, or did not load. An answer just come is shown as it is, whatever month the server is in.
  const outdated = monthStart && !past && !!query.data && query.data.month !== thisMonth && (query.isFetching || query.isError);
  const data = outdated ? undefined : query.data;
  // Settled once an opening, so the month does not change under the person when its figures do.
  const settled = opened.month ?? openingMonth(opened.day, data);
  if (opened.month === null && settled !== null) setOpened({ ...opened, month: settled });
  // Until it is known whether the month before has anything in it, no month is named: a new person is shown the
  // running one, and the name would change before their eyes.
  const named = settled !== null || loadFailed(query);
  const runningLine =
    monthStart && past && named && data !== null && running.data !== null
      ? runningText(thisMonth, running.data?.month === thisMonth ? running.data : undefined)
      : null;
  // Task Н2: the operations with no category of the month shown, as «Операции» list them under that filter. The row
  // counts them itself: the category's own `count` leaves out those outside the limit (a shortage of cash found by a
  // count), which are on that list and are sorted too. Asked for only while «Итоги» are on the screen.
  const unsorted: TransactionsFilter | null =
    focused && data?.categories.some((c) => c.category === UNCATEGORIZED && isShown(c))
      ? { group: "spend", category: UNCATEGORIZED, from: `${data.month}-01`, to: data.through }
      : null;
  const toSort = useAllTransactions(unsorted);
  // Read while rendering, not at the tap: React Query draws again only for the fields a render has read.
  const refreshing = toSort.isFetching;
  // Known by the time an operation is opened, so its chips do not wait for them.
  useFrequentCategories(unsorted !== null);
  const [sorting, setSorting] = useState<{ rows: TransactionDto[]; filter: TransactionsFilter; refreshing: boolean } | null>(null);
  const refetchToSort = toSort.refetch;
  const refetchRunning = running.refetch;
  const hasRunning = runningLine !== null;
  const hasUnsorted = unsorted !== null;

  // The capital's chart (СБ5). Every tab is mounted at launch: the year is asked for only once «Итоги» have been on
  // the screen, and from then on it is kept up like any query.
  const [visited, setVisited] = useState(focused);
  if (focused && !visited) setVisited(true);
  const capitalAsked = useMemo(() => (visited ? chartRequest(today) : null), [visited, today]);
  const capital = useCapital(capitalAsked);
  const refetchCapital = capital.refetch;
  const hasCapital = capitalAsked !== null;
  const client = useQueryClient();
  // The hook's own answer goes first: reading it here is also what draws the screen again when it changes.
  const capitalAnswers: CapitalAnswer[] = [
    { dto: capital.data, updatedAt: capital.dataUpdatedAt },
    ...client
      .getQueryCache()
      .findAll({ queryKey: CAPITAL_KEY })
      .map((q) => ({ dto: q.state.data as CapitalDto | null | undefined, updatedAt: q.state.dataUpdatedAt })),
  ];
  // Counted on every render: a few hundred rows at most.
  const capitalDays = visited ? knownDays(capitalAnswers, today) : [];
  const capitalLast = capitalDays[capitalDays.length - 1]?.date ?? null;
  const periods = chartPeriods(capitalDays);
  const [chosenPeriod, setPeriod] = useState<ChartPeriodKey>(DEFAULT_PERIOD);
  // A period chosen and no longer offered gives way to the one the screen opens on, which always is.
  const period = periods.some((p) => p.key === chosenPeriod) ? chosenPeriod : DEFAULT_PERIOD;
  const capitalSpan = useMemo(() => (capitalLast === null ? null : capitalRange(capitalLast, period)), [capitalLast, period]);

  const refetchAll = useCallback(
    () =>
      Promise.allSettled([
        refetchMonth(),
        refetchCategories(),
        ...(hasUnsorted ? [refetchToSort()] : []),
        ...(hasRunning ? [refetchRunning()] : []),
        ...(hasCapital ? [refetchCapital()] : []),
      ]),
    [refetchMonth, refetchCategories, refetchToSort, hasUnsorted, refetchRunning, hasRunning, refetchCapital, hasCapital],
  );
  const pull = usePullRefresh(refetchAll);
  const thisYear = today.slice(0, 4);
  const pick = (to: string) => setOpened({ ...pickMonth(to, today), day: opened.day });
  const go = (by: number) => pick(shiftMonth(month, by));

  // Today's observation (В7, Н1д): about this week or this month, so it is said over the current month only.
  const observation = useObservation();
  const markShown = useMarkObservationShown();
  const dismissObservation = useDismissObservation();
  const [subscriptionsOpen, setSubscriptionsOpen] = useState(false);
  const seen = data?.month === thisMonth ? (observation.data ?? null) : null;
  const noticed = seen ? observationText(seen, list, today) : null;
  const noticedRef = seen && noticed !== null ? observationRef(seen) : null;
  const openObservation = () => {
    if (!seen) return;
    // A spike shows where it came from; the subscriptions are still to come, so their list, not past operations.
    if (seen.kind === "subscriptions") setSubscriptionsOpen(true);
    else if (seen.category !== null) onOpenObservation?.(seen.category, seen.from, seen.to);
  };

  // Task ЯМ6: places marked «Не подписка» leave the list at once, before «Итоги» come again without them.
  const notSubscription = useNotSubscription();
  const [hidden, setHidden] = useState<ReadonlySet<string>>(new Set());
  const [notice, setNotice] = useState<Notice | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const show = (n: Notice) => {
    clearTimeout(timer.current);
    setNotice(n);
    AccessibilityInfo.announceForAccessibility(n.text);
    timer.current = setTimeout(() => setNotice(null), NOTICE_MS);
  };
  const hide = (key: string, on: boolean) =>
    setHidden((h) => {
      const next = new Set(h);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });
  const markNot: NotSubscription = (key) => {
    hide(key, true);
    show({ text: "Убрали из подписок", key });
    notSubscription.mutate(
      { key, mark: true },
      {
        onError: () => {
          hide(key, false);
          show({ text: "Не получилось убрать из подписок. Попробуйте ещё раз.", key: null });
        },
      },
    );
  };
  const giveBack = (key: string) => {
    clearTimeout(timer.current);
    setNotice(null);
    hide(key, false);
    // Not taken back: the place is still out of the list, so the line comes again with its «Вернуть».
    notSubscription.mutate({ key, mark: false }, { onError: () => show({ text: "Убрали из подписок", key }) });
  };

  return (
    <View style={[styles.root, { marginTop: insets.top }]}>
      <ScrollView
        testID="insights-scroll"
        style={styles.root}
        contentContainerStyle={[styles.content, { paddingBottom: LAYOUT.tabBar + insets.bottom }]}
        refreshControl={<RefreshControl {...pull} />}
      >
        {/* Task В5: the list of categories is changed from the corner, as in any iOS list; an older server keeps the built-in one. */}
        <View style={styles.top}>
          {canEdit && data !== null && (
            <Pressable accessibilityRole="button" accessibilityLabel="Править" onPress={() => setEditing(true)} style={styles.edit}>
              <Text style={styles.editText}>Править</Text>
            </Pressable>
          )}
        </View>
        <Text style={styles.title}>Итоги</Text>
        {/* Task СБ5: the capital's chart and its periods, on the screen itself; nothing when no day is known. */}
        {capitalSpan !== null && (
          <View testID="insights-capital" style={styles.capital}>
            <CapitalChart days={capitalDays} from={capitalSpan.from} to={capitalSpan.to} />
            <PeriodSwitch periods={periods} chosen={period} onChoose={setPeriod} />
          </View>
        )}
        {runningLine !== null && (
          <Pressable testID="insights-running-month" accessibilityRole="button" accessibilityLabel={runningLine} onPress={() => pick(thisMonth)} style={styles.running}>
            <Text style={styles.runningText}>{runningLine}</Text>
            <Icon name="chevron" color={color.list.chevron} size={14} />
          </Pressable>
        )}
        {data !== null && named && (
          <View style={styles.monthLine}>
            <Arrow label="Предыдущий месяц" text="‹" onPress={() => go(-1)} />
            <Text style={styles.subtitle}>{data ? subtitle(data.month, data.through, thisYear) : subtitle(asked ?? thisMonth, asked ? null : today, thisYear)}</Text>
            <Arrow label="Следующий месяц" text="›" disabled={!past} onPress={() => go(1)} />
          </View>
        )}
        {noticed !== null && noticedRef && (
          <>
            <Pressable testID="insights-observation" accessibilityRole="button" accessibilityLabel={noticed} onPress={openObservation} style={styles.observation}>
              <Text style={styles.observationText}>{noticed}</Text>
              <View testID="insights-observation-chevron">
                <Icon name="chevron" color={color.list.chevron} size={14} />
              </View>
            </Pressable>
            {focused && <MarkShown date={today} which={noticedRef} mark={markShown} />}
          </>
        )}
        {data === null ? (
          // An older server has no «Итоги» yet.
          <Text style={styles.quiet}>Итоги появятся после обновления сервера.</Text>
        ) : data ? (
          <Month
            data={data}
            past={past}
            list={list}
            tab={tab}
            onTab={setTab}
            onOpenCategory={onOpenCategory}
            onOpenWanted={onOpenWanted}
            onOpenOther={filters.includes("other") ? onOpenOther : undefined}
            onOpenPlace={filters.includes("place") ? onOpenPlace : undefined}
            // Task ЯМ6: only a server that says it remembers the choice; an older one has no swipe.
            onNotSubscription={data.canMarkNotSubscription === true ? markNot : undefined}
            hidden={hidden}
            triage={
              unsorted === null ? null : toSort.data ? (
                <TriageRow count={toSort.data.length} onPress={() => setSorting({ rows: toSort.data, filter: unsorted, refreshing })} />
              ) : loadFailed(toSort) ? (
                <RetryBlock text={UNSORTED_FAILED} busy={toSort.isFetching} onRetry={() => void toSort.refetch()} />
              ) : null
            }
          />
        ) : query.isError ? (
          <Glass style={styles.stack}>
            <ErrorText>Не получилось загрузить итоги. Проверьте связь и попробуйте ещё раз.</ErrorText>
            <PrimaryButton label="Повторить" onPress={() => void query.refetch()} />
          </Glass>
        ) : (
          <ActivityIndicator color={color.fg.muted} />
        )}
        {editing && <CategoriesSheet onClose={() => setEditing(false)} />}
      </ScrollView>
      {/* Held here, not by its row: the row goes away once everything is sorted, the sheet says so first. */}
      {sorting && <TriageSheet rows={sorting.rows} filter={sorting.filter} refreshing={sorting.refreshing} onClose={() => setSorting(null)} />}
      {/* The same list and the same «Не показывать такое» as the phrase of «Сегодня» opened before Н1д. */}
      {subscriptionsOpen && data?.subscriptions && (
        <SubscriptionsSheet
          subscriptions={data.subscriptions}
          onClose={() => setSubscriptionsOpen(false)}
          onDismiss={() => {
            setSubscriptionsOpen(false);
            // Task ЯВ11: a refusal or no connection keeps the line and says so, as a failed «Не подписка» does.
            dismissObservation.mutate(
              { kind: "subscriptions", category: null },
              { onError: () => show({ text: DISMISS_FAILED, key: null }) },
            );
          }}
        />
      )}
      {notice && (
        <Glass kind="floating" testID="insights-notice" style={[styles.notice, { bottom: LAYOUT.tabBar + insets.bottom + space.sm }]}>
          <Text style={styles.noticeText} accessibilityLiveRegion="polite">{notice.text}</Text>
          {notice.key !== null && (
            <Pressable accessibilityRole="button" accessibilityLabel="Вернуть" onPress={() => giveBack(notice.key!)} style={styles.noticeAction}>
              <Text style={styles.noticeActionText}>Вернуть</Text>
            </Pressable>
          )}
        </Glass>
      )}
    </View>
  );
}

/** Tells the server, once a day, that «Итоги» showed this observation: from then on it is today's. */
function MarkShown({ date, which, mark }: { date: string; which: ObservationRef; mark: (date: string, ref: ObservationRef) => void }) {
  // `mark` is new on each render and keeps its own once-a-day memory: the observation is what the effect follows.
  useEffect(() => mark(date, which), [date, which.kind, which.category]);
  return null;
}

/** The floating line after «Не подписка» (task ЯМ6): with the place's key it offers «Вернуть». */
type Notice = { text: string; key: string | null };

/** How long the floating line stays, as in the mockup. */
const NOTICE_MS = 5_000;

/** What the floating line says when «Не показывать такое» did not reach the server (task ЯВ11). */
const DISMISS_FAILED = "Не получилось скрыть. Попробуйте ещё раз.";

/** The operations with no category did not load (Н2): the words of «Операции». */
const UNSORTED_FAILED = "Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.";

/** The row of the payments that do not spend the limit, named by what is in its sum (the vocabulary, ЯВ26). */
const OTHER_PAYMENTS = "Платежи, налоги и платежи по долгам";

type MonthProps = {
  data: InsightsMonthDto;
  past: boolean;
  list: CategoryList;
  tab: Tab;
  onTab: (tab: Tab) => void;
  onOpenCategory?: (category: string, from: string, to: string) => void;
  onOpenWanted?: (from: string, to: string) => void;
  onOpenOther?: (from: string, to: string) => void;
  onOpenPlace?: OpenPlace;
  onNotSubscription?: NotSubscription;
  /** Places marked «Не подписка» that the month on screen may still have. */
  hidden: ReadonlySet<string>;
  /** Under «Без категории» (Н2): the way to sort its operations. */
  triage: ReactNode;
};

/**
 * Task В6, variant А: the part of «потрачено» that went «для себя». An older server does not send it; none is
 * nothing to say; more than all that was spent (refunds landing on «нужное») would read as nonsense, so no row.
 */
const wantedShown = (d: InsightsMonthDto): number | null =>
  d.wanted !== undefined && d.wanted > 0 && d.wanted <= d.spent ? d.wanted : null;

function Month({ data, past, list, tab, onTab, onOpenCategory, onOpenWanted, onOpenOther, onOpenPlace, onNotSubscription, hidden, triage }: MonthProps) {
  const rows = data.categories.filter(isShown);
  // One bar per row: its share of this month's largest category; nothing below zero.
  const largest = Math.max(0, ...rows.map((c) => c.spent));
  const from = `${data.month}-01`;
  const open = (c: Category) => onOpenCategory?.(c.category, from, data.through);
  const wanted = wantedShown(data);
  // Task В2а: payments the limit leaves out (rent, taxes, debts). An older server does not send it.
  const other = (data.otherPayments ?? 0) > 0 ? data.otherPayments! : null;
  // Tasks В3 and В4: an older server sends neither; a segment with nothing in it is not offered.
  const places = data.places && data.places.length > 0 ? data.places : null;
  // The total a month is the server's: the line over the list waits for it, rows marked «Не подписка» leave at once.
  const found = data.subscriptions ? { ...data.subscriptions, items: data.subscriptions.items.filter((i) => !hidden.has(i.key)) } : null;
  const subscriptions = found && found.items.some(isActive) ? found : null;
  const options: { key: Tab; label: string }[] = [
    { key: "categories", label: "Категории" },
    ...(places ? [{ key: "places" as const, label: "Места" }] : []),
    ...(subscriptions ? [{ key: "subscriptions" as const, label: "Подписки" }] : []),
  ];
  // A month without the chosen list shows the categories.
  const shown = options.some((o) => o.key === tab) ? tab : "categories";

  return (
    <>
      <View style={styles.hero}>
        <Text style={styles.amount}>{formatMoney(data.spent)}</Text>
        <Text style={styles.note}>{comparison(data)}</Text>
      </View>
      {options.length > 1 && <Segmented testID="insights-switch" options={options} value={shown} onChange={onTab} />}
      {shown === "places" && <PlacesCard places={places ?? undefined} from={from} to={data.through} onOpenPlace={onOpenPlace} />}
      {shown === "subscriptions" && subscriptions && (
        <View style={styles.stack}>
          <Text style={styles.summary}>{subscriptionsSummary(data.subscriptions!)}</Text>
          <SubscriptionsList subscriptions={subscriptions} onOpenPlace={onOpenPlace} onNotSubscription={onNotSubscription} />
        </View>
      )}
      {shown === "categories" && (
        <>
          {rows.length === 0 ? (
            <Text style={styles.quiet}>{past ? "Трат не было." : "Трат пока нет."}</Text>
          ) : (
            <InsetList>
              {rows.map((c, i) => (
                <Fragment key={c.category}>
                  <CategoryRow c={c} list={list} largest={largest} first={i === 0} onPress={() => open(c)} />
                  {c.category === UNCATEGORIZED && triage !== null && <View style={styles.triage}>{triage}</View>}
                </Fragment>
              ))}
            </InsetList>
          )}
          {(wanted !== null || other !== null) && (
            <InsetList>
              {wanted !== null && (
                <ListRow
                  testID="wanted-row"
                  icon="card"
                  title={wantLabel(true)}
                  // Only the server's own figure: «нужное» is not sent, and spent − wanted would not be it exactly.
                  amount={formatMoney(wanted)}
                  accessibilityLabel={`${wantLabel(true)}: ${formatMoney(wanted)}`}
                  first
                  onPress={() => onOpenWanted?.(from, data.through)}
                />
              )}
              {/* A button only when the server takes the filter for these payments (Я8); an older one refuses it. */}
              {other !== null && (
                <ListRow
                  testID="other-payments-row"
                  icon="calendar"
                  title={OTHER_PAYMENTS}
                  // The vocabulary's words do not fit one line next to the amount: the title wraps (ЯВ26).
                  titleLines={2}
                  amount={formatMoney(other)}
                  accessibilityLabel={`${OTHER_PAYMENTS}: ${formatMoney(other)}`}
                  first={wanted === null}
                  onPress={onOpenOther ? () => onOpenOther(from, data.through) : undefined}
                />
              )}
            </InsetList>
          )}
        </>
      )}
    </>
  );
}

function CategoryRow({ c, list, largest, first, onPress }: { c: Category; list: CategoryList; largest: number; first: boolean; onPress: () => void }) {
  const label = categoryName(c.category, list);
  const amount = formatMoney(c.spent);
  return (
    <ListRow
      testID="insights-row"
      iconTestID={`insights-icon-${c.category}`}
      icon={categoryIconOf(c.category, list)}
      title={label}
      // The bar's room is kept when there is no bar, so the rows stay one height.
      below={
        <View style={styles.barSlot}>
          {c.spent > 0 && largest > 0 && <View testID={`bar-now-${c.category}`} style={[styles.bar, { width: `${(c.spent / largest) * 100}%` }]} />}
        </View>
      }
      amount={amount}
      accessibilityLabel={`${label}: ${amount}`}
      first={first}
      onPress={onPress}
    />
  );
}

function Arrow({ label, text, disabled = false, onPress }: { label: string; text: string; disabled?: boolean; onPress: () => void }) {
  return (
    <Pressable accessibilityRole="button" accessibilityLabel={label} accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={styles.arrow}>
      <Text style={[styles.arrowText, disabled && styles.off]}>{text}</Text>
    </Pressable>
  );
}

const BAR = 4;
/** The icon of a `ListRow` (22) and the gap after it. */
const ICON_COLUMN = 22 + space.md;

const styles = StyleSheet.create({
  root: { flex: 1 },
  content: { paddingHorizontal: space.lg, paddingTop: space.xs, gap: space.md },
  top: { minHeight: touchMin, flexDirection: "row", justifyContent: "flex-end" },
  edit: { minHeight: touchMin, minWidth: touchMin, justifyContent: "center", alignItems: "flex-end", paddingHorizontal: space.xs },
  editText: { ...type.body, color: color.fg.default },
  title: { ...type.display, color: color.fg.strong, paddingHorizontal: space.xs },
  // In line with the title and the month's sum; the month's own line under it keeps its place below the switch.
  capital: { paddingHorizontal: space.xs, marginBottom: space.md },
  // The look of the observation's line, quieter: the month under it is the one shown.
  running: { minHeight: touchMin, marginTop: -space.md, flexDirection: "row", alignItems: "center", gap: space.xs, paddingHorizontal: space.xs },
  runningText: { ...type.body, color: color.fg.muted, flexShrink: 1, fontVariant: ["tabular-nums"] },
  // The arrows hug the month's name, as in «Экранное время».
  monthLine: { flexDirection: "row", alignItems: "center", marginTop: -space.md },
  // A full touch target; negative margins pull the glyph close to the month's name (and the first one to the edge).
  arrow: { minWidth: touchMin, minHeight: touchMin, marginHorizontal: -space.sm, alignItems: "center", justifyContent: "center" },
  arrowText: { ...type.body, color: color.fg.muted },
  off: { opacity: 0.3 },
  subtitle: { ...type.body, color: color.fg.muted },
  // The look of the line under the sum of «Сегодня» (`DayPhraseRow`), from the left as everything here: plain text
  // and a quiet chevron right after it, no surface of its own. A long phrase wraps and the chevron stays at its end.
  observation: { minHeight: touchMin, flexDirection: "row", alignItems: "center", justifyContent: "flex-start", gap: space.xs, paddingHorizontal: space.xs },
  observationText: { ...type.body, color: color.fg.default, flexShrink: 1 },
  hero: { paddingHorizontal: space.xs },
  amount: { ...type.amount, color: color.fg.strong, fontVariant: ["tabular-nums"] },
  note: { ...type.label, fontWeight: "400", color: color.fg.muted, fontVariant: ["tabular-nums"] },
  summary: { ...type.label, color: color.fg.muted, fontVariant: ["tabular-nums"], paddingHorizontal: space.xs },
  quiet: { ...type.body, color: color.fg.muted, paddingHorizontal: space.xs },
  stack: { gap: space.md },
  barSlot: { height: BAR },
  // In line with the names of the rows: their icon and the gap after it.
  triage: { marginLeft: ICON_COLUMN, paddingRight: space.md },
  notice: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    minHeight: touchMin + space.sm,
    borderRadius: radius.card,
    paddingLeft: space.lg,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    overflow: "hidden",
  },
  noticeText: { ...type.body, color: color.fg.default, flexShrink: 1, paddingVertical: space.md },
  noticeAction: { minHeight: touchMin, justifyContent: "center", paddingHorizontal: space.lg },
  noticeActionText: { ...type.label, color: color.fg.strong },
  bar: { height: BAR, borderRadius: radius.full, backgroundColor: color.accent.signal },
});
