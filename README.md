# Mitei Todo

[Release 0.1.4 Windows 安装包](https://github.com/teitsurumi/mitei-todo/releases/tag/0.1.4)

Mitei Todo 是一款离线个人待办应用。可以快速记录任务、用清单整理待办、设置截止日期和系统提醒。任务和清单保存在本机，可通过 JSON 文件备份和恢复。

## Windows 使用说明

运行 Windows 安装包，安装完成后从开始菜单打开应用。首次打开会进入「收件箱」。

### 新建任务和清单

1. 在收件箱输入任务标题，按 Enter 或点击「添加」即可快速保存。
2. 如需补充详情，点击「新建任务」或现有任务的标题，填写备注、清单和优先级。勾选「设置截止日期」后选择日期，再按需填写「系统提醒」。完成后点击「保存任务」。
3. 点击「我的清单」旁的加号，输入名称、选择图标和颜色，再点击「新建清单」。编辑任务时可在「清单」栏把任务移入指定清单。

**新建任务和悬浮窗（收起状态）示意图**

![新建任务和悬浮窗（收起状态）示意图](img/Overview.png)

### 添加并打开链接

- 在备注下方点击「添加文件链接」，可一次选择多个本地文件。点文件旁的叉号可移除链接。
- 备注会自动识别 HTTP、HTTPS、以 `www.` 开头的网址、`file://` 链接和绝对文件路径。路径中有空格时，可用双引号把整条路径括起来。
- 保存后，在任务卡片右侧点击链接，会用系统默认应用打开。链接较多时，把鼠标停在链接区，用滚轮上下查看。

**任务卡片 & 本地文件/网页链接**

![任务卡片 & 本地文件/网页链接](img/Task-card-and-links.png)

### 查看和处理任务

| 视图 | 显示内容 |
| --- | --- |
| 收件箱 | 尚未归入自定义清单的未完成任务 |
| 今天 | 今天到期或已经逾期的未完成任务 |
| 即将到期 | 截止日期在今天之后的未完成任务 |
| 已完成 | 已勾选完成的任务 |

用顶部搜索框查找标题或备注，也可以按截止日期、优先级或最近更新排序。点击任务左侧的勾选按钮将其标记完成，在「已完成」中再次点击可重新打开。要删除任务，点击卡片右上角的删除按钮，或在任务编辑窗口中点击「删除」，再选择「确认删除」。可在删除提示中点击「撤销」。

### 提醒和托盘

- 关闭主窗口后，应用会驻留在 Windows 系统托盘，并继续检查到期提醒。点击托盘图标可重新打开主窗口，右键菜单可快速新建任务或退出应用。
- 需要登录 Windows 后自动运行时，打开「设置」→「常规」，勾选「登录 Windows 后启动到托盘」。
- 应用退出期间错过的提醒会在下次启动时补发，电脑休眠期间错过的提醒会在唤醒后检查。收不到通知时，可检查 Windows 系统设置是否允许应用发送通知。

### 使用悬浮窗

1. 启动应用后，悬浮窗会自动显示。在托盘菜单或「设置」→「悬浮窗」中选择「显示或隐藏悬浮窗」，可以手动切换。
2. 拖动悬浮窗标题栏可移动窗口。在「设置」→「悬浮窗」中可调整置顶和不透明度，修改后点击「应用」。
3. 如需在切换到其他窗口时自动收起，勾选「失去焦点时收起悬浮窗」，设置 **1–10 秒**的停留时间，再点击「应用」。收起后，点击桌面入口可立即展开，也可以将鼠标停在入口上等待设定时间。按住入口可拖动。松手后继续悬停才会重新计时，移开鼠标会取消计时。

**悬浮窗**

![悬浮窗](img/Floating-window.png)

### 数据目录、备份和恢复

- 在「设置」→「数据目录」查看当前保存位置。选择「迁移到新目录」可复制数据并切换保存位置，原目录中的数据库会保留。要接着使用另一目录中已有的数据库，选择「打开已有目录」。
- 在「设置」→「备份与恢复」中选择「导出备份」保存 JSON 文件。需要恢复时，选择「导入备份」并打开该文件。导入会合并任务和清单，保留已有记录，同一备份可重复导入。备份记录文件链接的地址，原文件需另行备份。

**（设置窗口）数据与备份**

![悬浮窗](img/settings-data.png)

## Android

> [!WARNING]
> **Android 版本尚未进行测试。** 安装、通知和数据恢复等功能仍待验证。以下命令仅用于从源码构建和调试。

需要 JDK、NDK、对应的 Rust 编译目标和 Android SDK。当前锁定的 Tauri 模板使用 API 37，通知和文件插件的 Android 库还使用 API 36。配置方式见 [Tauri Android 环境要求](https://v2.tauri.app/start/prerequisites/#android)。

```powershell
pnpm install
pnpm tauri android init
pnpm tauri icon src-tauri/icons/mitei-mark.png
pnpm tauri android dev
pnpm tauri android build --debug --apk
```

Android 应用 ID 为 `com.administrator.miteitodo`，最低系统版本配置为 Android 7.0。在 Android 13 及更高版本上，使用提醒需要授权系统通知。可在「设置」→「系统提醒」中选择「检查通知权限」。

## 从源码构建 Windows 版

需要 Node.js 22.12 或更新版本、pnpm、Rust 和 Tauri 的 Windows 开发依赖。在项目根目录运行以下命令。

```powershell
pnpm install
pnpm tauri dev
pnpm tauri build --bundles nsis
```

`pnpm tauri dev` 启动开发版。构建完成后可在 `src-tauri/target/release/bundle/nsis/` 找到安装包。

## 检查

```powershell
pnpm build
node --experimental-strip-types --test tests/task-links.test.mjs
cargo test --locked --manifest-path src-tauri/Cargo.toml
```
