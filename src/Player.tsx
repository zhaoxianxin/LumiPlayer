import React, { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  PanResponder,
  Platform,
  Pressable,
  StatusBar,
  StyleSheet as S,
  Text,
  View,
  useWindowDimensions,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { playerLayout, directions, type Direction } from "./layout";
import { useKeepAwake } from "expo-keep-awake";
import {
  ArrowLeft,
  AudioLines,
  Cast as CastIcon,
  Ellipsis,
  Expand,
  FolderOpen,
  FastForward,
  Heart,
  Lock,
  LockOpen,
  Maximize,
  Minimize,
  Pause,
  Play,
  RefreshCw,
  Repeat1,
  RotateCcw,
  RotateCw,
  Smartphone,
  RectangleHorizontal,
  SkipBack,
  SkipForward,
  Timer,
  Tv as TvIcon,
  Volume2,
} from "./icons";
import {
  Media,
  Cast,
  Video,
  allowLan,
  errorText,
  showLocation,
  type Progress,
  type TV,
} from "./native";
import { playlists, clock, sizeLabel, type Mark, type Movie } from "./media";
import { Button, C, Cover, IconButton, Row, Sheet, st } from "./ui";

import type { PlaybackIndex } from "./catalog";
import { AppLocked } from "./LockContext";
import { frameTimeout, playbackOrder } from "./playbackPolicy";
import {
  CastMonitor,
  groupReceivers,
  nextReceiver,
  rememberReceiver,
  startupLimit,
  type Receiver,
} from "./cast";
type Props = {
  movie: Movie;
  playback: PlaybackIndex;
  queue: Movie[];
  start: number;
  autoNext: boolean;
  hardware: boolean;
  favorite: boolean;
  initialTV?: TV;
  immersive: boolean;
  direction: Direction;
  setDirection: (mode: Direction) => void;
  setFullscreen: (value: boolean) => void;
  close: () => void;
  toggleFavorite: () => void;
  mark: (mark: Mark) => void;
  change: (movie: Movie, fromStart?: boolean, tv?: TV) => void;
};
const directionIcons = {
  auto: RotateCw,
  portrait: Smartphone,
  landscape: RectangleHorizontal,
};
type Panel = "direction" | "cast" | "speed" | "more" | "tracks" | "timer";
const titles = {
  direction: "全屏方向",
  cast: "投屏到电视",
  speed: "播放速度",
  more: "播放选项",
  tracks: "选择音轨",
  timer: "定时关闭",
};
const fits = { fit: "适应屏幕", crop: "裁剪铺满", fill: "拉伸铺满" };
const clamp = (x: number, min: number, max: number) =>
  Math.max(min, Math.min(max, x));
function SeekBar({
  time,
  duration,
  seek,
}: {
  time: number;
  duration: number;
  seek: (n: number) => void;
}) {
  const width = useRef(1),
    [preview, setPreview] = useState<number>();
  const fraction = clamp((preview ?? time) / Math.max(1, duration), 0, 1);
  const target = (x: number) =>
    Math.round(clamp(x / width.current, 0, 1) * duration);
  return (
    <View style={[st.row, { gap: 10 }]}>
      <Text style={ps.stamp}>{clock(preview ?? time)}</Text>
      <View
        style={[st.fill, st.center, { height: 34 }]}
        onLayout={(e) => (width.current = e.nativeEvent.layout.width)}
        onStartShouldSetResponder={() => !!duration}
        onResponderGrant={(e) => setPreview(target(e.nativeEvent.locationX))}
        onResponderMove={(e) => setPreview(target(e.nativeEvent.locationX))}
        onResponderRelease={(e) => {
          seek(target(e.nativeEvent.locationX));
          setPreview(undefined);
        }}
        onResponderTerminate={() => setPreview(undefined)}
      >
        <View
          pointerEvents="none"
          style={{
            height: 4,
            backgroundColor: "#ffffff56",
            width: "100%",
            borderRadius: 4,
          }}
        >
          <View
            style={{
              height: 4,
              width: `${fraction * 100}%`,
              backgroundColor: C.teal,
              borderRadius: 4,
            }}
          />
          <View
            style={{
              position: "absolute",
              left: `${fraction * 100}%`,
              top: -4,
              width: 12,
              height: 12,
              borderRadius: 6,
              marginLeft: -6,
              backgroundColor: C.teal,
            }}
          />
        </View>
      </View>
      <Text style={ps.stamp}>{clock(duration)}</Text>
    </View>
  );
}
export default function Player({
  movie,
  playback,
  queue,
  start,
  autoNext,
  hardware,
  favorite,
  initialTV,
  immersive,
  direction,
  setDirection,
  setFullscreen,
  toggleFavorite,
  mark,
  change,
  close,
}: Props) {
  useKeepAwake();
  const appLocked = React.useContext(AppLocked);
  const DirectionIcon = directionIcons[direction];
  const frame = useWindowDimensions();
  const edges = useSafeAreaInsets();
  const { videoWidth, videoHeight, split } = playerLayout(
    frame,
    edges,
    immersive,
  );
  const [paused, pause] = useState(false),
    [suspended, setSuspended] = useState(false),
    [ready, setReady] = useState(false),
    [ended, setEnded] = useState(false),
    [error, setError] = useState("");
  const [time, setTime] = useState(start),
    [duration, setDuration] = useState(0),
    [show, display] = useState(true),
    [locked, lock] = useState(false);
  const [volume, setVolume] = useState(100),
    [shade, setShade] = useState(0),
    [rate, setRate] = useState(1),
    [fit, setFit] = useState<keyof typeof fits>("fit");
  const androidHls =
    Platform.OS === "android" && playlists.includes(movie.format);
  const [engines, setEngines] = useState(() =>
    playbackOrder(androidHls, hardware, playback.lastEngine(movie)),
  );
  const engine = engines[0],
    soft = engine === "software";
  const prepared = useRef<
    | { assets: string; first: string; duration: number; total: number }
    | undefined
  >(undefined);
  const [panel, setPanel] = useState<Panel>(),
    [timer, setTimer] = useState(0),
    [repeat, loop] = useState(false);
  const [tracks, setTracks] = useState<Progress>(),
    [audio, setAudio] = useState<number>();
  const [seek, setSeek] = useState({ target: start, seekId: 0 }),
    [source, setSource] = useState<{ url: string; session: number }>(),
    [retry, setRetry] = useState(0);
  const [tv, setTV] = useState<Receiver | undefined>(initialTV),
    [devices, setDevices] = useState<Receiver[]>([]),
    [castNote, setCastNote] = useState(""),
    [looking, searching] = useState(false),
    [castError, setCastError] = useState("");
  const [hint, setHint] = useState(""),
    [flash, setFlash] = useState(0);
  const [total, setTotal] = useState(movie.size);
  const pos = useRef(start),
    dur = useRef(0),
    done = useRef(false),
    saved = useRef(0),
    live = useRef(true),
    session = useRef(0);

  const advanced = useRef(false);
  const firstFrame = useRef(false);
  const failed = useRef(false);
  const remote = useRef<TV | undefined>(undefined),
    discovery = useRef(0),
    remoteRevision = useRef(0);
  const idx = queue.findIndex((item) => item.uri === movie.uri);
  function persist(force = false) {
    if (pos.current <= 0 && !done.current) return;
    if (!force && Date.now() - saved.current < 4000) return;
    saved.current = Date.now();
    mark({
      time: Math.round(pos.current),
      duration: Math.round(dur.current),
      at: saved.current,
      done: done.current,
    });
  }
  function progress(t: number, d: number) {
    if (d > 0) {
      dur.current = d;
      setDuration(d);
    }
    if (t >= 0) {
      pos.current = t;
      setTime(t);
    }
    persist();
  }
  function detach(stop = true) {
    const target = remote.current;
    remote.current = undefined;
    remoteRevision.current++;
    if (target && stop) void Cast.command(target.id, "STOP", 0).catch(() => {});
  }
  // A suspended local video has a position and controls, but no decoder or
  // surface. Re-open the cached assets only when the user requests playback.
  function suspendLocal() {
    session.current++;
    pause(true);
    setSuspended(true);
    setSource(undefined);
    setReady(false);
    display(true);
    persist(true);
  }
  function returnToPhone(play: boolean, stop: boolean) {
    detach(stop);
    setTV(undefined);
    setPanel((value) => (value === "cast" ? undefined : value));
    setCastNote("");
    if (
      !play ||
      appLocked ||
      AppState.currentState === "background" ||
      done.current
    ) {
      suspendLocal();
      return;
    }
    setSuspended(false);
    setReady(false);
    pause(false);
  }
  function finish() {
    if (done.current) return;
    done.current = true;
    pos.current = dur.current || pos.current;
    persist(true);
    if (repeat) {
      replay();
      return;
    }
    if (autoNext && queue[idx + 1]) {
      move(queue[idx + 1], true);
      return;
    }
    setEnded(true);
    pause(true);
    display(true);
  }
  const endAction = useRef(finish);
  endAction.current = finish;
  function replay() {
    pos.current = 0;
    setTime(0);
    done.current = false;
    setEnded(false);
    setSuspended(false);
    pause(false);
    setRetry((n) => n + 1);
  }
  function move(file: Movie, fromStart = false) {
    if (file.uri === movie.uri) {
      replay();
      return;
    }
    persist(true);
    change(file, fromStart, tv);
  }
  useEffect(() => {
    if (appLocked && !tv && !suspended) suspendLocal();
    const subscription = AppState.addEventListener("change", (s) => {
      if (s === "background") {
        if (tv) persist(true);
        else if (!suspended) suspendLocal();
      }
    });
    return () => subscription.remove();
  }, [tv, suspended, appLocked]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
      discovery.current++;
      Cast.stopDiscovery();
      detach();
      persist(true);
      void Media.unpublish();
    };
  }, []);
  useEffect(() => {
    const n = ++session.current;
    if (suspended && !tv) {
      void Media.unpublish();
      return;
    }
    let cancelled = false,
      deadline: ReturnType<typeof setTimeout> | undefined,
      interval: ReturnType<typeof setInterval> | undefined;
    const current = () => !cancelled && n === session.current && live.current;
    // Include native directory reads and playlist mapping in the opening
    // deadline. A slow file provider must not leave the spinner up forever.
    const opening = setTimeout(() => {
      if (!current()) return;
      cancelled = true;
      playback.clear(movie.root.id);
      prepared.current = undefined;
      setError("读取视频文件超时。请检查存储设备或目录权限后重试。");
    }, 15000);
    advanced.current = false;
    firstFrame.current = false;
    failed.current = false;
    setError("");
    setReady(false);
    setSource(undefined);
    setTracks(undefined);
    setAudio(undefined);
    setSeek({ target: Math.round(pos.current), seekId: 0 });
    display(true);
    async function load() {
      try {
        if (!prepared.current) {
          const result = await playback.prepare(movie, current);
          if (!current()) return;
          prepared.current = {
            ...result,
            assets: JSON.stringify(result.assets),
          };
        }
        const pack = prepared.current;
        setTotal(pack.total);
        if (pack.duration) {
          dur.current = pack.duration;
          setDuration(pack.duration);
        }
        const assets = pack.assets;
        const base =
          engine === "media3" && !tv
            ? await Media.openPlaylist(assets)
            : await Media.publish(assets, !!tv);
        if (!current()) return;
        clearTimeout(opening);
        const url = base + pack.first;
        if (!tv) {
          setSource({ url, session: n });
          return;
        }
        remote.current = tv;
        const monitor = new CastMonitor(tv, base, Date.now());
        const active = () => current() && remote.current === tv;
        function leave(message: string, stop = false) {
          if (!tv || !active()) return;
          clearInterval(interval);
          clearTimeout(deadline);
          const backup =
            !monitor.confirmed && !monitor.foreign && nextReceiver(tv);
          if (backup) {
            detach(stop);
            setCastNote("正在尝试备用服务");
            setTV(backup);
            return;
          }
          returnToPhone(false, stop && !monitor.foreign);
          Alert.alert(
            monitor.confirmed ? "投屏已结束" : "投屏未成功",
            message + "已切回手机并保留播放位置。",
          );
        }
        deadline = setTimeout(
          () => leave("未能确认电视开始播放。", true),
          startupLimit,
        );
        try {
          await Cast.connect(tv.id, url, movie.title, Math.round(pos.current));
        } catch {
          leave("电视未接受播放请求。");
          return;
        }
        if (!active()) return;
        setCastNote("等待电视开始播放");
        let failures = 0,
          busy = false;
        const poll = async () => {
          if (!active() || busy || done.current) return;
          busy = true;
          const cmd = remoteRevision.current;
          try {
            const [status, bytes] = await Promise.all([
              Cast.status(tv.id),
              Media.streamedBytes(base),
            ]);
            if (!active() || cmd !== remoteRevision.current) return;
            failures = 0;
            const wasPlaying = monitor.confirmed;
            const result = monitor.sample(
              status,
              bytes,
              Date.now(),
              pos.current,
              dur.current,
            );
            if (result === "waiting") return;
            if (result === "changed") return leave("电视已切换到其他内容。");
            if (result === "ended") {
              clearInterval(interval);
              endAction.current();
              return;
            }
            if (result === "stopped") return leave("电视已停止播放。");
            if (result === "failed") return leave("电视无法播放此视频。");
            if (result === "timeout")
              return leave(
                wasPlaying
                  ? "电视播放进度长时间未更新。"
                  : "未能确认电视开始播放。",
                true,
              );
            if (!wasPlaying) {
              clearTimeout(deadline);
              rememberReceiver(tv);
              setReady(true);
            }
            setCastNote(result === "buffering" ? "电视缓冲中" : "");
            if (result === "buffering") return;
            pause(result === "paused");
            // Some receivers briefly reset their clock while closing.
            if (status.positionMs > 0)
              progress(status.positionMs, status.durationMs);
          } catch {
            if (active() && cmd === remoteRevision.current && ++failures >= 3)
              leave("与电视的连接已中断。");
          } finally {
            busy = false;
          }
        };
        interval = setInterval(poll, 1300);
        void poll();
      } catch (e) {
        clearTimeout(opening);
        if (!current()) return;
        if (tv) {
          returnToPhone(false, true);
          Alert.alert("投屏失败", errorText(e));
        } else setError(errorText(e));
      }
    }
    void load();
    return () => {
      cancelled = true;
      clearTimeout(opening);
      clearTimeout(deadline);
      clearInterval(interval);
      detach();
    };
  }, [tv, retry, engine, suspended]);
  useEffect(() => {
    if (
      !source ||
      source.session !== session.current ||
      error ||
      paused ||
      ended ||
      tv
    )
      return;
    // Playlist duration and a moving demux clock do not prove a frame was rendered.
    const watchdog = setTimeout(
      () => {
        if (androidHls ? firstFrame.current : advanced.current) return;
        decodeFailed();
      },
      androidHls ? frameTimeout[engine] : soft ? 25000 : 10500,
    );
    return () => clearTimeout(watchdog);
  }, [source, engine, paused, ended, error, tv]);
  useEffect(() => {
    if (!source || ready || error || androidHls) return;
    const id = setTimeout(() => {
      setError(
        "视频打开超时，请检查目录权限、分片完整性，或切换解码方式后重试。",
      );
    }, 20000);
    return () => clearTimeout(id);
  }, [source, ready, error]);
  useEffect(() => {
    if (!timer) return;
    const id = setTimeout(
      () => {
        setTimer(0);
        if (remote.current) void command("PAUSE");
        pause(true);
        display(true);
      },
      Math.max(0, timer - Date.now()),
    );
    return () => clearTimeout(id);
  }, [timer]);
  useEffect(() => {
    if (!show || paused || panel || !ready || tv) return;
    const id = setTimeout(() => display(false), 3900);
    return () => clearTimeout(id);
  }, [show, paused, panel, ready, flash, tv]);
  useEffect(() => {
    const listener = BackHandler.addEventListener("hardwareBackPress", () => {
      if (appLocked) return false;
      back();
      return true;
    });
    return () => listener.remove();
  });
  function back() {
    if (locked) {
      lock(false);
      display(true);
    } else if (immersive) setFullscreen(false);
    else close();
  }
  function decodeFailed() {
    if (failed.current || !live.current) return;
    failed.current = true;
    if (engines.length > 1) {
      setEngines(engines.slice(1));
      return;
    }
    playback.clear(movie.root.id);
    setError(
      androidHls
        ? "未能解码离线视频。请在「选项」中打开所在目录，检查分片是否完整及本地密钥是否存在。"
        : "无法解码视频。请检查文件是否完整，或切换解码方式后重试。",
    );
  }
  function nativeEvent(p: Progress) {
    if (
      tv ||
      !live.current ||
      failed.current ||
      source?.session !== session.current
    )
      return;
    if (p.kind === "background") return suspendLocal();
    if (p.audio) setTracks(p);
    if (p.kind === "error") return decodeFailed();
    if (p.kind === "frame") {
      firstFrame.current = true;
      if (androidHls && hardware) playback.rememberEngine(movie, engine);
      setReady(true);
    }
    if (p.kind === "ended") {
      if (androidHls && !firstFrame.current) return decodeFailed();
      endAction.current();
      return;
    }
    if (p.kind === "playing" && !androidHls) setReady(true);
    if (p.kind === "time" && !done.current) {
      if (androidHls && !firstFrame.current) return;
      if (p.time > 0) advanced.current = true;
      if (!p.time && seek.target > 0 && !advanced.current) return;
      progress(p.time, p.duration);
    }
  }
  async function command(action: "PLAY" | "PAUSE" | "SEEK", target = 0) {
    const targetTV = remote.current;
    if (!targetTV) return;
    const key = ++remoteRevision.current;
    try {
      await Cast.command(targetTV.id, action, Math.round(target));
    } catch (e) {
      if (remoteRevision.current === key)
        Alert.alert("电视未执行操作", errorText(e));
    }
  }
  function toggle() {
    setFlash((x) => x + 1);
    if (ended) return replay();
    if (suspended) {
      setSuspended(false);
      pause(false);
      return;
    }
    if (!ready) return;
    if (tv) void command(paused ? "PLAY" : "PAUSE");
    pause(!paused);
  }
  function jump(ms: number) {
    if ((!ready && !suspended) || !dur.current || done.current) return;
    const target = clamp(Math.round(ms), 0, dur.current - 1);
    setFlash((x) => x + 1);
    progress(target, dur.current);
    if (tv) void command("SEEK", target);
    else setSeek((prev) => ({ target, seekId: prev.seekId + 1 }));
  }
  async function findTV() {
    const id = ++discovery.current;
    const current = () => live.current && discovery.current === id;
    setPanel("cast");
    setCastError("");
    searching(true);
    setDevices([]);
    try {
      await allowLan();
      if (!current()) return;
      const found = await Cast.discover(3000);
      if (current()) setDevices(groupReceivers(found));
    } catch (e) {
      if (current()) setCastError(errorText(e));
    } finally {
      if (current()) searching(false);
    }
  }
  function dismiss() {
    if (panel === "cast") {
      discovery.current++;
      Cast.stopDiscovery();
    }
    setPanel(undefined);
  }
  const gesture = useRef({ start: 0, x: 0, volume: 0, shade: 0, axis: "" }),
    tap = useRef(0);
  const pan = PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      gesture.current = {
        start: pos.current,
        x: e.nativeEvent.locationX,
        volume,
        shade,
        axis: "",
      };
    },
    onPanResponderMove: (_, g) => {
      if (locked) return;
      const v = gesture.current;
      if (!v.axis && Math.max(Math.abs(g.dx), Math.abs(g.dy)) > 12)
        v.axis =
          Math.abs(g.dx) > Math.abs(g.dy)
            ? "time"
            : v.x < videoWidth / 2
              ? "shade"
              : "volume";
      if (v.axis === "time")
        setHint(
          clock(clamp(v.start + g.dx * 240, 0, dur.current)) +
            " / " +
            clock(dur.current),
        );
      if (!tv && v.axis === "volume") {
        const vol = clamp(Math.round(v.volume - g.dy * 0.5), 0, 150);
        setVolume(vol);
        setHint("音量 " + vol + "%");
      }
      if (!tv && v.axis === "shade") {
        const dim = clamp(v.shade + g.dy / 240, 0, 0.8);
        setShade(dim);
        setHint("亮度 " + Math.round((1 - dim) * 100) + "%");
      }
    },
    onPanResponderTerminate: () => setHint(""),
    onPanResponderRelease: (_, g) => {
      setHint("");
      const v = gesture.current;
      if (v.axis === "time") jump(v.start + g.dx * 240);
      if (!v.axis) {
        if (!locked && Date.now() - tap.current < 275) {
          toggle();
          display(true);
          tap.current = 0;
        } else {
          display(!show);
          tap.current = Date.now();
        }
      }
    },
  });
  const buttons = show || paused || !!error || !!tv || !ready;
  const config = JSON.stringify({
    ...source,
    paused,
    rate,
    volume,
    fit,
    hardware: !soft,
    requireFrame: androidHls,
    audio,
    ...seek,
  });
  return (
    <View
      style={{
        flex: 1,
        backgroundColor: immersive ? "black" : C.bg,
        flexDirection: split ? "row" : "column",
        paddingLeft: split ? edges.left : 0,
        paddingRight: split ? edges.right : 0,
        paddingBottom: split ? edges.bottom : 0,
        paddingTop: immersive ? 0 : edges.top,
      }}
    >
      <StatusBar hidden={immersive} barStyle="light-content" />
      <View
        style={{
          width: videoWidth,
          height: videoHeight,
          backgroundColor: "black",
          overflow: "hidden",
        }}
      >
        {!!source && !tv && !suspended && !error && (
          <Video
            key={source.session}
            style={S.absoluteFill}
            config={config}
            onVideo={(e) => nativeEvent(e.nativeEvent)}
          />
        )}
        {!tv && (
          <View
            pointerEvents="none"
            style={[
              S.absoluteFill,
              { backgroundColor: "black", opacity: shade },
            ]}
          />
        )}
        <View {...pan.panHandlers} style={S.absoluteFill} />
        {buttons && !locked && (
          <View
            pointerEvents="box-none"
            style={[
              S.absoluteFill,
              {
                paddingHorizontal: immersive
                  ? Math.max(edges.left, edges.right, 15)
                  : 12,
                paddingTop: immersive ? edges.top : 0,
                paddingBottom: immersive ? Math.max(8, edges.bottom) : 0,
                backgroundColor: "#0004",
                justifyContent: "space-between",
              },
            ]}
          >
            <View pointerEvents="box-none" style={[st.row, { gap: 5 }]}>
              <IconButton
                icon={ArrowLeft}
                label={immersive ? "收起全屏" : "返回"}
                onPress={back}
              />
              <Text numberOfLines={1} style={[st.text, st.fill]}>
                {movie.title}
              </Text>
              {immersive && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={"全屏方向，" + directions[direction]}
                  hitSlop={6}
                  style={[
                    st.row,
                    {
                      backgroundColor: "#111B28CE",
                      borderRadius: 16,
                      gap: 6,
                      paddingVertical: 7,
                      paddingHorizontal: 11,
                    },
                  ]}
                  onPress={() => setPanel("direction")}
                >
                  <DirectionIcon
                    size={16}
                    color={direction === "auto" ? C.text : C.teal}
                  />
                  <Text
                    style={[
                      st.small,
                      {
                        color: direction === "auto" ? C.text : C.teal,
                        fontWeight: "600",
                      },
                    ]}
                  >
                    {directions[direction]}
                  </Text>
                </Pressable>
              )}
              <IconButton
                icon={CastIcon}
                label="投屏"
                color={tv ? C.teal : "white"}
                onPress={tv ? () => setPanel("cast") : findTV}
              />
              <IconButton
                label="选项"
                icon={Ellipsis}
                onPress={() => setPanel("more")}
              />
            </View>
            {error ? (
              <ScrollError
                error={error}
                retry={() => {
                  playback.clear(movie.root.id);
                  prepared.current = undefined;
                  setEngines(playbackOrder(androidHls, hardware));
                  setSuspended(false);
                  setRetry((n) => n + 1);
                  pause(false);
                }}
              />
            ) : !ready && !suspended ? (
              <View style={[st.center, { gap: 8 }]}>
                <ActivityIndicator color={C.teal} />
                <Text style={st.sub}>
                  {tv
                    ? (castNote || "正在连接") + " · " + tv.name
                    : !source && androidHls
                      ? "正在读取本地分片…"
                      : engine === "media3"
                        ? "正在使用 Media3 解码…"
                        : androidHls && soft
                          ? "正在使用 VLC 软件解码…"
                          : "正在打开视频…"}
                </Text>
              </View>
            ) : (
              <View pointerEvents="box-none" style={[st.center, { gap: 4 }]}>
                {tv && (
                  <Text style={st.label}>
                    {ended
                      ? "播放结束"
                      : castNote || (paused ? "电视已暂停" : "正在投屏")}{" "}
                    · {tv.name}
                  </Text>
                )}
                <View
                  pointerEvents="box-none"
                  style={[st.row, st.center, { gap: 22 }]}
                >
                  <IconButton
                    label="后退 10 秒"
                    icon={RotateCcw}
                    size={24}
                    onPress={() => jump(time - 10000)}
                  />
                  <Pressable
                    onPress={toggle}
                    style={[
                      st.center,
                      {
                        height: 56,
                        width: 56,
                        borderRadius: 30,
                        backgroundColor: "#FFFFFF30",
                      },
                    ]}
                    accessibilityLabel={
                      ended ? "重播" : paused ? "播放" : "暂停"
                    }
                  >
                    {ended ? (
                      <RefreshCw color="white" size={28} />
                    ) : paused ? (
                      <Play fill="white" color="white" size={29} />
                    ) : (
                      <Pause fill="white" color="white" size={29} />
                    )}
                  </Pressable>
                  <IconButton
                    label="前进 10 秒"
                    icon={RotateCw}
                    size={24}
                    onPress={() => jump(time + 10000)}
                  />
                </View>
              </View>
            )}
            <View pointerEvents="box-none">
              <SeekBar time={time} duration={duration} seek={jump} />
              <View style={[st.row, { gap: 6 }]}>
                <IconButton
                  label="上一条"
                  size={20}
                  icon={SkipBack}
                  disabled={idx <= 0}
                  onPress={() => move(queue[idx - 1])}
                />
                <IconButton
                  label="下一条"
                  size={20}
                  icon={SkipForward}
                  disabled={!queue[idx + 1]}
                  onPress={() => move(queue[idx + 1])}
                />
                <View style={st.fill} />
                {!tv ? (
                  <>
                    <Pressable
                      onPress={() => setPanel("speed")}
                      style={{ padding: 8 }}
                    >
                      <Text style={st.text}>{rate}×</Text>
                    </Pressable>
                    <IconButton
                      label="选择音轨"
                      icon={AudioLines}
                      onPress={() => setPanel("tracks")}
                    />
                  </>
                ) : (
                  <Pressable onPress={() => returnToPhone(true, true)}>
                    <Text style={st.label}>结束投屏</Text>
                  </Pressable>
                )}
                <IconButton
                  label="防误触锁定"
                  icon={LockOpen}
                  size={18}
                  onPress={() => {
                    lock(true);
                    display(false);
                  }}
                />
                <IconButton
                  label={immersive ? "退出全屏" : "进入全屏"}
                  icon={immersive ? Minimize : Maximize}
                  onPress={() => setFullscreen(!immersive)}
                />
              </View>
            </View>
          </View>
        )}
        {locked && buttons && (
          <View
            style={{
              position: "absolute",
              top: videoHeight / 2 - 20,
              left: Math.max(edges.left, 18),
            }}
          >
            <IconButton
              label="解除防误触"
              bg="#162234dd"
              icon={Lock}
              onPress={() => lock(false)}
            />
          </View>
        )}
        {!!hint && (
          <View pointerEvents="none" style={[S.absoluteFill, st.center]}>
            <Text style={[st.text, st.pill]}>{hint}</Text>
          </View>
        )}
      </View>
      {!immersive && (
        <FlatList
          style={st.fill}
          contentContainerStyle={{
            padding: split ? 12 : 20,
            paddingBottom: edges.bottom + 28,
          }}
          data={queue}
          keyExtractor={(f) => f.uri}
          ListHeaderComponent={
            <>
              <View style={[st.row, { gap: 12 }]}>
                <Text
                  numberOfLines={2}
                  style={[st.section, st.fill, { lineHeight: 26 }]}
                >
                  {movie.title}
                </Text>
                <IconButton
                  label="收藏"
                  icon={Heart}
                  color={favorite ? C.red : C.muted}
                  bg={favorite ? "#482632" : C.panel}
                  onPress={toggleFavorite}
                />
              </View>
              <Text numberOfLines={1} style={[st.sub, { marginTop: 6 }]}>
                {movie.format.toUpperCase()}　·　{sizeLabel(total)}　·　
                {movie.root.name}
              </Text>
              <View style={[st.row, { gap: 8, marginVertical: 19 }]}>
                {(["speed", "tracks", "timer"] as Panel[]).map((m, i) => (
                  <Pressable
                    style={[
                      st.row,
                      st.center,
                      st.pill,
                      st.fill,
                      { paddingHorizontal: 2, gap: 6, paddingVertical: 12 },
                    ]}
                    key={m}
                    disabled={!!tv && i < 2}
                    onPress={() => setPanel(m)}
                  >
                    {i === 0 ? (
                      <FastForward size={17} color={C.teal} />
                    ) : i === 1 ? (
                      <AudioLines size={17} color={C.teal} />
                    ) : (
                      <Timer size={17} color={C.teal} />
                    )}
                    <Text style={st.sub}>
                      {i === 0
                        ? rate + " 倍速"
                        : i === 1
                          ? "切换音轨"
                          : timer
                            ? "计时中"
                            : "定时"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <View style={st.line} />
              <View style={[st.row, { gap: 9, marginVertical: 18 }]}>
                <Text style={[st.section, st.fill]}>播放列表</Text>
                <Text style={st.sub}>
                  {idx + 1} / {queue.length}
                </Text>
              </View>
            </>
          }
          renderItem={({ item: f }) => (
            <Pressable
              style={[st.row, { gap: 13, paddingVertical: 9 }]}
              onPress={() => move(f)}
            >
              <Cover file={f} style={{ width: 100 }} />
              <View style={st.fill}>
                <Text
                  numberOfLines={2}
                  style={[
                    st.text,
                    { color: f.uri === movie.uri ? C.teal : C.text },
                  ]}
                >
                  {f.title}
                </Text>
                <Text style={st.small}>
                  {f.uri === movie.uri ? "正在播放" : f.format.toUpperCase()}
                </Text>
              </View>
            </Pressable>
          )}
        />
      )}
      {panel && (
        <Sheet
          title={titles[panel]}
          close={dismiss}
          orientation={immersive ? direction : "auto"}
        >
          {panel === "direction" && (
            <>
              {(Object.keys(directions) as Direction[]).map((mode) => (
                <Row
                  key={mode}
                  icon={directionIcons[mode]}
                  name={directions[mode]}
                  active={direction === mode}
                  onPress={() => {
                    dismiss();
                    setDirection(mode);
                    setFullscreen(true);
                    display(true);
                    setFlash((x) => x + 1);
                  }}
                />
              ))}
              <Text style={[st.sub, { marginTop: 10 }]}>
                全屏时使用所选方向，退出全屏后恢复系统设置。
              </Text>
            </>
          )}
          {panel === "speed" &&
            [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].map((n) => (
              <Row
                key={n}
                name={n + "×"}
                active={n === rate}
                onPress={() => {
                  setRate(n);
                  dismiss();
                }}
              />
            ))}
          {panel === "timer" &&
            [0, 10, 15, 30, 45, 60, 90].map((n) => (
              <Row
                key={n}
                name={n ? n + " 分钟后暂停" : "关闭定时"}
                active={!n && !timer}
                onPress={() => {
                  setTimer(n ? Date.now() + n * 60000 : 0);
                  dismiss();
                }}
              />
            ))}
          {panel === "more" && (
            <>
              <Row
                icon={DirectionIcon}
                name="全屏方向"
                note={directions[direction]}
                onPress={() => setPanel("direction")}
              />
              <Row
                icon={Repeat1}
                name="单条循环"
                active={repeat}
                onPress={() => loop(!repeat)}
              />
              <Row
                icon={Timer}
                name="定时暂停"
                note={
                  timer
                    ? "本视频将在 " +
                      new Date(timer).toLocaleTimeString() +
                      " 暂停"
                    : undefined
                }
                onPress={() => setPanel("timer")}
              />
              {!tv && (
                <>
                  <Row
                    icon={Expand}
                    name="画面比例"
                    note={fits[fit]}
                    onPress={() =>
                      setFit(
                        fit === "fit"
                          ? "crop"
                          : fit === "crop"
                            ? "fill"
                            : "fit",
                      )
                    }
                  />
                  <Row
                    icon={RefreshCw}
                    name="使用软件解码"
                    note={
                      androidHls
                        ? soft
                          ? "当前使用 VLC 软件解码"
                          : engine === "media3"
                            ? "当前使用 Media3"
                            : "当前使用 VLC 硬件解码"
                        : undefined
                    }
                    active={soft}
                    onPress={() => {
                      setEngines(playbackOrder(androidHls, soft));
                      dismiss();
                    }}
                  />
                  <Row
                    icon={Volume2}
                    name="手势操作"
                    note="双击暂停或继续，左右滑动快进快退。上下滑动时，左侧调画面亮度，右侧调音量。"
                  />
                </>
              )}
              <Row
                name="打开所在目录"
                icon={FolderOpen}
                onPress={() => {
                  dismiss();
                  if (!tv) pause(true);
                  showLocation(movie);
                }}
              />
              <Text style={st.sub} selectable>
                {movie.path}
              </Text>
            </>
          )}
          {panel === "tracks" && (
            <>
              <Text style={ps.label}>音轨</Text>
              {tracks?.audio
                ?.filter((t) => t.id >= 0)
                .map((t) => (
                  <Row
                    key={t.id}
                    name={t.name || "音轨 " + t.id}
                    active={t.id === (audio ?? tracks.audioId)}
                    onPress={() => {
                      setAudio(t.id);
                      dismiss();
                    }}
                  />
                ))}
              {!tracks?.audio?.length && (
                <Text style={st.sub}>未检测到可切换的音轨</Text>
              )}
            </>
          )}
          {panel === "cast" &&
            (tv ? (
              <>
                <Row
                  name={tv.name}
                  note={[tv.model, tv.address].filter(Boolean).join("  ")}
                  icon={TvIcon}
                />
                <Button
                  title={ready ? "结束投屏，切回手机" : "取消连接，切回手机"}
                  onPress={() => returnToPhone(true, true)}
                />
              </>
            ) : (
              <>
                <Text style={[st.sub, { marginVertical: 16 }]}>
                  请让电视与手机连接同一 Wi-Fi，并打开电视上的 DLNA
                  接收功能。请保持映屿在前台，电视需支持原始视频格式。
                </Text>
                {looking ? (
                  <ActivityIndicator color={C.teal} style={{ margin: 20 }} />
                ) : devices.length ? (
                  devices.map((device) => (
                    <Row
                      key={device.id}
                      name={device.name}
                      note={[
                        device.model || device.manufacturer,
                        device.address,
                        device.alternatives?.length ? "备用服务可用" : "",
                      ]
                        .filter(Boolean)
                        .join("  ")}
                      icon={TvIcon}
                      onPress={() => {
                        dismiss();
                        if (done.current) {
                          pos.current = 0;
                          setTime(0);
                          done.current = false;
                          setEnded(false);
                        }
                        setCastNote("");
                        setSuspended(false);
                        setReady(false);
                        setTV(device);
                        pause(false);
                      }}
                    />
                  ))
                ) : (
                  <Text style={[st.text, { marginBottom: 18 }]}>
                    {castError || "暂未找到电视，请检查本地网络权限。"}
                  </Text>
                )}
                {!looking && (
                  <Button
                    title="重新搜索"
                    secondary
                    icon={RefreshCw}
                    onPress={findTV}
                  />
                )}
              </>
            ))}
        </Sheet>
      )}
    </View>
  );
}
function ScrollError({ error, retry }: { error: string; retry: () => void }) {
  return (
    <Pressable
      onPress={retry}
      style={[st.center, { flex: 1, gap: 6, paddingHorizontal: 12 }]}
    >
      <Text
        numberOfLines={3}
        style={[st.sub, { color: C.text, textAlign: "center" }]}
      >
        {error}
      </Text>
      <Text style={st.label}>重新播放</Text>
    </Pressable>
  );
}
const ps = S.create({
  stamp: { fontVariant: ["tabular-nums"], fontSize: 12, color: "white" },
  label: {
    color: C.teal,
    fontSize: 14,
    fontWeight: "600",
    marginTop: 16,
    marginBottom: 8,
  },
});
