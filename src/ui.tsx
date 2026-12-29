import React, { useEffect, useState } from "react";
import {
  Image,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet as S,
  Text,
  View,
  type ViewStyle,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import Svg, {
  Circle,
  Defs,
  LinearGradient,
  Path,
  Rect,
  Stop,
  G,
  Ellipse,
  RadialGradient,
} from "react-native-svg";
import {
  Check,
  ChevronRight,
  Film,
  X,
  type LucideIcon,
} from "./icons";
import { Media } from "./native";
import { AppLocked } from "./LockContext";
import { clock, playlists, type Movie } from "./media";
export const C = {
  bg: "#0B1019",
  panel: "#151E2B",
  line: "#253141",
  muted: "#93A2B8",
  text: "#F1F5FC",
  teal: "#6DEBD0",
  dim: "#172F31",
  red: "#FF958A",
  blue: "#83ACFF",
};
export const st = S.create({
  fill: { flex: 1 },
  page: { flex: 1, backgroundColor: C.bg },
  row: { flexDirection: "row", alignItems: "center" },
  center: { alignItems: "center", justifyContent: "center" },
  title: { fontSize: 26, fontWeight: "700", color: C.text, letterSpacing: 0.4 },
  head: {
    paddingHorizontal: 21,
    paddingVertical: 15,
    minHeight: 66,
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
  },
  section: { fontSize: 18, fontWeight: "700", color: C.text },
  text: { fontSize: 15, color: C.text, fontWeight: "500", lineHeight: 22 },
  sub: { fontSize: 13, color: C.muted, lineHeight: 20 },
  small: { fontSize: 12, color: C.muted, lineHeight: 18 },
  block: { backgroundColor: C.panel, borderRadius: 18, paddingHorizontal: 16 },
  line: { height: S.hairlineWidth, backgroundColor: C.line },
  pill: {
    backgroundColor: C.panel,
    borderRadius: 12,
    paddingHorizontal: 13,
    paddingVertical: 8,
  },
  label: { fontSize: 14, color: C.teal, fontWeight: "600" },
});
export function IconButton({
  icon: Icon,
  onPress,
  label,
  color = C.text,
  size = 22,
  bg,
  disabled = false,
}: {
  icon: LucideIcon;
  onPress: () => void;
  label: string;
  color?: string;
  size?: number;
  bg?: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      onPress={onPress}
      hitSlop={5}
      style={({ pressed }) => [
        st.center,
        {
          height: 40,
          width: 40,
          borderRadius: 20,
          backgroundColor: bg,
          opacity: disabled ? 0.32 : pressed ? 0.55 : 1,
        },
      ]}
    >
      <Icon size={size} color={color} strokeWidth={1.9} />
    </Pressable>
  );
}
export function Button({
  title,
  icon: Icon,
  onPress,
  secondary,
  style,
  disabled,
}: {
  title: string;
  icon?: LucideIcon;
  onPress: () => void;
  secondary?: boolean;
  style?: ViewStyle;
  disabled?: boolean;
}) {
  const color = secondary ? C.text : "#082822";
  return (
    <Pressable
      disabled={disabled}
      accessibilityRole="button"
      onPress={onPress}
      style={({ pressed }) => [
        st.row,
        st.center,
        {
          gap: 9,
          minHeight: 52,
          borderRadius: 15,
          paddingHorizontal: 16,
          backgroundColor: secondary ? "#202C3D" : C.teal,
          opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
        },
        style,
      ]}
    >
      {Icon && <Icon color={color} size={20} />}
      <Text style={{ color, fontSize: 16, fontWeight: "700" }}>{title}</Text>
    </Pressable>
  );
}
export function Row({
  icon: Icon,
  name,
  note,
  onPress,
  tail,
  active,
  color,
  disabled,
}: {
  icon?: LucideIcon;
  name: string;
  note?: string;
  onPress?: () => void;
  tail?: React.ReactNode;
  active?: boolean;
  color?: string;
  disabled?: boolean;
}) {
  return (
    <Pressable
      disabled={disabled || !onPress}
      onPress={onPress}
      style={({ pressed }) => [
        st.row,
        {
          gap: 13,
          minHeight: 56,
          paddingVertical: 13,
          opacity: disabled ? 0.5 : pressed ? 0.6 : 1,
        },
      ]}
    >
      {Icon && <Icon size={21} color={color || C.teal} />}
      <View style={st.fill}>
        <Text style={[st.text, { color: color || (active ? C.teal : C.text) }]}>
          {name}
        </Text>
        {note && (
          <Text style={[st.sub, { marginTop: 3 }]} numberOfLines={3}>
            {note}
          </Text>
        )}
      </View>
      {tail ??
        (active ? (
          <Check size={20} color={C.teal} />
        ) : active == null && onPress ? (
          <ChevronRight size={18} color={C.muted} />
        ) : null)}
    </Pressable>
  );
}
export function Sheet({
  orientation = "auto",
  title,
  close,
  children,
}: {
  title: string;
  close: () => void;
  children: React.ReactNode;
  orientation?: "auto" | "landscape" | "portrait";
}) {
  if (React.useContext(AppLocked)) return null;
  return (
    <Modal
      transparent
      animationType="fade"
      statusBarTranslucent
      onRequestClose={close}
      supportedOrientations={
        orientation === "portrait"
          ? ["portrait"]
          : orientation === "landscape"
            ? ["landscape-left", "landscape-right"]
            : [
                "portrait",
                "landscape",
                "landscape-left",
                "landscape-right",
                "portrait-upside-down",
              ]
      }
    >
      <View
        style={[
          st.fill,
          {
            backgroundColor: "#0009",
            justifyContent: "flex-end",
            alignItems: "center",
          },
        ]}
      >
        <Pressable
          accessibilityLabel="关闭"
          style={S.absoluteFill}
          onPress={close}
        />
        <SafeAreaView
          edges={["bottom", "left", "right"]}
          style={{
            backgroundColor: "#172130",
            borderTopLeftRadius: 26,
            borderTopRightRadius: 26,
            width: "100%",
            maxWidth: 660,
            maxHeight: "84%",
            paddingHorizontal: 22,
          }}
        >
          <View style={[st.row, { paddingVertical: 10, gap: 10 }]}>
            <Text numberOfLines={1} style={[st.section, st.fill]}>
              {title}
            </Text>
            <IconButton icon={X} label="关闭" onPress={close} />
          </View>
          <View style={st.line} />
          <ScrollView contentContainerStyle={{ paddingBottom: 22 }}>
            {children}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}
export function Island() {
  return (
    <Svg
      width="100%"
      height="100%"
      viewBox="0 0 360 230"
      preserveAspectRatio="xMidYMid slice"
    >
      <Defs>
        <LinearGradient id="sky" x1="0" y1="0" x2="0" y2="100%">
          <Stop stopColor="#172B53" />
          <Stop offset="0.5" stopColor="#5977A4" />
          <Stop offset="0.84" stopColor="#F29D88" />
          <Stop offset="1" stopColor="#FFCA91" />
        </LinearGradient>
        <LinearGradient id="sea" x1="0" y1="0" x2="0" y2="100%">
          <Stop stopColor="#5EA6B4" />
          <Stop offset="1" stopColor="#142C48" />
        </LinearGradient>
        <RadialGradient id="glow">
          <Stop stopColor="#FFD59E" stopOpacity=".75" />
          <Stop offset="1" stopColor="#FF9C94" stopOpacity="0" />
        </RadialGradient>
        <LinearGradient id="fade" x1="0" y1="0" x2="0" y2="100%">
          <Stop stopColor="#0B1019" stopOpacity="0" />
          <Stop offset="1" stopColor="#0B1019" />
        </LinearGradient>
      </Defs>
      <Rect width="360" height="140" fill="url(#sky)" />
      <Circle cx="222" cy="106" r="100" fill="url(#glow)" />
      <Circle cx="222" cy="106" r="31" fill="#FFE5A8" />
      <Path
        d="M0 93L40 106 71 98 92 102 126 89 144 101 177 113 204 123 237 127 260 116 280 114 320 87 360 83V141H0"
        fill="#6E789B"
      />
      <Path
        d="M0 90L34 97 61 111 89 108 110 114 141 119 172 132 218 134 282 122 306 104 317 103 351 75 360 72V145H0"
        fill="#375675"
      />
      <Rect y="136" width="360" height="94" fill="url(#sea)" />
      <G fill="#FFDEA8">
        {Array.from({ length: 17 }, (_, i) => (
          <Ellipse
            key={i}
            cx={221 + Math.sin(i * 9) * 10}
            cy={138 + i * 3}
            rx={32 - i * 1.42 + Math.sin(i * 6.7) * 6}
            ry={i % 2 ? 0.85 : 1.4}
            opacity={0.88 - i * 0.047}
          />
        ))}
      </G>
      <Path
        d="M0 84L10 87 26 105 48 110 65 123 84 128 112 136 132 141 0 148ZM360 95L332 112 314 113 296 123 285 132 265 137 360 142Z"
        fill="#213E5B"
      />
      <G stroke="#AADDDC" strokeWidth=".8" opacity=".55">
        <Path d="M4 158H86M96 158H123M35 164H105M249 146H304M268 155H337M138 176H197M239 172H284M159 149H195M228 184H250" />
      </G>
      <Path
        d="M0 138L43 140 79 151 90 161 126 175 167 182 191 193 0 219ZM360 139L328 145 296 155 291 162 254 173 219 193 360 180Z"
        fill="#102B40"
      />
      <G fill="#102B40">
        {[
          0, 11, 19, 22, 30, 35, 40, 45, 53, 58, 64, 70, 80, 84, 91, 106, 111,
          302, 311, 318, 321, 332, 343, 352, 356,
        ].map((x, i) => {
          const h = 15 + ((i * 37) % 37),
            y = x < 130 ? 144 + x * 0.33 : 150 + (360 - x) * 0.24;
          return (
            <Path
              key={i}
              d={`M${x} ${y - h}l-5 ${h * 0.5}h2l-5 ${h * 0.3}h3l-5 ${h * 0.25}h20l-5 -${h * 0.25}h3l-5 -${h * 0.3}h2Z`}
            />
          );
        })}
      </G>
      <Path d="M147 158h25l-5 4h-15zM159 138v19h-10z" fill="#162B41" />
      <Path d="M161 138v18h9z" fill="#FFE8C8" />
      <G stroke="#182E48" strokeWidth="1.6" fill="none" strokeLinecap="round">
        <Path d="M103 66Q109 65 114 70Q117 63 125 62M128 51Q133 50 136 54Q139 49 144 49M82 59Q86 58 89 61Q91 58 95 57" />
      </G>
      <G fill="#FFF2D1">
        {[25, 49, 73, 98, 140, 161, 183, 206, 245, 268, 281, 302, 313, 343].map(
          (x, i) => (
            <Circle
              key={i}
              cx={x}
              cy={12 + ((i * 19) % 42)}
              r={i % 2 ? 0.75 : 1.15}
              opacity={0.68}
            />
          ),
        )}
      </G>
      <Rect y="157" width="360" height="74" fill="url(#fade)" />
    </Svg>
  );
}
const cache = new Map<string, { cover: string; duration: number }>();
export function Cover({
  file,
  style,
  large = false,
}: {
  file: Movie;
  style?: ViewStyle;
  large?: boolean;
}) {
  const key = file.uri + file.modified;
  const [data, set] = useState(cache.get(key));
  useEffect(() => {
    let current = true;
    set(cache.get(key));
    if (!cache.has(key) && !playlists.includes(file.format))
      Media.preview(file.uri, file.modified)
        .then((v) => {
          cache.set(key, v);
          if (current) set(v);
        })
        .catch(() => {});
    return () => {
      current = false;
    };
  }, [key]);
  return (
    <View
      style={[
        st.center,
        {
          borderRadius: 13,
          overflow: "hidden",
          backgroundColor: "#20354C",
          aspectRatio: 1.65,
        },
        style,
      ]}
    >
      {data?.cover ? (
        <Image source={{ uri: data.cover }} style={S.absoluteFill} />
      ) : large ? (
        <Island />
      ) : (
        <>
          <Film size={26} color="#7690AB" />
          <Text
            style={[
              st.small,
              { fontWeight: "700", fontSize: 10, marginTop: 4 },
            ]}
          >
            {file.format.toUpperCase()}
          </Text>
        </>
      )}
      {!!data?.duration && !large && (
        <Text
          style={{
            position: "absolute",
            right: 5,
            bottom: 5,
            paddingHorizontal: 5,
            paddingVertical: 2,
            fontSize: 10,
            color: "white",
            borderRadius: 4,
            backgroundColor: "#000A",
            fontVariant: ["tabular-nums"],
          }}
        >
          {clock(data.duration)}
        </Text>
      )}
    </View>
  );
}
