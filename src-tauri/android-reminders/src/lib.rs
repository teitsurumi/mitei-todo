use serde::Serialize;
use tauri::{
    Manager, Runtime,
    plugin::{Builder, PluginHandle, TauriPlugin, mobile::PluginInvokeError},
};

pub struct Reminders<R: Runtime>(PluginHandle<R>);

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
