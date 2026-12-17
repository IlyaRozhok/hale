import { Platform, Vibration } from "react-native";
import * as Haptics from "expo-haptics";
import { act, renderHook, waitFor } from "@testing-library/react-native";
import { QueryClientProvider, useMutation } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { HAPTIC, tap } from "./haptics";
import { makeClient } from "./testing";

const impact = Haptics.impactAsync as jest.Mock;

afterEach(() => {
  impact.mockClear();
});

describe("tap: a light touch of the phone (Н6)", () => {
  it("is the system's light impact, the one iOS mutes when «Системная тактильность» is off", () => {
    const vibrate = jest.spyOn(Vibration, "vibrate");
    tap();
    expect(impact).toHaveBeenCalledTimes(1);
    expect(impact).toHaveBeenCalledWith(Haptics.ImpactFeedbackStyle.Light);
    // Never the vibration motor, which would buzz whatever the phone's setting says.
    expect(vibrate).not.toHaveBeenCalled();
    vibrate.mockRestore();
  });

  it("stays quiet, and throws nothing, when the phone has no haptics or refuses", async () => {
    impact.mockRejectedValueOnce(new Error("unavailable"));
    expect(() => tap()).not.toThrow();
    await act(async () => undefined);
    impact.mockImplementationOnce(() => {
      throw new Error("no native module");
    });
    expect(() => tap()).not.toThrow();
  });

  it("stays quiet off the iPhone: the app is made for iOS, and elsewhere the setting is not known", () => {
    const os = Platform.OS;
    Object.defineProperty(Platform, "OS", { value: "android", configurable: true });
    try {
      tap();
      expect(impact).not.toHaveBeenCalled();
    } finally {
      Object.defineProperty(Platform, "OS", { value: os, configurable: true });
    }
  });
});

describe("a saved change answers with a tap, once, and only when the server took it (Н6)", () => {
  const wrapper = (client = makeClient()) =>
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    };

  it("a change marked as the person's own taps after the server answers", async () => {
    let answer: () => void = () => undefined;
    const { result } = await renderHook(() => useMutation({ mutationFn: () => new Promise<void>((r) => (answer = r)), meta: HAPTIC }), { wrapper: wrapper() });
    await act(async () => result.current.mutate());
    expect(impact).not.toHaveBeenCalled();
    await act(async () => answer());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(impact).toHaveBeenCalledTimes(1);
  });

  it("a refused change is quiet", async () => {
    const { result } = await renderHook(() => useMutation({ mutationFn: async () => Promise.reject(new Error("500")), meta: HAPTIC }), { wrapper: wrapper() });
    await act(async () => result.current.mutate());
    await waitFor(() => expect(result.current.isError).toBe(true));
    expect(impact).not.toHaveBeenCalled();
  });

  it("a request the app sends by itself, with no mark, is quiet", async () => {
    const { result } = await renderHook(() => useMutation({ mutationFn: async () => "ok" }), { wrapper: wrapper() });
    await act(async () => result.current.mutate());
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(impact).not.toHaveBeenCalled();
  });
});
