# Countdown 3.1

在 Windows 上开始，拿起 Android 手机暂停，再用 Mac 继续。登录同一个 Countdown 账号，三台设备就能共用一个计时器。也可以离线使用，不需要注册。

[下载 v3.1](https://github.com/silentcaty/CountdownApp-v2.0/releases/tag/v3.1) · [连接同一账号](docs/SYNC.md) · [从源码构建](docs/BUILD.md) · [查看 v2.0 源码](https://github.com/silentcaty/CountdownApp-v2.0/tree/2ca5aac714b594c52a4254df4893b22a40ed9835)

<p align="center">
  <img src="docs/screens/linked-windows.webp" alt="Windows 上已暂停的随机小憩倒计时，剩余 89 分 04 秒" width="72%">
  <img src="docs/screens/linked-android.webp" alt="Android 上同一个计时也停在 89 分 04 秒" width="23%">
</p>

上图来自一次 Windows 与 Android 模拟器联调。手机点下暂停后，两端都停在 89:04，并显示「由 Android 暂停」。

## 下载与安装

| 平台 | 安装包 | 首次使用 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [countdown_app.exe](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.1/countdown_app.exe) | 双击运行。需要 .NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。 |
| macOS 13 及以上 | [Countdown-macOS-universal.zip](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.1/Countdown-macOS-universal.zip) | 解压后将 Countdown.app 拖到「应用程序」。Intel 和 Apple 芯片共用一个包。 |
| Android 8 及以上 | [Countdown-Android.apk](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.1/Countdown-Android.apk) | 在手机上打开 APK 安装。请使用较新的系统 WebView（105 及以上），首次计时时允许通知。 |

从本仓库下载并核对 [SHA-256 校验值](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.1/SHA256SUMS.txt)。Windows 版没有 Authenticode 签名。Mac 版有本地签名，未用 Developer ID 签名或公证，系统可能提示无法验证开发者。确认文件来源和校验值后，可参阅 [Apple 的打开说明](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)。Android 版使用项目专用密钥签名，[构建文档](docs/BUILD.md#校验发行文件)列出了证书指纹。

**从 v3.0 升级**　先在旧版导出一份 JSON 备份，再退出旧版，覆盖原程序或安装包。应用会沿用本机数据和原来的提示音。v3.1 不再连接第三方网盘，也不会自动下载网盘里的旧数据。只在旧网盘上的记录请先用 v3.0 同步到本机并导出，再到新版导入。

**从 v2 升级**　先退出旧版，包括托盘中的进程，保留原来的 `settings.ini` 和声音文件。将 EXE 替换到原目录，v3 首次启动会尝试读取其中的 `custom_audio_path`。找不到文件时可以在「设置 → 提示音」重新选择。v3 的设置和记录保存在当前用户的应用数据目录，不依赖 EXE 所在文件夹。

## 开始一轮专注

点表盘内的方案名切换方案，点「添加任务」给本轮命名，点「开始专注」。可以直接使用三个内置方案，也可以从「设置 → 专注方案」新建、修改或恢复默认值。

| 内置方案 | 总时长 | 期间小憩 | 结束后休息 |
| --- | ---: | --- | ---: |
| 随机小憩 | 90 分钟 | 每专注 3～5 分钟，随机安排 10 秒 | 20 分钟 |
| 番茄专注 | 25 分钟 | 无 | 5 分钟 |
| 深度工作 | 50 分钟 | 每专注 20 分钟，休息 20 秒 | 10 分钟 |

总时长可设为 1 秒至 24 小时。小憩包含在总时长中，暂停会冻结剩余时间。跳过小憩后立即回到专注，结束时间不变。结束后的休息另算，填 0 即可关闭。

**记录如何统计？** 假设一轮计时 25 分钟，其间实际休息了 30 秒，记录就是 24 分 30 秒。提前结束可以选择保存已有时长或放弃。保存的时长计入当日目标，只有走完一轮才增加完成次数。记录按结束时的本地日期汇总，可查看连续专注天数和近 7 天、30 天趋势。

<p align="center">
  <img src="docs/screens/android.webp" alt="Android 日间计时" width="30%">
  <img src="docs/screens/night.webp" alt="Android 夜间主题" width="30%">
  <img src="docs/screens/history.webp" alt="完成一轮与提前结束的记录明细" width="30%">
</p>

## 按你的习惯提醒

- 桌面端可收进 Windows 托盘或 Mac 菜单栏，也可以把置顶迷你钟放在文档旁边。计时中关闭主窗口会保留后台计时。要完全退出，请使用托盘或菜单栏的退出项。
- Android 通知显示本轮剩余时间，下次小憩另列时刻。共享倒计时暂停后仍可从通知栏继续。系统强行停止应用、重启设备或限制后台活动可能使提醒延后或中断。重新打开应用会根据保存的时间恢复进度。
- 在「设置」中可选桌面全屏休息、手机深色遮罩、应用内提醒或仅计时。点「提示音」按名称选择 12 种声音，点旁边的播放键单独试听。也可选用本机 MP3、WAV 或设备可解码的 OGG 文件，单个文件不超过 8 MB。
- 主题可跟随系统，也可固定为浅色或深色。关闭「海岸插画」后显示纯色背景。

![Windows 置顶迷你钟](docs/screens/mini.webp)

在桌面计时页，按 <kbd>Space</kbd> 开始、暂停或继续，<kbd>M</kbd> 切换迷你钟，<kbd>F</kbd> 切换沉浸模式，<kbd>Esc</kbd> 关闭当前弹窗、跳过全屏休息或退出沉浸模式。

## 三端共用数据

1. 打开右上角云朵或「设置 → 账号与同步」，点「注册」，设置用户名和至少 10 个字符的密码。保存只显示一次的恢复码。
2. 在其余设备登录同一账号，保持「实时同步」开启。三端共享同一轮计时，任一端都能暂停、继续、跳过小憩或结束。
3. 可以在「登录设备」移除不再使用的设备。若网络暂时断开，计时仍在本机运行，重连时核对最新进度。

| 随账号同步 | 只留在本机 |
| --- | --- |
| 进行中的任务、暂停位置、随机小憩安排、方案、历史、每日目标、内置音色和通用偏好 | 未开始的任务草稿、自定义音频、每台设备的登录凭据和实时同步开关 |

**默认服务**　使用 [Countdown 在线服务](https://silentcaty-countdown.zshi6092.chatgpt.site)，只需在应用内注册。服务端可读取同步内容，包括任务名称。请避免写入敏感信息。无需网盘账号。

**网络受限时**　若默认服务返回 403 或无法访问，可在电脑和手机上选择「使用局域网同步」。在电脑上开启服务，再从其他设备输入电脑地址、核对指纹、登录局域网账号。主机需保持联网运行，局域网账号独立于在线账号。跨网络也可以配置[自己的 HTTPS 服务](docs/SERVER.md)。

## 提示音

<img src="docs/screens/sounds.webp" alt="已选玻璃风铃，正在单独试听静心铜钵" width="280">

| 分组 | 可选声音 |
| --- | --- |
| 经典提醒 | 清脆车铃、双音门铃、电子回声、轻快三音 |
| 自然敲击 | 静心铜钵、木质双叩、玻璃风铃、轻柔拨弦 |
| 电子短音 | 深海脉冲、俏皮滑哨、短促双哔、上升滑音 |

[账号设置、隐私与故障排查](docs/SYNC.md) · [源码结构、编译与测试](docs/BUILD.md) · [海岸插画及提示词](docs/artwork.md) · [第三方许可](licenses)
