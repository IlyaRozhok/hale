import { useCallback, useEffect, useRef, useState } from "react";
import { AccessibilityInfo, ActivityIndicator, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import type { RouteProp } from "@react-navigation/native";
import { tokens } from "@hale/tokens";
import type { AccountFilterKind, TransactionDto } from "@hale/contracts";
import type { TransactionsFilter } from "../api/client";
import { useAllTransactions, useCategoryList, useDismissObservation, useFrequentCategories, useObservation, useTransactionFilters, useTransactions } from "../api/queries";
import { usePullRefresh } from "../usePullRefresh";
import { dayHeader, formatSignedMoney, kyivDate, operationsText, periodLabel } from "../format";
import { accountChoices, accountLabel, categoryLabel, categoryName, wantLabel } from "../labels";
import { observationText } from "../observation";
import { FiltersSheet, type Filters, type Period } from "../components/FiltersSheet";
import { ErrorText } from "../components/ErrorText";
import { loadFailed, RetryBlock } from "../components/LoadRetry";
import { Field } from "../components/Field";
import { Glass } from "../components/Glass";
import { Icon } from "../components/Icon";
import { LAYOUT } from "../components/layout";
import { RecipientLabelSheet } from "../components/RecipientLabelSheet";
import { Segmented } from "../components/Segmented";
import { CashOperationSheet } from "../components/CashOperationSheet";
import { TxEditSheet } from "../components/TxEditSheet";
import { TxRow } from "../components/TxRow";
import { TriageRow, TriageSheet } from "../components/TriageSheet";
import { isUncategorized, UNCATEGORIZED } from "../triage";

const { color, radius, space, touchMin, type } = tokens;

type Tab = "spend" | "income" | "all";

// Questions live in the bell on Today, one card per person; the list is only for looking.
const TABS: { tab: Tab; label: string; empty: string }[] = [
  { tab: "spend", label: "Траты", empty: "Трат пока нет." },
  { tab: "income", label: "Доходы", empty: "Доходов пока нет." },
  { tab: "all", label: "Все", empty: "Операций пока нет." },
];

const TAB_OPTIONS = TABS.map((t) => ({ key: t.tab, label: t.label }));

const SEARCH_DELAY_MS = 300;
/** How long the floating line stays, as in «Итоги». */
const NOTICE_MS = 5_000;
/** What the floating line says when «Не показывать такое» did not reach the server (task ЯВ11). */
const DISMISS_FAILED = "Не получилось скрыть. Попробуйте ещё раз.";
/** The list did not load, at first or a page further down (task ЯВ12): the same words both times. */
const LOAD_FAILED = "Не получилось загрузить операции. Проверьте связь и попробуйте ещё раз.";

/** A row an answer can be about: already answered, or still a plain transfer out. */
const isTransferToSomeone = (t: TransactionDto) => t.amount < 0 && (t.recipientLabel !== null || t.type === "person_transfer");

/**
 * What a move to the operations may carry: `day` asks for that one day's spending (the limit calendar);
 * `category` with `from`..`to` for that category's spending over those days («Итоги», task В2); with `observation`
 * they came from the observation's line in «Итоги» (tasks В7, Н1д), which is said again above the list; `want` with
 * `from`..`to` for the purchases of «желаемое» over those days (the row «Желаемое» of «Итоги», task В6); `other` with
 * `from`..`to` for the payments outside the limit over those days (the row «Платежи, налоги и платежи по долгам» of
 * «Итоги», task Я8); `place` (with its name, `placeName`) for the operations of one place: with `from`..`to` over those
 * days (a row of «Места», task ЯВ23а), without them for all time (a subscription, task Я8); `all` for every
 * operation, with nothing left of last time (a question the app cannot ask names neither a row nor a day, task ЯВ6).
 * `at` differs on every arrival, so the same one twice in a row is applied twice.
 */
export type ActivityParams =
  | {
      day?: string;
      category?: string;
      want?: boolean;
      other?: boolean;
      place?: string;
      placeName?: string;
      from?: string;
      to?: string;
      at?: number;
      observation?: boolean;
      all?: boolean;
    }
  | undefined;

/** One place (Я8): its counterparty key, and its name as «Итоги» showed it, for the summary. */
type Place = { key: string; name: string };

type Props = {
  /** Test seam for the current moment. */
  now?: () => Date;
  /** From the navigator; tests pass only `params`. */
  route?: Pick<RouteProp<{ Activity: ActivityParams }, "Activity">, "params">;
};

/** The operations list by day, newest first, pages by cursor. Transfers between own accounts only show under "Все". */
export function Activity({ now = () => new Date(), route }: Props) {
  const insets = useSafeAreaInsets();
  const [tab, setTab] = useState<Tab>("spend");
  const [searching, setSearching] = useState(false);
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [open, setOpen] = useState<TransactionDto | null>(null);
  const [category, setCategory] = useState<string | null>(null);
  const [period, setPeriod] = useState<Period | null>(null);
  // Only the purchases «Итоги» count as «желаемое» (В6): set by arriving from there, taken off by «Сбросить».
  const [want, setWant] = useState(false);
  // The payments outside the limit, or one place (Я8): the same way, set by arriving from «Итоги», off with «Сбросить».
  // Asked for only once the server has named them: an older one refuses them.
  const [other, setOther] = useState(false);
  const [place, setPlace] = useState<Place | null>(null);
  // One account (Д1), on every tab: offered only once the server has named the person's accounts.
  const [account, setAccount] = useState<AccountFilterKind | null>(null);
  // The last list of them the server named, kept while a page with new filters loads.
  const [accountKinds, setAccountKinds] = useState<AccountFilterKind[] | undefined>(undefined);
  const [filtering, setFiltering] = useState(false);
  // Arrived from the observation's line in «Итоги» (В7, Н1д): the card above the list stays until the filters change.
  const [fromObservation, setFromObservation] = useState(false);
  // Once asked for here, today's observation keeps being watched, so a dismissal is followed by the new answer.
  const [watchObservation, setWatchObservation] = useState(false);
  // Task ЯВ11: a short floating line when «Не показывать такое» did not reach the server, as «Итоги» say a failed
  // «Не подписка».
  const [failNotice, setFailNotice] = useState<string | null>(null);
  const noticeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(noticeTimer.current), []);
  const sayFailed = (text: string) => {
    clearTimeout(noticeTimer.current);
    setFailNotice(text);
    AccessibilityInfo.announceForAccessibility(text);
    noticeTimer.current = setTimeout(() => setFailNotice(null), NOTICE_MS);
  };
  // A row waiting for an answer opens the label sheet; "Изменить тип" there switches to the full editor,
  // and the editor of an answered transfer leads back to the label sheet, to change the answer.
  // Chosen once, by the row as it was tapped: `open` then follows what is saved, and that never switches the sheet.
  const [sheet, setSheet] = useState<"edit" | "answer" | null>(null);
  const openRow = (tx: TransactionDto) => {
    setOpen(tx);
    setSheet(tx.needsLabel ? "answer" : "edit");
  };
  const close = () => {
    setOpen(null);
    setSheet(null);
  };
  // Sorting the operations with no category (Н2): the rows and the filter it was opened with.
  const [sorting, setSorting] = useState<{ rows: TransactionDto[]; filter: TransactionsFilter; refreshing: boolean } | null>(null);
  const showAnswer = open !== null && !open.manual && sheet === "answer";

  useEffect(() => {
    const id = setTimeout(() => setSearch(text.trim()), SEARCH_DELAY_MS);
    return () => clearTimeout(id);
  }, [text]);

  // Arriving from a day of the limit calendar, or from a category of «Итоги»: that spending, and nothing
  // chosen before it. Done while rendering, so the list is never asked for with the old filters first.
  const params = route?.params;
  const nothingElse = { category: null, want: false, other: false, place: null };
  const target: (Omit<Filters, "account"> & { want: boolean; other: boolean; place: Place | null }) | null = params?.day
    ? { ...nothingElse, period: { from: params.day, to: params.day } }
    : params?.category && params.from && params.to
      ? { ...nothingElse, category: params.category, period: { from: params.from, to: params.to } }
      : params?.want === true && params.from && params.to
        ? { ...nothingElse, want: true, period: { from: params.from, to: params.to } }
        : params?.other === true && params.from && params.to
          ? { ...nothingElse, other: true, period: { from: params.from, to: params.to } }
          : params?.place
            ? { ...nothingElse, place: { key: params.place, name: params.placeName ?? "" }, period: params.from && params.to ? { from: params.from, to: params.to } : null }
            : null;
  // Arriving from a question the app cannot ask (ЯВ6): the row may be of any kind, so «Все» and nothing chosen.
  const everything = target === null && params?.all === true;
  const arrival = target
    ? `${target.category ?? ""}:${target.want ? "want" : ""}:${target.other ? "other" : ""}:${target.place?.key ?? ""}:${target.period?.from}..${target.period?.to}@${params?.at ?? 0}`
    : everything
      ? `all@${params?.at ?? 0}`
      : null;
  const [applied, setApplied] = useState<string | null>(null);
  if (arrival !== null && arrival !== applied) {
    const chosen = target ?? { ...nothingElse, period: null };
    setApplied(arrival);
    setTab(target ? "spend" : "all");
    setCategory(chosen.category);
    setWant(chosen.want);
    setOther(chosen.other);
    setPlace(chosen.place);
    setAccount(null);
    setPeriod(chosen.period);
    setSearching(false);
    setText("");
    setSearch("");
    setFiltering(false);
    setOpen(null);
    setSheet(null);
    setSorting(null);
    setFromObservation(target !== null && params?.observation === true && target.category !== null);
    if (target !== null && params?.observation === true) setWatchObservation(true);
  }

  const applyFilters = (f: Filters) => {
    setPeriod(f.period);
    setCategory(f.category);
    setAccount(f.account);
    // The window has no «желаемое», payments outside the limit or place of its own: «Сбросить» (nothing left chosen)
    // takes them off with the rest.
    if (f.period === null && f.category === null && f.account === null) {
      setWant(false);
      setOther(false);
      setPlace(null);
    }
    setFromObservation(false);
  };

  const toggleSearch = () => {
    if (searching) {
      setText("");
      setSearch("");
    }
    setSearching(!searching);
  };

  // Income has no spending categories. Under "Все" a chosen one keeps narrowing the list, in sight
  // on the button and in the summary, until it is taken off in the window.
  const withCategories = tab !== "income";
  const chosenCategory = withCategories ? category : null;
  // «Желаемое» is purchases only: like a category, it does not narrow income and waits there untouched.
  const chosenWant = withCategories && want;
  // Я8: only once a first page has named them. Payments outside the limit are spending, so, like «желаемое», they wait
  // untouched under «Доходы»; a place narrows every tab, as an account does.
  const serverFilters = useTransactionFilters();
  const chosenOther = withCategories && other && serverFilters.includes("other");
  const chosenPlace = place !== null && serverFilters.includes("place") ? place : null;
  const filter = {
    group: tab,
    ...(account ? { account } : {}),
    ...(chosenPlace ? { place: chosenPlace.key } : {}),
    ...(chosenCategory ? { category: chosenCategory } : {}),
    ...(chosenWant ? { want: true as const } : {}),
    ...(chosenOther ? { other: true as const } : {}),
    ...(period ? { from: period.from, to: period.to } : {}),
    ...(search ? { q: search } : {}),
  };
  const list = useTransactions(filter);
  // A pull belongs to the list it was made on (Я1): another filter ends it, and the list gets a refresh control of
  // its own, so one iOS left spinning (it ends badly while the tab is out of sight) goes with the old list.
  const listKey = JSON.stringify(filter);
  const refetchList = list.refetch;
  // Task Н2: under «Траты» with «Без категории» chosen, every row of this very list can be sorted one by one, whatever
  // else narrows it. A list with more pages is read whole first: the count and the queue are of all its rows, those
  // outside the limit too, which the summary's own count leaves out.
  const unsorted: TransactionsFilter | null = tab === "spend" && chosenCategory === UNCATEGORIZED ? filter : null;
  const hasMore = list.data !== undefined && list.hasNextPage;
  const whole = useAllTransactions(unsorted, hasMore);
  const refetchWhole = whole.refetch;
  const countsWhole = unsorted !== null && hasMore;
  const refetchAll = useCallback(() => Promise.allSettled([refetchList(), ...(countsWhole ? [refetchWhole()] : [])]), [refetchList, refetchWhole, countsWhole]);
  const pull = usePullRefresh(refetchAll, listKey);
  const categories = useCategoryList();
  const observation = useObservation(watchObservation);
  const dismissObservation = useDismissObservation();
  // An own category chosen and deleted since (В5): its operations are in «Без категории» now, so the filter is taken
  // off rather than left showing an empty list under the category's key. Keys this app names itself stay: the
  // type-level ones «Итоги» files rows under (transfer, cash, tax, …) are never in the server's list.
  useEffect(() => {
    const ownGone = category !== null && categoryLabel(category) === category && categories && !categories.some((c) => c.key === category);
    if (ownGone) setCategory(null);
  }, [categories, category]);
  const pages = list.data?.pages ?? [];
  const namedKinds = pages[0]?.accountKinds;
  useEffect(() => {
    if (namedKinds) setAccountKinds(namedKinds);
  }, [namedKinds]);
  const items = pages.flatMap((p) => p.items);
  // Read while rendering, not at the tap: React Query draws again only for the fields a render has read.
  const refreshing = hasMore ? whole.isFetching : list.isFetching;
  const toSort = unsorted === null || !list.data ? undefined : hasMore ? whole.data : items;
  // Known by the time an operation with no category is opened, so its chips do not wait for them.
  useFrequentCategories(items.some((t) => isUncategorized(t.category)));
  const totals = Object.assign({}, ...pages.map((p) => p.dayTotals)) as Record<string, number | undefined>;
  const today = kyivDate(now());
  const sections = items.reduce<{ date: string; data: TransactionDto[] }[]>((acc, tx) => {
    const lastSection = acc[acc.length - 1];
    if (lastSection?.date === tx.localDate) lastSection.data.push(tx);
    else acc.push({ date: tx.localDate, data: [tx] });
    return acc;
  }, []);
  const filtered = account !== null || chosenPlace !== null || chosenCategory !== null || chosenWant || chosenOther || period !== null;
  const activeFilters = [account !== null, chosenPlace !== null, chosenCategory !== null, chosenWant, chosenOther, period !== null].filter(Boolean).length;
  const emptyText = search || filtered ? "Ничего не нашлось." : TABS.find((t) => t.tab === tab)!.empty;
  const summary = pages[0]?.summary ?? null;
  // Said only while the list is still the observation's: its category over its days.
  const seen = observation.data;
  const noticed =
    fromObservation && seen?.kind === "spike" && seen.category === chosenCategory && period?.from === seen.from && period?.to === seen.to
      ? observationText(seen, categories, today)
      : null;
  const noticedCategory = noticed !== null ? (seen?.category ?? null) : null;
  const summaryTitle = [
    account ? accountLabel(account) : null,
    chosenPlace ? chosenPlace.name : null,
    chosenCategory ? categoryName(chosenCategory, categories) : null,
    chosenWant ? wantLabel(true) : null,
    chosenOther ? "Платежи, налоги и платежи по долгам" : null,
    period ? periodLabel(period.from, period.to) : null,
  ]
    .filter(Boolean)
    .join(" · ");
  const summaryText = filtered && summary ? `${summaryTitle}: ${formatSignedMoney(summary.total)} · ${operationsText(summary.count)}` : null;
  // The list is one day (a one-day filter) and its heading would say the summary's sum again: the summary keeps it (Я3).
  const oneDayTotal = summaryText !== null && sections.length === 1 ? sections[0]!.date : null;
  const repeatsSummary = (date: string, total: number) => date === oneDayTotal && total === summary?.total;

  return (
    <View style={[styles.root, { paddingTop: insets.top + space.lg }]}>
      <View style={styles.head}>
        <Text style={styles.title}>Операции</Text>
        <View style={styles.headButtons}>
          <Pressable accessibilityRole="button" accessibilityLabel="Поиск" accessibilityState={{ expanded: searching }} onPress={toggleSearch} style={styles.searchButton}>
            <Icon name={searching ? "close" : "search"} color={color.fg.muted} size={20} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={activeFilters > 0 ? `Фильтры: ${activeFilters}` : "Фильтры"}
            onPress={() => setFiltering(true)}
            style={styles.searchButton}
          >
            <Icon name="filter" color={activeFilters > 0 ? color.fg.default : color.fg.muted} size={20} />
            {activeFilters > 0 && (
              <View testID="filters-badge" style={styles.badge}>
                {/* As on the bell of «Сегодня» (Н6): the number fills its badge and keeps its size; VoiceOver reads it in
                    the button's name. */}
                <Text style={styles.badgeText} allowFontScaling={false}>
                  {activeFilters}
                </Text>
              </View>
            )}
          </Pressable>
        </View>
      </View>
      {searching && <Field label="Поиск по операциям" value={text} onChangeText={setText} maxLength={100} autoFocus returnKeyType="search" />}
      <Segmented testID="kind-switch" options={TAB_OPTIONS} value={tab} onChange={setTab} />
      {summaryText !== null && (
        <View style={styles.summaryRow}>
          {/* The summary says what is chosen, so pressing it leads to where it is changed (Я3). Its slop stops short
              of the «×» on the right, so the two presses never overlap. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={summaryText}
            accessibilityHint="Открывает фильтры"
            onPress={() => setFiltering(true)}
            hitSlop={{ top: space.md, bottom: space.md, left: space.md, right: 0 }}
            style={styles.summaryPress}
          >
            <Text style={styles.summary}>{summaryText}</Text>
          </Pressable>
          {/* Everything off in one tap (ЯМ2), as «Сбросить» in the window. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Сбросить фильтры"
            onPress={() => applyFilters({ period: null, category: null, account: null })}
            style={styles.clear}
          >
            <View style={styles.clearDot}>
              <Icon name="close" color={color.fg.muted} size={12} />
            </View>
          </Pressable>
        </View>
      )}
      {list.isError && items.length === 0 ? (
        <Glass style={styles.stack}>
          <ErrorText>{LOAD_FAILED}</ErrorText>
          <Pressable accessibilityRole="button" onPress={() => void list.refetch()} style={styles.button}>
            <Text style={styles.buttonText}>Повторить</Text>
          </Pressable>
        </Glass>
      ) : (
        <SectionList
          testID="activity-list"
          // Edge to edge, so the scroll bar runs along the screen's edge, not over the amounts.
          style={styles.list}
          sections={sections}
          keyExtractor={(t) => String(t.id)}
          stickySectionHeadersEnabled={false}
          keyboardShouldPersistTaps="handled"
          renderSectionHeader={({ section }) => {
            const total = totals[section.date];
            return (
              <View style={styles.day}>
                <Text style={styles.dayText}>{dayHeader(section.date, today)}</Text>
                {total !== undefined && !repeatsSummary(section.date, total) ? <Text style={styles.dayText}>{formatSignedMoney(total)}</Text> : null}
              </View>
            );
          }}
          renderItem={({ item, index, section }) => (
            <TxRow
              tx={item}
              onPress={() => openRow(item)}
              first={index === 0}
              last={index === section.data.length - 1}
              // Under «Траты» the day total is what the limit counted (the server's figure, see dayTotals in
              // the contract); the rows it left out say so, so the list still adds up to its heading.
              markOutsideLimit={tab === "spend"}
              categories={categories}
            />
          )}
          contentContainerStyle={{ paddingHorizontal: space.xl, paddingBottom: LAYOUT.tabBar + insets.bottom }}
          onEndReachedThreshold={0.5}
          onEndReached={() => {
            if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage();
          }}
          refreshControl={<RefreshControl key={listKey} {...pull} />}
          ListHeaderComponent={
            <>
              {noticed && noticedCategory ? (
                <View style={styles.notice}>
                  <Text style={styles.noticeText}>{noticed}</Text>
                  <Text style={styles.noticeCaption}>Обычно — середина трёх прошлых месяцев за те же дни</Text>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => {
                      setFromObservation(false);
                      // A refusal or no connection: the card comes back, so it can be pressed again, and the line says so.
                      dismissObservation.mutate(
                        { kind: "spike", category: noticedCategory },
                        {
                          onError: () => {
                            setFromObservation(true);
                            sayFailed(DISMISS_FAILED);
                          },
                        },
                      );
                    }}
                    style={styles.noticeButton}
                  >
                    <Text style={styles.noticeButtonText}>Не показывать такое</Text>
                  </Pressable>
                </View>
              ) : null}
              {unsorted !== null &&
                (toSort ? (
                  <TriageRow count={toSort.length} onPress={() => setSorting({ rows: toSort, filter: unsorted, refreshing })} />
                ) : loadFailed(whole) ? (
                  <RetryBlock text={LOAD_FAILED} busy={whole.isFetching} onRetry={() => void whole.refetch()} />
                ) : null)}
            </>
          }
          ListEmptyComponent={list.isPending ? <ActivityIndicator color={color.fg.muted} /> : <Text style={styles.muted}>{emptyText}</Text>}
          ListFooterComponent={
            // The next page did not come: the list says so at its end instead of just stopping there (ЯВ12). While it
            // is asked for again the line stays and the button waits, so the words do not vanish and come back.
            list.isFetchNextPageError ? (
              <View style={styles.footer}>
                <RetryBlock
                  text={LOAD_FAILED}
                  busy={list.isFetchingNextPage}
                  onRetry={() => {
                    if (!list.isFetchingNextPage) void list.fetchNextPage();
                  }}
                />
              </View>
            ) : list.isFetchingNextPage ? (
              <ActivityIndicator color={color.fg.muted} style={styles.footer} />
            ) : undefined
          }
        />
      )}
      {failNotice !== null && (
        <Glass kind="floating" testID="activity-notice" style={[styles.failNotice, { bottom: LAYOUT.tabBar + insets.bottom + space.sm }]}>
          <Text style={styles.failNoticeText} accessibilityLiveRegion="polite">
            {failNotice}
          </Text>
        </Glass>
      )}
      {open && showAnswer && (
        <RecipientLabelSheet
          counterKey={open.counterKey}
          name={open.counterName ?? open.description}
          // The one transfer the question was opened from: «Обмен» answers for it alone (task О1).
          tx={open}
          onClose={close}
          onEditType={() => setSheet("edit")}
        />
      )}
      {sorting && <TriageSheet rows={sorting.rows} filter={sorting.filter} refreshing={sorting.refreshing} onClose={() => setSorting(null)} />}
      {open?.manual && <CashOperationSheet tx={open} onClose={close} />}
      {filtering && (
        <FiltersSheet
          today={kyivDate(now())}
          // The remembered category, also under "Доходы": the window does not show it there, and hands it back untouched.
          value={{ period, category, account }}
          withCategories={withCategories}
          accounts={accountChoices(accountKinds)}
          onApply={applyFilters}
          onClose={() => setFiltering(false)}
        />
      )}
      {open && !open.manual && !showAnswer && (
        <TxEditSheet
          tx={open}
          onClose={close}
          onSaved={(row) => setOpen((shown) => (shown?.id === row.id ? row : shown))}
          onAnswer={isTransferToSomeone(open) ? () => setSheet("answer") : undefined}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  summary: { ...type.caption, color: color.fg.muted, fontVariant: ["tabular-nums"] },
  summaryRow: { flexDirection: "row", alignItems: "center", gap: space.sm },
  summaryPress: { flex: 1 },
  // A 44 pt press around a small round mark; the negative margins keep the row as tall as the summary's text.
  clear: {
    minWidth: touchMin,
    minHeight: touchMin,
    marginVertical: -space.sm,
    marginRight: -space.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  clearDot: {
    width: space.xl,
    height: space.xl,
    borderRadius: radius.full,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color.surface.overlay,
  },  // A solid card, not glass: the observation is text to read, not a floating control.
  notice: {
    marginTop: space.md,
    paddingHorizontal: space.lg,
    paddingTop: space.lg,
    gap: space.xs,
    borderRadius: radius.xl,
    backgroundColor: color.card.fill,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: color.card.edge,
  },
  noticeText: { ...type.body, color: color.fg.default },
  noticeCaption: { ...type.caption, color: color.fg.muted },
  noticeButton: { minHeight: touchMin, justifyContent: "center", alignSelf: "flex-start" },
  noticeButtonText: { ...type.label, color: color.fg.muted },
  // The floating line of «Итоги» (ЯМ6), here without an action.
  failNotice: {
    position: "absolute",
    left: space.lg,
    right: space.lg,
    minHeight: touchMin + space.sm,
    borderRadius: radius.card,
    paddingHorizontal: space.lg,
    flexDirection: "row",
    alignItems: "center",
    overflow: "hidden",
  },
  failNoticeText: { ...type.body, color: color.fg.default, flexShrink: 1, paddingVertical: space.md },
  headButtons: { flexDirection: "row", gap: space.xs },
  badge: {
    position: "absolute",
    top: space.xs,
    right: space.xs,
    minWidth: space.lg,
    height: space.lg,
    borderRadius: radius.full,
    backgroundColor: color.accent.signal,
    alignItems: "center",
    justifyContent: "center",
  },
  badgeText: { ...type.caption, fontWeight: "500", color: color.accent.fgOnSignal },
  root: { flex: 1, paddingHorizontal: space.xl, gap: space.md },
  list: { marginHorizontal: -space.xl },
  title: { ...type.title, color: color.fg.default },
  head: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  searchButton: { minWidth: touchMin, minHeight: touchMin, alignItems: "center", justifyContent: "center" },
  day: { flexDirection: "row", justifyContent: "space-between", gap: space.md, paddingTop: space.lg, paddingBottom: space.sm },
  dayText: { ...type.caption, color: color.fg.subtle, fontVariant: ["tabular-nums"] },
  stack: { gap: space.md },
  muted: { ...type.body, color: color.fg.muted },
  footer: { paddingVertical: space.lg },
  button: {
    minHeight: touchMin,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.full,
    backgroundColor: color.accent.default,
  },
  buttonText: { ...type.label, color: color.accent.fgOnAccent },
});
