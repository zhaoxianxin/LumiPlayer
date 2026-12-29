export type Root = { id: string; name: string };
export type Entry = {
  uri: string;
  path: string;
  size: number;
  modified: number;
  directory?: string;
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
const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
// UC's local_index.m3u8 can point to "0", "1", ... and to a separate "k0".
// Keep these files out of the standalone video list.
const ucCacheName = /^(?:k)?\d+$/i;
const genericIndex = /^(index|local_index|playlist|local|master|video|0)$/i;
const segmentNumber = /^(\d+)(?:\.(ts|m2ts|partts|m4s))?$/i;
type ResourceUse = "media" | "fragment" | "map" | "key" | "playlist";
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
export function indexMovies(
  root: Root,
  files: Entry[],
  numbered = false,
  parentHls = false,
): Movie[] {
  const ucDirs = new Set(
    files
      .filter((f) => segmentNumber.test(basename(f.path)))
      .map((f) => base(f.path)),
  );
  const localIndexes = new Set(
    files
      .filter((f) => /^local_index\.m3u8$/i.test(basename(f.path)))
      .map((f) => base(f.path)),
  );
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
      // A UC download often includes the original online index alongside
      // the local one. Only collapse this pair in a numbered cache directory.
      if (
        /^index\.m3u8$/i.test(basename(f.path)) &&
        (numbered || ucDirs.has(base(f.path))) &&
        localIndexes.has(base(f.path))
      )
        return false;
      if (
        format === "ts" &&
        (parentHls || hlsDirs.some((d) => base(f.path).startsWith(d))) &&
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
          playlists.includes(format) && genericIndex.test(name)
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
export function normalize(path: string) {
  const parts: string[] = [];
  for (const part of path.split("/")) {
    if (part === "..") parts.pop();
    else if (part && part !== ".") parts.push(part);
  }
  return parts.join("/").normalize("NFC");
}
export class MissingResource extends Error {
  readonly owner: Entry;
  readonly path: string;
  constructor(message: string, owner: Entry, path: string) {
    super(message);
    this.owner = owner;
    this.path = path;
  }
}
/** Resolve only items that appeared in the selected folder's native scan. Never fetch a playlist URL. */
function resolver(files: Entry[]) {
  const paths = new Map<string, Entry>(),
    names = new Map<string, Entry[]>(),
    numbered = new Map<string, Entry[]>(),
    numberedDirs = new Set<string>(),
    playlistDirs = new Set<string>();
  const fallbackDirs = new Map<string, string[]>();
  const numberId = (value: string) => value.replace(/^0+(?=\d)/, "");
  for (const file of files) {
    const path = normalize(file.path);
    const name = basename(path);
    if (!localResources.has(ext(path)) && !ucCacheName.test(name)) continue;
    if (playlists.includes(ext(path))) playlistDirs.add(base(path));
    paths.set(path, file);
    const group = names.get(name) || [];
    group.push(file);
    names.set(name, group);
    const match = segmentNumber.exec(name);
    if (match) {
      const dir = base(path);
      numberedDirs.add(dir);
      const id = dir + numberId(match[1]);
      const entries = numbered.get(id) || [];
      entries.push(file);
      numbered.set(id, entries);
    }
  }
  return (ref: string, owner: Entry, use: ResourceUse) => {
    let decoded = ref.split(/[?#]/)[0].replace(/\\/g, "/");
    try {
      decoded = decodeURIComponent(decoded);
    } catch {}
    const suffix = decoded.replace(/^[\w+.-]+:\/{2}[^/]*/, "");
    const name = basename(normalize(suffix));
    const local = base(normalize(owner.path));
    const numeric = segmentNumber.exec(name);
    const isKey = /^k\d+$/i.test(name);
    if (numeric || isKey) {
      // UC reuses small numbers across downloads. Resolve the directory
      // first, then allow aliases like "0" and "000.ts" inside it only.
      const dirs = new Set([base(normalize(local + suffix))]);
      const target = base(normalize(suffix));
      if (target) {
        // Strip only old path prefixes, retaining the longest matching suffix.
        for (let dir = target; dir; dir = dir.slice(dir.indexOf("/") + 1)) {
          if (numberedDirs.has(dir) || paths.has(dir + name)) {
            dirs.add(dir);
            break;
          }
        }
      }
      const sibling = local + stem(owner.path) + "/";
      dirs.add(sibling);
      dirs.add(local);
      const ambiguous = () =>
        Error("找到多个同名或同号文件「" + name + "」，请单独添加该影片目录。");
      // A generic index may have its segments in one unnamed subfolder.
      // Don't borrow an episode's missing pieces from another episode.
      if (
        !target &&
        genericIndex.test(stem(owner.path)) &&
        !numberedDirs.has(local) &&
        !numberedDirs.has(sibling)
      ) {
        let nested = fallbackDirs.get(local);
        if (!nested) {
          nested = [...numberedDirs].filter(
            (dir) =>
              dir.startsWith(local) &&
              !playlistDirs.has(dir) &&
              base(dir.slice(0, -1)) === local,
          );
          fallbackDirs.set(local, nested);
        }
        if (nested.length === 1) dirs.add(nested[0]);
        else if (nested.length > 1 && !paths.has(local + name))
          throw ambiguous();
      }
      for (const dir of dirs) {
        const exact = paths.get(dir + name);
        if (use === "key") {
          if (exact && ucCacheName.test(name) && exact.size === 16)
            return exact;
          continue;
        }
        if (!numeric || use === "playlist") continue;
        if (exact) return exact;
        const aliases = numbered.get(dir + numberId(numeric[1])) ?? [];
        const matches = aliases.filter(
          (entry) =>
            !numeric[2] ||
            /^\d+$/.test(basename(entry.path)) ||
            (ext(name) === "m4s") === (ext(entry.path) === "m4s"),
        );
        if (matches.length > 1) throw ambiguous();
        if (matches.length === 1) return matches[0];
      }
      throw new MissingResource(
        "缺少本地" +
          (use === "key" ? "密钥" : "分片") +
          "「" +
          name +
          "」。请确认该影片已下载完整，并选择包含清单和分片的文件夹。",
        owner,
        suffix,
      );
    }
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
    const message =
      (candidates.length ? "找到多个同名文件，无法定位" : "缺少本地文件") +
      "「" +
      name +
      "」。请添加包含清单、分片和密钥的完整目录。";
    if (candidates.length) throw Error(message);
    throw new MissingResource(message, owner, suffix);
  };
}
function resourceFormat(path: string, use: ResourceUse) {
  if (!ucCacheName.test(basename(path)))
    return ext(path) === "partts" ? "ts" : ext(path);
  if (use === "key") return "key";
  if (use === "map") return "mp4";
  return use === "fragment" ? "m4s" : "ts";
}
export async function buildAssets(
  video: Entry,
  files: Entry[],
  read: (uri: string) => Promise<string>,
) {
  const assets: Asset[] = [],
    known = new Map<string, string>(),
    active = new Set<string>();
  const resolve = resolver(playlists.includes(ext(video.path)) ? files : []);
  let duration = 0,
    total = 0;
  async function add(
    f: Entry,
    depth = 0,
    use: ResourceUse = "playlist",
  ): Promise<string> {
    if (active.has(f.uri) || depth > 12)
      throw Error("播放清单循环引用或嵌套过深");
    const existing = known.get(f.uri);
    if (existing) return existing;
    const format = resourceFormat(f.path, use),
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
    let mapped = false,
      variant = false;
    const lines: string[] = [];
    for (const raw of source.split(/\r?\n/)) {
      let line = raw.trim();
      if (/^#EXT-X-MEDIA:.*\bTYPE=(SUBTITLES|CLOSED-CAPTIONS)\b/i.test(line))
        continue;
      if (line.startsWith("#EXT-X-STREAM-INF:")) {
        variant = true;
        line = line.replace(
          /,(?:SUBTITLES|CLOSED-CAPTIONS)=(?:"[^"]*"|[^,]+)/gi,
          "",
        );
      }
      const dur = /^#EXTINF:([\d.]+)/.exec(line);
      if (dur) length += Number(dur[1]) || 0;
      if (
        /^#EXT-X-(SESSION-)?KEY:/.test(line) &&
        !/(?:^|[:,])METHOD=(NONE|AES-128)(?:,|$)/.test(line)
      )
        throw Error("此视频使用受保护的加密格式，请在原应用播放。");
      if (line && !line.startsWith("#")) {
        const kind = variant ? "playlist" : mapped ? "fragment" : "media";
        line = await add(resolve(line, f, kind), depth + 1, kind);
        variant = false;
        count++;
      } else if (line.startsWith("#EXT") && line.includes("URI=")) {
        const kind = /^#EXT-X-(SESSION-)?KEY:/.test(line)
          ? "key"
          : line.startsWith("#EXT-X-MAP:")
            ? "map"
            : line.startsWith("#EXT-X-PART:")
              ? "fragment"
              : "playlist";
        if (kind === "map") mapped = true;
        const refs = [...line.matchAll(/\bURI=(?:"([^"]+)"|([^,\s]+))/g)];
        if (!refs.length) throw Error("清单资源地址格式错误");
        for (const match of refs)
          line = line.replace(
            match[0],
            'URI="' +
              (await add(
                resolve(match[1] || match[2], f, kind),
                depth + 1,
                kind,
              )) +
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
