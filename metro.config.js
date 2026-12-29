const { getDefaultConfig } = require("expo/metro-config");

const config = getDefaultConfig(__dirname);

// Expo's message socket only works with a Metro-served bundle. Exclude this
// single side effect for the embedded fallback, keeping __DEV__ and LogBox.
if (process.env.LUMI_IOS_EMBEDDED === "1") {
  const upstream = config.resolver.resolveRequest;
  config.resolver.resolveRequest = (context, name, platform) => {
    if (
      platform === "ios" &&
      name === "./async-require/messageSocket" &&
      /\/expo\/(src|build)\/Expo\.fx\.[jt]sx?$/.test(context.originModulePath)
    ) {
      return { type: "empty" };
    }
    return (upstream ?? context.resolveRequest)(context, name, platform);
  };
}

module.exports = config;
