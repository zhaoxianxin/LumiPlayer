import { registerRootComponent } from "expo";
import * as SplashScreen from "expo-splash-screen";
import App from "./src/App";

// Fade as soon as React's first frame is drawn, even for large media libraries.
SplashScreen.setOptions({ duration: 260, fade: true });
registerRootComponent(App);
