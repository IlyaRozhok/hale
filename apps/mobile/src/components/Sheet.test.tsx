import { act, fireEvent, screen, waitFor, within } from "@testing-library/react-native";
import { useState } from "react";
import { Pressable, StyleSheet, Text } from "react-native";
import { tokens } from "@hale/tokens";
import { Sheet } from "./Sheet";
import { fakeApi, renderWith } from "../testing";

const noop = () => undefined;

describe("Sheet footer (ЯМ2)", () => {
  it("a footer stays below the scrolling body, not inside it", async () => {
    await renderWith(
      <Sheet title="Окно" onClose={noop} footer={<Text>Внизу</Text>}>
        <Text>Содержимое</Text>
      </Sheet>,
      fakeApi(),
    );
    const body = screen.getByTestId("sheet-body");
    expect(within(body).getByText("Содержимое")).toBeTruthy();
    expect(within(body).queryByText("Внизу")).toBeNull();
    const footer = screen.getByTestId("sheet-footer");
    expect(within(footer).getByText("Внизу")).toBeTruthy();
    // It sits in the panel, so it shares the panel's side padding and the bottom inset under it.
    expect(within(screen.getByTestId("sheet-panel")).getByTestId("sheet-footer")).toBeTruthy();
    expect(StyleSheet.flatten(footer.props.style)).toMatchObject({ paddingTop: tokens.space.sm });
  });

  it("without a footer the sheet is as before: everything scrolls, no footer at all", async () => {
    await renderWith(
      <Sheet title="Окно" onClose={noop}>
        <Text>Содержимое</Text>
      </Sheet>,
      fakeApi(),
    );
    expect(within(screen.getByTestId("sheet-body")).getByText("Содержимое")).toBeTruthy();
    expect(screen.queryByTestId("sheet-footer")).toBeNull();
  });
});

describe("Sheet back step (ЯВ14)", () => {
  it("has no «Назад» unless the sheet is given a step back", async () => {
    await renderWith(
      <Sheet title="Окно" onClose={noop}>
        <Text>Содержимое</Text>
      </Sheet>,
      fakeApi(),
    );
    expect(screen.getByRole("button", { name: "Закрыть" })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Назад" })).toBeNull();
  });

  it("«Назад» takes the step back and does not close the sheet", async () => {
    const onBack = jest.fn();
    const onClose = jest.fn();
    await renderWith(
      <Sheet title="Окно" onClose={onClose} onBack={onBack}>
        <Text>Содержимое</Text>
      </Sheet>,
      fakeApi(),
    );
    const back = screen.getByRole("button", { name: "Назад" });
    // In the head, next to «Закрыть», and in its quiet style.
    expect(within(screen.getByTestId("sheet-panel")).getByRole("button", { name: "Назад" })).toBe(back);
    expect(screen.getByText("Назад").props.style).toEqual(screen.getByText("Закрыть").props.style);
    await fireEvent.press(back);
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("Sheet while saving (ЯВ24)", () => {
  /** A sheet whose form is saving until «Готово», which stands for the server's answer. */
  function Saving({ onClose, onBack }: { onClose: () => void; onBack: () => void }) {
    const [busy, setBusy] = useState(true);
    return (
      <Sheet title="Окно" onClose={onClose} onBack={onBack} busy={busy}>
        <Pressable accessibilityRole="button" accessibilityLabel="Готово" onPress={() => setBusy(false)}>
          <Text>Готово</Text>
        </Pressable>
      </Sheet>
    );
  }
  const touch = (y: number, timestamp: number) => ({ nativeEvent: { pageX: 100, pageY: y, timestamp, touches: [{}] } });
  const swipe = async () => {
    const panel = screen.getByTestId("sheet-panel");
    await fireEvent(panel, "touchStart", touch(400, 0));
    await fireEvent(panel, "touchMove", touch(410, 200));
    await fireEvent(panel, "touchMove", touch(600, 400));
    await fireEvent(panel, "touchEnd", touch(600, 400));
  };
  // Closing slides out for 200 ms before it calls onClose: wait past it before saying it did not close.
  const outlast = () => act(async () => new Promise<void>((r) => setTimeout(r, 300)));

  it("«Назад», «Закрыть», a tap outside and a swipe down do nothing, and the two words read as unavailable", async () => {
    const onClose = jest.fn();
    const onBack = jest.fn();
    await renderWith(<Saving onClose={onClose} onBack={onBack} />, fakeApi());
    const back = screen.getByRole("button", { name: "Назад" });
    const close = screen.getByRole("button", { name: "Закрыть" });
    expect(back.props.accessibilityState).toMatchObject({ disabled: true });
    expect(close.props.accessibilityState).toMatchObject({ disabled: true });
    await fireEvent.press(back);
    await fireEvent.press(close);
    await fireEvent.press(screen.getByTestId("sheet-scrim"));
    await swipe();
    await outlast();
    expect(onBack).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText("Готово")).toBeTruthy();
  });

  it("after the answer, «Назад» and «Закрыть» work as before", async () => {
    const onClose = jest.fn();
    const onBack = jest.fn();
    await renderWith(<Saving onClose={onClose} onBack={onBack} />, fakeApi());
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(screen.getByRole("button", { name: "Назад" }).props.accessibilityState).toMatchObject({ disabled: false });
    await fireEvent.press(screen.getByRole("button", { name: "Назад" }));
    expect(onBack).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("after the answer, a tap outside closes it again", async () => {
    const onClose = jest.fn();
    await renderWith(<Saving onClose={onClose} onBack={noop} />, fakeApi());
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    await fireEvent.press(screen.getByTestId("sheet-scrim"));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("after the answer, a swipe down closes it again", async () => {
    const onClose = jest.fn();
    await renderWith(<Saving onClose={onClose} onBack={noop} />, fakeApi());
    await fireEvent.press(screen.getByRole("button", { name: "Готово" }));
    await swipe();
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("a sheet not told it is busy has both words available, as before", async () => {
    await renderWith(
      <Sheet title="Окно" onClose={noop} onBack={noop}>
        <Text>Содержимое</Text>
      </Sheet>,
      fakeApi(),
    );
    expect(screen.getByRole("button", { name: "Закрыть" }).props.accessibilityState).toMatchObject({ disabled: false });
    expect(screen.getByRole("button", { name: "Назад" }).props.accessibilityState).toMatchObject({ disabled: false });
  });
});
