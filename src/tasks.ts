import { invoke } from "@tauri-apps/api/core";
import { addDays, dateAtNoon, localDate } from "./calendarDates";
import type { FileLink, TaskLink } from "./taskLinks";

export { localDate } from "./calendarDates";

export interface Fields {
  title: string;
  notes: string;
  listId: string | null;
  priority: number;
  dueDate: string | null;
  remindAt: number | null;
  files: FileLink[];
}

export interface Task extends Fields {
  id: string;
  createdAt: number;
  updatedAt: number;
  completedAt: number | null;
  deletedAt: number | null;
}

export interface TaskList {
  id: string;
  name: string;
  createdAt: number;
  icon: string;
  color: string;
}

export interface Snapshot {
  tasks: Task[];
  lists: TaskList[];
  dateMarks: { date: string; color: MarkColor }[];
}

export type MarkColor = "blue" | "green" | "amber" | "rose";
export type Theme = "light" | "dark";

export interface FloatingOptions {
  alwaysOnTop: boolean;
  opacity: number;
  autoHideFloating: boolean;
  revealDelaySeconds: number;
}

export interface Settings extends FloatingOptions {
  platform: "windows" | "android" | "other";
  directory: string;
  autostart: boolean;
  theme: Theme;
}

export interface Outcome<T> {
  value: T;
  warning: string | null;
}

export type TaskAction = "complete" | "reopen" | "delete" | "restore";
export type View = "home" | "inbox" | "upcoming" | "completed" | `list:${string}`;
export type Sort = "date" | "priority" | "recent";

export const api = {
  load: () => invoke<Snapshot>("load_tasks"),
  settings: () => invoke<Settings>("get_settings"),
  setTheme: (theme: Theme) => invoke<void>("set_theme", { theme }),
  setDateMark: (date: string, color: MarkColor | null) => invoke<void>("set_date_mark", { date, color }),
  save: (id: string | null, fields: Fields) => invoke<Outcome<null>>("save_task", { id, fields }),
  pickTaskFiles: () => invoke<FileLink[]>("pick_task_files"),
  openTaskLink: (link: TaskLink) => invoke<void>("open_task_link", { kind: link.kind, target: link.target }),
  action: (id: string, action: TaskAction) => invoke<Outcome<null>>("change_task", { id, action }),
  addList: (name: string, appearance: Pick<TaskList, "icon" | "color">) => invoke<Outcome<string>>("add_list", { name, appearance }),
  exportBackup: () => invoke<boolean>("backup_export"),
  importBackup: () => invoke<Outcome<{ tasks: number; lists: number }> | null>("backup_import"),
  move: (useExisting: boolean) => invoke<boolean>("move_data", { useExisting }),
  autostart: (enabled: boolean) => invoke<void>("set_autostart", { enabled }),
  toggleFloating: () => invoke<void>("toggle_floating"),
  floatingSettings: (options: FloatingOptions) => invoke<void>("update_floating", { options }),
  resizeFloating: (compact: boolean) => invoke<void>("resize_floating", { compact }),
  dragFloating: (phase: "start" | "move" | "end") => invoke<void>("drag_floating", { phase }),
  showMain: () => invoke<void>("show_main"),
  requestReminders: () => invoke<boolean>("request_reminders"),
};

export const priorityNames = ["无优先级", "低优先级", "中优先级", "高优先级"];

export function localDateTime(timestamp: number | null) {
  if (timestamp === null) return "";
  const date = new Date(timestamp);
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${localDate(date)}T${hh}:${mm}`;
}

export function formatDate(date: string) {
  const [year, month, day] = date.split("-").map(Number);
  return year === new Date().getFullYear() ? `${month} 月 ${day} 日` : `${year} 年 ${month} 月 ${day} 日`;
}

export function inView(task: Task, view: Exclude<View, "home" | "upcoming">) {
  if (view === "completed") return task.completedAt !== null;
  if (task.completedAt !== null) return false;
  switch (view) {
    case "inbox": return task.listId === null;
    default: return task.listId === view.slice(5);
  }
}

export function sortedTasks(tasks: Task[], sort: Sort, view: View, searching = false) {
  const dateOrder = (a: Task, b: Task) => (a.dueDate ?? "9999-99-99").localeCompare(b.dueDate ?? "9999-99-99");
  return [...tasks].sort((a, b) => {
    if (!searching && view === "completed" && sort === "recent") return (b.completedAt ?? 0) - (a.completedAt ?? 0);
    if (sort === "recent") return b.updatedAt - a.updatedAt;
    if (sort === "priority") return b.priority - a.priority || dateOrder(a, b) || b.createdAt - a.createdAt;
    return dateOrder(a, b) || b.priority - a.priority || b.createdAt - a.createdAt;
  });
}

export const reminderWindowDays = 7;

function addTaskToDay(days: Map<string, Task[]>, day: string, task: Task) {
  const items = days.get(day);
  if (items) items.push(task);
  else days.set(day, [task]);
}

export function scheduledTasksByDay(tasks: Task[]) {
  const days = new Map<string, Task[]>();
  for (const task of tasks) {
    const reminderDay = task.remindAt === null ? null : localDate(new Date(task.remindAt));
    if (task.dueDate) addTaskToDay(days, task.dueDate, task);
    if (reminderDay && reminderDay !== task.dueDate) addTaskToDay(days, reminderDay, task);
  }
  for (const [day, items] of days) {
    const timeOnDay = (task: Task) => task.remindAt !== null && localDate(new Date(task.remindAt)) === day
      ? task.remindAt : Number.POSITIVE_INFINITY;
    items.sort((a, b) => timeOnDay(a) - timeOnDay(b) || Number(a.completedAt !== null) - Number(b.completedAt !== null)
      || b.priority - a.priority || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  }
  return days;
}

export function upcomingReminders(tasks: Task[], now: number, today: string) {
  const end = addDays(dateAtNoon(today), reminderWindowDays).setHours(0, 0, 0, 0);
  const reminders = tasks.filter((task): task is Task & { remindAt: number } =>
    task.completedAt === null && task.remindAt !== null && task.remindAt >= now && task.remindAt < end);
  reminders.sort((a, b) => a.remindAt - b.remindAt || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
  const days = new Map<string, Task[]>();
  for (const task of reminders) addTaskToDay(days, localDate(new Date(task.remindAt)), task);
  return days;
}

export function floatingTimeline(tasks: Task[]) {
  const time = (task: Task) => task.remindAt ?? (task.dueDate
    ? new Date(`${task.dueDate}T23:59:59.999`).getTime()
    : task.createdAt);
  return tasks.filter((task) => task.completedAt === null)
    .sort((a, b) => time(a) - time(b) || a.createdAt - b.createdAt || a.id.localeCompare(b.id));
}
