# Mitei Todo

Windows 和 Android 上的离线个人待办应用。支持收件箱、今天、即将到期、已完成和带图标及颜色的自定义清单。新建任务时勾选「设置截止日期」可填写截止日期，并按需填写系统提醒。

## Windows

需要 Node.js 22.12 或更新版本、pnpm、Rust 和 Tauri 的 Windows 开发依赖。

```powershell
pnpm install
pnpm tauri dev
pnpm tauri build --bundles nsis
```

在「设置」中管理开机自启、悬浮窗、数据目录与备份。关闭主窗口会隐藏到系统托盘，托盘菜单中可以退出程序。托盘驻留期间会检查到期提醒。退出或休眠期间未触发的提醒，会在程序下次运行时补发。

悬浮窗显示所有未完成任务，按提醒时间、截止日期当日结束时间或创建时间由早到晚排列。开启自动收起后，失焦时保留桌面图标。聚焦或鼠标停留时，图标光环显示 1–10 秒的展开进度。点击可立即展开，按住可拖动，松手后重新计时。悬浮窗会从图标位置朝当前显示器的可用空间展开，并在收起时回到图标位置。

迁移数据目录会复制并检查 SQLite 数据库，保留原目录中的文件。更换磁盘后可以使用「打开已有目录」重新关联数据库。JSON 备份可在两端导入，同 ID 的本地记录会保留。

Windows 通知的应用名称和图标应使用安装版验证。

## Android

需要 JDK、NDK、对应的 Rust 编译目标和 Android SDK。当前锁定的 Tauri 模板使用 API 37，通知和文件插件的 Android 库还使用 API 36。配置方式见 [Tauri Android 环境要求](https://v2.tauri.app/start/prerequisites/#android)。

```powershell
pnpm install
pnpm tauri android init
pnpm tauri icon src-tauri/icons/mitei-mark.png
pnpm tauri android dev
pnpm tauri android build --debug --apk
```

Android 应用 ID 为 `com.administrator.miteitodo`，适用于 Android 7.0 及更新版本。提醒源码位于 `src-tauri/android-reminders`。应用用系统闹钟调度本地通知，设备重启后通过系统广播恢复调度。系统省电策略可能延迟通知。Android 13 及以上需要通知权限。

## 检查

```powershell
pnpm build
cargo test --locked --manifest-path src-tauri/Cargo.toml
```
