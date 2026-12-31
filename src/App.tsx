import { useEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDownUp, Bell, CalendarDays, Check, ChevronDown, CircleCheck, Clock, FileText, Flag,
  Folder, Inbox, Link2, Menu, Paperclip, Plus, Search, Settings2, Sun, Trash2, X,
} from "lucide-react";
import {
  api, floatingTimeline, formatDate, inView, localDate, localDateTime, priorityNames, sortedTasks,
} from "./tasks";
import type {
  Fields, Settings, Snapshot, Sort, Task, TaskAction, TaskList, View,
} from "./tasks";
import { FloatingPanel } from "./FloatingPanel";
import { ListIcon, listColors, listIcons } from "./listAppearance";
import { Modal } from "./Modal";
import { SettingsPanel } from "./SettingsPanel";
import { fileLinkKey, taskLinkKey, taskLinks, uniqueFiles } from "./taskLinks";
import type { FileLink, TaskLink } from "./taskLinks";
import "./App.css";

const views = [
  { key: "today", name: "今天", icon: Sun, style: "violet" },
  { key: "inbox", name: "收件箱", icon: Inbox, style: "blue" },
  { key: "upcoming", name: "即将到期", icon: CalendarDays, style: "amber" },
  { key: "completed", name: "已完成", icon: CircleCheck, style: "green" },
] as const;

const emptyMessages = {
  today: ["今天没有到期任务", "有今天需要完成的事？给它加上今天的截止日期。"],
  inbox: ["收件箱是空的", "随手记下想做的事，之后再补充细节。"],
  upcoming: ["暂无即将到期的任务", "设有未来截止日期的任务会出现在这里。"],
  completed: ["还没有已完成的任务", "勾选一项任务后，就可以在这里找到它。"],
};

function TaskEditor({ task, lists, initial, busy, close, save, remove, feedback }: {
  task: Task | null; lists: TaskList[]; initial: { listId: string | null; dueDate: string | null };
  busy: boolean; close: () => void; save: (id: string | null, fields: Fields) => void; remove: (task: Task) => void;
  feedback: ReactNode;
}) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [notes, setNotes] = useState(task?.notes ?? "");
  const [files, setFiles] = useState<FileLink[]>(task?.files ?? []);
  const [picking, setPicking] = useState(false);
  const [pickerError, setPickerError] = useState("");
  const [listId, setList] = useState(task ? task.listId ?? "" : initial.listId ?? "");
  const [priority, setPriority] = useState(task?.priority ?? 0);
  const [dueDate, setDueDate] = useState(task?.dueDate ?? initial.dueDate ?? "");
  const originalReminder = localDateTime(task?.remindAt ?? null);
  const [reminder, setReminder] = useState(originalReminder);
  const [hasDeadline, setHasDeadline] = useState(!!task?.dueDate || !!originalReminder);
  const legacyReminder = !task?.dueDate && !!originalReminder && reminder === originalReminder;
  const detectedCount = useMemo(() => taskLinks(notes, []).length, [notes]);

  async function pickFiles() {
    if (busy || picking) return;
    setPicking(true);
    setPickerError("");
    try {
      const selected = await api.pickTaskFiles();
      setFiles((previous) => uniqueFiles([...previous, ...selected]));
    } catch (err) {
      setPickerError(String(err));
    } finally {
      setPicking(false);
    }
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    if (!title.trim() || busy || picking || (hasDeadline && !dueDate && !legacyReminder)) return;
    save(task?.id ?? null, {
      title, notes, files, listId: listId || null, priority, dueDate: hasDeadline && dueDate ? dueDate : null,
      remindAt: hasDeadline && reminder ? (reminder === originalReminder ? task?.remindAt ?? null : new Date(reminder).getTime()) : null,
    });
  }

  return (
    <Modal label={task ? "编辑任务" : "新建任务"} close={() => { if (!picking) close(); }} feedback={feedback}>
      <form className="editor" onSubmit={submit}>
        <label>标题<input autoFocus required maxLength={160} value={title} onChange={(event) => setTitle(event.target.value)} placeholder="要做什么？" /></label>
        <div className="editor-notes">
          <label>备注<textarea rows={6} maxLength={10000} value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="添加细节，或粘贴网页链接和本地文件路径" /></label>
          <div className="note-links-toolbar">
            <button type="button" className="button secondary" disabled={busy || picking} onClick={() => void pickFiles()}>
              <Paperclip size={15} />添加文件链接
            </button>
            {detectedCount > 0 && <span aria-live="polite">已识别 {detectedCount} 个备注链接</span>}
          </div>
          {pickerError && <p className="note-link-error" role="alert">{pickerError}</p>}
          {files.length > 0 && <ul className="picked-file-links" aria-label="已添加的文件链接">
            {files.map((file) => <li key={fileLinkKey(file.target)}>
              <FileText size={14} /><span title={file.target}>{file.name}</span>
              <button type="button" className="icon-button" aria-label={`移除 ${file.name}`} disabled={busy || picking}
                onClick={() => setFiles((previous) => previous.filter((entry) => entry.target !== file.target))}><X size={14} /></button>
            </li>)}
          </ul>}
        </div>
        <div className="form-grid">
          <label>清单<select value={listId} onChange={(event) => setList(event.target.value)}>
            <option value="">收件箱</option>
            {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          </select></label>
          <label>优先级<select value={priority} onChange={(event) => setPriority(Number(event.target.value))}>
            {priorityNames.map((name, value) => <option key={name} value={value}>{name}</option>)}
          </select></label>
        </div>
        <label className="editor-toggle"><input type="checkbox" checked={hasDeadline}
          onChange={(event) => setHasDeadline(event.target.checked)} /> 设置截止日期</label>
        {hasDeadline && <div className="form-grid">
          <label>截止日期<input type="date" required={!legacyReminder} value={dueDate} onChange={(event) => setDueDate(event.target.value)} /></label>
          <label>系统提醒（可选）<input type="datetime-local" value={reminder} onChange={(event) => setReminder(event.target.value)} /></label>
        </div>}
        <div className="dialog-actions">
          {task && <button type="button" className="text-danger" disabled={busy || picking} onClick={() => remove(task)}><Trash2 size={16} /> 删除</button>}
          <button type="button" className="button secondary push-right" onClick={close} disabled={busy || picking}>取消</button>
          <button type="submit" className="button primary" disabled={busy || picking || !title.trim()}>保存任务</button>
        </div>
      </form>
    </Modal>
  );
}

function TaskRow({ task, list, today, busy, edit, toggle, remove, openLink }: {
  task: Task; list?: TaskList; today: string; busy: boolean; edit: () => void; toggle: () => void;
  remove: () => void; openLink: (link: TaskLink) => void;
}) {
  const completed = task.completedAt !== null;
  const overdue = !completed && task.dueDate !== null && task.dueDate < today;
  const createdDate = localDate(new Date(task.createdAt));
  const links = useMemo(() => taskLinks(task.notes, task.files), [task.notes, task.files]);
  return (
    <li className={`task-row ${completed ? "is-complete" : ""}`}>
      <button className="task-check" type="button" disabled={busy} aria-label={`${completed ? "重新打开" : "完成"} ${task.title}`} aria-pressed={completed} onClick={toggle}>{completed && <Check size={14} />}</button>
      <button className="task-content" type="button" onClick={edit}>
        <span className="task-title">{task.title}</span>
        {task.notes && <span className="task-notes">{task.notes}</span>}
        <span className="task-meta">
          {task.dueDate && <span className={overdue ? "overdue" : ""}><CalendarDays size={13} />{overdue ? "逾期 · " : ""}{formatDate(task.dueDate)}</span>}
          {task.remindAt !== null && <span><Bell size={13} />{localDateTime(task.remindAt).replace("T", " ")}</span>}
          <span><Clock size={13} />创建于 <time dateTime={createdDate}>{formatDate(createdDate)}</time></span>
          {list && <span><ListIcon icon={list.icon} color={list.color} size={13} />{list.name}</span>}
          {task.priority > 0 && <span className={`priority-${task.priority}`}><Flag size={13} />{priorityNames[task.priority]}</span>}
        </span>
      </button>
      {links.length > 0 && <ul className="task-links" aria-label={`${task.title}的链接`} tabIndex={links.length > 1 ? 0 : undefined}>
        {links.map((link) => <li key={taskLinkKey(link)}>
          <button type="button" className="task-link" title={link.target} disabled={busy}
            aria-label={`打开${link.kind === "file" ? "文件" : "网页"} ${link.name}`} onClick={() => openLink(link)}>
            {link.kind === "file" ? <FileText size={14} /> : <Link2 size={14} />}<span>{link.name}</span>
          </button>
        </li>)}
      </ul>}
      <button type="button" className="icon-button task-delete" aria-label={`删除任务 ${task.title}`}
        title="删除任务" disabled={busy} onClick={remove}><Trash2 size={16} /></button>
    </li>
  );
}

function App() {
  const floating = (() => {
    try { return getCurrentWindow().label === "floating"; } catch { return false; }
  })();
  const [snapshot, setSnapshot] = useState<Snapshot>({ tasks: [], lists: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<View>("inbox");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const [today, setToday] = useState(localDate);
  const [entry, setEntry] = useState("");
  const [editor, setEditor] = useState<{ task: Task | null } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [listName, setListName] = useState("");
  const [listIcon, setListIcon] = useState<keyof typeof listIcons>("folder");
  const [listColor, setListColor] = useState<keyof typeof listColors>("slate");
  const [navOpen, setNavOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean; undo?: string } | null>(null);
  const quickRef = useRef<HTMLInputElement>(null);
  const request = useRef(0);
  const running = useRef(false);

  async function reload() {
    const sequence = ++request.current;
    try {
      const result = await api.load();
      if (sequence === request.current) {
        setSnapshot(result);
        setLoadError("");
      }
    } catch (err) {
      if (sequence === request.current) setLoadError(String(err));
    } finally {
      if (sequence === request.current) setLoaded(true);
    }
  }

  async function reloadSettings() {
    setSettings(await api.settings());
  }

  useEffect(() => {
    void reload();
    void reloadSettings().catch((err) => setNotice({ message: String(err), error: true }));
    const subscriptions = [
      listen("tasks-changed", () => void reload()),
      listen("settings-changed", () => void reloadSettings().catch((err) => setNotice({ message: String(err), error: true }))),
    ];
    if (!floating) subscriptions.push(listen("quick-add", () => {
      setSearch("");
      window.requestAnimationFrame(() => quickRef.current?.focus());
    }));
    subscriptions.forEach((subscription) => void subscription.catch(() => {}));
    const refreshDay = () => setToday(localDate());
    const ticker = window.setInterval(refreshDay, 15_000);
    window.addEventListener("focus", refreshDay);
    return () => {
      subscriptions.forEach((subscription) => void subscription.then((unlisten) => unlisten()).catch(() => {}));
      clearInterval(ticker);
      window.removeEventListener("focus", refreshDay);
    };
  }, [floating]);

  useEffect(() => {
    if (!notice || notice.undo || notice.error) return;
    const timeout = window.setTimeout(() => setNotice((current) => current === notice ? null : current), 5000);
    return () => clearTimeout(timeout);
  }, [notice]);

  async function run(work: () => Promise<string | void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setNotice(null);
    try {
      const message = await work();
      if (message) setNotice({ message });
    } catch (err) {
      setNotice({ message: String(err), error: true });
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  const activeList = snapshot.lists.find((list) => view === `list:${list.id}`);
  const currentView = views.find((item) => item.key === view);
  const searching = !floating && search.trim().length > 0;
  const normalized = search.trim().toLocaleLowerCase();
  const tasks = floating ? floatingTimeline(snapshot.tasks) : sortedTasks(
    snapshot.tasks.filter((task) => searching
      ? `${task.title}\n${task.notes}`.toLocaleLowerCase().includes(normalized)
      : inView(task, view, today)), sort, today, view, searching,
  );
  const title = searching ? "搜索结果" : currentView?.name ?? activeList?.name ?? "清单";
  const blank = floating ? ["没有未完成的任务"] : searching ? ["没有匹配的任务", "试试其他标题或备注关键词。"] :
    currentView ? emptyMessages[currentView.key] : ["这份清单还没有任务", "添加一项任务，开始整理这份清单。"];
  const listById = new Map(snapshot.lists.map((list) => [list.id, list]));
  const initial = { listId: searching ? null : activeList?.id ?? null, dueDate: !searching && view === "today" ? today : null };
  const currentDate = new Intl.DateTimeFormat("zh-CN", { weekday: "long", month: "long", day: "numeric" }).format(new Date());

  function go(next: View) {
    setView(next);
    setSearch("");
    setNavOpen(false);
  }

  function quickAdd(event: FormEvent) {
    event.preventDefault();
    const title = entry.trim();
    if (!title) return;
    void run(async () => {
      const result = await api.save(null, { ...initial, dueDate: null, title, notes: "", files: [], priority: 0, remindAt: null });
      setEntry("");
      await reload();
      return result.warning ?? (searching || (!activeList && view !== "inbox") ? "任务已添加到收件箱。" : undefined);
    });
  }

  function act(task: Task, action: TaskAction) {
    void run(async () => {
      const result = await api.action(task.id, action);
      await reload();
      if (action === "delete") {
        setDeleteTarget(null);
        setEditor(null);
        setNotice({ message: result.warning ?? "任务已删除。", undo: task.id });
        return;
      }
      return result.warning ?? undefined;
    });
  }

  const rows = tasks.map((task) => <TaskRow key={task.id} task={task} today={today} busy={busy}
    list={task.listId ? listById.get(task.listId) : undefined}
    edit={() => { if (!floating) setEditor({ task }); else void run(() => api.showMain()); }}
    toggle={() => act(task, task.completedAt === null ? "complete" : "reopen")}
    remove={() => setDeleteTarget(task)} openLink={(link) => void run(() => api.openTaskLink(link))} />);
  const empty = <div className="empty">
    <span className="empty-icon">{floating ? <Clock size={26} /> : searching ? <Search size={26} /> : currentView ? <currentView.icon size={26} /> : <Folder size={26} />}</span>
    <h2>{blank[0]}</h2>{!floating && <p>{blank[1]}</p>}
  </div>;
  const taskArea = loadError ? <div className="error-panel"><p>{loadError}</p>
    <button className="button secondary" onClick={() => void reload()}>重试</button></div> :
    !loaded ? <p className="loading" role="status">正在读取任务…</p> :
    rows.length > 0 ? <ul className="task-list">{rows}</ul> : empty;
  const toast = notice && <div className={`toast ${notice.error ? "toast-error" : ""}`} role={notice.error ? "alert" : "status"}>
    <span>{notice.message}</span>
    {notice.undo && <button onClick={() => {
      const id = notice.undo;
      if (!id) return;
      void run(async () => {
        const result = await api.action(id, "restore");
        await reload();
        return result.warning ?? "已恢复任务。";
      });
    }}>撤销</button>}
    <button className="icon-button" aria-label="关闭提示" onClick={() => setNotice(null)}><X size={16} /></button>
  </div>;

  const confirmDelete = deleteTarget && <Modal label="删除任务" feedback={notice?.error ? toast : null}
    close={() => { if (!busy) setDeleteTarget(null); }}>
    <p className="delete-message">确定删除「{deleteTarget.title}」吗？</p>
    <div className="dialog-actions">
      <button type="button" className="button secondary push-right" autoFocus disabled={busy} onClick={() => setDeleteTarget(null)}>取消</button>
      <button type="button" className="button danger" disabled={busy} onClick={() => act(deleteTarget, "delete")}>确认删除</button>
    </div>
  </Modal>;

  if (floating) return <FloatingPanel settings={settings} feedback={deleteTarget ? null : toast}
    showMain={() => void run(() => api.showMain())} hide={() => void run(() => api.toggleFloating())}>
    {taskArea}
    {confirmDelete}
  </FloatingPanel>;

  function navLink(item: typeof views[number]) {
    const active = !searching && view === item.key;
    const count = snapshot.tasks.filter((task) => inView(task, item.key, today)).length;
    return <button key={item.key} className={`nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
      onClick={() => go(item.key)}><item.icon size={18} className={item.style} /><span>{item.name}</span>
      {count > 0 && <small>{count}</small>}</button>;
  }

  return (
    <div className="app-shell">
      {navOpen && <button className="nav-scrim" aria-label="关闭导航" onClick={() => setNavOpen(false)} />}
      <aside className={`sidebar ${navOpen ? "is-open" : ""}`}>
        <div className="brand"><span className="brand-mark"><Check size={20} strokeWidth={2.7} /></span><span>Mitei Todo</span></div>
        <nav className="side-nav" aria-label="待办导航">{views.map(navLink)}</nav>
        <div className="lists-heading"><h2>我的清单</h2><button className="icon-button" aria-label="新建清单" onClick={() => {
          setListName(""); setListIcon("folder"); setListColor("slate"); setListOpen(true); setNavOpen(false);
        }}><Plus size={19} /></button></div>
        <nav className="custom-lists" aria-label="我的清单">
          {snapshot.lists.map((list) => {
            const active = !searching && view === `list:${list.id}`;
            return <button key={list.id} className={`nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
              onClick={() => go(`list:${list.id}`)}><ListIcon icon={list.icon} color={list.color} /><span>{list.name}</span></button>;
          })}
          {snapshot.lists.length === 0 && <p className="no-lists">把相关的任务放在一起</p>}
        </nav>
        <div className="sidebar-footer">
          <button className="nav-link" onClick={() => { setSettingsOpen(true); setNavOpen(false); }}><Settings2 size={18} /><span>设置</span></button>
        </div>
      </aside>
      <main className="main">
        <header className="toolbar">
          <button className="icon-button mobile-menu" aria-label="打开导航" onClick={() => setNavOpen(true)}><Menu size={22} /></button>
          <label className="search"><Search size={17} /><input type="search" aria-label="搜索任务" placeholder="搜索任务或备注" value={search} onChange={(event) => setSearch(event.target.value)} />
            {search && <button className="icon-button" type="button" aria-label="清除搜索" onClick={() => setSearch("")}><X size={16} /></button>}
          </label>
          <button className="button primary new-button" disabled={!loaded || !!loadError} onClick={() => setEditor({ task: null })}><Plus size={18} /><span>新建任务</span></button>
        </header>
        <div className="content">
          <section aria-labelledby="view-title">
            <div className="view-heading">
              <div><div className="view-date"><CalendarDays size={15} />{currentDate}</div><h1 id="view-title">{title}</h1></div>
              <label className="sort-control"><ArrowDownUp size={15} /><select aria-label="排序任务" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
                <option value="date">截止日期</option><option value="priority">优先级</option><option value="recent">最近更新</option>
              </select><ChevronDown size={14} /></label>
            </div>
            <form className="quick-add" onSubmit={quickAdd}>
              <Plus size={20} />
              <input ref={quickRef} type="text" aria-label="快速添加任务" placeholder="输入任务，按 Enter 添加" maxLength={160}
                disabled={!loaded || !!loadError} value={entry} onChange={(event) => setEntry(event.target.value)} />
              <button type="submit" className="quick-submit" disabled={busy || !entry.trim()}>添加</button>
            </form>
            <div className="task-heading"><h2>{searching ? "匹配的任务" : view === "completed" ? "已完成的任务" : "任务"}</h2>
              {loaded && !loadError && <span>{tasks.length} 项</span>}</div>
            {taskArea}
          </section>
        </div>
      </main>
      <nav className="mobile-tabs" aria-label="常用视图">{views.map(navLink)}</nav>
      {editor && <TaskEditor task={editor.task} lists={snapshot.lists} initial={initial} busy={busy} feedback={deleteTarget ? null : toast}
        close={() => { if (!busy) setEditor(null); }} remove={setDeleteTarget}
        save={(id, fields) => void run(async () => {
          const result = await api.save(id, fields);
          setEditor(null);
          await reload();
          if (result.warning) return result.warning;
          if (settings?.platform === "android" && fields.remindAt !== null) {
            try {
              if (!await api.requestReminders()) return "提醒已保存。请在 Android 设置中启用 Mitei Todo 的通知。";
            } catch (err) {
              return `提醒已保存，无法检查通知权限。${String(err)}`;
            }
          }
          if (id === null && (searching || view === "completed" || view === "upcoming" || (view === "today" && !fields.dueDate))) return "任务已添加。";
        })} />}
      {listOpen && <Modal label="新建清单" feedback={toast} close={() => { if (!busy) setListOpen(false); }}>
        <form className="editor" onSubmit={(event) => {
          event.preventDefault();
          if (!listName.trim()) return;
          void run(async () => {
            const result = await api.addList(listName, { icon: listIcon, color: listColor });
            await reload();
            go(`list:${result.value}`);
            setListOpen(false);
            return result.warning ?? undefined;
          });
        }}>
          <label>清单名称<input autoFocus required maxLength={40} value={listName} onChange={(event) => setListName(event.target.value)} placeholder="例如 工作、生活" /></label>
          <fieldset className="appearance-options"><legend>图标</legend>
            <div className="appearance-choices">{Object.entries(listIcons).map(([id, option]) => <label key={id} title={option.label}>
              <input type="radio" name="list-icon" aria-label={option.label} checked={listIcon === id}
                onChange={() => setListIcon(id as keyof typeof listIcons)} />
              <span><ListIcon icon={id} color={listColor} size={19} /></span>
            </label>)}</div>
          </fieldset>
          <fieldset className="appearance-options"><legend>颜色</legend>
            <div className="appearance-choices">{Object.entries(listColors).map(([id, label]) => <label key={id} title={label}>
              <input type="radio" name="list-color" aria-label={label} checked={listColor === id}
                onChange={() => setListColor(id as keyof typeof listColors)} />
              <span className={`list-tone-${id}`}><i /></span>
            </label>)}</div>
          </fieldset>
          <div className="dialog-actions"><button className="button secondary push-right" type="button" disabled={busy} onClick={() => setListOpen(false)}>取消</button>
            <button type="submit" className="button primary" disabled={busy || !listName.trim()}>新建清单</button></div>
        </form>
      </Modal>}
      {settingsOpen && <SettingsPanel settings={settings} busy={busy} feedback={toast} close={() => { if (!busy) setSettingsOpen(false); }}
        run={(work) => void run(work)} reload={async () => { await reloadSettings(); await reload(); }} />}
      {confirmDelete}
      {!editor && !settingsOpen && !listOpen && !deleteTarget && toast}
    </div>
  );
}

export default App;
