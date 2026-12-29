# 映屿 · LumiPlayer

映屿是一款本地视频播放器。手机保存媒体库、进度和偏好，电脑上传和电视投屏通过局域网完成。无需注册，也无需部署后端。

## 手势锁

首次使用或从未设锁的旧版本升级后，先在九宫格中连续两次绘制相同手势。至少连接 4 个不同的点，划过未选中的中间点会自动选中。此后每次冷启动、从后台切回或解锁手机后返回映屿，都需要先验证手势。

在「设置 → 隐私与安全 → 修改手势锁」中先验证原手势，再连续两次输入新手势。取消、中途退到后台或两次图案不一致，原手势仍然有效。请记住手势，目前没有找回入口。

Android 使用系统密钥库中的设备密钥校验图案，iOS 使用本机钥匙串。校验信息与媒体缓存分开保存，不保存明文图案。手势锁保护应用入口，原始视频文件仍由系统文件权限管理。iOS 模拟器构建也需保留 Xcode 本地签名才能使用钥匙串。

## 开始使用

1. 在「视频库」点「添加视频目录」，选择允许读取的文件夹。映屿会递归扫描子目录。下拉列表或在「目录」页点刷新可重新扫描。移除目录会释放授权，保留原文件。
2. 点视频开始播放。单击显示或隐藏工具栏，双击暂停或继续。左右滑动快进快退，左半边上下滑调节画面明暗，右半边调播放器音量。快进和快退按钮可跳转 10 秒。播放页提供全屏、画面比例、锁屏、倍速、定时暂停、循环、自动连播、软硬件解码和音轨选择。
   全屏默认跟随手机方向。点右上角的「自动跟随」，可选「锁定横屏」或「锁定竖屏」，再选「自动跟随」即可解锁。应用会记住全屏方向，切集也保留。旋转时保留播放位置、暂停状态和当前倍速。底部的小锁单独控制防误触。退出全屏后，竖屏下方显示列表，横屏右侧显示列表。
3. 文件列表支持搜索、网格和列表、按修改时间 / 名称 / 大小排序、收藏、播放记录和续播。长按或点更多查看文件信息。从视频库的「⋯」或播放页的「选项」选择「打开所在目录」，可在系统文件界面查看文件位置。M3U8 定位到清单所在目录。可删除通过无线接收的文件，外部授权目录只读。
4. 电脑和手机连接同一可信 Wi-Fi，在「无线传输」中开启接收。电脑浏览器打开手机给出的完整链接，选择文件或文件夹，等待页面显示完成。请保持手机在接收页，离开、切后台或关闭接收后旧链接失效。完成的文件留在「无线接收」中。重传时同路径文件会跳过，未完成的文件需要重传。
5. 播放时点右上角投屏，选择已开启 DLNA 的电视。电视直接向手机读取视频，可以暂停、继续、跳转、换集、结束后切回手机。投屏期间保持映屿在前台。访客网络、客户端隔离、路由器禁用多播、系统权限或 VPN 都可能阻止发现设备。

## 播放恢复与投屏

本地播放时切到后台或锁定手机会暂停并保留进度。回到前台通过手势验证后，点播放才会重新创建视频画面并从原位置继续。手动结束投屏时，手机直接接着播放，无需等待电视回复停止指令。电视自行退出或连接失败时，手机保留进度并暂停，点播放即可继续。

同一 IP 的 DLNA 服务合并为一个入口。首次同时发现 Windows Media Player 和 Fun TV MediaRenderer 时优先使用前者。应用运行期间会优先使用上次确认起播的服务。起播失败时可以自动尝试同一台电视的备用服务，正常播放后退出不会自动重投。

手机根据实际发送的视频数据和电视返回的时间进度确认起播。片头广告期间可能显示「等待电视开始播放」，最长等待 90 秒。电视若不提供可用的播放时间，应用可能无法确认起播。投屏状态无法证明电视屏幕实际显示的内容。

## 视频库缓存

首页固定显示分栏、继续播放卡片（有续播记录时）以及视频数量和排序栏。切换底部页面、查看单个目录或进入播放器时，保留首页视频列表和浏览位置。

启动时先恢复目录与视频列表，随后后台检查授权目录和无线接收目录。所有目录都处理完成后统一更新列表，结果没有变化时保留原列表。某个目录暂时不可读时保留上次结果并显示授权提示。移除目录时一同移除缓存。

后台检查会复用 30 分钟内未改变且有可靠修改时间的末级目录。短时间内切回前台不会反复扫库。下拉或点「重新扫描」可强制更新。添加目录只扫描该目录，传输结束只刷新无线接收目录。缓存不保存分片内容，打开清单时才异步查找对应分片。若缺少分片，仅在清单对应的文件夹、同名子目录及引用路径中定位，避免遍历整个视频库。安卓的封面提取与视频库扫描分别排队，不占用播放文件读取队列。系统回收缓存后，下次打开会重新建立索引。

## UC 离线视频

选择包含播放清单和全部分片的目录，例如下例的 UCDownloads。用网页传输时选择文件夹以保留子目录。

```text
UCDownloads/
  VideoData/
    影片一/
      local_index.m3u8
      index.m3u8
      0
      1
      k0
    影片二/
      index.m3u8
      000.ts
      001.ts
```

上述两种布局都可以直接添加。带数字分片的目录同时有两份索引时，视频库优先显示 `local_index.m3u8`。播放器按清单顺序读取，先在对应目录查找原名，再尝试同编号的分片文件名。无需批量重命名，也不要把不同影片的分片混到一起。只有清单引用本地 AES-128 密钥时才需要保留对应的 16 字节文件，例如 `k0`。

升级后第一次打开会后台建立索引，也可以到「目录」点右上角「重新扫描」。如果仍提示缺少分片，确认 UC 已下载完成，并检查所选目录是否同时包含清单和分片文件夹。目录移动后保留原来的子目录结构即可。

播放时根据已扫描的文件索引生成临时清单，兼容相对路径、移动前的绝对路径、带查询参数的 URL、百分号编码、子清单、初始化片段、字节范围和本地 AES-128 密钥。支持原始资源已经完整保存在本机的标准 HLS，不请求原站补片。遇到重复文件名且无法定位时会提示。仅有清单、分片残缺、UC 专用私有缓存、依赖在线密钥或 DRM 授权的视频可能无法播放。Android 的应用私有目录及其他受限目录需先在原应用导出。iOS 只可访问「文件」中授权的目录和应用自己的接收目录。

扫描格式包含 MP4、M4V、MKV、WebM、MOV、AVI、FLV、MPEG、VOB、TS、MTS、M2TS、M3U8、3GP、WMV、ASF、RMVB、OGV、DivX、MXF 等。扩展名只用于索引，实际解码由播放内核、设备能力和文件内容决定。投屏不进行实时转码，优先使用电视原生支持的编码和封装。无线传输使用 HTTP 临时链接，建议避免公共网络。

## 工程和构建

React Native 0.88.1、React 19.3、Expo SDK 58、TypeScript、Hermes、新架构。原生能力采用本地 Expo Modules，需使用原生构建，Expo Go 不包含这些模块。仓库包含可直接构建的 android 和 ios 目录。不要对已有工程直接运行清理式 prebuild，以免覆盖 Podfile 的中文路径兼容处理。

- `src/App.tsx` 管理本地视频库、目录授权入口、收藏和历史。偏好通过 AsyncStorage 保存。
- `src/catalog.ts` 负责增量目录扫描、缓存有效性和按需查找分片。
- `src/media.ts` 管理文件索引、HLS 资源定位和临时清单。
- `src/Player.tsx` 管理播放控制、队列、进度、电视轮询和切换设备。
- `src/Transfer.tsx` 和 `src/uploadPage.ts` 实现接收页和电脑上传网页，网页内无第三方脚本。
- `modules/lumi` 提供 Kotlin / Swift 目录访问、封面、原生 VLC 视图、HTTP 流服务及 DLNA。投屏的 SSDP、设备描述和 AVTransport 部分沿用用户提供的 JuguangProject 客户端逻辑，移除了播放授权、心跳和后端接口依赖。
- Android 默认使用 VLC 播放本地 HLS。未出画或解码失败时再尝试 Media3 和 VLC 软件解码，切换时复用同一份已解析的清单。应用运行期间会记住同一影片成功出画的内核。关闭硬件解码时直接使用 VLC 软件解码。VLC 通过回环地址读取本地资源，Media3 只读取当前清单映射的本地文件。iOS 使用临时目录中的清单和指向已授权文件的符号链接，直接读取原片，不复制视频。投屏仅映射当前影片资源，支持 GET、HEAD、单段 Range。接收服务独立使用临时随机路径，逐块写入临时文件，完成后移动到接收目录，拒绝跨目录写入和同名覆盖。

使用 Node.js 24 和 npm 安装依赖。Android 需要 JDK 17 或 21、Android SDK 和 NDK，iOS 需要 Xcode 与 CocoaPods。

```sh
npm ci
npm run typecheck
npm test
# 调试构建
npm run android
# iOS
(cd ios && pod install)
npm run ios
# 构建包含 JS 的 Android ARM64 本地测试包
(cd android && NODE_ENV=production ./gradlew :app:assembleRelease -PreactNativeArchitectures=arm64-v8a)
```

Android 构建产物位于 `android/app/build/outputs/apk/release/app-release.apk`。当前使用模板测试签名，正式发布前需设置自有签名。iOS 最低版本 16.4，在 Xcode 打开 `ios/app.xcworkspace`。真机需要选择开发团队和可用标识符，并为 SSDP 发现启用 Apple 的多播授权。模拟器构建不能作为真机安装包使用。

### iPhone 真机调试

在 Xcode 中打开 `ios/app.xcworkspace`，选择 `app` 和已连接的 iPhone，直接按 ⌘R。Debug 构建会把 `main.jsbundle` 和资源嵌入应用，不需要先启动 Metro。离线修改 JS 后再次按 ⌘R 更新应用。之前出现过 “No script URL provided” 的旧包需要重新构建，点 Reload JS 无法补上缺失的文件。

从 iPhone 桌面冷启动时，Debug 和 Release 都直接读取安装包内的代码，换 Wi-Fi 或关闭 Mac 后也无需等待 Metro。如果只保存了 JS、TSX 热刷新改动，重新按一次 ⌘R 才能把它们写入安装包。

需要 Fast Refresh 时，先在项目根目录运行 `npm start`，等 Metro 就绪后再按 ⌘R。共享的 `app` Scheme 会为本次 Run 设置 `LUMI_XCODE_RUN=1`。如果构建时检测到同项目的 Metro，调试启动会异步检查一次 `/status`，约 0.8 秒内没收到有效响应就使用内置包。这个时限只针对连接检查，首次打包可能需要更长时间。若刚允许本地网络权限，可重新按 ⌘R 连接。

在 Edit Scheme → Run → Arguments → Environment Variables 中可用 `LUMI_USE_METRO=0` 强制离线，设为 `1` 则强制尝试连接，取消勾选恢复自动判断。Release 始终忽略这些变量。

Mac 和 iPhone 建议连接同一个 Wi-Fi，保持终端运行。可用手机浏览器打开 `http://Mac的局域网IP:8081/status`，看到 `packager-status:running` 说明手机可以访问 Metro。开发时保存 TS、TSX 或样式即可触发 [Fast Refresh](https://docs.expo.dev/get-started/start-developing/)。如果构建时未开启 Metro，先启动服务再用 Xcode 重新运行。

当前没有接入面向已安装用户的 [Expo Update](https://docs.expo.dev/eas-update/introduction/)。接入时需安装 `expo-updates`、配置更新渠道与兼容的运行时版本，重新构建并分发一次客户端。之后可以通过托管服务发布与当前原生版本兼容的 JS 和资源，开发电脑无需常开。应用的本地播放、上传、投屏均不依赖该服务。

调试播放中途返回、重播或切集时的无响应问题，可在 Debug 的 Run 环境中设置 `LUMI_TRACE_VLC=1`。在 Xcode 控制台过滤 `[LumiVLC]` 核对音频对象的释放线程，详见[播放中返回回归测试](tests/README.md#ios-播放中返回)。

### 启动图

启动图和应用图标共用 `scripts/icon.swift` 的矢量图形。在 macOS 的项目根目录运行 `swift scripts/icon.swift --splash` 可重新生成 Expo、iOS 和 Android 所需的图片。背景色 `#0B1019` 与视频库一致。系统显示原生启动图后，`expo-splash-screen` 会在 React 首帧绘制时淡出，目录扫描无需等候。验证时请完全退出应用再启动。

变更原生启动图、Swift、Kotlin、VLC 库或系统权限后需要重新构建。若刚更新到含启动图的源码，先运行 `npm ci` 和 `(cd ios && pod install)`。

### 协议测试

macOS 运行协议回归测试时可使用下列命令，测试服务仅监听回环地址。

```sh
swiftc modules/lumi/ios/LocalHTTP.swift modules/lumi/ios/LumiCast.swift tests/LocalHTTPTest.swift -o /tmp/lumi-test-http
/tmp/lumi-test-http
python3 tests/mock_tv.py
```

## 依赖与发布

播放内核使用 [AndroidX Media3 HLS](https://developer.android.com/media/media3/exoplayer/hls) 1.9.1、VideoLAN 的 libvlc-all 3.7.8 和 MobileVLCKit 3.7.5。请在分发前核对各组件许可证、对应源代码提供和库替换要求。原生依赖由 Maven Central 和 CocoaPods 安装。图标来自 Lucide，应用图标和空状态插画由项目内代码绘制。

- [Expo 与 React Native 版本对应表](https://docs.expo.dev/versions/v58.0.0/)
- [Android 系统文件选择器与目录限制](https://developer.android.com/training/data-storage/shared/documents-files)
- [Apple 本地网络隐私与多播授权](https://developer.apple.com/documentation/technotes/tn3179-understanding-local-network-privacy)
- [VideoLAN / VLC Android](https://code.videolan.org/videolan/vlc-android) · [VLCKit](https://code.videolan.org/videolan/VLCKit)
