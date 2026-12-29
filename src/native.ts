import { requireNativeModule, requireNativeView } from "expo";
import {
  Alert,
  PermissionsAndroid,
  Platform,
  type Permission,
  type ViewProps,
} from "react-native";
import type { Root, Movie } from "./media";
import type { Listing } from "./catalog";
import type { CastStatus } from "./cast";
export type TV = {
  id: string;
  name: string;
  address: string;
  manufacturer: string;
  model: string;
};
export type Track = { id: number; name: string };
export type Progress = {
  kind: string;
  time: number;
  duration: number;
  audio?: Track[];
  audioId?: number;
};
export type Receipt = { name: string; size: number };
export const Video = requireNativeView<
  ViewProps & {
    config: string;
    onVideo: (e: { nativeEvent: Progress }) => void;
  }
>("LumiPlayer");
export const Media = requireNativeModule<{
  hasPattern(): Promise<boolean>;
  verifyPattern(pattern: string): Promise<boolean>;
  savePattern(previous: string, next: string): Promise<boolean>;
  lockScreenReady(): Promise<void>;
  addListener(event: "onScreenOff", fn: () => void): { remove(): void };
  pick(): Promise<Root | null>;
  forget(id: string): Promise<void>;
  listing: Listing;
  readCatalog(id: string): Promise<string | null>;
  writeCatalog(id: string, value: string): Promise<void>;
  read(uri: string): Promise<string>;
  preview(
    uri: string,
    stamp: number,
  ): Promise<{ cover: string; duration: number }>;
  openPlaylist(json: string): Promise<string>;
  openFolder(id: string, token: string, path: string): Promise<void>;
  publish(json: string, lan: boolean): Promise<string>;
  streamedBytes(base: string): Promise<number>;
  unpublish(): Promise<void>;
  startUpload(html: string): Promise<string>;
  stopUpload(): Promise<void>;
  remove(uri: string): Promise<void>;
  addListener(
    event: "onReceive",
    fn: (value: Receipt) => void,
  ): { remove(): void };
}>("LumiMedia");
export const Cast = requireNativeModule<{
  discover(ms: number): Promise<TV[]>;
  stopDiscovery(): void;
  connect(id: string, url: string, title: string, ms: number): Promise<void>;
  command(id: string, key: string, ms: number): Promise<void>;
  status(id: string): Promise<CastStatus>;
}>("LumiCast");
export async function allowLan() {
  if (Platform.OS === "android" && Number(Platform.Version) >= 37) {
    const grant = await PermissionsAndroid.request(
      "android.permission.ACCESS_LOCAL_NETWORK" as Permission,
      {
        title: "允许访问本地网络",
        message: "映屿使用 Wi-Fi 接收视频、发现和控制附近电视。",
        buttonPositive: "继续",
        buttonNegative: "取消",
      },
    );
    if (grant !== PermissionsAndroid.RESULTS.GRANTED)
      throw Error("请在系统设置里允许映屿访问本地网络。");
  }
}
export const errorText = (e: unknown) =>
  String(e instanceof Error ? e.message : e)
    .split(/Caused by: |→ Caused by: /)
    .at(-1)!
    .replace(/^([\w.$]+Exception: )/, "");

export function showLocation(movie: Movie) {
  const folder = movie.path.slice(0, movie.path.lastIndexOf("/") + 1);
  // Wait for the option sheet to leave the presentation stack.
  setTimeout(
    () =>
      void Media.openFolder(movie.root.id, movie.directory ?? "", folder).catch(
        () => {
          Alert.alert(
            "所在目录",
            movie.root.name +
              " / " +
              movie.path +
              "\n\n系统未能打开此目录，请在文件管理器中按以上路径查看。",
          );
        },
      ),
    Platform.OS === "ios" ? 400 : 100,
  );
}
