use crate::task_links::FileLink;
use chrono::{NaiveDate, Utc};
use rusqlite::{Connection, OpenFlags, OptionalExtension, params};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::ErrorKind,
    path::{Path, PathBuf},
    sync::Mutex,
    time::Duration,
};
use uuid::Uuid;

pub type Result<T> = std::result::Result<T, String>;
const DB_NAME: &str = "mitei.sqlite3";
const SCHEMA_VERSION: i64 = 4;
const APP_ID: i64 = 0x4d495445;

pub fn error(err: impl std::fmt::Display) -> String {
    err.to_string()
}

pub fn now() -> i64 {
    Utc::now().timestamp_millis()
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Task {
    pub id: String,
    #[serde(flatten)]
    pub fields: TaskFields,
    pub created_at: i64,
    pub updated_at: i64,
    pub completed_at: Option<i64>,
    pub deleted_at: Option<i64>,
}

#[derive(Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TaskFields {
    pub title: String,
    pub notes: String,
    pub list_id: Option<String>,
    pub priority: u8,
    pub due_date: Option<String>,
    pub remind_at: Option<i64>,
    #[serde(default)]
    pub files: Vec<FileLink>,
}

impl TaskFields {
    fn validate(&mut self) -> Result<()> {
        self.title = self.title.trim().to_owned();
        if self.title.is_empty() || self.title.chars().count() > 160 {
            return Err("任务标题须为 1–160 字。".into());
        }
        if self.notes.chars().count() > 10_000 || self.priority > 3 {
            return Err("请检查备注长度或任务优先级。".into());
        }
        if self.files.iter().any(|file| !file.is_valid()) {
            return Err("存在无效的本地文件链接。".into());
        }
        if let Some(date) = &self.due_date {
            let parsed = NaiveDate::parse_from_str(date, "%Y-%m-%d").map_err(error)?;
            if date.len() != 10 || parsed.format("%Y-%m-%d").to_string() != *date {
                return Err("截止日期格式应为 YYYY-MM-DD。".into());
            }
        }
        if self
            .remind_at
            .is_some_and(|at| !(1..=253_402_300_799_999).contains(&at))
        {
            return Err("提醒时间超出范围。".into());
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct List {
    pub id: String,
    pub name: String,
    pub created_at: i64,
    #[serde(flatten)]
    pub appearance: ListAppearance,
}

#[derive(Serialize, Deserialize)]
#[serde(default)]
pub struct ListAppearance {
    pub icon: String,
    pub color: String,
}

impl Default for ListAppearance {
    fn default() -> Self {
        Self {
            icon: "folder".into(),
            color: "slate".into(),
        }
    }
}

impl ListAppearance {
    fn validate(&self) -> Result<()> {
        if !matches!(
            self.icon.as_str(),
            "folder" | "work" | "home" | "book" | "cart" | "heart" | "star" | "plane"
        ) || !matches!(
            self.color.as_str(),
            "slate" | "indigo" | "blue" | "teal" | "green" | "orange" | "rose" | "purple"
        ) {
            return Err("清单图标或颜色无效。".into());
        }
        Ok(())
    }
}

#[derive(Serialize, Deserialize)]
pub struct DateMark {
    date: String,
    color: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub tasks: Vec<Task>,
    pub lists: Vec<List>,
    pub date_marks: Vec<DateMark>,
}

#[derive(Serialize, Deserialize)]
pub struct Backup {
    version: i64,
    tasks: Vec<Task>,
    lists: Vec<List>,
    #[serde(default, rename = "dateMarks")]
    date_marks: Vec<DateMark>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Imported {
    pub tasks: usize,
    pub lists: usize,
}

pub struct Storage(pub Mutex<Database>);

pub struct Database {
    path: PathBuf,
    #[cfg(windows)]
    locator: PathBuf,
}

impl Database {
    pub fn init(data_dir: &Path, config_dir: &Path) -> Result<Self> {
        fs::create_dir_all(config_dir).map_err(error)?;
        let locator = config_dir.join("database-path.json");
        let path = match File::open(&locator) {
            Ok(file) => serde_json::from_reader(file).map_err(error)?,
            Err(err) if err.kind() == ErrorKind::NotFound => {
                fs::create_dir_all(data_dir).map_err(error)?;
                let path = data_dir.join(DB_NAME);
                let flags = OpenFlags::SQLITE_OPEN_READ_WRITE | OpenFlags::SQLITE_OPEN_CREATE;
                let mut connection = Connection::open_with_flags(&path, flags).map_err(error)?;
                if connection
                    .pragma_query_value(None, "user_version", |row| row.get::<_, i64>(0))
                    .map_err(error)?
                    == 0
                {
                    Self::create_schema(&mut connection)?;
                }
                Self::migrate(&mut connection)?;
                Self::write_locator(&locator, &path)?;
                path
            }
            Err(err) => return Err(error(err)),
        };
        Ok(Self {
            path,
            #[cfg(windows)]
            locator,
        })
    }

    fn create_schema(connection: &mut Connection) -> Result<()> {
        let tx = connection.transaction().map_err(error)?;
        tx.execute_batch(
            "CREATE TABLE lists (
                id TEXT PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, created_at INTEGER NOT NULL
             );
             CREATE TABLE tasks (
                id TEXT PRIMARY KEY, title TEXT NOT NULL, notes TEXT NOT NULL,
                list_id TEXT REFERENCES lists(id), priority INTEGER NOT NULL CHECK(priority BETWEEN 0 AND 3),
                due_date TEXT, remind_at INTEGER, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
                completed_at INTEGER, deleted_at INTEGER, notified_at INTEGER
             );
             CREATE INDEX pending_reminders ON tasks(remind_at)
             WHERE completed_at IS NULL AND deleted_at IS NULL AND notified_at IS NULL;"
        ).map_err(error)?;
        tx.pragma_update(None, "application_id", APP_ID)
            .map_err(error)?;
        tx.pragma_update(None, "user_version", 1).map_err(error)?;
        tx.commit().map_err(error)
    }

    fn migrate(connection: &mut Connection) -> Result<()> {
        let id: i64 = connection
            .pragma_query_value(None, "application_id", |row| row.get(0))
            .map_err(error)?;
        let version: i64 = connection
            .pragma_query_value(None, "user_version", |row| row.get(0))
            .map_err(error)?;
        if id != APP_ID || !(1..=SCHEMA_VERSION).contains(&version) {
            return Err("无法打开此 Mitei Todo 数据库，数据库格式或版本不匹配。".into());
        }
        if version < SCHEMA_VERSION {
            let tx = connection
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .map_err(error)?;
            let current: i64 = tx
                .pragma_query_value(None, "user_version", |row| row.get(0))
                .map_err(error)?;
            if current == 1 {
                tx.execute_batch(
                    "ALTER TABLE lists ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder';
                     ALTER TABLE lists ADD COLUMN color TEXT NOT NULL DEFAULT 'slate';",
                )
                .map_err(error)?;
            }
            if current <= 2 {
                tx.execute_batch("ALTER TABLE tasks ADD COLUMN files TEXT NOT NULL DEFAULT '[]';")
                    .map_err(error)?;
            }
            if current <= 3 {
                tx.execute_batch(
                    "CREATE TABLE calendar_marks (
                        date TEXT PRIMARY KEY NOT NULL,
                        color TEXT NOT NULL CHECK(color IN ('blue','green','amber','rose'))
                    );",
                )
                .map_err(error)?;
                tx.pragma_update(None, "user_version", SCHEMA_VERSION)
                    .map_err(error)?;
            }
            tx.commit().map_err(error)?;
        }
        Ok(())
    }

    fn write_locator(locator: &Path, path: &Path) -> Result<()> {
        let dir = locator.parent().ok_or("配置目录无效。")?;
        let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(error)?;
        serde_json::to_writer(&mut temp, path).map_err(error)?;
        temp.as_file().sync_all().map_err(error)?;
        temp.persist(locator).map_err(error)?;
        Ok(())
    }

    pub fn open(&self) -> Result<Connection> {
        Self::open_path(&self.path)
    }

    fn open_path(path: &Path) -> Result<Connection> {
        let mut conn = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)
            .map_err(|err| format!("数据目录不可用（{}）。{err}", path.display()))?;
        conn.busy_timeout(Duration::from_secs(5)).map_err(error)?;
        conn.pragma_update(None, "foreign_keys", true)
            .map_err(error)?;
        Self::migrate(&mut conn)?;
        Ok(conn)
    }

    pub fn directory(&self) -> &Path {
        self.path.parent().unwrap_or(&self.path)
    }

    #[cfg(windows)]
    pub fn change_directory(&mut self, directory: &Path, use_existing: bool) -> Result<()> {
        let directory = directory.canonicalize().map_err(error)?;
        if !directory.is_dir() {
            return Err("请选择一个本地文件夹。".into());
        }
        let destination = directory.join(DB_NAME);
        if self
            .path
            .canonicalize()
            .ok()
            .zip(destination.canonicalize().ok())
            .is_some_and(|(current, target)| current == target)
        {
            self.open()?;
            return Ok(());
        }
        if use_existing {
            let connection = Self::open_path(&destination)?;
            Self::check_integrity(&connection)?;
        } else {
            if destination.try_exists().map_err(error)? {
                return Err("该目录已有数据库。可选择「打开已有目录」或换一个目录。".into());
            }
            let source = self.open()?;
            let temporary = tempfile::NamedTempFile::new_in(&directory)
                .map_err(error)?
                .into_temp_path();
            source
                .backup(rusqlite::MAIN_DB, &temporary, None)
                .map_err(error)?;
            let copy = Self::open_path(&temporary)?;
            Self::check_integrity(&copy)?;
            drop(copy);
            fs::OpenOptions::new()
                .write(true)
                .open(&temporary)
                .map_err(error)?
                .sync_all()
                .map_err(error)?;
            temporary.persist_noclobber(&destination).map_err(error)?;
        }
        Self::write_locator(&self.locator, &destination)?;
        self.path = destination;
        Ok(())
    }

    #[cfg(windows)]
    fn check_integrity(connection: &Connection) -> Result<()> {
        let result: String = connection
            .query_row("PRAGMA quick_check", [], |row| row.get(0))
            .map_err(error)?;
        if result != "ok" {
            return Err(format!("数据库完整性检查失败。{result}"));
        }
        Ok(())
    }
}

const TASK_COLUMNS: &str = "id,title,notes,list_id,priority,due_date,remind_at,created_at,updated_at,completed_at,deleted_at,files";

fn parse_task(row: &rusqlite::Row<'_>) -> rusqlite::Result<Task> {
    let files: String = row.get(11)?;
    let files = serde_json::from_str(&files).map_err(|err| {
        rusqlite::Error::FromSqlConversionFailure(11, rusqlite::types::Type::Text, Box::new(err))
    })?;
    Ok(Task {
        id: row.get(0)?,
        fields: TaskFields {
            title: row.get(1)?,
            notes: row.get(2)?,
            list_id: row.get(3)?,
            priority: row.get(4)?,
            due_date: row.get(5)?,
            remind_at: row.get(6)?,
            files,
        },
        created_at: row.get(7)?,
        updated_at: row.get(8)?,
        completed_at: row.get(9)?,
        deleted_at: row.get(10)?,
    })
}

fn tasks(conn: &Connection, include_deleted: bool) -> Result<Vec<Task>> {
    let filter = if include_deleted {
        ""
    } else {
        " WHERE deleted_at IS NULL"
    };
    let mut query = conn
        .prepare(&format!("SELECT {TASK_COLUMNS} FROM tasks{filter}"))
        .map_err(error)?;
    query
        .query_map([], parse_task)
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)
}

fn lists(conn: &Connection) -> Result<Vec<List>> {
    let mut query = conn
        .prepare("SELECT id,name,created_at,icon,color FROM lists ORDER BY created_at,id")
        .map_err(error)?;
    query
        .query_map([], |row| {
            Ok(List {
                id: row.get(0)?,
                name: row.get(1)?,
                created_at: row.get(2)?,
                appearance: ListAppearance {
                    icon: row.get(3)?,
                    color: row.get(4)?,
                },
            })
        })
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)
}

pub fn snapshot(conn: &Connection) -> Result<Snapshot> {
    Ok(Snapshot {
        tasks: tasks(conn, false)?,
        lists: lists(conn)?,
        date_marks: date_marks(conn)?,
    })
}

fn date_marks(conn: &Connection) -> Result<Vec<DateMark>> {
    conn.prepare("SELECT date,color FROM calendar_marks ORDER BY date")
        .map_err(error)?
        .query_map([], |row| {
            Ok(DateMark {
                date: row.get(0)?,
                color: row.get(1)?,
            })
        })
        .map_err(error)?
        .collect::<rusqlite::Result<_>>()
        .map_err(error)
}

fn validate_date_mark(date: &str, color: Option<&str>) -> Result<()> {
    if date.len() != 10
        || !NaiveDate::parse_from_str(date, "%Y-%m-%d")
            .is_ok_and(|parsed| parsed.format("%Y-%m-%d").to_string() == date)
    {
        return Err("标记日期格式应为 YYYY-MM-DD。".into());
    }
    if color.is_some_and(|color| !matches!(color, "blue" | "green" | "amber" | "rose")) {
        return Err("标记颜色无效。".into());
    }
    Ok(())
}

pub fn set_date_mark(conn: &Connection, date: &str, color: Option<&str>) -> Result<()> {
    validate_date_mark(date, color)?;
    if let Some(color) = color {
        conn.execute(
            "INSERT INTO calendar_marks(date,color) VALUES (?1,?2)
             ON CONFLICT(date) DO UPDATE SET color=excluded.color",
            params![date, color],
        )
    } else {
        conn.execute("DELETE FROM calendar_marks WHERE date=?1", [date])
    }
    .map_err(error)?;
    Ok(())
}

fn ensure_updated(rows: usize) -> Result<()> {
    if rows == 0 {
        return Err("该任务已不存在，请刷新列表。".into());
    }
    Ok(())
}

pub fn save(conn: &Connection, id: Option<String>, mut fields: TaskFields) -> Result<()> {
    fields.validate()?;
    if fields.due_date.is_none() && fields.remind_at.is_some() {
        let existing: bool = conn.query_row(
            "SELECT EXISTS(SELECT 1 FROM tasks WHERE id=?1 AND deleted_at IS NULL AND due_date IS NULL AND remind_at=?2)",
            params![id, fields.remind_at], |row| row.get(0),
        ).map_err(error)?;
        if !existing {
            return Err("设置系统提醒前，请先设定截止日期。".into());
        }
    }
    let stamp = now();
    let files = serde_json::to_string(&fields.files).map_err(error)?;
    if let Some(id) = id {
        let count = conn
            .execute(
                "UPDATE tasks SET title=?1,notes=?2,list_id=?3,priority=?4,due_date=?5,
            notified_at=CASE WHEN remind_at IS ?6 THEN notified_at ELSE NULL END,
            remind_at=?6,updated_at=?7,files=?8 WHERE id=?9 AND deleted_at IS NULL",
                params![
                    fields.title,
                    fields.notes,
                    fields.list_id,
                    fields.priority,
                    fields.due_date,
                    fields.remind_at,
                    stamp,
                    files,
                    id
                ],
            )
            .map_err(error)?;
        ensure_updated(count)
    } else {
        conn.execute(
            "INSERT INTO tasks(id,title,notes,list_id,priority,due_date,remind_at,created_at,updated_at,files)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?8,?9)",
            params![Uuid::new_v4().to_string(), fields.title, fields.notes, fields.list_id, fields.priority, fields.due_date, fields.remind_at, stamp, files],
        ).map_err(error)?;
        Ok(())
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum TaskAction {
    Complete,
    Reopen,
    Delete,
    Restore,
}

pub fn change_task(conn: &Connection, id: &str, action: TaskAction) -> Result<()> {
    let query = match action {
        TaskAction::Complete => {
            "UPDATE tasks SET completed_at=COALESCE(completed_at,?1),updated_at=?1 WHERE id=?2 AND deleted_at IS NULL"
        }
        TaskAction::Reopen => {
            "UPDATE tasks SET completed_at=NULL,updated_at=?1 WHERE id=?2 AND deleted_at IS NULL"
        }
        TaskAction::Delete => {
            "UPDATE tasks SET deleted_at=COALESCE(deleted_at,?1),updated_at=?1 WHERE id=?2"
        }
        TaskAction::Restore => "UPDATE tasks SET deleted_at=NULL,updated_at=?1 WHERE id=?2",
    };
    ensure_updated(conn.execute(query, params![now(), id]).map_err(error)?)
}

fn validate_list_name(name: &str) -> Result<&str> {
    let name = name.trim();
    if name.is_empty() || name.chars().count() > 40 {
        return Err("清单名称须为 1–40 字。".into());
    }
    Ok(name)
}

pub fn add_list(conn: &Connection, name: &str, appearance: ListAppearance) -> Result<String> {
    appearance.validate()?;
    let id = Uuid::new_v4().to_string();
    let updated = conn
        .execute(
            "INSERT INTO lists(id,name,created_at,icon,color) VALUES (?1,?2,?3,?4,?5) ON CONFLICT(name) DO NOTHING",
            params![id, validate_list_name(name)?, now(), appearance.icon, appearance.color],
        )
        .map_err(error)?;
    if updated == 0 {
        return Err("已有同名清单。".into());
    }
    Ok(id)
}

pub fn export(conn: &Connection) -> Result<Backup> {
    Ok(Backup {
        version: SCHEMA_VERSION,
        tasks: tasks(conn, true)?,
        lists: lists(conn)?,
        date_marks: date_marks(conn)?,
    })
}

pub fn import(conn: &mut Connection, backup: Backup) -> Result<Imported> {
    if !(1..=SCHEMA_VERSION).contains(&backup.version) {
        return Err("此备份版本不受支持。".into());
    }
    let tx = conn.transaction().map_err(error)?;
    let mut result = Imported { tasks: 0, lists: 0 };
    let mut list_ids = std::collections::HashMap::new();
    for list in backup.lists {
        Uuid::parse_str(&list.id).map_err(error)?;
        let name = validate_list_name(&list.name)?;
        list.appearance.validate()?;
        let by_id = tx
            .query_row("SELECT id FROM lists WHERE id=?1", [&list.id], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(error)?;
        let by_name = tx
            .query_row("SELECT id FROM lists WHERE name=?1", [name], |row| {
                row.get::<_, String>(0)
            })
            .optional()
            .map_err(error)?;
        let id = if let Some(existing) = by_id.or(by_name) {
            existing
        } else {
            result.lists += tx
                .execute(
                    "INSERT INTO lists(id,name,created_at,icon,color) VALUES (?1,?2,?3,?4,?5)",
                    params![
                        list.id,
                        name,
                        list.created_at,
                        list.appearance.icon,
                        list.appearance.color
                    ],
                )
                .map_err(error)?;
            list.id.clone()
        };
        list_ids.insert(list.id, id);
    }
    for mut task in backup.tasks {
        Uuid::parse_str(&task.id).map_err(error)?;
        task.fields.validate()?;
        let fields = task.fields;
        let list = fields
            .list_id
            .as_ref()
            .map(|id| list_ids.get(id).ok_or("备份中的任务引用了缺失的清单。"))
            .transpose()?;
        result.tasks += tx.execute(
            "INSERT INTO tasks(id,title,notes,list_id,priority,due_date,remind_at,created_at,updated_at,completed_at,deleted_at,files)
             VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12) ON CONFLICT(id) DO NOTHING",
            params![task.id,fields.title,fields.notes,list,fields.priority,fields.due_date,fields.remind_at,
                task.created_at,task.updated_at,task.completed_at,task.deleted_at,serde_json::to_string(&fields.files).map_err(error)?],
        ).map_err(error)?;
    }
    for mark in backup.date_marks {
        validate_date_mark(&mark.date, Some(&mark.color))?;
        tx.execute(
            "INSERT INTO calendar_marks(date,color) VALUES (?1,?2) ON CONFLICT(date) DO NOTHING",
            params![mark.date, mark.color],
        )
        .map_err(error)?;
    }
    tx.commit().map_err(error)?;
    Ok(result)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample(list_id: Option<String>) -> TaskFields {
        TaskFields {
            title: " 交报告 ".into(),
            notes: "检查附件".into(),
            list_id,
            priority: 3,
            due_date: Some("2027-01-02".into()),
            remind_at: Some(1_799_000_000_000),
            files: Vec::new(),
        }
    }

    #[test]
    fn mutation_and_backup_keep_identity_and_tombstones() {
        let dir = tempfile::tempdir().unwrap();
        let database = Database::init(dir.path(), dir.path()).unwrap();
        let conn = database.open().unwrap();
        let list = add_list(
            &conn,
            "工作",
            ListAppearance {
                icon: "work".into(),
                color: "blue".into(),
            },
        )
        .unwrap();
        let mut fields = sample(Some(list.clone()));
        fields.files = vec![FileLink {
            name: "报告.pdf".into(),
            target: r"C:\资料\报告.pdf".into(),
        }];
        save(&conn, None, fields.clone()).unwrap();

        let data = snapshot(&conn).unwrap();
        let task = &data.tasks[0];
        assert_eq!(task.fields.title, "交报告");
        assert_eq!(task.fields.list_id.as_ref(), Some(&list));
        change_task(&conn, &task.id, TaskAction::Complete).unwrap();
        assert!(snapshot(&conn).unwrap().tasks[0].completed_at.is_some());
        change_task(&conn, &task.id, TaskAction::Reopen).unwrap();
        assert!(snapshot(&conn).unwrap().tasks[0].completed_at.is_none());
        change_task(&conn, &task.id, TaskAction::Delete).unwrap();
        assert!(snapshot(&conn).unwrap().tasks.is_empty());

        let other = tempfile::tempdir().unwrap();
        let mut restored = Database::init(other.path(), other.path())
            .unwrap()
            .open()
            .unwrap();
        let imported = import(&mut restored, export(&conn).unwrap()).unwrap();
        assert_eq!((imported.tasks, imported.lists), (1, 1));
        let repeated = import(&mut restored, export(&conn).unwrap()).unwrap();
        assert_eq!((repeated.tasks, repeated.lists), (0, 0));
        let lists = lists(&restored).unwrap();
        assert_eq!(
            (&*lists[0].appearance.icon, &*lists[0].appearance.color),
            ("work", "blue")
        );
        assert!(snapshot(&restored).unwrap().tasks.is_empty());
        change_task(&restored, &task.id, TaskAction::Restore).unwrap();
        let data = snapshot(&restored).unwrap();
        assert_eq!(data.tasks[0].id, task.id);
        assert_eq!(data.tasks[0].fields.files, fields.files);
    }

    #[test]
    fn invalid_backup_does_not_partially_import() {
        let original = tempfile::tempdir().unwrap();
        let source = Database::init(original.path(), original.path())
            .unwrap()
            .open()
            .unwrap();
        let list = add_list(&source, "工作", ListAppearance::default()).unwrap();
        save(&source, None, sample(Some(list))).unwrap();
        let mut backup = export(&source).unwrap();
        backup.tasks[0].fields.list_id = Some(Uuid::new_v4().to_string());

        let other = tempfile::tempdir().unwrap();
        let mut destination = Database::init(other.path(), other.path())
            .unwrap()
            .open()
            .unwrap();
        assert!(import(&mut destination, backup).is_err());
        let data = snapshot(&destination).unwrap();
        assert!(data.lists.is_empty() && data.tasks.is_empty());
    }

    #[test]
    fn upgrades_existing_lists_and_imports_version_one_backups() {
        let old = tempfile::tempdir().unwrap();
        let path = old.path().join(DB_NAME);
        let mut v1 = Connection::open(&path).unwrap();
        Database::create_schema(&mut v1).unwrap();
        let id = Uuid::new_v4().to_string();
        v1.execute("INSERT INTO lists VALUES (?1, '旧清单', 1)", [&id])
            .unwrap();
        drop(v1);
        let upgraded = Database::init(old.path(), old.path())
            .unwrap()
            .open()
            .unwrap();
        let data = snapshot(&upgraded).unwrap();
        assert_eq!(data.lists[0].id, id);
        assert_eq!(data.lists[0].appearance.icon, "folder");

        let backup = serde_json::from_value(serde_json::json!({
            "version": 1, "tasks": [], "lists": [{"id": id, "name": "旧清单", "createdAt": 1}]
        }))
        .unwrap();
        let fresh = tempfile::tempdir().unwrap();
        let mut destination = Database::init(fresh.path(), fresh.path())
            .unwrap()
            .open()
            .unwrap();
        assert_eq!(import(&mut destination, backup).unwrap().lists, 1);
        assert_eq!(
            snapshot(&destination).unwrap().lists[0].appearance.color,
            "slate"
        );
    }

    #[test]
    fn deadline_removal_cancels_the_reminder_and_legacy_reminders_are_preserved() {
        let dir = tempfile::tempdir().unwrap();
        let conn = Database::init(dir.path(), dir.path())
            .unwrap()
            .open()
            .unwrap();
        let mut fields = sample(None);
        save(&conn, None, fields.clone()).unwrap();
        let id = snapshot(&conn).unwrap().tasks[0].id.clone();
        fields.due_date = None;
        assert!(save(&conn, None, fields.clone()).is_err());
        conn.execute("UPDATE tasks SET due_date=NULL WHERE id=?1", [&id])
            .unwrap();
        save(&conn, Some(id.clone()), fields.clone()).unwrap();
        assert_eq!(
            snapshot(&conn).unwrap().tasks[0].fields.remind_at,
            fields.remind_at
        );
        fields.remind_at = None;
        save(&conn, Some(id), fields).unwrap();
        assert!(snapshot(&conn).unwrap().tasks[0].fields.remind_at.is_none());
    }

    #[test]
    fn upgrades_version_two_tasks_and_backups_without_file_links() {
        let dir = tempfile::tempdir().unwrap();
        let mut old = Connection::open(dir.path().join(DB_NAME)).unwrap();
        Database::create_schema(&mut old).unwrap();
        old.execute_batch(
            "ALTER TABLE lists ADD COLUMN icon TEXT NOT NULL DEFAULT 'folder';
             ALTER TABLE lists ADD COLUMN color TEXT NOT NULL DEFAULT 'slate';
             PRAGMA user_version=2;",
        )
        .unwrap();
        let id = Uuid::new_v4().to_string();
        let notes = "原任务备注 https://example.com";
        old.execute("INSERT INTO tasks(id,title,notes,priority,created_at,updated_at) VALUES (?1,'旧任务',?2,0,1,1)", params![id, notes]).unwrap();
        drop(old);

        let conn = Database::init(dir.path(), dir.path())
            .unwrap()
            .open()
            .unwrap();
        let upgraded = snapshot(&conn).unwrap();
        assert_eq!(upgraded.tasks[0].fields.notes, notes);
        assert!(upgraded.tasks[0].fields.files.is_empty());

        let mut backup = serde_json::to_value(export(&conn).unwrap()).unwrap();
        backup["version"] = serde_json::json!(2);
        backup["tasks"][0].as_object_mut().unwrap().remove("files");
        let other = tempfile::tempdir().unwrap();
        let mut target = Database::init(other.path(), other.path())
            .unwrap()
            .open()
            .unwrap();
        assert_eq!(
            import(&mut target, serde_json::from_value(backup).unwrap())
                .unwrap()
                .tasks,
            1
        );
        assert!(snapshot(&target).unwrap().tasks[0].fields.files.is_empty());
    }

    #[test]
    fn upgrades_version_three_and_round_trips_date_marks() {
        let dir = tempfile::tempdir().unwrap();
        let database = Database::init(dir.path(), dir.path()).unwrap();
        let old = database.open().unwrap();
        let mut fields = sample(None);
        fields.files.push(FileLink {
            name: "报告.pdf".into(),
            target: r"C:\资料\报告.pdf".into(),
        });
        save(&old, None, fields.clone()).unwrap();
        old.execute_batch("DROP TABLE calendar_marks; PRAGMA user_version=3;")
            .unwrap();
        drop(old);

        let conn = database.open().unwrap();
        let data = snapshot(&conn).unwrap();
        assert!(data.date_marks.is_empty());
        assert_eq!(data.tasks[0].fields.files, fields.files);
        assert!(set_date_mark(&conn, "2027-02-29", Some("blue")).is_err());
        assert!(set_date_mark(&conn, "2028-02-29", Some("invalid")).is_err());
        set_date_mark(&conn, "2028-02-29", Some("blue")).unwrap();
        set_date_mark(&conn, "2028-02-29", Some("green")).unwrap();
        set_date_mark(&conn, "2028-03-01", Some("amber")).unwrap();

        let json = serde_json::to_string(&export(&conn).unwrap()).unwrap();
        let other = tempfile::tempdir().unwrap();
        let mut restored = Database::init(other.path(), other.path())
            .unwrap()
            .open()
            .unwrap();
        set_date_mark(&restored, "2028-03-01", Some("rose")).unwrap();
        import(&mut restored, serde_json::from_str(&json).unwrap()).unwrap();
        let marks = snapshot(&restored).unwrap().date_marks;
        assert_eq!(marks.len(), 2);
        assert_eq!(
            (marks[0].date.as_str(), marks[0].color.as_str()),
            ("2028-02-29", "green")
        );
        assert_eq!(marks[1].color, "rose");
        set_date_mark(&restored, "2028-02-29", None).unwrap();
        assert_eq!(snapshot(&restored).unwrap().date_marks.len(), 1);
    }

    #[cfg(windows)]
    #[test]
    fn directory_migration_preserves_data_and_refuses_to_overwrite() {
        let original = tempfile::tempdir().unwrap();
        let target = tempfile::tempdir().unwrap();
        let mut database = Database::init(original.path(), original.path()).unwrap();
        save(&database.open().unwrap(), None, sample(None)).unwrap();
        database.change_directory(target.path(), false).unwrap();
        assert!(original.path().join(DB_NAME).is_file());

        let database = Database::init(original.path(), original.path()).unwrap();
        let conn = database.open().unwrap();
        let task = &snapshot(&conn).unwrap().tasks[0];
        assert_eq!(task.fields.remind_at, sample(None).remind_at);
        drop(conn);

        let other = tempfile::tempdir().unwrap();
        let mut existing = Database::init(other.path(), other.path()).unwrap();
        assert!(existing.change_directory(target.path(), false).is_err());
        assert!(
            snapshot(&existing.open().unwrap())
                .unwrap()
                .tasks
                .is_empty()
        );
        existing.change_directory(target.path(), true).unwrap();
        assert_eq!(
            snapshot(&existing.open().unwrap()).unwrap().tasks[0].id,
            task.id
        );
    }
}
