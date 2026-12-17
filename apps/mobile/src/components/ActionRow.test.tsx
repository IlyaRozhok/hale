import { fireEvent, render, screen } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { ActionRow } from "./ActionRow";

describe("ActionRow (Н6)", () => {
  it("is a button VoiceOver reads by its label, enabled by default", async () => {
    const onPress = jest.fn();
    await render(<ActionRow label="Мои правила" onPress={onPress} />);
    const row = screen.getByRole("button", { name: "Мои правила" });
    expect(row.props.accessibilityState).toEqual({ disabled: false });
    await fireEvent.press(row);
    expect(onPress).toHaveBeenCalledTimes(1);
  });

  it("switched off, it says so to VoiceOver, takes no press and dims", async () => {
    const onPress = jest.fn();
    await render(<ActionRow label="Отметить как обмен" onPress={onPress} disabled />);
    const row = screen.getByRole("button", { name: "Отметить как обмен" });
    expect(row.props.accessibilityState).toEqual({ disabled: true });
    await fireEvent.press(row);
    expect(onPress).not.toHaveBeenCalled();
    expect(StyleSheet.flatten(row.props.style).opacity).toBeLessThan(1);
  });
});
