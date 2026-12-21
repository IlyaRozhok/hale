import { useState } from "react";
import { Text } from "react-native";
import { fireEvent, screen, waitFor } from "@testing-library/react-native";
import { fakeApi, renderWith } from "../testing";
import type { PlanPart } from "../planSummary";
import { AddPartSheet } from "./AddPartSheet";

const noop = () => undefined;

describe("AddPartSheet (Н3)", () => {
  it("lists only the parts given, and a form opened from it closes to the screen, not to the list", async () => {
    const onClose = jest.fn();
    await renderWith(<AddPartSheet parts={["installments", "goals"]} onClose={onClose} />, fakeApi());
    expect(screen.getByText("Добавить")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Новый налог" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Новая рассрочка" }));
    expect(await screen.findByLabelText("Платёж в месяц")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Новая цель" })).toBeNull();
    await fireEvent.press(screen.getByRole("button", { name: "Закрыть" }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it("keeps the form open when its part stops being empty under it", async () => {
    function Harness() {
      const [parts, setParts] = useState<PlanPart[]>(["loans"]);
      return (
        <>
          <Text onPress={() => setParts([])}>пришёл ответ</Text>
          <AddPartSheet parts={parts} onClose={noop} />
        </>
      );
    }
    await renderWith(<Harness />, fakeApi());
    await fireEvent.changeText(await screen.findByLabelText("Сумма займа"), "5000");
    await fireEvent.press(screen.getByText("пришёл ответ"));
    expect(screen.getByLabelText("Сумма займа").props.value).toBe("5000");
  });
});
