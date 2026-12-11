import { type ReactNode, useCallback, useEffect, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Easing,
  KeyboardAvoidingView,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  type GestureResponderEvent,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { tokens } from "@hale/tokens";
import { CloseButton } from "./CloseButton";
import { Glass } from "./Glass";
import { shouldCloseSheet, shouldDragSheet } from "./sheetGesture";

const { color, radius, space, touchMin, type } = tokens;

const OPEN_MS = 280;
const CLOSE_MS = 200;

type Props = {
  title: string;
  subtitle?: string;
  onClose: () => void;
  /**
   * The panel has slid in. A field that wants the keyboard at once focuses here, not with autoFocus: a keyboard that
   * rises while the panel still slides re-lays the sheet out, and on the phone the panel stays off the screen, under
   * its own scrim, until the next tap.
   */
  onOpened?: () => void;
  children: ReactNode;
  /**
   * Pinned under the scrolling body, always in sight (task ЯМ2): the sheet's own buttons, so a long list above them
   * does not push them off the screen. Without it the sheet is as it always was.
   */
  footer?: ReactNode;
  /**
   * A step back inside the window that opened this sheet (task ЯВ14): from a form of «+» to its menu, from
   * «Оплачено» to the list of payments. Shown as the quiet word «Назад» at the top left, the twin of «Закрыть»;
   * a sheet opened anywhere else is not given one and shows none.
   */
  onBack?: () => void;
  /**
   * The form is saving (task ЯВ24): until the server answers, «Назад», «Закрыть», a tap outside and a swipe down do
   * nothing, so the answer, «сохранено» or the error, is not lost with a closed sheet. Absent, the sheet is as before.
   */
  busy?: boolean;
  /**
   * The form holds something not saved yet (task ЯВ15): «Назад», «Закрыть», a tap outside, a swipe down and the
   * phone's back first ask whether to drop it. A form that saves closes itself through `onClose`, which never asks.
   * Absent, or for an untouched form, the sheet closes at once, as before.
   */
  dirty?: boolean;
};

/**
 * Whether a form's values differ from the ones it opened with (ЯВ15): the `dirty` of its sheet. Defaults a form
 * opened with count as untouched; a value changed and changed back is untouched again.
 */
export function useEdited(values: readonly unknown[]): boolean {
  const now = JSON.stringify(values);
  const [opened] = useState(now);
  return now !== opened;
}

/** Asks before dropping what was typed; `drop` runs only on «Закрыть». */
const askDrop = (drop: () => void) =>
  Alert.alert("Закрыть без сохранения?", undefined, [
    { text: "Остаться", style: "cancel" },
    { text: "Закрыть", style: "destructive", onPress: drop },
  ]);

/**
 * A bottom sheet: glass over a scrim that fades in place, so only the panel moves. Closed with a
 * button, by tapping outside or by swiping it down.
 */
export function Sheet({ title, subtitle, onClose, onOpened, children, footer, onBack, busy = false, dirty = false }: Props) {
  const insets = useSafeAreaInsets();
  const { height } = useWindowDimensions();
  const shown = useRef(new Animated.Value(0)).current;
  const drag = useRef(new Animated.Value(0)).current;
  const scrollTop = useRef(0);
  const closing = useRef(false);
  const still = useRef(false);
  const opened = useRef(onOpened);
  opened.current = onOpened;
  // Read by the touch handlers and `close`, which may run before the next render.
  const saving = useRef(busy);
  saving.current = busy;
  const edited = useRef(dirty);
  edited.current = dirty;

  const animate = useCallback(
    (toValue: number, ms: number, done?: (result: { finished: boolean }) => void) =>
      Animated.timing(shown, {
        toValue,
        duration: still.current ? 0 : ms,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start(done),
    [shown],
  );

  useEffect(() => {
    void AccessibilityInfo.isReduceMotionEnabled().then((reduced) => {
      still.current = reduced === true;
      animate(1, OPEN_MS, ({ finished }) => {
        if (finished && !closing.current) opened.current?.();
      });
    });
  }, [animate]);

  const slideOut = useCallback(() => {
    if (closing.current || saving.current) return;
    closing.current = true;
    animate(0, CLOSE_MS, onClose);
  }, [animate, onClose]);

  // Every way of closing by hand comes here; a dirty form asks first.
  const close = useCallback(() => {
    if (closing.current || saving.current) return;
    if (edited.current) askDrop(slideOut);
    else slideOut();
  }, [slideOut]);

  const back = () => {
    if (!onBack || saving.current) return;
    if (edited.current) askDrop(onBack);
    else onBack();
  };

  // Plain touch events: they reach the panel in every case. A press under a long drag cancels itself,
  // as the finger leaves the button.
  const touch = useRef({ x: 0, y: 0, lastY: 0, lastT: 0, speed: 0, dragging: false });

  const onTouchStart = (e: GestureResponderEvent) => {
    const { pageX, pageY, timestamp } = e.nativeEvent;
    touch.current = { x: pageX, y: pageY, lastY: pageY, lastT: timestamp, speed: 0, dragging: false };
  };

  const onTouchMove = (e: GestureResponderEvent) => {
    const t = touch.current;
    const { pageX, pageY, timestamp } = e.nativeEvent;
    const dy = pageY - t.y;
    // While saving the panel does not follow the finger: it could not be let go to close.
    if (!t.dragging && saving.current) return;
    if (!t.dragging && !shouldDragSheet({ dx: pageX - t.x, dy }, scrollTop.current)) return;
    t.dragging = true;
    if (timestamp > t.lastT) t.speed = (pageY - t.lastY) / (timestamp - t.lastT);
    t.lastY = pageY;
    t.lastT = timestamp;
    drag.setValue(Math.max(0, dy));
  };

  const goBack = () => Animated.spring(drag, { toValue: 0, useNativeDriver: true, bounciness: 0 }).start();

  const onTouchEnd = () => {
    const t = touch.current;
    if (!t.dragging) return;
    t.dragging = false;
    if (saving.current || !shouldCloseSheet({ dy: t.lastY - t.y, vy: t.speed })) goBack();
    else if (edited.current) {
      // The panel comes back up first, so the question is not asked over a half-dragged sheet.
      goBack();
      close();
    } else close();
  };

  const onTouchCancel = () => {
    if (!touch.current.dragging) return;
    touch.current.dragging = false;
    goBack();
  };

  const translateY = Animated.add(shown.interpolate({ inputRange: [0, 1], outputRange: [height, 0] }), drag);

  return (
    <Modal visible transparent animationType="none" onRequestClose={close}>
      <KeyboardAvoidingView behavior="padding" style={styles.root}>
        <Animated.View style={[styles.scrim, { opacity: shown }]}>
          <Pressable testID="sheet-scrim" accessible={false} onPress={close} style={styles.fill} />
        </Animated.View>
        <Animated.View
          testID="sheet-panel"
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
          style={[styles.slider, { transform: [{ translateY }] }]}
        >
          <Glass kind="floating" style={[styles.panel, { paddingBottom: insets.bottom + space.lg }]}>
            <View style={styles.grabber} />
            <View style={styles.head}>
              {onBack && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Назад"
                  accessibilityState={{ disabled: busy }}
                  disabled={busy}
                  onPress={back}
                  style={[styles.back, busy && styles.off]}
                >
                  <Text style={styles.backText}>Назад</Text>
                </Pressable>
              )}
              <View style={styles.titles}>
                <Text style={styles.title}>{title}</Text>
                {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
              </View>
              <CloseButton onPress={close} disabled={busy} />
            </View>
            <ScrollView
              testID="sheet-body"
              contentContainerStyle={styles.body}
              keyboardShouldPersistTaps="handled"
              bounces={false}
              scrollEventThrottle={16}
              onScroll={(e) => {
                scrollTop.current = e.nativeEvent.contentOffset.y;
              }}
            >
              {children}
            </ScrollView>
            {footer !== undefined && (
              <View testID="sheet-footer" style={styles.footer}>
                {footer}
              </View>
            )}
          </Glass>
        </Animated.View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1, justifyContent: "flex-end" },
  scrim: { ...(StyleSheet.absoluteFill as object), backgroundColor: color.surface.scrim },
  fill: { flex: 1 },
  slider: { maxHeight: "85%" },
  panel: {
    flexShrink: 1,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: space.xl,
    paddingTop: space.sm,
    gap: space.md,
  },
  grabber: { alignSelf: "center", width: 36, height: 4, borderRadius: radius.full, backgroundColor: color.fg.subtle },
  head: { flexDirection: "row", alignItems: "flex-start", gap: space.md },
  titles: { flex: 1 },
  // The same quiet word as «Закрыть» (CloseButton), on the other side of the title.
  back: { minHeight: touchMin, justifyContent: "center", paddingHorizontal: space.sm, marginLeft: -space.sm },
  backText: { ...type.label, color: color.fg.muted },
  // While saving, as «Закрыть» then and a disabled main button.
  off: { opacity: 0.6 },
  title: { ...type.title, color: color.fg.default },
  subtitle: { ...type.body, color: color.fg.muted },
  body: { gap: space.md, paddingBottom: space.md },
  // Outside the scroll, so it never shrinks; the hairline marks where the choices scroll under it.
  footer: {
    flexShrink: 0,
    gap: space.xs,
    paddingTop: space.sm,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: color.card.edge,
  },
});
