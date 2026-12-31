import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWindow } from "@tauri-apps/api/window";
import {
  ArrowDownUp, Bell, CalendarDays, Check, ChevronDown, CircleCheck, Clock, FileText, Flag,
  Folder, House, Inbox, Link2, Menu, Paperclip, Plus, Search, Settings2, Trash2, X,
} from "lucide-react";
import {
  api, floatingTimeline, formatDate, inView, localDate, localDateTime, priorityNames,
  reminderWindowDays, scheduledTasksByDay, sortedTasks, upcomingReminders,
} from "./tasks";
import type {
  Fields, Settings, Snapshot, Sort, Task, TaskAction, TaskList, View,
} from "./tasks";
import { calendarDateLabel, CompletionHistory, HomeCalendar, weekdayLabel } from "./Calendar";
import { dateAtNoon } from "./calendarDates";
import { FloatingPanel } from "./FloatingPanel";
import { ListIcon, listColors, listIcons } from "./listAppearance";
import { Modal } from "./Modal";
import { SettingsPanel } from "./SettingsPanel";
import { fileLinkKey, taskLinkKey, taskLinks, uniqueFiles } from "./taskLinks";
import type { FileLink, TaskLink } from "./taskLinks";
import "./App.css";

const unclassified = { key: "inbox", name: "无分类", icon: Inbox, style: "blue" } as const;
const primaryViews = [
  { key: "home", name: "主页", icon: House, style: "violet" },
  { key: "upcoming", name: "即将到期", icon: CalendarDays, style: "amber" },
  { key: "completed", name: "已完成", icon: CircleCheck, style: "green" },
] as const;
const views = [...primaryViews, unclassified];

const emptyMessages = {
  home: ["这一天还没有安排", "可以为所选日期添加一项任务。"],
  inbox: ["暂无无分类任务", "随手记下想做的事，之后再补充细节。"],
  upcoming: ["暂无即将触发的提醒", "为任务设置系统提醒后，可在这里查看接下来几天的安排。"],
  completed: ["还没有已完成的任务", "勾选一项任务后，就可以在这里找到它。"],
};

function TaskEditor({ task, lists, initial, busy, close, save, remove, feedback }: {
  task: Task | null; lists: TaskList[]; initial: { listId: string | null; dueDate: string };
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
  const [dueDate, setDueDate] = useState(task ? task.dueDate ?? "" : initial.dueDate);
  const originalReminder = localDateTime(task?.remindAt ?? null);
  const [reminder, setReminder] = useState(originalReminder);
  const [hasDeadline, setHasDeadline] = useState(!task || !!task.dueDate || !!originalReminder);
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
            <option value="">无分类</option>
            {lists.map((list) => <option key={list.id} value={list.id}>{list.name}</option>)}
          </select></label>
          <label>优先级<select value={priority} onChange={(event) => setPriority(Number(event.target.value))}>
            {priorityNames.map((name, value) => <option key={name} value={value}>{name}</option>)}
          </select></label>
        </div>
        <label className="editor-toggle"><input type="checkbox" checked={hasDeadline}
          onChange={(event) => {
            setHasDeadline(event.target.checked);
            if (event.target.checked && !dueDate && !legacyReminder) setDueDate(initial.dueDate);
          }} /> 设置截止日期</label>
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
  const [snapshot, setSnapshot] = useState<Snapshot>({ tasks: [], lists: [], dateMarks: [] });
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState("");
  const [settings, setSettings] = useState<Settings | null>(null);
  const [view, setView] = useState<View>("home");
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<Sort>("date");
  const [now, setNow] = useState(Date.now);
  const today = localDate(new Date(now));
  const [selectedHomeDate, setSelectedHomeDate] = useState<string | null>(null);
  const homeDay = selectedHomeDate ?? today;
  const [completedDay, setCompletedDay] = useState<string | null>(null);
  const [entry, setEntry] = useState("");
  const [editor, setEditor] = useState<{ task: Task | null; dueDate?: string } | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Task | null>(null);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [listName, setListName] = useState("");
  const [listIcon, setListIcon] = useState<keyof typeof listIcons>("folder");
  const [listColor, setListColor] = useState<keyof typeof listColors>("slate");
  const [navOpen, setNavOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; error?: boolean; undo?: string } | null>(null);
  const taskHeading = useRef<HTMLDivElement>(null);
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
      setEditor((current) => current ?? { task: null, dueDate: localDate() });
    }));
    subscriptions.forEach((subscription) => void subscription.catch(() => {}));
    const refreshClock = () => setNow(Date.now());
    const ticker = floating ? undefined : window.setInterval(refreshClock, 15_000);
    window.addEventListener("focus", refreshClock);
    return () => {
      subscriptions.forEach((subscription) => void subscription.then((unlisten) => unlisten()).catch(() => {}));
      clearInterval(ticker);
      window.removeEventListener("focus", refreshClock);
    };
  }, [floating]);

  useLayoutEffect(() => {
    document.documentElement.dataset.theme = settings?.theme ?? "light";
  }, [settings?.theme]);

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
  const showHome = view === "home" && !searching;
  const showReminders = view === "upcoming" && !searching;
  const showQuickAdd = view === "inbox" || view.startsWith("list:");
  const normalized = search.trim().toLocaleLowerCase();
  const completedTasksById = useMemo(() => new Map(snapshot.tasks.flatMap((task) => task.completedAt === null
    ? [] : [[task.id, localDate(new Date(task.completedAt))]])), [snapshot.tasks]);
  const completionCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const day of completedTasksById.values()) counts.set(day, (counts.get(day) ?? 0) + 1);
    return counts;
  }, [completedTasksById]);
  const scheduled = useMemo(() => scheduledTasksByDay(floating ? [] : snapshot.tasks), [floating, snapshot.tasks]);
  const reminderDays = useMemo(() => upcomingReminders(floating ? [] : snapshot.tasks, now, today), [floating, snapshot.tasks, now, today]);
  const reminderCount = [...reminderDays.values()].reduce((sum, group) => sum + group.length, 0);
  const filterDay = view === "completed" && !searching ? completedDay : null;
  let tasks: Task[];
  if (floating) tasks = floatingTimeline(snapshot.tasks);
  else if (searching) tasks = sortedTasks(snapshot.tasks.filter((task) =>
    `${task.title}\n${task.notes}`.toLocaleLowerCase().includes(normalized)), sort, view, true);
  else if (view === "home") tasks = scheduled.get(homeDay) ?? [];
  else if (view === "upcoming") tasks = [...reminderDays.values()].flat();
  else tasks = sortedTasks(snapshot.tasks.filter((task) =>
    inView(task, view) && (!filterDay || completedTasksById.get(task.id) === filterDay)), sort, view);
  const title = searching ? "搜索结果" : currentView?.name ?? activeList?.name ?? "清单";
  const blank = floating ? ["没有未完成的任务"] : searching ? ["没有匹配的任务", "试试其他标题或备注关键词。"] :
    filterDay ? ["当天没有已完成的任务", "选择另一个日期，或查看全部完成记录。"] :
      currentView ? emptyMessages[currentView.key] : ["这份清单还没有任务", "添加一项任务，开始整理这份清单。"];
  const listById = new Map(snapshot.lists.map((list) => [list.id, list]));
  const initialListId = searching ? null : activeList?.id ?? null;
  const currentDate = new Intl.DateTimeFormat("zh-CN", { weekday: "long", month: "long", day: "numeric" }).format(new Date(now));

  function go(next: View) {
    if (next !== view) window.scrollTo(0, 0);
    setView(next);
    setSearch("");
    setNavOpen(false);
  }

  function selectCompletedDay(day: string | null) {
    setCompletedDay(day);
    if (!day) return;
    setSearch("");
    window.requestAnimationFrame(() => {
      const heading = taskHeading.current;
      if (heading && heading.getBoundingClientRect().bottom > window.innerHeight - 85) {
        heading.scrollIntoView({ block: "start" });
      }
    });
  }

  function quickAdd(event: FormEvent) {
    event.preventDefault();
    const title = entry.trim();
    if (!title) return;
    void run(async () => {
      const result = await api.save(null, { listId: initialListId, dueDate: localDate(), title, notes: "", files: [], priority: 0, remindAt: null });
      setEntry("");
      await reload();
      return result.warning ?? (searching || (!activeList && view !== "inbox") ? "任务已添加到「无分类」。" : undefined);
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

  const taskRow = (task: Task) => <TaskRow key={task.id} task={task} today={today} busy={busy}
    list={task.listId ? listById.get(task.listId) : undefined}
    edit={() => { if (!floating) setEditor({ task }); else void run(() => api.showMain()); }}
    toggle={() => act(task, task.completedAt === null ? "complete" : "reopen")}
    remove={() => setDeleteTarget(task)} openLink={(link) => void run(() => api.openTaskLink(link))} />;
  const empty = <div className="empty">
    <span className="empty-icon">{floating ? <Clock size={26} /> : searching ? <Search size={26} /> : currentView ? <currentView.icon size={26} /> : <Folder size={26} />}</span>
    <h2>{blank[0]}</h2>{!floating && <p>{blank[1]}</p>}
  </div>;
  const taskArea = loadError ? <div className="error-panel"><p>{loadError}</p>
    <button className="button secondary" onClick={() => void reload()}>重试</button></div> :
    !loaded ? <p className="loading" role="status">正在读取任务…</p> :
    tasks.length === 0 ? empty : showReminders ? <div className="reminder-days">
      {[...reminderDays].map(([day, items]) => <section key={day} className="reminder-day">
        <h3><time dateTime={day}>{day === today ? "今天" : formatDate(day)}</time> <span>{weekdayLabel.format(dateAtNoon(day))}</span></h3>
        <ul className="task-list">{items.map(taskRow)}</ul>
      </section>)}
    </div> : <ul className="task-list">{tasks.map(taskRow)}</ul>;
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
    const count = item.key === "home" ? 0 : item.key === "upcoming" ? reminderCount :
      snapshot.tasks.filter((task) => inView(task, item.key)).length;
    return <button key={item.key} className={`nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
      onClick={() => go(item.key)}><item.icon size={18} className={item.style} /><span>{item.name}</span>
      {count > 0 && <small>{count}</small>}</button>;
  }

  return (
    <div className="app-shell">
      {navOpen && <button className="nav-scrim" aria-label="关闭导航" onClick={() => setNavOpen(false)} />}
      <aside className={`sidebar ${navOpen ? "is-open" : ""}`}>
        <div className="brand"><span className="brand-mark"><Check size={20} strokeWidth={2.7} /></span><span>Mitei Todo</span></div>
        <nav className="side-nav" aria-label="待办导航">{primaryViews.map(navLink)}</nav>
        <div className="lists-heading"><h2>我的清单</h2><button className="icon-button" aria-label="新建清单" onClick={() => {
          setListName(""); setListIcon("folder"); setListColor("slate"); setListOpen(true); setNavOpen(false);
        }}><Plus size={19} /></button></div>
        <nav className="custom-lists" aria-label="我的清单">
          {navLink(unclassified)}
          {snapshot.lists.map((list) => {
            const active = !searching && view === `list:${list.id}`;
            return <button key={list.id} className={`nav-link ${active ? "active" : ""}`} aria-current={active ? "page" : undefined}
              onClick={() => go(`list:${list.id}`)}><ListIcon icon={list.icon} color={list.color} /><span>{list.name}</span></button>;
          })}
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
          <button className="button primary new-button" disabled={!loaded || !!loadError} onClick={() => setEditor({ task: null, dueDate: localDate() })}><Plus size={18} /><span>新建任务</span></button>
        </header>
        <div className={`content${showHome ? " home-content" : ""}`}>
          <section aria-labelledby="view-title">
            <div className="view-heading">
              <div><div className="view-date"><CalendarDays size={15} />{currentDate}</div><h1 id="view-title">{title}</h1></div>
              {!showHome && !showReminders && <label className="sort-control"><ArrowDownUp size={15} /><select aria-label="排序任务" value={sort} onChange={(event) => setSort(event.target.value as Sort)}>
                <option value="date">截止日期</option><option value="priority">优先级</option><option value="recent">最近更新</option>
              </select><ChevronDown size={14} /></label>}
            </div>
            {showHome ? <HomeCalendar today={today} marks={snapshot.dateMarks} tasksByDay={scheduled}
              selected={homeDay} onSelect={setSelectedHomeDate} disabled={busy || !loaded || !!loadError}
              onAdd={() => setEditor({ task: null, dueDate: homeDay })}
              onMark={(date, color) => void run(async () => { await api.setDateMark(date, color); await reload(); })}>
              {taskArea}
            </HomeCalendar> : <>
              {showQuickAdd && <form className="quick-add" onSubmit={quickAdd}>
                <Plus size={20} />
                <input type="text" aria-label="快速添加任务" placeholder="输入任务，按 Enter 添加" maxLength={160}
                  disabled={!loaded || !!loadError} value={entry} onChange={(event) => setEntry(event.target.value)} />
                <button type="submit" className="quick-submit" disabled={busy || !entry.trim()}>添加</button>
              </form>}
              {view === "completed" && !searching && <CompletionHistory today={today} counts={completionCounts}
                selected={completedDay} onSelect={selectCompletedDay} />}
              <div className="task-heading" ref={taskHeading}><h2>{searching ? "匹配的任务" : showReminders ? `未来 ${reminderWindowDays} 天的系统提醒` : filterDay ? `${calendarDateLabel(filterDay)}完成的任务` : view === "completed" ? "已完成的任务" : "任务"}</h2>
                {loaded && !loadError && <span>{tasks.length} 项</span>}</div>
              {taskArea}
            </>}
          </section>
        </div>
      </main>
      <nav className="mobile-tabs" aria-label="常用视图">{primaryViews.map(navLink)}</nav>
      {editor && <TaskEditor key={editor.task?.id ?? `new:${editor.dueDate ?? "today"}`} task={editor.task} lists={snapshot.lists}
        initial={{ listId: initialListId, dueDate: editor.dueDate ?? today }} busy={busy} feedback={deleteTarget ? null : toast}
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
          if (id === null && (searching || view === "completed" || view === "upcoming" ||
            (view === "home" && fields.dueDate !== homeDay && (!fields.remindAt || localDate(new Date(fields.remindAt)) !== homeDay)))) return "任务已添加。";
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
