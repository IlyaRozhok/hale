import { useState, type ComponentProps } from "react";
import { StyleSheet } from "react-native";
import { DarkTheme, NavigationContainer, type NavigationProp, type ParamListBase, type RouteProp, useIsFocused } from "@react-navigation/native";
import { createNativeBottomTabNavigator } from "@bottom-tabs/react-navigation";
import { tokens } from "@hale/tokens";
import { Activity } from "./screens/Activity";
import { Insights } from "./screens/Insights";
import { Plan } from "./screens/Plan";
import { Today } from "./screens/Today";
import { AddSheet } from "./components/AddSheet";
import { useAmountsHidden } from "./privacy";

const { color } = tokens;

const theme = {
  ...DarkTheme,
  colors: { ...DarkTheme.colors, background: "transparent", card: color.surface.inset, text: color.fg.default, primary: color.fg.default, border: color.surface.inset },
};

const Tabs = createNativeBottomTabNavigator();

/*
 * «Скрыть суммы» (Н5): the navigator keeps a screen as it was until its route changes, so each tab asks for the
 * switch itself and draws its screen again, with every amount written anew, when it changes.
 */

function TodayTab({ navigation }: { navigation: NavigationProp<ParamListBase> }) {
  useAmountsHidden();
  // `at` changes with every arrival, so the same day opened twice in a row is applied twice.
  return (
    <Today
      // With a day, from the limit calendar. Without one, from a question the app cannot ask (ЯВ6): it names no row,
      // so every operation is shown, with nothing left of last time.
      onOpenActivity={(day) => navigation.navigate("Activity", day ? { day, at: Date.now() } : { all: true, at: Date.now() })}
      // «Ещё N» under the payments (ЧЛ6): the tab opens as it was left, with no scroll to its «До дохода».
      onOpenPlan={() => navigation.navigate("Plan")}
      // The month (ЧЛ7) is the running one, so «Итоги» open on it, not on the month before as in its first days (Н4).
      onOpenInsights={() => navigation.navigate("Insights", { runningAt: Date.now() })}
    />
  );
}

type InsightsRoute = RouteProp<{ Insights: { runningAt?: number } | undefined }, "Insights">;

function InsightsTab({ navigation, route }: { navigation: NavigationProp<ParamListBase>; route: InsightsRoute }) {
  // A category's spending over the shown days of its month, as the filters of «Операции» put it.
  // «Желаемое» (В6): the purchases of «желаемое» over the same days. «Платежи вне лимита» (Я8): those payments over
  // the same days; a place (ЯВ23а): its operations over the same days; a subscription (Я8): every operation of its
  // place. Both are named as «Итоги» name them.
  // Every tab is mounted at launch, so «Итоги» are told when they are the tab on the screen: only then is today's
  // observation shown to anyone (Н1д).
  const focused = useIsFocused();
  useAmountsHidden();
  return (
    <Insights
      focused={focused}
      runningAt={route.params?.runningAt}
      // The observation's category over its days, and that it came from the observation (В7, Н1д).
      onOpenObservation={(category, from, to) => navigation.navigate("Activity", { category, from, to, observation: true, at: Date.now() })}
      onOpenCategory={(category, from, to) => navigation.navigate("Activity", { category, from, to, at: Date.now() })}
      onOpenWanted={(from, to) => navigation.navigate("Activity", { want: true, from, to, at: Date.now() })}
      onOpenOther={(from, to) => navigation.navigate("Activity", { other: true, from, to, at: Date.now() })}
      onOpenPlace={(place, placeName, from, to) => navigation.navigate("Activity", { place, placeName, from, to, at: Date.now() })}
    />
  );
}

function ActivityTab({ route }: Pick<ComponentProps<typeof Activity>, "route">) {
  useAmountsHidden();
  return <Activity route={route} />;
}

function PlanTab() {
  useAmountsHidden();
  return <Plan />;
}

/** «Добавить» is a button in the bar, never shown as a screen. */
const Nothing = () => null;

/**
 * The bottom menu is the system one (UITabBarController): on iOS 26 a glass capsule of four tabs, each an icon over
 * its name — «Обзор», «Операции», «Впереди», «Итоги» (the route names are older: `Today`, `Plan`) — and «+» beside it
 * as a separate glass circle (the tab of the search role). The glass and the mark of the current tab are the
 * system's; nothing of them is drawn here. «+» does not switch tabs: it opens «Добавить» over the current screen
 * (Д5), and it stays: a new cash operation and a transfer between own places can be entered nowhere else.
 * The screens leave LAYOUT.tabBar under their content for the bar.
 *
 * A tab switches at once, with no animation. iOS 26 cross-fades the tabs, slowly, and our screens are transparent
 * over one shared background, so both showed through each other for the whole fade. `disablePageAnimations`
 * alone comes too late for that fade; patches/react-native-bottom-tabs@1.5.0.patch makes it work natively.
 * The tabs are mounted at launch (`lazy: false`): otherwise the first visit to a tab showed an empty screen for
 * a moment while it mounted.
 */
export function MainTabs() {
  const [adding, setAdding] = useState(false);
  // For «Добавить», drawn here over every tab.
  useAmountsHidden();
  return (
    <NavigationContainer theme={theme}>
      <Tabs.Navigator
        tabBarActiveTintColor={color.fg.default}
        disablePageAnimations
        screenOptions={{ sceneStyle: styles.scene, lazy: false }}
      >
        {/* SF Symbols: the outline, and the filled one while its tab is current where the symbol has both. */}
        <Tabs.Screen
          name="Today"
          component={TodayTab}
          options={{ title: "Обзор", tabBarIcon: ({ focused }) => ({ sfSymbol: focused ? "house.fill" : "house" }) }}
        />
        <Tabs.Screen
          name="Activity"
          component={ActivityTab}
          options={{ title: "Операции", tabBarIcon: () => ({ sfSymbol: "list.bullet" }) }}
        />
        <Tabs.Screen
          name="Plan"
          component={PlanTab}
          options={{ title: "Впереди", tabBarIcon: () => ({ sfSymbol: "calendar" }) }}
        />
        <Tabs.Screen
          name="Insights"
          component={InsightsTab}
          options={{ title: "Итоги", tabBarIcon: ({ focused }) => ({ sfSymbol: focused ? "chart.pie.fill" : "chart.pie" }) }}
        />
        <Tabs.Screen
          name="Add"
          component={Nothing}
          options={{ title: "Добавить", role: "search", preventsDefault: true, tabBarIcon: () => ({ sfSymbol: "plus" }) }}
          listeners={{
            tabPress: (e) => {
              e.preventDefault();
              setAdding(true);
            },
          }}
        />
      </Tabs.Navigator>
      {adding && <AddSheet onClose={() => setAdding(false)} />}
    </NavigationContainer>
  );
}

const styles = StyleSheet.create({
  scene: { backgroundColor: "transparent" },
});
