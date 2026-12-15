import { fireEvent, render, screen, within } from "@testing-library/react-native";
import { TodayHeader, TodayHeaderProfileOnly } from "./TodayHeader";

const noop = () => {};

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
