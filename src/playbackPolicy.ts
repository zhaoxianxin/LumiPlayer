// VLC was the original path for local UC downloads. Try it immediately, then
// switch only when the active player fails or never delivers a video frame.
export type Engine = "vlc" | "media3" | "software";
export function playbackOrder(
  androidHls: boolean,
  hardware: boolean,
  previous?: Engine,
): Engine[] {
  if (!hardware) return ["software"];
  if (!androidHls) return ["vlc", "software"];
  const order: Engine[] = ["vlc", "media3", "software"];
  if (!previous) return order;
  return [previous, ...order.filter((engine) => engine !== previous)];
}
export const frameTimeout: Record<Engine, number> = {
  vlc: 4500,
  media3: 5000,
  software: 8500,
};
