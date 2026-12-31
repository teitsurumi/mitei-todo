use crate::{
    Settings,
    db::{Result, Storage, error, now},
};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    path::{Path, PathBuf},
    sync::{
        Mutex,
        atomic::{AtomicBool, Ordering},
    },
    time::Duration,
};
use tauri::{
    App, AppHandle, Builder, Emitter, LogicalSize, Manager, Monitor, PhysicalPosition,
    PhysicalSize, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent, Wry,
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
};
use tauri_plugin_autostart::ManagerExt;
use tauri_plugin_notification::NotificationExt;

const BACKGROUND: &str = "--background";
const FLOATING_MIN: LogicalSize<f64> = LogicalSize::new(285.0, 260.0);
const FLOATING_COMPACT: LogicalSize<f64> = LogicalSize::new(56.0, 56.0);

#[derive(Serialize, Deserialize)]
#[serde(default)]
struct FloatingSettings {
    always_on_top: bool,
    opacity: u8,
    position: Option<(i32, i32)>,
    auto_hide_floating: bool,
    reveal_delay_seconds: u8,
}

impl Default for FloatingSettings {
    fn default() -> Self {
        Self {
            always_on_top: true,
            opacity: 90,
            position: None,
            auto_hide_floating: false,
            reveal_delay_seconds: 2,
        }
    }
}

struct Desktop {
    path: PathBuf,
    floating: Mutex<FloatingSettings>,
    position_changed: AtomicBool,
    layout: Mutex<FloatingLayout>,
}

#[derive(Default)]
struct FloatingLayout {
    expanded_size: Option<LogicalSize<f64>>,
    icon_offset: (f64, f64),
    drag_offset: Option<PhysicalPosition<f64>>,
}

impl FloatingLayout {
    fn icon_position(&self, window: &WebviewWindow) -> Result<PhysicalPosition<i32>> {
        let mut origin = window.outer_position().map_err(error)?;
        if self.expanded_size.is_none() && self.icon_offset != (0.0, 0.0) {
            let scale = window.scale_factor().map_err(error)?;
            let window_size = window.inner_size().map_err(error)?;
            let icon = FLOATING_COMPACT.to_physical::<u32>(scale);
            let x = (self.icon_offset.0 * scale)
                .min(window_size.width.saturating_sub(icon.width).into());
            let y = (self.icon_offset.1 * scale)
                .min(window_size.height.saturating_sub(icon.height).into());
            origin.x += x.round() as i32;
            origin.y += y.round() as i32;
        }
        Ok(origin)
    }
}

impl Desktop {
    fn save(&self, prefs: &FloatingSettings) -> Result<()> {
        let parent = self.path.parent().ok_or("配置目录无效。")?;
        let temp = tempfile::NamedTempFile::new_in(parent).map_err(error)?;
        serde_json::to_writer(temp.as_file(), prefs).map_err(error)?;
        temp.as_file().sync_all().map_err(error)?;
        temp.persist(&self.path).map_err(error)?;
        Ok(())
    }
}

pub fn plugins(builder: Builder<Wry>) -> Builder<Wry> {
    builder
        .plugin(tauri_plugin_single_instance::init(|app, args, _| {
            if !args.iter().any(|arg| arg == BACKGROUND) {
                let _ = show_main(app);
            }
        }))
        .plugin(
            tauri_plugin_autostart::Builder::new()
                .arg(BACKGROUND)
                .build(),
        )
        .plugin(tauri_plugin_notification::init())
}

pub fn setup(app: &mut App, config: &Path) -> Result<()> {
    let path = config.join("floating.json");
    let floating = File::open(&path)
        .ok()
        .and_then(|file| serde_json::from_reader(file).ok())
        .unwrap_or_default();
    app.manage(Desktop {
        path,
        floating: Mutex::new(floating),
        position_changed: AtomicBool::new(false),
        layout: Mutex::new(FloatingLayout::default()),
    });

    let open = MenuItem::with_id(app, "open", "打开主窗口", true, None::<&str>).map_err(error)?;
    let add = MenuItem::with_id(app, "add", "快速新建", true, None::<&str>).map_err(error)?;
    let floating = MenuItem::with_id(app, "floating", "显示或隐藏悬浮窗", true, None::<&str>)
        .map_err(error)?;
    let exit = MenuItem::with_id(app, "exit", "退出", true, None::<&str>).map_err(error)?;
    let separator = PredefinedMenuItem::separator(app).map_err(error)?;
    let menu =
        Menu::with_items(app, &[&open, &add, &floating, &separator, &exit]).map_err(error)?;

    let icon = app
        .default_window_icon()
        .cloned()
        .ok_or("应用托盘图标缺失。")?;
    TrayIconBuilder::new()
        .icon(icon)
        .tooltip("Mitei Todo")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| {
            let result = match event.id().as_ref() {
                "open" => show_main(app),
                "add" => show_main(app)
                    .and_then(|()| app.emit_to("main", "quick-add", ()).map_err(error)),
                "floating" => {
                    let handle = app.clone();
                    tauri::async_runtime::spawn_blocking(move || {
                        if let Err(err) = toggle_floating(&handle) {
                            eprintln!("Floating window: {err}");
                        }
                    });
                    Ok(())
                }
                "exit" => {
                    save_position(app);
                    app.exit(0);
                    Ok(())
                }
                _ => Ok(()),
            };
            if let Err(err) = result {
                eprintln!("Tray action failed: {err}");
            }
        })
        .on_tray_icon_event(|tray, event| {
            if matches!(
                event,
                TrayIconEvent::Click {
                    button: MouseButton::Left,
                    button_state: MouseButtonState::Up,
                    ..
                }
            ) {
                let _ = show_main(tray.app_handle());
            }
        })
        .build(app)
        .map_err(error)?;

    let main = app.get_webview_window("main").ok_or("找不到主窗口。")?;
    let window = main.clone();
    main.on_window_event(move |event| {
        if let WindowEvent::CloseRequested { api, .. } = event {
            api.prevent_close();
            let _ = window.hide();
        }
    });
    if !std::env::args().any(|arg| arg == BACKGROUND) {
        show_main(app.handle())?;
    }

    let floating_app = app.handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        if let Err(err) = show_floating(&floating_app, false) {
            eprintln!("Unable to show floating window at startup: {err}");
        }
    });

    let handle = app.handle().clone();
    std::thread::spawn(move || {
        loop {
            save_position(&handle);
            if let Err(err) = send_due(&handle) {
                eprintln!("Reminder check failed: {err}");
            }
            std::thread::sleep(Duration::from_secs(10));
        }
    });
    Ok(())
}

fn send_due(app: &AppHandle) -> Result<()> {
    let storage = app.state::<Storage>();
    let db = storage.0.lock().map_err(error)?;
    let mut conn = db.open()?;
    let stamp = now();
    let tx = conn.transaction().map_err(error)?;
    let (count, title): (i64, Option<String>) = tx.query_row(
        "SELECT COUNT(*),MIN(title) FROM tasks WHERE completed_at IS NULL AND deleted_at IS NULL
         AND notified_at IS NULL AND remind_at<=?1",
        [stamp], |row| Ok((row.get(0)?, row.get(1)?)),
    ).map_err(error)?;
    if count == 0 {
        return Ok(());
    }
    let message = if count == 1 {
        title.unwrap_or_default()
    } else {
        format!("有 {count} 项待办需要处理。")
    };
    tx.execute(
        "UPDATE tasks SET notified_at=?1 WHERE completed_at IS NULL AND deleted_at IS NULL
         AND notified_at IS NULL AND remind_at<=?1",
        [stamp],
    )
    .map_err(error)?;
    app.notification()
        .builder()
        .title("Mitei Todo · 待办提醒")
        .body(message)
        .show()
        .map_err(error)?;
    tx.commit().map_err(error)
}

pub fn show_main(app: &AppHandle) -> Result<()> {
    let window = app.get_webview_window("main").ok_or("找不到主窗口。")?;
    window.show().map_err(error)?;
    window.unminimize().map_err(error)?;
    window.set_focus().map_err(error)
}

pub fn autostart(app: &AppHandle, enabled: bool) -> Result<()> {
    let manager = app.autolaunch();
    if enabled {
        manager.enable().map_err(error)
    } else {
        manager.disable().map_err(error)
    }
}

pub fn settings(app: &AppHandle, directory: String, theme: crate::Theme) -> Result<Settings> {
    let desktop = app.state::<Desktop>();
    let prefs = desktop.floating.lock().map_err(error)?;
    Ok(Settings {
        platform: "windows",
        directory,
        autostart: app.autolaunch().is_enabled().map_err(error)?,
        always_on_top: prefs.always_on_top,
        opacity: prefs.opacity,
        auto_hide_floating: prefs.auto_hide_floating,
        reveal_delay_seconds: prefs.reveal_delay_seconds.clamp(1, 10),
        theme,
    })
}

pub fn update_floating(app: &AppHandle, options: crate::FloatingOptions) -> Result<()> {
    let desktop = app.state::<Desktop>();
    let mut prefs = desktop.floating.lock().map_err(error)?;
    let updated = FloatingSettings {
        always_on_top: options.always_on_top,
        opacity: options.opacity.clamp(55, 100),
        position: prefs.position,
        auto_hide_floating: options.auto_hide_floating,
        reveal_delay_seconds: options.reveal_delay_seconds.clamp(1, 10),
    };
    desktop.save(&updated)?;
    *prefs = updated;
    drop(prefs);
    if let Some(window) = app.get_webview_window("floating") {
        window
            .set_always_on_top(options.always_on_top)
            .map_err(error)?;
    }
    let _ = app.emit("settings-changed", ());
    Ok(())
}

pub fn resize_floating(window: &WebviewWindow, compact: bool) -> Result<()> {
    if window.label() != "floating" {
        return Err("此操作仅适用于悬浮窗。".into());
    }
    let desktop = window.state::<Desktop>();
    let mut layout = desktop.layout.lock().map_err(error)?;
    if compact && layout.expanded_size.is_none() {
        let scale = window.scale_factor().map_err(error)?;
        let size = window.inner_size().map_err(error)?.to_logical(scale);
        let mut anchor = layout.icon_position(window)?;
        if let Some(monitor) = monitor_at(window, anchor)? {
            anchor = fit_position(
                anchor,
                FLOATING_COMPACT.to_physical(monitor.scale_factor()),
                &monitor,
            );
        }
        window.set_min_size(Some(FLOATING_COMPACT)).map_err(error)?;
        if let Err(err) = window.set_size(FLOATING_COMPACT) {
            let _ = window.set_min_size(Some(FLOATING_MIN));
            return Err(error(err));
        }
        layout.expanded_size = Some(size);
        layout.icon_offset = (0.0, 0.0);
        window.set_position(anchor).map_err(error)?;
    } else if !compact && let Some(size) = layout.expanded_size {
        let anchor = window.outer_position().map_err(error)?;
        let mut target = size;
        let mut minimum = FLOATING_MIN;
        let mut origin = anchor;
        let mut scale = window.scale_factor().map_err(error)?;
        if let Some(monitor) = monitor_at(window, anchor)? {
            scale = monitor.scale_factor();
            let work = monitor.work_area();
            let available = work.size.to_logical::<f64>(scale);
            target = LogicalSize::new(
                size.width.min(available.width),
                size.height.min(available.height),
            );
            minimum = LogicalSize::new(
                FLOATING_MIN.width.min(available.width),
                FLOATING_MIN.height.min(available.height),
            );
            let icon = FLOATING_COMPACT.to_physical::<u32>(scale);
            let panel = target.to_physical::<u32>(scale);
            origin = PhysicalPosition::new(
                anchored_axis(
                    anchor.x,
                    icon.width,
                    panel.width,
                    work.position.x,
                    work.size.width,
                ),
                anchored_axis(
                    anchor.y,
                    icon.height,
                    panel.height,
                    work.position.y,
                    work.size.height,
                ),
            );
        }
        window.set_size(target).map_err(error)?;
        window.set_position(origin).map_err(error)?;
        window.set_min_size(Some(minimum)).map_err(error)?;
        layout.expanded_size = None;
        layout.drag_offset = None;
        layout.icon_offset = (
            f64::from(anchor.x - origin.x) / scale,
            f64::from(anchor.y - origin.y) / scale,
        );
    }
    desktop.position_changed.store(true, Ordering::Relaxed);
    Ok(())
}

pub fn drag_floating(window: &WebviewWindow, phase: crate::FloatingDrag) -> Result<()> {
    if window.label() != "floating" {
        return Err("此操作仅适用于悬浮窗。".into());
    }
    let desktop = window.state::<Desktop>();
    let mut layout = desktop.layout.lock().map_err(error)?;
    if layout.expanded_size.is_none() {
        return Ok(());
    }
    match phase {
        crate::FloatingDrag::Start => {
            let cursor = window.cursor_position().map_err(error)?;
            let origin = window.outer_position().map_err(error)?;
            layout.drag_offset = Some(PhysicalPosition::new(
                cursor.x - f64::from(origin.x),
                cursor.y - f64::from(origin.y),
            ));
        }
        crate::FloatingDrag::Move => {
            if let Some(offset) = layout.drag_offset {
                let cursor = window.cursor_position().map_err(error)?;
                let mut target = PhysicalPosition::new(
                    (cursor.x - offset.x).round() as i32,
                    (cursor.y - offset.y).round() as i32,
                );
                if let Some(monitor) = monitor_at(
                    window,
                    PhysicalPosition::new(cursor.x as i32, cursor.y as i32),
                )? {
                    target = fit_position(
                        target,
                        FLOATING_COMPACT.to_physical(monitor.scale_factor()),
                        &monitor,
                    );
                }
                window.set_position(target).map_err(error)?;
            }
        }
        crate::FloatingDrag::End => {
            layout.drag_offset = None;
        }
    }
    Ok(())
}

fn monitor_at(window: &WebviewWindow, position: PhysicalPosition<i32>) -> Result<Option<Monitor>> {
    let target = window
        .monitor_from_point(f64::from(position.x), f64::from(position.y))
        .map_err(error)?;
    if target.is_some() {
        return Ok(target);
    }
    window.current_monitor().map_err(error)
}

fn fit_axis(origin: i32, window_size: u32, start: i32, available: u32) -> i32 {
    let end = i64::from(start) + i64::from(available.saturating_sub(window_size));
    i64::from(origin).clamp(i64::from(start), end) as i32
}

fn anchored_axis(icon: i32, icon_size: u32, panel_size: u32, start: i32, available: u32) -> i32 {
    let forward = i64::from(start) + i64::from(available) - i64::from(icon);
    let backward = i64::from(icon) + i64::from(icon_size) - i64::from(start);
    let origin = if forward < i64::from(panel_size) && backward > forward {
        (i64::from(icon) + i64::from(icon_size) - i64::from(panel_size)) as i32
    } else {
        icon
    };
    fit_axis(origin, panel_size, start, available)
}

fn fit_position(
    position: PhysicalPosition<i32>,
    size: PhysicalSize<u32>,
    monitor: &Monitor,
) -> PhysicalPosition<i32> {
    let work = monitor.work_area();
    PhysicalPosition::new(
        fit_axis(position.x, size.width, work.position.x, work.size.width),
        fit_axis(position.y, size.height, work.position.y, work.size.height),
    )
}

fn place(window: &WebviewWindow, position: Option<(i32, i32)>, auto_hide: bool) -> Result<()> {
    if let Some((x, y)) = position {
        let origin = PhysicalPosition::new(x, y);
        if let Some(monitor) = window
            .monitor_from_point(x.into(), y.into())
            .map_err(error)?
        {
            let size = if auto_hide {
                FLOATING_COMPACT.to_physical(monitor.scale_factor())
            } else {
                window.outer_size().map_err(error)?
            };
            return window
                .set_position(fit_position(origin, size, &monitor))
                .map_err(error);
        }
    }
    window.center().map_err(error)
}

pub fn toggle_floating(app: &AppHandle) -> Result<()> {
    if let Some(window) = app.get_webview_window("floating")
        && window.is_visible().map_err(error)?
    {
        save_position(app);
        return window.hide().map_err(error);
    }
    show_floating(app, true)
}

fn show_floating(app: &AppHandle, focused: bool) -> Result<()> {
    if let Some(window) = app.get_webview_window("floating") {
        return window.show().map_err(error);
    }

    let desktop = app.state::<Desktop>();
    let (position, pinned, auto_hide) = {
        let prefs = desktop.floating.lock().map_err(error)?;
        (
            prefs.position,
            prefs.always_on_top,
            prefs.auto_hide_floating,
        )
    };
    let window = WebviewWindowBuilder::new(app, "floating", WebviewUrl::App("index.html".into()))
        .title("Mitei Todo · 待办时间线")
        .inner_size(340.0, 420.0)
        .min_inner_size(FLOATING_MIN.width, FLOATING_MIN.height)
        .decorations(false)
        .shadow(false)
        .transparent(true)
        .skip_taskbar(true)
        .always_on_top(pinned)
        .focused(focused)
        .visible(false)
        .build()
        .map_err(error)?;
    place(&window, position, auto_hide)?;
    if auto_hide {
        resize_floating(&window, true)?;
    }
    let handle = app.clone();
    let floating = window.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::Moved(_) => {
            handle
                .state::<Desktop>()
                .position_changed
                .store(true, Ordering::Relaxed);
        }
        WindowEvent::CloseRequested { api, .. } => {
            api.prevent_close();
            save_position(&handle);
            let _ = floating.hide();
        }
        _ => {}
    });
    window.show().map_err(error)
}

fn save_position(app: &AppHandle) {
    let desktop = app.state::<Desktop>();
    if !desktop.position_changed.swap(false, Ordering::Relaxed) {
        return;
    }
    let Some(window) = app.get_webview_window("floating") else {
        return;
    };
    let Ok(layout) = desktop.layout.try_lock() else {
        desktop.position_changed.store(true, Ordering::Relaxed);
        return;
    };
    if let Ok(anchor) = layout.icon_position(&window)
        && let Ok(mut prefs) = desktop.floating.lock()
    {
        prefs.position = Some((anchor.x, anchor.y));
        if let Err(err) = desktop.save(&prefs) {
            desktop.position_changed.store(true, Ordering::Relaxed);
            eprintln!("Unable to save floating window position: {err}");
        }
    }
}

#[cfg(test)]
#[test]
fn floating_panel_adapts_to_edges_and_offset_monitors() {
    assert_eq!(anchored_axis(100, 56, 340, 0, 1920), 100);
    assert_eq!(anchored_axis(1864, 56, 340, 0, 1920), 1580);
    assert_eq!(anchored_axis(-56, 56, 340, -1280, 1280), -340);
    assert_eq!(anchored_axis(-1280, 56, 340, -1280, 1280), -1280);
    assert_eq!(anchored_axis(160, 56, 340, 0, 400), 60);
    assert_eq!(anchored_axis(20, 56, 340, 0, 240), 0);
    assert_eq!(fit_axis(-22, 56, -1280, 1280), -56);
}
