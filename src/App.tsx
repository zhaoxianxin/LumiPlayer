import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  FlatList,
  Image,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StatusBar,
  Switch,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from "react-native";
import * as Orientation from "expo-screen-orientation";
import AsyncStorage from "@react-native-async-storage/async-storage";
import { SafeAreaProvider, SafeAreaView } from "react-native-safe-area-context";
import {
  ArrowDownWideNarrow,
  ChevronRight,
  Ellipsis,
  Folder,
  FolderPlus,
  Heart,
  History,
  Info,
  LayoutGrid,
  List,
  MonitorUp,
  Play,
  RefreshCw,
  Search,
  Settings2,
  Trash2,
  Video,
  Wifi,
  X,
  RotateCcw,
  FolderOpen,
} from "./icons";
import { C, st, IconButton, Button, Sheet, Row, Island, Cover } from "./ui";
import { Media, errorText, type TV } from "./native";
import {
  indexMovies,
  clock,
  inbox,
  playlists,
  resume,
  searchMovies,
  sizeLabel,
  type Mark,
  type Movie,
  type Root,
  type Entry,
} from "./media";
import Transfer from "./Transfer";
import Player from "./Player";
import { orientationPolicy, type Direction } from "./layout";
type Settings = {
  resume: boolean;
  next: boolean;
  hardware: boolean;
  direction: Direction;
  grid: boolean;
  sort: "name" | "size" | "recent";
  fav: string[];
  roots: Root[];
  marks: Record<string, Mark>;
};
const initial: Settings = {
  resume: true,
  next: true,
  hardware: true,
  direction: "auto",
  grid: false,
  sort: "recent",
  fav: [],
  roots: [],
  marks: {},
};
const tabs = [
  { name: "视频库", icon: Video },
  { name: "目录", icon: Folder },
  { name: "无线传输", icon: MonitorUp },
  { name: "设置", icon: Settings2 },
];
const sorts = { recent: "最近修改", name: "文件名称", size: "文件大小" };
const warn = (e: unknown) => Alert.alert("操作未完成", errorText(e));
export default function App() {
  return (
    <SafeAreaProvider>
      <Home />
    </SafeAreaProvider>
  );
}
function Home() {
  const [db, setDb] = useState<Settings>(initial),
    [loaded, setLoaded] = useState(false);
  const [sources, setSources] = useState<Record<string, Entry[]>>({}),
    [issues, setIssues] = useState<Record<string, string>>({});
  const [tab, setTab] = useState(0),
    [filter, setFilter] = useState(0),
    [folder, setFolder] = useState<Root>(),
    [q, setQ] = useState(""),
    [search, setSearch] = useState(false);
  const [busy, setBusy] = useState(false),
    [menu, setMenu] = useState<Movie>(),
    [sorting, sortMenu] = useState(false);
  const [watch, setWatch] = useState<{
    movie: Movie;
    queue: Movie[];
    fromStart?: boolean;
    tv?: TV;
    fullscreen?: boolean;
  }>();
  // Only entering/exiting fullscreen or choosing a mode changes the sensor policy.
  // Window resize events and episode changes leave the existing lock in place.
  const isFullscreen = !!watch?.fullscreen;
  const didOwnScreen = useRef(false);
  useEffect(() => {
    if (!isFullscreen && !didOwnScreen.current) return;
    didOwnScreen.current = isFullscreen;
    let cancelled = false;
    const apply = async () => {
      const left =
        isFullscreen &&
        db.direction === "landscape" &&
        (await Orientation.getOrientationAsync()) ===
          Orientation.Orientation.LANDSCAPE_LEFT;
      if (cancelled) return;
      const mode = orientationPolicy(
        isFullscreen,
        db.direction,
        left,
        Platform.OS === "android",
      );
      await Orientation.lockAsync(Orientation.OrientationLock[mode]);
    };
    // Let the iOS presentation controller dismiss the sheet before rotating.
    const id = setTimeout(
      () =>
        void apply().catch((e) => {
          if (cancelled) return;
          if (isFullscreen && db.direction !== "auto")
            save({ direction: "auto" });
          Alert.alert("无法切换屏幕方向", errorText(e));
        }),
      isFullscreen && Platform.OS === "ios" ? 320 : 0,
    );
    return () => {
      cancelled = true;
      clearTimeout(id);
    };
  }, [isFullscreen, db.direction]);
  useEffect(
    () => () => {
      if (didOwnScreen.current) void Orientation.unlockAsync().catch(() => {});
    },
    [],
  );
  const { width } = useWindowDimensions(),
    columns = db.grid ? (width > 720 ? 4 : 2) : 1;
  const state = useRef(initial),
    revision = useRef(0);
  function save(patch: Partial<Settings>) {
    const next = { ...state.current, ...patch };
    state.current = next;
    setDb(next);
    AsyncStorage.setItem("lumi-library-v1", JSON.stringify(next)).catch(warn);
  }
  async function scan(roots = state.current.roots) {
    const n = ++revision.current;
    setBusy(true);
    const out: Record<string, Entry[]> = {},
      bad: Record<string, string> = {};
    for (const root of [inbox, ...roots]) {
      try {
        out[root.id] = await Media.scan(root.id);
      } catch (e) {
        bad[root.id] = errorText(e);
      }
      if (revision.current !== n) return;
    }
    setIssues(bad);
    setSources(out);
    setBusy(false);
    setLoaded(true);
  }
  async function refreshInbox() {
    try {
      const data = await Media.scan(inbox.id);
      setSources((prev) => ({ ...prev, inbox: data }));
    } catch (e) {
      warn(e);
    }
  }
  useEffect(() => {
    AsyncStorage.getItem("lumi-library-v1")
      .then((v) => {
        if (v) {
          state.current = { ...initial, ...JSON.parse(v) };
          setDb(state.current);
        }
      })
      .catch(warn)
      .finally(() => scan());
  }, []);
  useEffect(() => {
    const on = AppState.addEventListener("change", (s) => {
      if (s === "active" && !watch && loaded && tab !== 2 && !busy) void scan();
    });
    return () => on.remove();
  }, [!!watch, loaded, tab, busy]);
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (watch) return false;
      if (search) {
        setSearch(false);
        setQ("");
        return true;
      }
      if (folder) {
        changeTab(1);
        return true;
      }
      if (tab || filter) {
        changeTab(0);
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [tab, filter, search, folder, watch]);
  const roots = [inbox, ...db.roots];
  const all = useMemo(() => {
    const map = new Map<string, Movie>();
    for (const root of roots)
      for (const file of indexMovies(root, sources[root.id] || []))
        map.set(file.uri, file);
    return [...map.values()];
  }, [sources, db.roots]);
  const history = useMemo(
    () =>
      all
        .filter((f) => db.marks[f.uri])
        .sort((a, b) => db.marks[b.uri].at - db.marks[a.uri].at),
    [all, db.marks],
  );
  const list = useMemo(() => {
    const items = folder
      ? all.filter((f) => f.root.id === folder.id)
      : filter === 2
        ? history
        : filter === 1
          ? all.filter((f) => db.fav.includes(f.uri))
          : all;
    const sorted = searchMovies(items, q, db.sort);
    return filter === 2
      ? sorted.sort((a, b) => db.marks[b.uri].at - db.marks[a.uri].at)
      : sorted;
  }, [all, history, filter, folder, q, db.fav, db.sort]);
  const recent = history.find((f) => resume(db.marks[f.uri]) > 0);
  function changeTab(i: number, root?: Root) {
    setTab(i);
    setSearch(false);
    setQ("");
    setFolder(root);
    setFilter(0);
  }
  async function pick() {
    try {
      const dir = await Media.pick();
      if (!dir) return;
      const updated = [
        ...state.current.roots.filter((r) => r.id !== dir.id),
        dir,
      ];
      save({ roots: updated });
      changeTab(0, dir);
      await scan(updated);
    } catch (e) {
      warn(e);
    }
  }
  function forget(dir: Root) {
    Alert.alert(
      "移除「" + dir.name + "」？",
      "仅停止扫描，不会删除手机上的文件。",
      [
        { text: "取消" },
        {
          text: "移除",
          style: "destructive",
          onPress: async () => {
            try {
              await Media.forget(dir.id);
              const updated = db.roots.filter((r) => r.id !== dir.id);
              save({ roots: updated });
              await scan(updated);
            } catch (e) {
              warn(e);
            }
          },
        },
      ],
    );
  }
  function favorite(f: Movie) {
    const fav = state.current.fav;
    save({
      fav: fav.includes(f.uri)
        ? fav.filter((x) => x !== f.uri)
        : [f.uri, ...fav],
    });
  }
  function mark(f: Movie, m: Mark) {
    const marks = { ...state.current.marks, [f.uri]: m };
    const keys = Object.keys(marks);
    if (keys.length > 600)
      delete marks[keys.sort((a, b) => marks[a].at - marks[b].at)[0]];
    save({ marks });
  }
  function open(movie: Movie, fromStart = false) {
    setMenu(undefined);
    setWatch({
      movie,
      queue: list.some((item) => item.uri === movie.uri) ? list : [movie],
      fromStart,
    });
  }
  function remove(file: Movie) {
    setMenu(undefined);
    Alert.alert(
      "删除接收的文件？",
      file.path +
        " 将从手机永久删除。" +
        (playlists.includes(file.format) ? "仅删除清单，保留分片。" : ""),
      [
        { text: "取消" },
        {
          text: "删除",
          style: "destructive",
          onPress: async () => {
            try {
              await Media.remove(file.uri);
              await refreshInbox();
            } catch (e) {
              warn(e);
            }
          },
        },
      ],
    );
  }
  const setting = (key: "resume" | "hardware" | "next") => (
    <Switch
      value={db[key]}
      trackColor={{ true: C.teal, false: "#394453" }}
      thumbColor={db[key] ? "#F1FFFC" : "#D1DEEB"}
      onValueChange={(v) => save({ [key]: v })}
    />
  );
  if (watch)
    return (
      <Player
        key={watch.movie.uri}
        movie={watch.movie}
        files={sources[watch.movie.root.id] || []}
        queue={watch.queue}
        start={
          db.resume && !watch.fromStart ? resume(db.marks[watch.movie.uri]) : 0
        }
        hardware={db.hardware}
        autoNext={db.next}
        favorite={db.fav.includes(watch.movie.uri)}
        toggleFavorite={() => favorite(watch.movie)}
        close={() => setWatch(undefined)}
        mark={(m) => mark(watch.movie, m)}
        initialTV={watch.tv}
        immersive={isFullscreen}
        direction={db.direction}
        setDirection={(direction) => save({ direction })}
        setFullscreen={(fullscreen) =>
          setWatch((current) =>
            current ? { ...current, fullscreen } : undefined,
          )
        }
        change={(movie, fromStart, tv) =>
          setWatch((current) =>
            current ? { ...current, movie, fromStart, tv } : undefined,
          )
        }
      />
    );
  const noVideos = loaded && !all.length && !folder && !db.roots.length;
  return (
    <SafeAreaView style={st.page}>
      <StatusBar barStyle="light-content" />
      <View style={st.head}>
        {tab === 0 && search ? (
          <>
            <Search color={C.muted} size={22} />
            <TextInput
              autoFocus
              placeholder="搜索视频、格式或目录"
              value={q}
              onChangeText={setQ}
              placeholderTextColor={C.muted}
              style={[st.fill, st.text, { fontSize: 17 }]}
            />
            <IconButton
              label="关闭搜索"
              icon={X}
              onPress={() => {
                setSearch(false);
                setQ("");
              }}
            />
          </>
        ) : (
          <>
            {tab === 0 && !folder && (
              <Image
                source={require("../assets/icon.png")}
                style={{ width: 34, height: 34, borderRadius: 11 }}
              />
            )}
            {folder && (
              <IconButton
                label="返回目录"
                icon={X}
                onPress={() => changeTab(1)}
              />
            )}
            <Text style={[st.title, st.fill]} numberOfLines={1}>
              {folder?.name || (tab === 0 ? "映屿" : tabs[tab].name)}
            </Text>
            {tab === 0 && (
              <IconButton
                icon={Search}
                label="搜索"
                onPress={() => setSearch(true)}
              />
            )}
            {tab <= 1 && (
              <IconButton
                icon={tab === 1 ? RefreshCw : FolderPlus}
                label={tab === 1 ? "重新扫描" : "添加目录"}
                onPress={tab === 1 ? () => scan() : pick}
                bg={C.panel}
                size={21}
              />
            )}
          </>
        )}
      </View>
      {!loaded ? (
        <View style={[st.fill, st.center]}>
          <ActivityIndicator color={C.teal} />
          <Text style={[st.sub, { marginTop: 12 }]}>正在扫描目录…</Text>
        </View>
      ) : tab === 0 ? (
        noVideos && !search ? (
          <ScrollView
            contentContainerStyle={{
              paddingHorizontal: 22,
              paddingBottom: 20,
              flexGrow: 1,
              justifyContent: "center",
              maxWidth: 590,
              width: "100%",
              alignSelf: "center",
            }}
          >
            <View
              style={{
                width: "100%",
                aspectRatio: 1.57,
                borderRadius: 26,
                overflow: "hidden",
              }}
            >
              <Island />
            </View>
            <View
              style={{
                alignItems: "center",
                gap: 9,
                marginTop: 8,
                marginBottom: 29,
              }}
            >
              <Text style={[st.title, { fontSize: 23 }]}>你的私人放映室</Text>
              <Text style={[st.sub, { fontSize: 14, textAlign: "center" }]}>
                添加一个目录，自动整理里面的视频
              </Text>
            </View>
            <Button icon={FolderPlus} title="添加视频目录" onPress={pick} />
            <Button
              secondary
              icon={MonitorUp}
              title="从电脑传入"
              onPress={() => changeTab(2)}
              style={{ marginTop: 12 }}
            />
            <Text style={[st.small, { textAlign: "center", marginTop: 23 }]}>
              支持 MP4、MKV、AVI、MOV、M3U8 等格式
            </Text>
          </ScrollView>
        ) : (
          <FlatList
            key={columns}
            numColumns={columns}
            data={list}
            keyExtractor={(x) => x.uri}
            contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 34 }}
            keyboardShouldPersistTaps="handled"
            refreshControl={
              <RefreshControl
                refreshing={busy}
                onRefresh={() => scan()}
                tintColor={C.teal}
              />
            }
            ListHeaderComponent={
              <>
                {!folder && !search && (
                  <View style={[st.row, { gap: 9, paddingVertical: 9 }]}>
                    {["全部", "收藏", "历史"].map((name, i) => (
                      <Pressable
                        key={i}
                        style={[
                          st.pill,
                          {
                            backgroundColor: i === filter ? C.teal : C.panel,
                            paddingHorizontal: 19,
                          },
                        ]}
                        onPress={() => setFilter(i)}
                      >
                        <Text
                          style={[
                            st.label,
                            { color: i === filter ? "#093329" : C.muted },
                          ]}
                        >
                          {name}
                        </Text>
                      </Pressable>
                    ))}
                  </View>
                )}
                {Object.keys(issues).length > 0 && (
                  <Pressable onPress={() => changeTab(1)}>
                    <Text
                      style={[st.sub, { color: C.red, paddingVertical: 8 }]}
                    >
                      部分目录读取失败，点此检查授权
                    </Text>
                  </Pressable>
                )}
                {recent && !search && !folder && !filter && (
                  <Pressable
                    style={[
                      st.row,
                      st.block,
                      { marginTop: 14, gap: 14, padding: 14 },
                    ]}
                    onPress={() => open(recent)}
                  >
                    <Cover file={recent} large style={{ width: "36%" }} />
                    <View style={st.fill}>
                      <Text style={st.label}>继续播放</Text>
                      <Text
                        numberOfLines={1}
                        style={[st.text, { marginTop: 4 }]}
                      >
                        {recent.title}
                      </Text>
                      <Text style={st.small}>
                        已看至 {clock(db.marks[recent.uri].time)}
                      </Text>
                    </View>
                    <Play color={C.teal} fill={C.teal} size={23} />
                  </Pressable>
                )}
                <View style={[st.row, { marginVertical: 8 }]}>
                  <Text style={[st.sub, st.fill]}>共 {list.length} 个视频</Text>
                  {filter !== 2 && (
                    <Pressable
                      onPress={() => sortMenu(true)}
                      style={[st.row, { gap: 5, marginRight: 10 }]}
                    >
                      <ArrowDownWideNarrow size={16} color={C.muted} />
                      <Text style={st.sub}>{sorts[db.sort]}</Text>
                    </Pressable>
                  )}
                  <IconButton
                    label="切换布局"
                    icon={db.grid ? List : LayoutGrid}
                    size={19}
                    color={C.muted}
                    onPress={() => save({ grid: !db.grid })}
                  />
                </View>
              </>
            }
            ListEmptyComponent={
              <View style={[st.center, { paddingTop: 74, gap: 16 }]}>
                {busy ? (
                  <ActivityIndicator color={C.teal} />
                ) : (
                  <>
                    <FolderOpen size={50} color={C.muted} strokeWidth={1.3} />
                    <Text style={st.sub}>
                      {q
                        ? "没有匹配的视频"
                        : filter === 1
                          ? "还没有收藏"
                          : filter === 2
                            ? "还没有播放记录"
                            : "此目录暂未发现视频"}
                    </Text>
                    {!filter && !q && (
                      <Button
                        secondary
                        title="重新扫描"
                        icon={RefreshCw}
                        onPress={() => scan()}
                      />
                    )}
                  </>
                )}
              </View>
            }
            renderItem={({ item: f, index }) => {
              const m = db.marks[f.uri];
              return (
                <Pressable
                  onPress={() => open(f)}
                  onLongPress={() => setMenu(f)}
                  style={({ pressed }) => [
                    db.grid
                      ? {
                          width: (100 / columns + "%") as "50%",
                          paddingHorizontal: 5,
                          paddingBottom: 17,
                        }
                      : [
                          st.row,
                          {
                            gap: 13,
                            paddingVertical: 11,
                            borderTopColor: C.line,
                            borderTopWidth: index ? 0.5 : 0,
                          },
                        ],
                    { opacity: pressed ? 0.65 : 1 },
                  ]}
                >
                  <View style={{ width: db.grid ? "100%" : "34%" }}>
                    <Cover file={f} style={{ width: "100%" }} />
                    {!!m?.duration && (
                      <View
                        style={{
                          height: 3,
                          position: "absolute",
                          bottom: 0,
                          left: "6%",
                          right: "6%",
                          backgroundColor: "#35465B",
                        }}
                      >
                        <View
                          style={{
                            height: 3,
                            width: `${Math.min(100, (m.time / m.duration) * 100)}%`,
                            backgroundColor: C.teal,
                          }}
                        />
                      </View>
                    )}
                  </View>
                  <View
                    style={[
                      st.row,
                      {
                        flex: db.grid ? undefined : 1,
                        marginTop: db.grid ? 8 : 0,
                      },
                    ]}
                  >
                    <View style={st.fill}>
                      <Text
                        style={[st.text, { fontWeight: "600" }]}
                        numberOfLines={2}
                      >
                        {f.title}
                      </Text>
                      <Text
                        style={[st.small, { marginTop: 5 }]}
                        numberOfLines={1}
                      >
                        {f.format.toUpperCase()}　
                        {m?.done
                          ? "已看完"
                          : m && resume(m)
                            ? "已看 " + clock(m.time)
                            : playlists.includes(f.format)
                              ? "离线清单"
                              : sizeLabel(f.size)}
                      </Text>
                    </View>
                    <IconButton
                      label="视频选项"
                      icon={Ellipsis}
                      color={C.muted}
                      size={20}
                      onPress={() => setMenu(f)}
                    />
                  </View>
                </Pressable>
              );
            }}
          />
        )
      ) : tab === 1 ? (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: 21,
            paddingBottom: 40,
            gap: 16,
          }}
        >
          <Text style={st.sub}>仅扫描你选择的文件夹，包括其中的子目录。</Text>
          <View style={st.block}>
            {roots.map((root, i) => (
              <View key={root.id}>
                {i > 0 && <View style={st.line} />}
                <Row
                  icon={i ? Folder : Wifi}
                  name={root.name}
                  note={
                    issues[root.id]
                      ? "访问失败，请重新授权"
                      : all.filter((f) => f.root.id === root.id).length +
                        " 个视频"
                  }
                  onPress={() => changeTab(0, root)}
                  tail={
                    i ? (
                      <IconButton
                        label="移除目录"
                        icon={Trash2}
                        size={18}
                        onPress={() => forget(root)}
                        color={C.muted}
                      />
                    ) : (
                      <ChevronRight color={C.muted} size={19} />
                    )
                  }
                />
              </View>
            ))}
          </View>
          <Button title="添加视频目录" icon={FolderPlus} onPress={pick} />
          {busy && <ActivityIndicator color={C.teal} />}
          <View style={[st.block, { paddingVertical: 17, gap: 8 }]}>
            <Text style={st.text}>扫描 UC 下载的视频</Text>
            <Text style={st.sub}>
              选择 UCDownloads 下包含 .m3u8
              清单和分片的文件夹。若系统限制访问，请先在 UC
              中将完整目录导出到可访问的位置。
            </Text>
          </View>
        </ScrollView>
      ) : tab === 2 ? (
        <Transfer refresh={refreshInbox} />
      ) : (
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: 21,
            gap: 14,
            paddingBottom: 30,
          }}
        >
          <Text style={st.sub}>播放偏好</Text>
          <View style={st.block}>
            <Row
              name="记住播放位置"
              note="下次打开时从上次位置继续"
              tail={setting("resume")}
            />
            <View style={st.line} />
            <Row
              name="自动连播"
              note="按当前列表顺序播放下一条"
              tail={setting("next")}
            />
            <View style={st.line} />
            <Row
              name="硬件解码"
              note="出现黑屏或花屏时可尝试关闭"
              tail={setting("hardware")}
            />
          </View>
          <Text style={st.sub}>媒体库</Text>
          <View style={st.block}>
            <Row
              name="播放历史"
              icon={History}
              note={history.length + " 条记录"}
              onPress={() => {
                changeTab(0);
                setFilter(2);
              }}
            />
            <View style={st.line} />
            <Row
              name="清空播放记录"
              icon={RotateCcw}
              onPress={() =>
                Alert.alert(
                  "清空所有播放记录？",
                  "会同时清除续播位置，保留文件与收藏。",
                  [
                    { text: "取消" },
                    {
                      text: "清空",
                      style: "destructive",
                      onPress: () => save({ marks: {} }),
                    },
                  ],
                )
              }
            />
          </View>
          <View style={st.block}>
            <Row
              icon={Info}
              name="映屿 1.0.0"
              note="VLC 播放内核 · 数据仅保存在设备上"
              onPress={() =>
                Alert.alert(
                  "关于映屿",
                  "播放内核来自 VideoLAN 的 libVLC / MobileVLCKit（LGPL 2.1）。电视投屏使用 DLNA，播放格式由电视决定。\n\n仅在可信 Wi-Fi 中开启接收或投屏。",
                )
              }
            />
          </View>
        </ScrollView>
      )}
      <View
        style={[
          st.row,
          {
            borderTopWidth: 0.5,
            borderColor: C.line,
            paddingTop: 9,
            paddingBottom: 7,
          },
        ]}
      >
        {tabs.map(({ name, icon: Icon }, i) => (
          <Pressable
            key={i}
            accessibilityRole="tab"
            accessibilityState={{ selected: i === tab }}
            onPress={() => changeTab(i)}
            style={[st.fill, st.center, { gap: 4, paddingVertical: 3 }]}
          >
            <Icon
              size={23}
              strokeWidth={i === tab ? 2.4 : 1.8}
              color={i === tab ? C.teal : C.muted}
            />
            <Text
              style={{
                fontSize: 11,
                fontWeight: "600",
                color: i === tab ? C.teal : C.muted,
              }}
            >
              {name}
            </Text>
          </Pressable>
        ))}
      </View>
      {sorting && (
        <Sheet title="排序方式" close={() => sortMenu(false)}>
          {(Object.keys(sorts) as Array<Settings["sort"]>).map((key) => (
            <Row
              key={key}
              name={sorts[key]}
              active={key === db.sort}
              onPress={() => {
                save({ sort: key });
                sortMenu(false);
              }}
            />
          ))}
        </Sheet>
      )}
      {menu && (
        <Sheet title={menu.title} close={() => setMenu(undefined)}>
          <Text selectable style={[st.sub, { marginVertical: 13 }]}>
            {menu.root.name} / {menu.path}
            {"\n"}
            {sizeLabel(menu.size)}　
            {menu.modified ? new Date(menu.modified).toLocaleDateString() : ""}
          </Text>
          <Row name="从头播放" icon={Play} onPress={() => open(menu, true)} />
          <Row
            name={db.fav.includes(menu.uri) ? "取消收藏" : "加入收藏"}
            icon={Heart}
            onPress={() => {
              favorite(menu);
              setMenu(undefined);
            }}
          />
          {!!db.marks[menu.uri] && (
            <Row
              name="移除播放记录"
              icon={History}
              onPress={() => {
                const marks = { ...db.marks };
                delete marks[menu.uri];
                save({ marks });
                setMenu(undefined);
              }}
            />
          )}
          {menu.root.id === inbox.id && (
            <Row
              name="删除本机接收的文件"
              icon={Trash2}
              color={C.red}
              onPress={() => remove(menu)}
            />
          )}
        </Sheet>
      )}
    </SafeAreaView>
  );
}
