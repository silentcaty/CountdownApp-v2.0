# 从源码构建 Countdown 3

Windows、macOS 和 Android 共用本地打包的 TypeScript 界面与计时逻辑。三个宿主负责窗口、通知、音频文件、设备凭据和 HTTPS 账号请求。构建时需要下载依赖，安装后基础功能可以离线使用。

## 先构建共享界面

使用 Node.js 22.18 或更高版本，持续集成使用 Node.js 24。请从仓库根目录执行下列命令。

```sh
npm ci --ignore-scripts
npm run check
npm test
npm run build
npm run test:ui
```

`npm run build` 生成 `build/web`、各平台图标和许可文件。界面测试通过 Playwright Core 调用本机 Chrome，也可将环境变量 `BROWSER` 设成已安装的 `msedge`。运行 `node tests/screens.mjs` 可在 `build/screens` 生成预览。直接在浏览器中打开 `build/web/index.html` 可检查界面和本地计时，账号和系统功能需要下方的平台宿主。

Windows 和 macOS 打包都需要 [Go](https://go.dev/dl/) 1.24 或更高版本，持续集成使用 1.27 系列。局域网组件仅使用 Go 标准库，随桌面程序一起安装。用户运行时无需安装 Go 或 Node.js。

## Windows x64

需要 64 位 Windows、.NET Framework 4.8、PowerShell 7 和 [Microsoft Edge WebView2 Evergreen](https://learn.microsoft.com/zh-cn/microsoft-edge/webview2/concepts/distribution)。先完成共享构建，再运行以下 PowerShell 命令。

```powershell
pwsh -File scripts/windows.ps1
node tests/lan.mjs
$process = Start-Process -FilePath .\dist\countdown_app.exe -ArgumentList '--smoke-test' -PassThru -Wait -WindowStyle Hidden
if ($process.ExitCode) { throw "Countdown 启动测试失败，退出码 $($process.ExitCode)" }
```

构建脚本校验 NuGet 下载的 SDK 包，调用系统 C# 编译器，将 WebView2 加载器、托管程序集、局域网组件及共享资源嵌入 `dist/countdown_app.exe`。离线构建时，`COUNTDOWN_WEBVIEW2` 可指向已经解压的对应 SDK。测试使用独立的临时数据目录并输出界面截图。

## macOS Universal

在 Mac 上安装 Xcode 命令行工具、Node.js 和 npm。脚本会进行类型检查并重新构建共享资源。需要在登录的图形会话里运行启动测试。

```sh
bash scripts/macos.sh
node tests/lan.mjs dist/Countdown.app/Contents/MacOS/CountdownLocal
dist/Countdown.app/Contents/MacOS/Countdown --smoke-test
bash tests/macos-gateway.sh
```

Swift 编译器分别生成 arm64、x86_64 的 macOS 13 可执行文件，`lipo` 合并为通用程序。脚本校验签名并生成 `dist/Countdown-macOS-universal.zip`。默认使用临时本地签名。设置 `COUNTDOWN_SIGN_IDENTITY` 可指定钥匙串中的签名身份，公证是另外的发布步骤。

`tests/macos-gateway.sh` 还需要 Python 3 和支持 `-addext` 的 OpenSSL。它启动本地 HTTPS 测试服务器，通过独立测试程序验证原生客户端和临时钥匙串条目。用于本地证书的信任设置只在这个测试进程生效。

## Android

安装 JDK 17、Android SDK Platform 36、Build Tools 36.0.0 和 curl，设置 `JAVA_HOME` 与 `ANDROID_HOME`。构建脚本校验下载的网络库，再使用 aapt2、javac、D8、zipalign 和 apksigner 打包。无需安装 Gradle。

```sh
npm run build
node scripts/android.mjs --unsigned
```

未提供签名配置时，输出 `build/android/unsigned.apk`，仅用于构建检查。要生成可安装版本，通过当前进程的环境变量提供下列配置，再运行 `node scripts/android.mjs`。

| 变量 | 用途 |
| --- | --- |
| `COUNTDOWN_KEYSTORE` | 仓库外的密钥库文件路径 |
| `COUNTDOWN_KEY_ALIAS` | 私钥条目名称 |
| `COUNTDOWN_KEY_PASSWORD` | 密钥库和私钥的口令，脚本按同一口令处理 |

签名后脚本会验证证书和对齐，生成 `dist/Countdown-Android.apk`。请勿提交密钥或口令。自行签名的 APK 与官方包签名不同，不能直接覆盖官方包。切换签名前请先导出备份。发布升级时应继续使用同一密钥和包名 `io.github.silentcaty.countdown`，并增加 `versionCode`。v3.1 使用 `30100`。

## 校验发行文件

从 [v3.1 发布页](https://github.com/silentcaty/CountdownApp-v2.0/releases/tag/v3.1) 下载所需文件和 `SHA256SUMS.txt`，在下载目录中计算校验值。以下分别给出 Windows 和 Mac 的例子。

```powershell
Get-FileHash .\countdown_app.exe -Algorithm SHA256
Get-Content .\SHA256SUMS.txt
```

```sh
shasum -a 256 Countdown-macOS-universal.zip
cat SHA256SUMS.txt
```

Android 安装包也可以用 Android SDK 的 `apksigner verify --verbose --print-certs Countdown-Android.apk` 验证。v3.1 的签名证书 SHA-256 指纹如下，忽略大小写及冒号后比对。

```text
FA:E0:F6:31:65:21:50:BB:65:76:A5:3A:FA:F6:C1:E9:AB:11:D9:51:A5:4A:A6:47:D4:08:08:EE:3F:F3:6A:04
```

## 代码和测试

| 目录 | 维护内容 |
| --- | --- |
| [web/src](../web/src) | `timer.ts` 管理时间线，`data.ts` 管理校验和统计，`cloud.ts` 管理增量同步和共享计时，`bridge.ts` 声明系统接口，`app.ts` 和 `views.ts` 管理交互与页面 |
| [windows](../windows) | C#、WinForms、WebView2、托盘、DPAPI |
| [macos](../macos) | Swift、AppKit、WKWebView、菜单栏、钥匙串 |
| [android](../android) | Java、WebView、Keystore、前台服务与闹钟 |
| [server](../server) | 在线账号与计时接口、D1 数据表、独立 SQLite 服务和本机测试适配器，见[服务部署](SERVER.md) |
| [lan](../lan) | 桌面局域网主机与证书核对，限制为选定的私有 IPv4 子网 |
| [tests](../tests) | 计时边界与随机时间线、备份校验、日期统计、三设备合并、错误恢复、界面交互、macOS 钥匙串与 HTTPS 测试 |
| [scripts](../scripts) | 共享资源、图标、依赖校验及平台打包脚本 |

本机可运行 `go -C lan vet ./...`，然后用构建出的组件执行 `tests/lan.mjs`。测试只在回环地址占用 TCP 46435，请勿与本机已开启的局域网主机并行运行。桌面 `--smoke-test` 使用独立临时配置，检查注册、同步、删除账号以及窗口和计时操作。

[账号工作流](../.github/workflows/sync.yml)先跑内存数据库测试，仅在原仓库使用一次性账号验证公开服务，测试结束后清除账号和数据。

[Windows 与 Android 工作流](../.github/workflows/checks.yml)运行类型检查、核心测试、10 种视口下的界面测试、Windows 原生启动和 Android 未签名构建。[macOS 工作流](../.github/workflows/macos.yml)在 Intel 上构建通用程序、验证网络和启动，再在 Apple 芯片上解压并启动同一个安装包。签名密钥不参与公开工作流。

发布前还应在 Android 设备或模拟器上用签名包验证首次通知授权、息屏提醒、从通知栏暂停与继续、桌面远程暂停时撤销闹钟、提前结束、覆盖安装和记录保留。Android 后台调度参阅[闹钟说明](https://developer.android.com/develop/background-work/services/alarms/schedule)和[前台服务类型](https://developer.android.com/develop/background-work/services/fgs/service-types)。

[返回首页](../README.md) · [同步与备份](SYNC.md) · [第三方许可](../licenses)
