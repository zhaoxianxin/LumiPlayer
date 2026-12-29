import React, { useEffect, useRef, useState } from "react";
import { AppState, Pressable, ScrollView, Text, View } from "react-native";
import { CheckCircle2, Copy, MonitorUp, Wifi, WifiOff } from "./icons";
import { useKeepAwake } from "expo-keep-awake";
import { setStringAsync } from "expo-clipboard";
import { Media, allowLan, errorText, type Receipt } from "./native";
import { Button, C, st, Row } from "./ui";
import { uploadPage } from "./uploadPage";
import { sizeLabel } from "./media";

export default function Transfer({ refresh }: { refresh: () => void }) {
  useKeepAwake();
  const [url, setUrl] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [copied, setCopied] = useState(false);
  const [received, setReceived] = useState<Receipt[]>([]),
    [count, setCount] = useState(0);
  const dirty = useRef(false);
  function flush() {
    if (!dirty.current) return;
    dirty.current = false;
    refresh();
  }
  const generation = useRef(0),
    accepting = useRef(false);
  function stop() {
    accepting.current = false;
    generation.current++;
    setUrl("");
    setBusy(false);
    setCopied(false);
    void Media.stopUpload();
    flush();
  }
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const received = Media.addListener("onReceive", (item) => {
      setReceived((list) => [item, ...list].slice(0, 24));
      setCount((n) => n + 1);
      clearTimeout(timer);
      dirty.current = true;
      timer = setTimeout(flush, 1500);
    });
    const state = AppState.addEventListener("change", (value) => {
      if (value === "background" && accepting.current) stop();
    });
    return () => {
      clearTimeout(timer);
      received.remove();
      state.remove();
      generation.current++;
      void Media.stopUpload();
      flush();
    };
  }, []);
  async function start() {
    const request = ++generation.current;
    setError("");
    setBusy(true);
    try {
      await allowLan();
      if (generation.current !== request) return;
      // The system network permission sheet itself can briefly background the activity.
      if (AppState.currentState === "background") {
        await new Promise((resolve) => setTimeout(resolve, 350));
        if (
          generation.current !== request ||
          String(AppState.currentState) === "background"
        )
          return;
      }
      accepting.current = true;
      const value = await Media.startUpload(uploadPage);
      if (generation.current === request) setUrl(value);
      else await Media.stopUpload();
    } catch (e) {
      accepting.current = false;
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }
  return (
    <ScrollView
      contentContainerStyle={{
        paddingHorizontal: 21,
        paddingBottom: 30,
        gap: 18,
      }}
    >
      <View style={[st.center, { paddingTop: 21, gap: 14 }]}>
        <View
          style={[
            st.center,
            { height: 98, width: 98, backgroundColor: C.dim, borderRadius: 34 },
          ]}
        >
          <MonitorUp size={48} strokeWidth={1.6} color={C.teal} />
        </View>
        <Text style={[st.section, { fontSize: 22 }]}>
          {url ? "等待电脑传入" : "从电脑传到手机"}
        </Text>
        <Text
          style={[
            st.sub,
            { textAlign: "center", fontSize: 14, lineHeight: 23 },
          ]}
        >
          {url
            ? "在电脑浏览器打开下方链接，选择视频或整个文件夹。"
            : "电脑和手机连接同一 Wi-Fi 后，开启接收。\n无需数据线，也无需登录。"}
        </Text>
      </View>
      {!!url && (
        <View style={[st.block, { paddingVertical: 18, gap: 14 }]}>
          <View style={[st.row, { gap: 8 }]}>
            <Wifi color={C.teal} size={18} />
            <Text style={st.label}>接收已开启</Text>
          </View>
          <Text
            selectable
            style={[
              st.text,
              { fontFamily: "monospace", fontSize: 15, lineHeight: 23 },
            ]}
          >
            {url}
          </Text>
          <Pressable
            onPress={async () => {
              await setStringAsync(url);
              setCopied(true);
            }}
            style={[st.row, { gap: 7 }]}
          >
            <Copy size={16} color={C.teal} />
            <Text style={st.label}>{copied ? "已复制" : "复制链接"}</Text>
          </Pressable>
        </View>
      )}
      {!!error && <Text style={[st.sub, { color: C.red }]}>{error}</Text>}
      <Button
        title={url ? "关闭接收" : busy ? "正在开启…" : "开启接收"}
        icon={url ? WifiOff : Wifi}
        disabled={busy}
        onPress={url ? stop : start}
        secondary={!!url}
      />
      <Text style={st.sub}>
        请使用可信网络，保持此页在前台。离开后链接立即失效，未完成的传输会取消。收到的视频保存在「无线接收」目录。
      </Text>
      {count > 0 ? (
        <>
          <Text style={st.section}>本次已接收 {count} 个文件</Text>
          <View style={st.block}>
            {received.map((r, i) => (
              <Row
                key={i}
                name={r.name}
                icon={CheckCircle2}
                note={sizeLabel(r.size)}
              />
            ))}
          </View>
        </>
      ) : (
        <View style={[st.block, { paddingVertical: 6 }]}>
          <Row
            name="如何传入 UC 离线视频？"
            note="在电脑上传页点「选择文件夹」，保留 M3U8 与分片的目录结构。只传清单无法播放。"
          />
        </View>
      )}
    </ScrollView>
  );
}
