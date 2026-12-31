mod db;
mod task_links;
#[cfg(windows)]
mod windows;

use db::{Database, Result, Storage, error};
use serde::{Deserialize, Serialize};
use std::{
    fs::File,
    io::{Read, Write},
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::{AppHandle, Emitter, Manager, State};
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_fs::{FsExt, OpenOptions};

const BACKUP_LIMIT: u64 = 32 * 1024 * 1024;

#[derive(Serialize)]
struct Outcome<T> {
    value: T,
    warning: Option<String>,
}

fn change<T>(
    app: &AppHandle,
    operation: impl FnOnce(&mut rusqlite::Connection) -> Result<T>,
) -> Result<Outcome<T>> {
    let storage = app.state::<Storage>();
    let db = storage.0.lock().map_err(error)?;
    let mut conn = db.open()?;
    let value = operation(&mut conn)?;
    let warning = sync_reminders(app, &conn)
        .err()
        .map(|err| format!("任务数据已保存，系统提醒更新失败。{err}"));
    let _ = app.emit("tasks-changed", ());
    Ok(Outcome { value, warning })
}

#[cfg(target_os = "android")]
fn sync_reminders(app: &AppHandle, conn: &rusqlite::Connection) -> Result<()> {
    use mitei_android_reminders::{Reminder, Reminders};
    let mut query = conn
        .prepare(
            "SELECT id,title,remind_at,completed_at IS NULL AND deleted_at IS NULL
             FROM tasks WHERE remind_at IS NOT NULL",
        )
        .map_err(error)?;
    let reminders = query
        .query_map([], |row| {
            Ok(Reminder {
                id: row.get(0)?,
                title: row.get(1)?,
                at: row.get(2)?,
                active: row.get(3)?,
            })
        })
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)?;
    app.state::<Reminders<tauri::Wry>>()
        .replace(reminders)
        .map_err(error)
}

#[cfg(not(target_os = "android"))]
fn sync_reminders(_app: &AppHandle, _conn: &rusqlite::Connection) -> Result<()> {
    Ok(())
}

#[tauri::command]
async fn load_tasks(storage: State<'_, Storage>) -> Result<db::Snapshot> {
    let conn = storage.0.lock().map_err(error)?.open()?;
    db::snapshot(&conn)
}

#[tauri::command]
async fn set_date_mark(app: AppHandle, date: String, color: Option<String>) -> Result<()> {
    let conn = app.state::<Storage>().0.lock().map_err(error)?.open()?;
    db::set_date_mark(&conn, &date, color.as_deref())?;
    let _ = app.emit("tasks-changed", ());
    Ok(())
}

#[tauri::command]
async fn save_task(
    app: AppHandle,
    id: Option<String>,
    fields: db::TaskFields,
) -> Result<Outcome<()>> {
    change(&app, |conn| db::save(conn, id, fields))
}

#[tauri::command]
async fn change_task(app: AppHandle, id: String, action: db::TaskAction) -> Result<Outcome<()>> {
    change(&app, |conn| db::change_task(conn, &id, action))
}

#[tauri::command]
async fn add_list(
    app: AppHandle,
    name: String,
    appearance: db::ListAppearance,
) -> Result<Outcome<String>> {
    change(&app, |conn| db::add_list(conn, &name, appearance))
}

#[tauri::command]
async fn backup_export(app: AppHandle) -> Result<bool> {
    let bytes = {
        let storage = app.state::<Storage>();
        let conn = storage.0.lock().map_err(error)?.open()?;
        serde_json::to_vec(&db::export(&conn)?).map_err(error)?
    };
    if bytes.len() as u64 > BACKUP_LIMIT {
        return Err("备份将超过可导入的 32 MB 上限。".into());
    }
    let Some(path) = app
        .dialog()
        .file()
        .set_file_name("mitei-todo-backup.json")
        .add_filter("Mitei Todo", &["json"])
        .blocking_save_file()
    else {
        return Ok(false);
    };
    #[cfg(windows)]
    {
        let path = path.into_path().map_err(error)?;
        if !path
            .extension()
            .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
        {
            return Err("请使用 .json 作为备份文件的扩展名。".into());
        }
        let dir = path.parent().ok_or("备份目录无效。")?;
        let mut temporary = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
        temporary.write_all(&bytes).map_err(error)?;
        temporary.as_file().sync_all().map_err(error)?;
        temporary.persist(path).map_err(error)?;
    }
    #[cfg(not(windows))]
    {
        let mut options = OpenOptions::new();
        options.write(true).truncate(true).create(true);
        let mut file = app.fs().open(path, options).map_err(error)?;
        file.write_all(&bytes).map_err(error)?;
        file.flush().map_err(error)?;
    }
    Ok(true)
}

#[tauri::command]
async fn backup_import(app: AppHandle) -> Result<Option<Outcome<db::Imported>>> {
    let Some(path) = app
        .dialog()
        .file()
        .add_filter("Mitei Todo", &["json"])
        .blocking_pick_file()
    else {
        return Ok(None);
    };
    let mut options = OpenOptions::new();
    options.read(true);
    let file = app.fs().open(path, options).map_err(error)?;
    let mut bytes = Vec::new();
    file.take(BACKUP_LIMIT + 1)
        .read_to_end(&mut bytes)
        .map_err(error)?;
    if bytes.len() as u64 > BACKUP_LIMIT {
        return Err("备份文件超过 32 MB。".into());
    }
    let backup =
        serde_json::from_slice(&bytes).map_err(|err| format!("备份文件格式有误。{err}"))?;
    change(&app, |conn| db::import(conn, backup)).map(Some)
}

#[derive(Clone, Copy, Default, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Theme {
    #[default]
    Light,
    Dark,
}

struct Appearance {
    path: PathBuf,
    theme: Mutex<Theme>,
}

impl Appearance {
    fn load(config: &Path) -> Self {
        let path = config.join("theme.json");
        let theme = File::open(&path)
            .ok()
            .and_then(|file| serde_json::from_reader(file).ok())
            .unwrap_or_default();
        Self {
            path,
            theme: Mutex::new(theme),
        }
    }
}

#[tauri::command]
async fn set_theme(app: AppHandle, appearance: State<'_, Appearance>, theme: Theme) -> Result<()> {
    {
        let mut current = appearance.theme.lock().map_err(error)?;
        let dir = appearance.path.parent().ok_or("配置目录无效。")?;
        let mut temporary = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
        serde_json::to_writer(&mut temporary, &theme).map_err(error)?;
        temporary.as_file().sync_all().map_err(error)?;
        temporary.persist(&appearance.path).map_err(error)?;
        *current = theme;
    }
    let _ = app.emit("settings-changed", ());
    Ok(())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Settings {
    platform: &'static str,
    directory: String,
    autostart: bool,
    always_on_top: bool,
    opacity: u8,
    auto_hide_floating: bool,
    reveal_delay_seconds: u8,
    theme: Theme,
}

#[tauri::command]
async fn get_settings(
    _app: AppHandle,
    storage: State<'_, Storage>,
    appearance: State<'_, Appearance>,
) -> Result<Settings> {
    let theme = *appearance.theme.lock().map_err(error)?;
    let directory = storage
        .0
        .lock()
        .map_err(error)?
        .directory()
        .display()
        .to_string();
    #[cfg(windows)]
    return windows::settings(&_app, directory, theme);
    #[cfg(not(windows))]
    Ok(Settings {
        platform: if cfg!(target_os = "android") {
            "android"
        } else {
            "other"
        },
        directory,
        autostart: false,
        always_on_top: false,
        opacity: 94,
        auto_hide_floating: false,
        reveal_delay_seconds: 2,
        theme,
    })
}

#[tauri::command]
async fn move_data(app: AppHandle, use_existing: bool) -> Result<bool> {
    #[cfg(windows)]
    {
        let Some(path) = app.dialog().file().blocking_pick_folder() else {
            return Ok(false);
        };
        let path = path.into_path().map_err(error)?;
        let storage = app.state::<Storage>();
        storage
            .0
            .lock()
            .map_err(error)?
            .change_directory(&path, use_existing)?;
        let _ = app.emit("tasks-changed", ());
        Ok(true)
    }
    #[cfg(not(windows))]
    {
        let _ = (app, use_existing);
        Err("此平台使用应用私有目录。".into())
    }
}

#[tauri::command]
async fn set_autostart(app: AppHandle, enabled: bool) -> Result<()> {
    #[cfg(windows)]
    return windows::autostart(&app, enabled);
    #[cfg(not(windows))]
    {
        let _ = (app, enabled);
        Err("此平台无开机自启设置。".into())
    }
}

#[tauri::command]
async fn toggle_floating(app: AppHandle) -> Result<()> {
    #[cfg(windows)]
    return windows::toggle_floating(&app);
    #[cfg(not(windows))]
    {
        let _ = app;
        Err("此平台无桌面悬浮窗。".into())
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
struct FloatingOptions {
    always_on_top: bool,
    opacity: u8,
    auto_hide_floating: bool,
    reveal_delay_seconds: u8,
}

#[tauri::command]
async fn update_floating(app: AppHandle, options: FloatingOptions) -> Result<()> {
    #[cfg(windows)]
    return windows::update_floating(&app, options);
    #[cfg(not(windows))]
    {
        let _ = (
            app,
            options.always_on_top,
            options.opacity,
            options.auto_hide_floating,
            options.reveal_delay_seconds,
        );
        Err("此平台无桌面悬浮窗。".into())
    }
}

#[tauri::command]
async fn resize_floating(window: tauri::WebviewWindow, compact: bool) -> Result<()> {
    #[cfg(windows)]
    return windows::resize_floating(&window, compact);
    #[cfg(not(windows))]
    {
        let _ = (window, compact);
        Err("此平台无桌面悬浮窗。".into())
    }
}

#[derive(serde::Deserialize)]
#[serde(rename_all = "camelCase")]
enum FloatingDrag {
    Start,
    Move,
    End,
}

#[tauri::command]
async fn drag_floating(window: tauri::WebviewWindow, phase: FloatingDrag) -> Result<()> {
    #[cfg(windows)]
    return windows::drag_floating(&window, phase);
    #[cfg(not(windows))]
    {
        let _ = (window, phase);
        Err("此平台无桌面悬浮窗。".into())
    }
}

#[tauri::command]
async fn show_main(app: AppHandle) -> Result<()> {
    #[cfg(windows)]
    return windows::show_main(&app);
    #[cfg(not(windows))]
    {
        let _ = app;
        Ok(())
    }
}

#[tauri::command]
async fn request_reminders(app: AppHandle) -> Result<bool> {
    #[cfg(target_os = "android")]
    {
        return app
            .state::<mitei_android_reminders::Reminders<tauri::Wry>>()
            .ensure_permission()
            .await
            .map_err(error);
    }
    #[cfg(not(target_os = "android"))]
    {
        let _ = app;
        Ok(true)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let builder = tauri::Builder::default();
    #[cfg(windows)]
    let builder = windows::plugins(builder);
    #[cfg(target_os = "android")]
    let builder = builder
        .plugin(mitei_android_reminders::init())
        .plugin(mitei_android_reminders::init_task_files());

    builder
        .plugin(tauri_plugin_fs::init())
        .plugin(tauri_plugin_dialog::init())
        .plugin(
            tauri_plugin_opener::Builder::new()
                .open_js_links_on_click(false)
                .build(),
        )
        .setup(|app| {
            let config = app.path().app_config_dir()?;
            let data = app.path().app_local_data_dir()?;
            app.manage(Storage(Mutex::new(Database::init(&data, &config)?)));
            app.manage(Appearance::load(&config));
            #[cfg(windows)]
            windows::setup(app, &config)?;
            #[cfg(target_os = "android")]
            {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn_blocking(move || {
                    let storage = handle.state::<Storage>();
                    let result = storage
                        .0
                        .lock()
                        .map_err(error)
                        .and_then(|db| sync_reminders(&handle, &db.open()?));
                    if let Err(err) = result {
                        eprintln!("Unable to restore system reminders: {err}");
                    }
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            load_tasks,
            set_date_mark,
            save_task,
            task_links::pick_task_files,
            task_links::open_task_link,
            change_task,
            add_list,
            backup_export,
            backup_import,
            get_settings,
            set_theme,
            move_data,
            set_autostart,
            toggle_floating,
            update_floating,
            resize_floating,
            drag_floating,
            show_main,
            request_reminders
        ])
        .run(tauri::generate_context!())
        .expect("error while running Mitei Todo");
}
