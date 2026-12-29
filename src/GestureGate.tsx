import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  BackHandler,
  Image,
  Keyboard,
  Pressable,
  StatusBar,
  StyleSheet as S,
  Text,
  View,
  useWindowDimensions,
  type GestureResponderEvent,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import Svg, { Circle, Polyline } from "react-native-svg";
import { Media } from "./native";
import { Button, C, st } from "./ui";
import { AppLocked } from "./LockContext";
import { points, tracePattern, type Point } from "./pattern";

type Prompt = "setup" | "unlock" | "change";
type Screen = Prompt | "reading" | "error" | "open";

export function GestureGate({
  children,
}: {
  children: (change: () => void) => React.ReactNode;
}) {
  const [screen, setScreen] = useState<Screen>("reading");
  const [epoch, setEpoch] = useState(0);
  const [mounted, mount] = useState(false);
  const generation = useRef(0);
  const pending = useRef(false);
  const locked = screen !== "open";

  async function check() {
    const id = ++generation.current;
    setEpoch(id);
    Keyboard.dismiss();
    setScreen("reading");
    pending.current = AppState.currentState === "background";
    if (pending.current) return;
    try {
      const exists = await Media.hasPattern();
      if (id === generation.current) setScreen(exists ? "unlock" : "setup");
    } catch {
      if (id === generation.current) setScreen("error");
    }
  }
  useEffect(() => {
    void check();
    const state = AppState.addEventListener("change", (value) => {
      if (value === "background" || (value === "active" && pending.current))
        void check();
    });
    const off = Media.addListener("onScreenOff", check);
    return () => {
      generation.current++;
      state.remove();
      off.remove();
    };
  }, []);
  useEffect(() => {
    if (!locked) return;
    const back = BackHandler.addEventListener("hardwareBackPress", () => {
      if (screen === "change") setScreen("open");
      return true;
    });
    return () => back.remove();
  }, [screen]);
  useEffect(() => {
    if (screen === "reading" || screen === "open") return;
    const frame = requestAnimationFrame(() => {
      if (AppState.currentState !== "background") void Media.lockScreenReady();
    });
    return () => cancelAnimationFrame(frame);
  }, [screen, epoch]);

  function open() {
    if (generation.current !== epoch || AppState.currentState === "background")
      return;
    mount(true);
    setScreen("open");
  }
  return (
    <View style={st.page}>
      {mounted && (
        <AppLocked.Provider value={locked}>
          <View
            style={[st.fill, locked && { opacity: 0 }]}
            pointerEvents={locked ? "none" : "auto"}
            accessibilityElementsHidden={locked}
            importantForAccessibility={locked ? "no-hide-descendants" : "auto"}
          >
            {children(() => setScreen("change"))}
          </View>
        </AppLocked.Provider>
      )}
      {locked && (
        <View
          style={[S.absoluteFill, st.page, st.center]}
          accessibilityViewIsModal
        >
          <StatusBar barStyle="light-content" hidden={false} />
          {screen === "reading" ? (
            <ActivityIndicator color={C.teal} />
          ) : screen === "error" ? (
            <View style={[st.center, { gap: 20 }]}>
              <Text style={st.text}>无法读取手势锁，请解锁设备后重试</Text>
              <Button title="重试" onPress={check} />
            </View>
          ) : (
            <PatternPrompt
              key={epoch}
              mode={screen}
              finish={open}
              reload={check}
            />
          )}
        </View>
      )}
    </View>
  );
}

function PatternPrompt({
  mode,
  finish,
  reload,
}: {
  mode: Prompt;
  finish: () => void;
  reload: () => void;
}) {
  const { width, height } = useWindowDimensions(),
    inset = useSafeAreaInsets();
  const w = width - inset.left - inset.right,
    h = height - inset.top - inset.bottom;
  const landscape = w > h && w > 520;
  const size = Math.floor(
    Math.min(348, landscape ? w * 0.5 : w - 42, landscape ? h - 24 : h * 0.51),
  );
  const [step, setStep] = useState<"verify" | "draw" | "confirm">(
    mode === "setup" ? "draw" : "verify",
  );
  const [error, fail] = useState("");
  const [busy, setBusy] = useState(false);
  const current = useRef(""),
    first = useRef(""),
    working = useRef(false);
  const title =
    step === "verify"
      ? mode === "unlock"
        ? "绘制手势解锁"
        : "验证原手势"
      : step === "confirm"
        ? "再次绘制手势"
        : mode === "setup"
          ? "设置手势锁"
          : "设置新手势";
  const note =
    step === "verify"
      ? mode === "unlock"
        ? "请绘制手势以进入映屿"
        : "请先绘制当前使用的手势"
      : step === "confirm"
        ? "请再次绘制相同的图案"
        : "至少连接 4 个不同的点";
  function reset() {
    first.current = "";
    setStep("draw");
    fail("");
  }
  async function submit(value: string) {
    if (working.current || !value) return;
    if (value.length < 4) {
      fail("至少连接 4 个不同的点");
      return;
    }
    if (step === "draw") {
      first.current = value;
      setStep("confirm");
      fail("");
      return;
    }
    if (step === "confirm" && value !== first.current) {
      reset();
      fail("两次手势不一致，请重新设置");
      return;
    }
    working.current = true;
    setBusy(true);
    fail("");
    try {
      if (step === "verify") {
        if (!(await Media.verifyPattern(value))) {
          fail("手势不正确，请重试");
          return;
        }
        if (mode === "unlock") return finish();
        current.current = value;
        reset();
      } else {
        if (!(await Media.savePattern(current.current, value))) {
          reload();
          return;
        }
        current.current = first.current = "";
        finish();
      }
    } catch {
      fail("无法验证或保存手势，请重试");
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const actions = (
    <View style={[st.row, st.center, { gap: 26, minHeight: 46 }]}>
      {mode === "change" && (
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          disabled={busy}
          onPress={finish}
        >
          <Text style={st.text}>取消</Text>
        </Pressable>
      )}
      {step === "confirm" && (
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          disabled={busy}
          onPress={reset}
        >
          <Text style={st.label}>重新绘制</Text>
        </Pressable>
      )}
    </View>
  );
  return (
    <View
      style={[
        st.center,
        {
          width: w,
          height: h,
          marginTop: inset.top - inset.bottom,
          marginLeft: inset.left - inset.right,
          flexDirection: landscape ? "row" : "column",
          gap: landscape ? 12 : Math.min(32, h * 0.04),
        },
      ]}
    >
      <View style={[st.center, { gap: 10 }, landscape && { width: w * 0.4 }]}>
        <Image
          source={require("../assets/icon.png")}
          style={{ width: 58, height: 58, borderRadius: 16, marginBottom: 9 }}
        />
        <Text style={[st.title, { fontSize: 24 }]}>{title}</Text>
        <Text
          accessibilityLiveRegion="polite"
          style={[
            st.text,
            {
              color: error ? C.red : C.muted,
              fontSize: 14,
              textAlign: "center",
            },
          ]}
        >
          {busy ? "请稍候…" : error || note}
        </Text>
        {landscape && actions}
      </View>
      <PatternBoard
        key={String(size) + step}
        size={size}
        busy={busy}
        onBegin={() => fail("")}
        submit={submit}
      />
      {!landscape && actions}
    </View>
  );
}

function PatternBoard({
  size,
  busy,
  onBegin,
  submit,
}: {
  size: number;
  busy: boolean;
  onBegin: () => void;
  submit: (pattern: string) => void;
}) {
  const [line, setLine] = useState<{ pattern: string; end: Point }>();
  const value = useRef(""),
    previous = useRef<Point | undefined>(undefined);
  function move(e: GestureResponderEvent) {
    const { locationX, locationY } = e.nativeEvent;
    const next = { x: (locationX * 300) / size, y: (locationY * 300) / size };
    value.current = tracePattern(value.current, previous.current ?? next, next);
    previous.current = next;
    setLine({ pattern: value.current, end: next });
  }
  function reset() {
    value.current = "";
    previous.current = undefined;
    setLine(undefined);
  }
  const pattern = line?.pattern ?? "";
  return (
    <View
      testID="gesture-grid"
      style={{ width: size, height: size }}
      collapsable={false}
      onStartShouldSetResponder={() => !busy}
      onResponderGrant={(e) => {
        reset();
        onBegin();
        move(e);
      }}
      onResponderMove={move}
      onResponderTerminationRequest={() => false}
      onResponderTerminate={reset}
      onResponderRelease={(e) => {
        move(e);
        const input = value.current;
        reset();
        submit(input);
      }}
    >
      <View pointerEvents="none" style={S.absoluteFill}>
        <Svg width={size} height={size} viewBox="0 0 300 300">
          {!!pattern && line && (
            <Polyline
              points={[
                ...Array.from(pattern, (n) => points[Number(n)]),
                line.end,
              ]
                .map((p) => p.x + "," + p.y)
                .join(" ")}
              stroke={C.teal}
              strokeWidth={4.5}
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
          )}
          {points.map(({ x, y }, i) => {
            const chosen = pattern.includes(String(i));
            return (
              <React.Fragment key={i}>
                <Circle
                  cx={x}
                  cy={y}
                  r={23}
                  fill={chosen ? C.dim : C.panel}
                  stroke={chosen ? C.teal : C.line}
                  strokeWidth={1.5}
                />
                <Circle
                  cx={x}
                  cy={y}
                  r={chosen ? 8 : 5.5}
                  fill={chosen ? C.teal : C.text}
                />
              </React.Fragment>
            );
          })}
        </Svg>
      </View>
    </View>
  );
}
