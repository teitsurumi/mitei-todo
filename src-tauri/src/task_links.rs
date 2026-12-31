use crate::db::{Result, error};
use serde::{Deserialize, Serialize};
#[cfg(target_os = "android")]
use tauri::Manager;
use tauri::{AppHandle, Url, WebviewWindow};
#[cfg(not(target_os = "android"))]
use tauri_plugin_dialog::DialogExt;
use tauri_plugin_opener::OpenerExt;

#[derive(Clone, Debug, PartialEq, Eq, Serialize, Deserialize)]
pub struct FileLink {
    pub name: String,
    pub target: String,
}

impl FileLink {
    pub fn is_valid(&self) -> bool {
        if self.name.trim().is_empty() || self.target.chars().any(char::is_control) {
            return false;
        }
        let bytes = self.target.as_bytes();
        self.target.starts_with('/')
            || self.target.starts_with("\\\\")
            || (matches!(bytes, [drive, b':', b'\\' | b'/', ..] if drive.is_ascii_alphabetic()))
            || Url::parse(&self.target).is_ok_and(|url| matches!(url.scheme(), "file" | "content"))
    }
}

#[tauri::command]
pub async fn pick_task_files(window: WebviewWindow) -> Result<Vec<FileLink>> {
    #[cfg(target_os = "android")]
    {
        #[derive(Deserialize)]
        struct Picked {
            files: Vec<FileLink>,
        }
        let result: Picked = window
            .state::<mitei_android_reminders::TaskFiles<tauri::Wry>>()
            .pick()
            .await
            .map_err(error)?;
        Ok(result.files)
    }
    #[cfg(not(target_os = "android"))]
    {
        let picker = window.dialog().file().set_title("添加本地文件链接");
        #[cfg(desktop)]
        let picker = picker.set_parent(&window);
        picker
            .blocking_pick_files()
            .unwrap_or_default()
            .into_iter()
            .map(|file| {
                let path = file.into_path().map_err(error)?;
                let name = path
                    .file_name()
                    .and_then(|name| name.to_str())
                    .ok_or("无法读取文件名。")?;
                let target = path.to_str().ok_or("无法读取文件路径。")?;
                Ok(FileLink {
                    name: name.into(),
                    target: target.into(),
                })
            })
            .collect()
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum LinkKind {
    Web,
    File,
}

#[tauri::command]
pub async fn open_task_link(app: AppHandle, kind: LinkKind, target: String) -> Result<()> {
    if target.chars().any(char::is_control) {
        return Err("链接地址无效。".into());
    }
    match kind {
        LinkKind::Web => {
            let url = Url::parse(&target).map_err(|_| "网页链接无效。")?;
            if !matches!(url.scheme(), "http" | "https") || !url.has_host() {
                return Err("网页链接须使用 HTTP 或 HTTPS。".into());
            }
            app.opener()
                .open_url(url.as_str(), None::<&str>)
                .map_err(error)
        }
        LinkKind::File => open_file(&app, &target).await,
    }
}

#[cfg(not(target_os = "android"))]
async fn open_file(app: &AppHandle, target: &str) -> Result<()> {
    let path = match Url::parse(target).ok().filter(|url| url.scheme() == "file") {
        Some(url) => url.to_file_path().map_err(|_| "本地文件链接无效。")?,
        None => std::path::PathBuf::from(target),
    };
    if !path.is_absolute() {
        return Err("该链接不指向当前设备上的本地文件。".into());
    }
    if !path.is_file() {
        return Err("找不到文件，或文件已移动。请编辑任务并重新添加文件。".into());
    }
    let path = path.to_str().ok_or("无法读取文件路径。")?;
    app.opener().open_path(path, None::<&str>).map_err(error)
}

#[cfg(target_os = "android")]
async fn open_file(app: &AppHandle, target: &str) -> Result<()> {
    if !Url::parse(target).is_ok_and(|url| url.scheme() == "content" && url.has_host()) {
        return Err("请在这台设备上使用「添加文件链接」授予文件访问权限。".into());
    }
    app.state::<mitei_android_reminders::TaskFiles<tauri::Wry>>()
        .open(target)
        .await
        .map_err(error)
}
