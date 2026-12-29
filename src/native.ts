import { requireNativeModule, requireNativeView } from "expo";
import {
  PermissionsAndroid,
  Platform,
  type Permission,
  type ViewProps,
} from "react-native";
import type { Root, Entry } from "./media";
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
  pick(): Promise<Root | null>;
  forget(id: string): Promise<void>;
  scan(id: string): Promise<Entry[]>;
  read(uri: string): Promise<string>;
  preview(
    uri: string,
    stamp: number,
  ): Promise<{ cover: string; duration: number }>;
  publish(json: string, lan: boolean): Promise<string>;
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
  status(id: string): Promise<{
    state: string;
    positionMs: number;
    durationMs: number;
    mediaUrl?: string;
  }>;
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
