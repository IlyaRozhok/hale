import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { StyleSheet } from "react-native";
import { TodayHeader, TodayHeaderProfileOnly } from "./TodayHeader";

const noop = () => {};

// Task Н6: the number on the bell already fills its round badge, so a larger system text would spill it out.
describe("TodayHeader: the badge of questions with a larger system text", () => {
  it("its number keeps its size, as the system's badges do, and is said in the button's name", async () => {
    await render(<TodayHeader questions={3} onOpenQuestions={noop} onOpenSettings={noop} />);
    const badge = within(screen.getByRole("button", { name: "Вопросы: 3" })).getByTestId("questions-badge");
    const number = within(badge).getByText("3");
    expect(StyleSheet.flatten(number.props.style).lineHeight).toBe(StyleSheet.flatten(badge.props.style).height);
    expect(number.props.allowFontScaling).toBe(false);
  });
});

// Task ЯВ25 (the owner's variant А): the settings button draws a gear, not a person, so it does not promise a profile.
// Its name for VoiceOver stays «Настройки». The jest setup renders an icon as a view with the testID `icon-<name>`.
describe("TodayHeader: the settings button", () => {
  it.each([
    ["with questions", (onOpenSettings: () => void) => <TodayHeader questions={2} onOpenQuestions={noop} onOpenSettings={onOpenSettings} />],
    ["with no questions", (onOpenSettings: () => void) => <TodayHeader questions={0} onOpenQuestions={noop} onOpenSettings={onOpenSettings} />],
    ["when the data did not load", (onOpenSettings: () => void) => <TodayHeaderProfileOnly onOpenSettings={onOpenSettings} />],
  ])("%s: is labelled «Настройки», draws the gear and opens the settings", async (_, header) => {
    const onOpenSettings = jest.fn();
    await render(header(onOpenSettings));
    const button = screen.getByRole("button", { name: "Настройки" });
    expect(within(button).getByTestId("icon-settings")).toBeTruthy();
    expect(within(button).queryByTestId("icon-user")).toBeNull();
    expect(screen.queryByTestId("icon-user")).toBeNull();
    await fireEvent.press(button);
    expect(onOpenSettings).toHaveBeenCalledTimes(1);
  });
});
