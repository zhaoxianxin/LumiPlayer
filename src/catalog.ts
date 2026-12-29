import type { Engine } from "./playbackPolicy";
import {
  base,
  buildAssets,
  ext,
  indexMovies,
  MissingResource,
  normalize,
  playlists,
  stem,
  videos,
  type Entry,
  type Movie,
  type Root,
} from "./media.ts";

type Folder = { path: string; token: string; modified?: number };
export type Page = { files: Entry[]; folders: Folder[]; numbered: boolean };
export type Listing = (
  id: string,
  token: string,
  path: string,
  formats: string[],
  parentHls: boolean,
) => Promise<Page>;
export const refreshAfter = 30 * 60 * 1000;
const top: Folder = { path: "", token: "" };
type Leaf = Folder & { hls: boolean };
export type Snapshot = {
  at: number;
  fullAt: number;
  entries: Entry[];
  leaves: Leaf[];
};
export function parseCache(value: string | null): Snapshot | undefined {
  if (!value) return;
  try {
    const { version, at, entries, fullAt, leaves } = JSON.parse(value);
    if (
      version === 1 &&
      Number.isFinite(at) &&
      Number.isFinite(fullAt) &&
      Array.isArray(leaves) &&
      leaves.every(
        (d) =>
          d &&
          typeof d.path === "string" &&
          typeof d.token === "string" &&
          typeof d.modified === "number",
      ) &&
      Array.isArray(entries) &&
      entries.every(
        (e) =>
          e &&
          typeof e.path === "string" &&
          typeof e.uri === "string" &&
          typeof e.size === "number" &&
          typeof e.modified === "number" &&
          (e.directory === undefined || typeof e.directory === "string"),
      )
    )
      return { at, entries, fullAt, leaves };
  } catch {}
}
export function needsScan(at: number | undefined, now = Date.now()) {
  return !at || now < at || now - at >= refreshAfter;
}

export function sameListing(a: Entry[] | undefined, b: Entry[]) {
  return (
    a?.length === b.length &&
    a.every((old, i) => {
      const next = b[i];
      return (
        old.uri === next.uri &&
        old.path === next.path &&
        old.size === next.size &&
        old.modified === next.modified &&
        old.directory === next.directory
      );
    })
  );
}

// Only return playable rows to React. Native code skips loose cache parts,
// and a large download doesn't own the native module queue across folders.
export async function scanCatalog(
  root: Root,
  list: Listing,
  cancelled: () => boolean,
  previous?: Snapshot,
): Promise<Snapshot | undefined> {
  const queue: Leaf[] = [{ ...top, hls: false }],
    seen = new Set<string>(),
    entries: Entry[] = [],
    leaves: Leaf[] = [];
  // Folder mtimes only tell us about direct children. Re-check every
  // branch, reuse unchanged leaves, and periodically verify all metadata.
  const reuse = previous && !needsScan(previous.fullAt) ? previous : undefined;
  const oldLeaves = new Map(reuse?.leaves.map((d) => [d.path, d]));
  const byDirectory = new Map<string, Entry[]>();
  for (const item of reuse?.entries ?? []) {
    const path = base(item.path);
    const group = byDirectory.get(path) ?? [];
    group.push(item);
    byDirectory.set(path, group);
  }
  for (let i = 0; i < queue.length; i++) {
    if (cancelled()) return;
    const dir = queue[i];
    if (seen.has(dir.token)) continue;
    seen.add(dir.token);
    const old = oldLeaves.get(dir.path);
    if (
      dir.modified &&
      old &&
      old.modified === dir.modified &&
      old.token === dir.token &&
      old.hls === dir.hls
    ) {
      leaves.push(dir);
      for (const entry of byDirectory.get(dir.path) ?? []) entries.push(entry);
      continue;
    }
    const page = await list(root.id, dir.token, dir.path, videos, dir.hls);
    if (cancelled()) return;
    const hls =
      dir.hls || page.files.some((f) => playlists.includes(ext(f.path)));
    for (const next of page.folders) queue.push({ ...next, hls });
    if (!page.folders.length && dir.modified) leaves.push(dir);
    for (const { uri, path, size, modified } of indexMovies(
      root,
      page.files,
      page.numbered,
      dir.hls,
    )) {
      entries.push({ uri, path, size, modified, directory: dir.token });
    }
  }
  const at = Date.now();
  return { at, fullAt: reuse?.fullAt ?? at, entries, leaves };
}

// Only visit folders related to the current manifest. A missing segment
// must never turn a playback request into a full scan of every download.
export class PlaybackIndex {
  private pages = new Map<string, Promise<Page>>();
  private engines = new Map<string, Engine>();
  private engineKey(movie: Movie) {
    return JSON.stringify([movie.uri, movie.modified, movie.size]);
  }
  lastEngine(movie: Movie) {
    return this.engines.get(this.engineKey(movie));
  }
  rememberEngine(movie: Movie, engine: Engine) {
    if (this.engines.size >= 64)
      this.engines.delete(this.engines.keys().next().value!);
    this.engines.set(this.engineKey(movie), engine);
  }
  private readonly list: Listing;
  private readonly read: (uri: string) => Promise<string>;
  constructor(list: Listing, read: (uri: string) => Promise<string>) {
    this.list = list;
    this.read = read;
  }
  clear(rootId?: string) {
    if (rootId === undefined) this.pages.clear();
    else
      for (const key of this.pages.keys())
        if (JSON.parse(key)[0] === rootId) this.pages.delete(key);
  }
  private page(id: string, dir: Folder) {
    const key = JSON.stringify([id, dir.token, dir.path]);
    let p = this.pages.get(key);
    if (!p) {
      p = this.list(id, dir.token, dir.path, [], false);
      if (this.pages.size >= 6)
        this.pages.delete(this.pages.keys().next().value!);
      this.pages.set(key, p);
      p.catch(() => {
        if (this.pages.get(key) === p) this.pages.delete(key);
      });
    }
    return p;
  }
  async prepare(movie: Movie, active: () => boolean) {
    if (!playlists.includes(movie.format))
      return buildAssets(movie, [], this.read);
    const dir = { path: base(movie.path), token: movie.directory ?? "" };
    const files: Entry[] = [],
      visited = new Set<string>(),
      texts = new Map<string, Promise<string>>();
    const read = (uri: string) => {
      let text = texts.get(uri);
      if (!text) {
        text = this.read(uri);
        texts.set(uri, text);
      }
      return text;
    };
    if (!active()) throw Error("已取消播放");
    const known = new Map<string, Folder>([
      ["", top],
      [dir.path, dir],
    ]);
    const pages = new Map<string, Page>();
    const add = async (folder: Folder) => {
      if (!active()) throw Error("已取消播放");
      if (visited.has(folder.token)) return;
      visited.add(folder.token);
      const page = await this.page(movie.root.id, folder);
      if (!active()) throw Error("已取消播放");
      pages.set(folder.path, page);
      for (const item of page.files) files.push(item);
      for (const child of page.folders) known.set(child.path, child);
    };
    const visit = async (path: string) => {
      // SAF document IDs are opaque. Follow only directory handles actually
      // returned by the provider, including when a subplaylist uses "../".
      let parent = path;
      while (parent && !known.has(parent)) parent = base(parent.slice(0, -1));
      let next = known.get(parent);
      while (next) {
        await add(next);
        if (next.path === path) return;
        const cut = path.indexOf("/", next.path.length);
        if (cut < 0) return;
        next = known.get(path.slice(0, cut + 1));
      }
    };
    await Promise.all([add(dir), read(movie.uri)]);
    // Some UC exports keep A.m3u8 alongside A/0, A/1, ... .
    const sibling = known.get(dir.path + stem(movie.path) + "/");
    if (sibling) await add(sibling);
    while (active()) {
      try {
        return await buildAssets(movie, files, read);
      } catch (error) {
        if (!(error instanceof MissingResource)) throw error;
        const before = visited.size;
        const local = base(error.owner.path);
        const target = base(normalize(error.path));
        if (target) {
          const relative = base(normalize(local + error.path));
          if (!error.path.startsWith("/")) await visit(relative);
          // Match a moved absolute path against the authorized subtree.
          for (
            let suffix = target;
            suffix;
            suffix = suffix.slice(suffix.indexOf("/") + 1)
          ) {
            const first = suffix.slice(0, suffix.indexOf("/") + 1);
            const match = [local + first, first].find((prefix) =>
              known.has(prefix),
            );
            if (match) {
              await visit(match + suffix.slice(first.length));
              break;
            }
          }
        } else if (error.path.includes("../")) {
          await visit(base(normalize(local + error.path)));
        }
        if (visited.size === before) {
          const children = pages.get(local)?.folders ?? [];
          // A single unnamed segment folder is unambiguous. With several
          // unrelated movies only an explicit path is safe to follow.
          if (children.length === 1) await add(children[0]);
        }
        if (visited.size === before) throw error;
      }
    }
    throw Error("已取消播放");
  }
}
