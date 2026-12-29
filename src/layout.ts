type Frame = { width: number; height: number };
type Insets = { left: number; right: number; top: number; bottom: number };

/** Fullscreen is a playback choice. Rotation only changes the viewport around the same native view. */
export function playerLayout(
  { width, height }: Frame,
  insets: Insets,
  fullscreen: boolean,
) {
  const wide = width > height;
  const split = wide && !fullscreen;
  const horizontalInset = split ? insets.left + insets.right : 0;
  const usableWidth = Math.max(1, width - horizontalInset);
  const queueWidth = split
    ? Math.min(usableWidth * 0.48, Math.max(294, usableWidth * 0.38))
    : 0;
  const videoWidth = usableWidth - queueWidth;
  const videoHeight = fullscreen
    ? height
    : split
      ? Math.max(1, height - insets.top - insets.bottom)
      : Math.min((width * 9) / 16 + 32, height * 0.45);
  return { split, videoWidth, videoHeight };
}

export const directions = {
  auto: "自动跟随",
  portrait: "锁定竖屏",
  landscape: "锁定横屏",
} as const;
export type Direction = keyof typeof directions;

// A specific landscape side also prevents a 180° flip when the phone is turned.
export function orientationPolicy(
  fullscreen: boolean,
  preference: Direction,
  facingLeft: boolean,
  android: boolean,
) {
  if (!fullscreen) return "DEFAULT";
  if (preference === "portrait") return "PORTRAIT_UP";
  if (preference === "landscape")
    return facingLeft ? "LANDSCAPE_LEFT" : "LANDSCAPE_RIGHT";
  return android ? "ALL" : "DEFAULT";
}
