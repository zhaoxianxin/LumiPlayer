#!/bin/bash
set -eo pipefail
for file in .xcode.env .xcode.env.local; do
  if [[ -f "$SRCROOT/$file" ]]; then source "$SRCROOT/$file"; fi
done

export PROJECT_ROOT="$(cd "$PROJECT_DIR/.." && pwd -P)"
cd "$PROJECT_ROOT"
if [[ -z "$ENTRY_FILE" ]]; then
  ENTRY_FILE="$("$NODE_BINARY" -e "require('expo/scripts/resolveAppEntry')" "$PROJECT_ROOT" ios absolute | tail -n 1)"
  export ENTRY_FILE
fi
if [[ -z "$CLI_PATH" ]]; then
  CLI_PATH="$("$NODE_BINARY" --print "require.resolve('@expo/cli', { paths: [require.resolve('expo/package.json')] })")"
  export CLI_PATH
fi
export BUNDLE_COMMAND="${BUNDLE_COMMAND:-export:embed}"
for file in .xcode.env.updates .xcode.env.local; do
  if [[ -f "$SRCROOT/$file" ]]; then source "$SRCROOT/$file"; fi
done

dest="$CONFIGURATION_BUILD_DIR/$UNLOCALIZED_RESOURCES_FOLDER_PATH"
if [[ "$CONFIGURATION" == *Debug* ]]; then
  # Ship a local fallback even for a simulator build made directly in Xcode.
  unset SKIP_BUNDLING
  export FORCE_BUNDLING=1
  export LUMI_IOS_EMBEDDED=1
  # Don't block a disconnected iPhone on Metro, or load another project's JS.
  # Re-evaluate on every build, including incremental builds in the same directory.
  mode=embedded
  if "$NODE_BINARY" "$SRCROOT/scripts/check-metro.cjs"; then mode=metro; fi
  printf '%s' "$mode" > "$dest/LumiDebugSource.txt"
  echo "LumiPlayer: Debug JS source = $mode (embedded bundle included)"
fi

rn_script="$("$NODE_BINARY" --print "require('path').dirname(require.resolve('react-native/package.json')) + '/scripts/react-native-xcode.sh'")"
"$rn_script"
if [[ ! -s "$dest/main.jsbundle" ]]; then
  echo "error: LumiPlayer is missing main.jsbundle. Check the React Native bundle build phase." >&2
  exit 1
fi
