export type Root = { id: string; name: string };
export type Entry = {
  uri: string;
  path: string;
  size: number;
  modified: number;
};
export type Movie = Entry & { root: Root; title: string; format: string };
export type Asset = {
  key: string;
  mime: string;
  uri?: string;
  text?: string;
  size: number;
};
export const inbox: Root = { id: "inbox", name: "无线接收" };
export const videos =
  "mp4 m4v mkv webm mov qt avi flv f4v mpg mpeg m2v vob ts mts m2ts m3u8 m3u 3gp 3g2 wmv asf rm rmvb ogv ogm divx mxf dv hevc h264 h265 av1 y4m dat".split(
    " ",
  );
const localResources = new Set([
  ...videos,
  ..."m4s key bin aac m4a jpg png jpeg partts".split(" "),
]);
export const playlists = ["m3u8", "m3u"];
export const ext = (s: string) =>
  s.split("/").pop()!.split(".").pop()!.toLowerCase();
export const base = (s: string) => s.slice(0, s.lastIndexOf("/") + 1);
export const stem = (s: string) =>
  s
    .split("/")
    .pop()!
    .replace(/\.[^.]+$/, "");
export const clock = (ms: number) => {
  const sec = Math.floor(Math.max(0, ms || 0) / 1000),
    pad = (n: number) => String(n).padStart(2, "0");
  return (
    (sec >= 3600 ? Math.floor(sec / 3600) + ":" : "") +
    pad(Math.floor(sec / 60) % 60) +
    ":" +
    pad(sec % 60)
  );
};
export const sizeLabel = (n: number) =>
  n > 1073741823
    ? (n / 1073741824).toFixed(2) + " GB"
    : n >= 1048576
      ? (n / 1048576).toFixed(1) + " MB"
      : n > 0
        ? Math.ceil(n / 1024) + " KB"
        : "未知大小";
export function indexMovies(root: Root, files: Entry[]): Movie[] {
  const hlsDirs = files
    .filter((x) => playlists.includes(ext(x.path)))
    .map((x) => base(x.path));
  const segments = new Map<string, number>();
  for (const f of files)
    if (ext(f.path) === "ts")
      segments.set(base(f.path), (segments.get(base(f.path)) || 0) + 1);
  return files
    .filter((f) => {
      const format = ext(f.path);
      if (!videos.includes(format)) return false;
      if (
        format === "ts" &&
        hlsDirs.some((d) => base(f.path).startsWith(d)) &&
        ((segments.get(base(f.path)) || 0) > 1 || /\d+\.ts$/i.test(f.path))
      )
        return false;
      return true;
    })
    .map((f) => {
      const format = ext(f.path),
        name = stem(f.path);
      return {
        ...f,
        root,
        format,
        title:
          playlists.includes(format) &&
          /^(index|playlist|local|master|video|0)$/i.test(name)
            ? f.path.split("/").at(-2) || root.name
            : name,
      };
    });
}
const mimes: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mkv: "video/x-matroska",
  avi: "video/x-msvideo",
  mov: "video/quicktime",
  webm: "video/webm",
  flv: "video/x-flv",
  wmv: "video/x-ms-wmv",
  mpg: "video/mpeg",
  mpeg: "video/mpeg",
  ts: "video/mp2t",
  m2ts: "video/mp2t",
  m4s: "video/iso.segment",
  m3u8: "application/vnd.apple.mpegurl",
  m3u: "application/vnd.apple.mpegurl",
  aac: "audio/aac",
  "3gp": "video/3gpp",
};
function normalize(path: string) {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/").normalize("NFC");
}
/** Resolve only items that appeared in the selected folder's native scan. Never fetch a playlist URL. */
function resolver(files: Entry[]) {
  const paths = new Map<string, Entry>(),
    names = new Map<string, Entry[]>();
  for (const file of files) {
    const path = normalize(file.path);
    paths.set(path, file);
    const name = path.split("/").pop()!;
    const group = names.get(name) || [];
    group.push(file);
    names.set(name, group);
  }
  return (ref: string, owner: Entry) => {
    let decoded = ref.split(/[?#]/)[0].replace(/\\/g, "/");
    try {
      decoded = decodeURIComponent(decoded);
    } catch {}
    const suffix = decoded.replace(/^[\w+.-]+:\/{2}[^/]*/, "");
    const name = normalize(suffix).split("/").pop()!;
    const local = base(owner.path);
    for (const path of [
      local + suffix,
      suffix,
      local + name,
      local + stem(owner.path) + "/" + name,
    ]) {
      const f = paths.get(normalize(path));
      if (f) return f;
    }
    const candidates = names.get(name) || [];
    const near = candidates.filter((f) => f.path.startsWith(local));
    if (near.length === 1) return near[0];
    if (candidates.length === 1) return candidates[0];
    const matching = candidates.filter((f) =>
      normalize(suffix).endsWith("/" + normalize(f.path)),
    );
    if (matching.length === 1) return matching[0];
    throw Error(
      (candidates.length ? "找到多个同名文件，无法定位" : "缺少本地文件") +
        "「" +
        name +
        "」。请添加包含清单、分片和密钥的完整目录。",
    );
  };
}
export async function buildAssets(
  video: Entry,
  files: Entry[],
  read: (uri: string) => Promise<string>,
) {
  const assets: Asset[] = [],
    known = new Map<string, string>(),
    active = new Set<string>();
  const resolve = resolver(
    playlists.includes(ext(video.path))
      ? files.filter((f) => localResources.has(ext(f.path)))
      : [],
  );
  let duration = 0,
    total = 0;
  async function add(f: Entry, depth = 0): Promise<string> {
    if (active.has(f.uri) || depth > 12)
      throw Error("播放清单循环引用或嵌套过深");
    const existing = known.get(f.uri);
    if (existing) return existing;
    const format = ext(f.path),
      hls = playlists.includes(format);
    const key =
      assets.length +
      "." +
      (hls ? "m3u8" : /^[a-z0-9]{1,8}$/.test(format) ? format : "bin");
    const asset: Asset = {
      key,
      mime: mimes[format] || "application/octet-stream",
      size: f.size,
    };
    known.set(f.uri, key);
    assets.push(asset);
    if (!hls) {
      asset.uri = f.uri;
      total += f.size;
      return key;
    }
    active.add(f.uri);
    const source = (await read(f.uri)).replace(/^\uFEFF/, "").trim();
    if (!source.startsWith("#EXTM3U") || !source.includes("#EXT"))
      throw Error("无法识别此清单。请确认文件是完整的本地 HLS 视频。");
    let count = 0,
      length = 0;
    const lines: string[] = [];
    for (const raw of source.split(/\r?\n/)) {
      let line = raw.trim();
      if (/^#EXT-X-MEDIA:.*\bTYPE=(SUBTITLES|CLOSED-CAPTIONS)\b/i.test(line))
        continue;
      if (line.startsWith("#EXT-X-STREAM-INF:"))
        line = line.replace(
          /,(?:SUBTITLES|CLOSED-CAPTIONS)=(?:"[^"]*"|[^,]+)/gi,
          "",
        );
      const dur = /^#EXTINF:([\d.]+)/.exec(line);
      if (dur) length += Number(dur[1]) || 0;
      if (
        /^#EXT-X-(SESSION-)?KEY:/.test(line) &&
        !/(?:^|[:,])METHOD=(NONE|AES-128)(?:,|$)/.test(line)
      )
        throw Error("此视频使用受保护的加密格式，请在原应用播放。");
      if (line && !line.startsWith("#")) {
        line = await add(resolve(line, f), depth + 1);
        count++;
      } else if (line.startsWith("#EXT") && line.includes("URI=")) {
        const refs = [...line.matchAll(/\bURI=(?:"([^"]+)"|([^,\s]+))/g)];
        if (!refs.length) throw Error("清单资源地址格式错误");
        for (const match of refs)
          line = line.replace(
            match[0],
            'URI="' +
              (await add(resolve(match[1] || match[2], f), depth + 1)) +
              '"',
          );
      }
      lines.push(line);
    }
    if (!count) throw Error("清单中没有找到可播放的分片");
    if (length && !lines.includes("#EXT-X-ENDLIST"))
      lines.push("#EXT-X-ENDLIST");
    duration = Math.max(duration, Math.round(length * 1000));
    asset.text = lines.join("\n") + "\n";
    active.delete(f.uri);
    return key;
  }
  const first = await add(video);
  return { assets, first, duration, total };
}
export type Mark = {
  time: number;
  duration: number;
  at: number;
  done: boolean;
};
export function resume(mark?: Mark) {
  return mark &&
    !mark.done &&
    mark.time > 3000 &&
    (!mark.duration || mark.duration - mark.time > 2500)
    ? mark.time
    : 0;
}
export function searchMovies(
  movies: Movie[],
  q: string,
  order: "recent" | "name" | "size",
) {
  const needle = q.trim().toLowerCase();
  return movies
    .filter((f) =>
      (f.title + " " + f.path + " " + f.root.name)
        .toLowerCase()
        .includes(needle),
    )
    .sort(
      (a, b) =>
        (order === "size"
          ? b.size - a.size
          : order === "recent"
            ? b.modified - a.modified
            : 0) || a.title.localeCompare(b.title, "zh", { numeric: true }),
    );
}
