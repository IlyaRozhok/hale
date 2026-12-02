import { ActivityIndicator, Pressable, StyleSheet, Text, View } from "react-native";
import type { UseQueryResult } from "@tanstack/react-query";
import { tokens } from "@hale/tokens";
import { ErrorText } from "./ErrorText";
import { PrimaryButton } from "./PrimaryButton";

const { color, space, touchMin, type } = tokens;

type Load = Pick<UseQueryResult<unknown>, "isError" | "isPending" | "isFetching" | "isFetchedAfterMount" | "refetch">;

/**
 * The load failed, or it failed and is being asked for again. A query without data forgets its error the moment it
 * refetches; it still counts as failed here, so the words do not vanish and come back. `isFetchedAfterMount` keeps
 * that to this window: one opened again after an error starts clean.
 */
export const loadFailed = (q: Load): boolean => q.isError || (q.isPending && q.isFetchedAfterMount);

type BlockProps = {
  /** What did not load, in whole words. */
  text: string;
  onRetry: () => void;
  /** The request is on its way: the block stays in place, the button waits. */
  busy?: boolean;
  /** Filled, where asking again is the main thing to do; otherwise a quiet line, next to a sheet's own main button. */
  main?: boolean;
};

/** «Не получилось загрузить …» and «Повторить»: the one look of a failed load. */
export function RetryBlock({ text, onRetry, busy = false, main = false }: BlockProps) {
  return (
    <View style={main && styles.main}>
      <ErrorText>{text}</ErrorText>
      {main ? (
        <PrimaryButton label="Повторить" disabled={busy} onPress={onRetry} />
      ) : (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Повторить"
          accessibilityState={{ disabled: busy, busy }}
          disabled={busy}
          onPress={onRetry}
          style={styles.quiet}
        >
          <Text style={[styles.text, busy && styles.waiting]}>Повторить</Text>
          {busy && <ActivityIndicator size="small" color={color.fg.muted} />}
        </Pressable>
      )}
    </View>
  );
}

/** `RetryBlock` for the queries a window reads: there while one of them has failed, asking again only for those. */
export function LoadRetry({ text, of, main }: { text: string; of: Load[]; main?: boolean }) {
  const failed = of.filter(loadFailed);
  if (failed.length === 0) return null;
  const retry = () => failed.forEach((q) => void q.refetch({ cancelRefetch: false }));
  return <RetryBlock text={text} main={main} busy={failed.some((q) => q.isFetching)} onRetry={retry} />;
}

const styles = StyleSheet.create({
  main: { gap: space.md },
  quiet: { minHeight: touchMin, flexDirection: "row", alignItems: "center", alignSelf: "flex-start", gap: space.sm },
  text: { ...type.label, color: color.fg.default },
  waiting: { opacity: 0.6 },
});
