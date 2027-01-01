# Countdown 3.0

一款可以离线使用的中文专注计时器。给本轮专注写下任务，选好计时方案，再让海岸上的灯塔陪你工作。想在手机和电脑上一起看记录，可以连接自己的网盘。

[下载 v3.0](https://github.com/silentcaty/CountdownApp-v2.0/releases/tag/v3.0) · [连接同一账号](docs/SYNC.md) · [从源码构建](docs/BUILD.md) · [查看 v2.0 源码](https://github.com/silentcaty/CountdownApp-v2.0/tree/2ca5aac714b594c52a4254df4893b22a40ed9835)

![Windows 浅色主界面，90 分钟随机小憩方案](docs/screens/windows.webp)

## 下载与安装

| 平台 | 安装包 | 首次使用 |
| --- | --- | --- |
| Windows 10 / 11 x64 | [countdown_app.exe](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.0/countdown_app.exe) | 双击运行。需要 .NET Framework 4.8 和 [WebView2 运行时](https://developer.microsoft.com/zh-cn/microsoft-edge/webview2/)。 |
| macOS 13 及以上 | [Countdown-macOS-universal.zip](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.0/Countdown-macOS-universal.zip) | 解压后将 Countdown.app 拖到「应用程序」。Intel 和 Apple 芯片共用一个包。 |
| Android 8 及以上 | [Countdown-Android.apk](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.0/Countdown-Android.apk) | 在手机上打开 APK 安装。请使用较新的系统 WebView（105 及以上），首次计时时允许通知。 |

从本仓库下载并核对 [SHA-256 校验值](https://github.com/silentcaty/CountdownApp-v2.0/releases/download/v3.0/SHA256SUMS.txt)。Windows 版没有 Authenticode 签名。Mac 版有本地签名，未用 Developer ID 签名或公证，系统可能提示无法验证开发者。确认文件来源和校验值后，可参阅 [Apple 的打开说明](https://support.apple.com/zh-cn/guide/mac-help/mh40616/mac)。Android 版使用项目专用密钥签名，[构建文档](docs/BUILD.md#校验发行文件)列出了证书指纹。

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
- 手机端显示倒计时通知。锁屏或切换应用后通过通知和声音提醒，点通知回到计时页。系统强行停止应用、重启设备或限制后台活动可能使提醒延后或中断。重新打开应用会根据保存的时间恢复进度。
- 在「设置」中可选桌面全屏休息、手机深色遮罩、应用内提醒或仅计时。可试听原版四种提示音，也可选用本机 MP3、WAV 或设备可解码的 OGG 文件，单个文件不超过 8 MB。
- 主题可跟随系统，也可固定为浅色或深色。关闭「海岸插画」后显示纯色背景。

![Windows 置顶迷你钟](docs/screens/mini.webp)

在桌面计时页，按 <kbd>Space</kbd> 开始、暂停或继续，<kbd>M</kbd> 切换迷你钟，<kbd>F</kbd> 切换沉浸模式，<kbd>Esc</kbd> 关闭当前弹窗、跳过全屏休息或退出沉浸模式。

## 三端共用数据

打开「设置 → 账号与同步」，在每台设备连接**同一个 WebDAV 账号、同一个目录**。可用坚果云、Nextcloud 或兼容的 HTTPS WebDAV 服务。首次连接会合并本机和网盘内容。换设备前可在原设备点「立即同步」，再到新设备同步一次。

| 随账号合并 | 只留在本机 |
| --- | --- |
| 专注方案、已保存的记录和任务名、每日目标、主题、音量等通用偏好 | 正在运行的计时、未开始的任务草稿、自定义音频、登录凭据、自动同步开关 |

默认仅使用本机存储。网盘里的记录是可读的 JSON，包含任务名，未做端到端加密。请使用私人目录和单独的应用密码。可在「设置 → 备份与恢复」导出或合并 JSON 备份。

[账号设置、隐私与故障排查](docs/SYNC.md) · [源码结构、编译与测试](docs/BUILD.md) · [海岸插画及提示词](docs/artwork.md) · [第三方许可](licenses)
