use serde::Serialize;
use tauri::{
    Manager, Runtime,
    plugin::{Builder, PluginHandle, TauriPlugin, mobile::PluginInvokeError},
};

pub struct Reminders<R: Runtime>(PluginHandle<R>);
pub struct TaskFiles<R: Runtime>(PluginHandle<R>);

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Reminder {
    pub id: String,
    pub title: String,
    pub at: i64,
    pub active: bool,
}

impl<R: Runtime> Reminders<R> {
    pub fn replace(&self, reminders: Vec<Reminder>) -> Result<(), PluginInvokeError> {
        #[derive(Serialize)]
        struct Payload {
            reminders: Vec<Reminder>,
        }
        self.0.run_mobile_plugin("replace", Payload { reminders })
    }

    pub async fn ensure_permission(&self) -> Result<bool, PluginInvokeError> {
        #[derive(serde::Deserialize)]
        struct Status {
            granted: bool,
        }
        self.0
            .run_mobile_plugin_async::<Status>("ensurePermission", ())
            .await
            .map(|status| status.granted)
    }
}

pub fn init<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mitei-reminders")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.mitei.reminders", "ReminderPlugin")?;
            app.manage(Reminders(handle));
            Ok(())
        })
        .build()
}

impl<R: Runtime> TaskFiles<R> {
    pub async fn pick<T: serde::de::DeserializeOwned>(&self) -> Result<T, PluginInvokeError> {
        self.0.run_mobile_plugin_async("pickFiles", ()).await
    }

    pub async fn open(&self, target: &str) -> Result<(), PluginInvokeError> {
        #[derive(Serialize)]
        struct Payload<'a> {
            target: &'a str,
        }
        self.0
            .run_mobile_plugin_async("openFile", Payload { target })
            .await
    }
}

pub fn init_task_files<R: Runtime>() -> TauriPlugin<R> {
    Builder::new("mitei-task-files")
        .setup(|app, api| {
            let handle = api.register_android_plugin("app.mitei.reminders", "TaskFilesPlugin")?;
            app.manage(TaskFiles(handle));
            Ok(())
        })
        .build()
}
