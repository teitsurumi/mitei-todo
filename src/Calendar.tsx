import { useEffect, useMemo, useRef, useState } from "react";
import type { ReactNode } from "react";
import { Bell, ChevronLeft, ChevronRight, Plus, X } from "lucide-react";
import { calendarDays, dateAtNoon, moveCalendar, yearDays } from "./calendarDates";
import { localDateTime } from "./tasks";
import type { MarkColor, Snapshot, Task } from "./tasks";
import "./Calendar.css";

const markChoices = [
  { color: null, label: "清除颜色" },
  { color: "blue", label: "蓝色" },
  { color: "green", label: "绿色" },
  { color: "amber", label: "黄色" },
  { color: "rose", label: "粉色" },
] as const;
const weekdays = ["一", "二", "三", "四", "五", "六", "日"];
const dateLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long", day: "numeric" });
const monthLabel = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const shortDate = new Intl.DateTimeFormat("zh-CN", { month: "long", day: "numeric" });
export const weekdayLabel = new Intl.DateTimeFormat("zh-CN", { weekday: "long" });
export const calendarDateLabel = (date: string) => dateLabel.format(dateAtNoon(date));

function CalendarPreview({ tasks, mode, date }: { tasks: Task[]; mode: "month" | "week"; date: string }) {
  if (tasks.length === 0) return null;
  const completed = tasks.filter((task) => task.completedAt !== null).length;
  const limit = mode === "month" ? 1 : 4;
  return <>
    <span className="calendar-preview">{tasks.slice(0, limit).map((task) => {
      const reminder = localDateTime(task.remindAt);
      const time = mode === "week" && reminder.startsWith(date) ? reminder.slice(11) : null;
      return <span className="calendar-preview-task" key={task.id} data-complete={task.completedAt !== null}>
        {time && <span className="calendar-preview-time"><Bell size={11} />{time}</span>}
        <span className="calendar-preview-title">{task.title}</span>
      </span>;
    })}</span>
    <span className="calendar-day-footer" aria-hidden="true">
      {mode === "month" ? <>
        <span className="calendar-status-dots">{tasks.slice(0, 4).map((task) =>
          <i key={task.id} data-complete={task.completedAt !== null} />)}</span>
        <span>{tasks.length}</span>
      </> : <>
        {tasks.length > limit && <span>另有 {tasks.length - limit} 项</span>}
        <span>完成 {completed}/{tasks.length}</span>
      </>}
    </span>
  </>;
}

function CalendarOverview({ mode, days, tasksByDay }: {
  mode: "month" | "week"; days: string[]; tasksByDay: Map<string, Task[]>;
}) {
  const periodTasks = new Map<string, Task>();
  let plannedDays = 0;
  for (const day of days) {
    const tasks = tasksByDay.get(day);
    if (!tasks?.length) continue;
    plannedDays += 1;
    tasks.forEach((task) => periodTasks.set(task.id, task));
  }
  const total = periodTasks.size;
  const completed = [...periodTasks.values()].filter((task) => task.completedAt !== null).length;
  return <section className="calendar-overview" aria-labelledby="calendar-overview-title">
    <h2 id="calendar-overview-title">{mode === "month" ? `${Number(days[0].slice(5, 7))} 月概览` : "本周概览"}</h2>
    <dl className="calendar-metrics">
      <div><dt>任务</dt><dd>{total}</dd></div>
      <div><dt>有安排的日期</dt><dd>{plannedDays} 天</dd></div>
      <div><dt>已完成</dt><dd className="calendar-metric-complete">{completed}</dd></div>
      <div><dt>未完成</dt><dd>{total - completed}</dd></div>
    </dl>
    <div className="calendar-progress" role="img" aria-label={`已完成 ${completed} 项，共 ${total} 项`}>
      {total > 0 && <span style={{ width: `${completed / total * 100}%` }} />}
    </div>
  </section>;
}

export function HomeCalendar({ today, marks, tasksByDay, selected, onSelect, disabled, onMark, onAdd, children }: {
  today: string; marks: Snapshot["dateMarks"]; tasksByDay: Map<string, Task[]>;
  selected: string; onSelect: (date: string) => void; disabled: boolean;
  onMark: (date: string, color: MarkColor | null) => void; onAdd: () => void; children: ReactNode;
}) {
  const [mode, setMode] = useState<"month" | "week">("month");
  const [periodDate, setCursor] = useState<string | null>(null);
  const cursor = periodDate ?? selected;
  const markByDate = useMemo(() => new Map(marks.map(({ date, color }) => [date, color])), [marks]);
  const days = calendarDays(cursor, mode);
  const activeColor = markByDate.get(selected) ?? null;
  const selectedTasks = tasksByDay.get(selected) ?? [];
  const selectedCompleted = selectedTasks.filter((task) => task.completedAt !== null).length;
  const weekStart = calendarDateLabel(days[0]);
  const weekEnd = days[0].slice(0, 4) === days[6].slice(0, 4) ? shortDate.format(dateAtNoon(days[6])) : calendarDateLabel(days[6]);
  const title = mode === "month" ? monthLabel.format(dateAtNoon(cursor)) : `${weekStart} – ${weekEnd}`;

  function navigate(direction: -1 | 1) {
    const date = moveCalendar(cursor, mode, direction);
    setCursor(date);
    onSelect(date);
  }

  return <div className="home-planner" data-mode={mode}>
    <section className="task-calendar" aria-label="任务日历">
      <div className="calendar-controls">
        <div className="calendar-navigation">
          <button type="button" className="icon-button" aria-label={mode === "month" ? "上个月" : "上一周"} onClick={() => navigate(-1)}><ChevronLeft size={17} /></button>
          <button type="button" className="icon-button" aria-label={mode === "month" ? "下个月" : "下一周"} onClick={() => navigate(1)}><ChevronRight size={17} /></button>
          <strong className="calendar-title" aria-live="polite" title={title}>
            {mode === "month" ? title : <><span>{weekStart}</span>{" – "}<span>{weekEnd}</span></>}
          </strong>
        </div>
        <button type="button" className="calendar-today" onClick={() => { setCursor(null); onSelect(today); }}>回到今天</button>
        <div className="segmented-control" role="group" aria-label="日历视图">
          <button type="button" aria-pressed={mode === "month"} onClick={() => { setMode("month"); setCursor(selected); }}>月历</button>
          <button type="button" aria-pressed={mode === "week"} onClick={() => { setMode("week"); setCursor(selected); }}>周历</button>
        </div>
      </div>
      <div className="calendar-weekdays" data-mode={mode} aria-hidden="true">{weekdays.map((day) => <span key={day}>周{day}</span>)}</div>
      <div className="calendar-days" data-mode={mode} role="group" aria-label={title}
        onKeyDown={(event) => {
          const offset = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[event.key];
          if (!offset || !(event.target instanceof HTMLButtonElement)) return;
          event.preventDefault();
          const next = days[days.indexOf(event.target.dataset.date ?? "") + offset];
          if (!next) return;
          // Keep the grid in place while browsing the leading or trailing dates.
          setCursor(cursor);
          onSelect(next);
          event.currentTarget.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus();
        }}>
        {days.map((date) => {
          const color = markByDate.get(date);
          const tasks = tasksByDay.get(date) ?? [];
          const completed = tasks.filter((task) => task.completedAt !== null).length;
          const label = `${calendarDateLabel(date)}，${tasks.length} 项任务，已完成 ${completed} 项${color ? `，${markChoices.find((choice) => choice.color === color)?.label}标记` : ""}`;
          return <button key={date} type="button" className="calendar-day" data-color={color} data-date={date}
            data-outside={mode === "month" && date.slice(0, 7) !== cursor.slice(0, 7)}
            aria-pressed={selected === date} aria-current={date === today ? "date" : undefined}
            aria-label={label} title={label} tabIndex={selected === date ? 0 : -1}
            onClick={() => { onSelect(date); setCursor(date); }}>
            <span className="calendar-day-header"><span className="calendar-day-number">{Number(date.slice(-2))}</span>
              {mode === "week" && <span className="calendar-day-weekday">{weekdayLabel.format(dateAtNoon(date))}</span>}
              {color && <span className="calendar-mark-dot" aria-hidden="true" />}
            </span>
            <CalendarPreview tasks={tasks} mode={mode} date={date} />
          </button>;
        })}
      </div>
      <div className="calendar-legend"><span><i />未完成</span><span><i data-complete="true" />已完成</span></div>
    </section>
    <section className="calendar-timeline" data-color={activeColor ?? undefined} aria-labelledby="timeline-title">
      <div className="timeline-header">
        <div className="timeline-date"><time dateTime={selected}>{shortDate.format(dateAtNoon(selected))}</time>
          <span>{weekdayLabel.format(dateAtNoon(selected))}</span></div>
        <div className="calendar-palette" role="group" aria-label={`${calendarDateLabel(selected)}的日期标记`}>
          <span>日期颜色</span>
          {markChoices.map(({ color, label }) => <button key={label} type="button" className="calendar-swatch"
            data-color={color} aria-label={label} title={label} aria-pressed={activeColor === color}
            disabled={disabled} onClick={() => { if (activeColor !== color) onMark(selected, color); }}>
            {color === null && <X size={12} />}
          </button>)}
        </div>
        <div className="timeline-heading"><div><h2 id="timeline-title">当日任务</h2>
          <p>已完成 {selectedCompleted} / {selectedTasks.length} 项</p></div>
          <button type="button" className="button secondary" disabled={disabled} onClick={onAdd}><Plus size={16} />添加到这一天</button>
        </div>
      </div>
      <div className="timeline-content">{children}</div>
    </section>
    <CalendarOverview mode={mode} days={mode === "month" ? days.filter((day) => day.slice(0, 7) === cursor.slice(0, 7)) : days}
      tasksByDay={tasksByDay} />
  </div>;
}

export function CompletionHistory({ today, counts, selected, onSelect }: {
  today: string; counts: Map<string, number>; selected: string | null; onSelect: (date: string | null) => void;
}) {
  const currentYear = today.slice(0, 4);
  const [year, setYear] = useState(() => selected?.slice(0, 4) ?? currentYear);
  const [focusedDay, setFocusedDay] = useState<string | null>(null);
  const years = [...new Set([currentYear, year, ...Array.from(counts.keys(), (date) => date.slice(0, 4))])].sort().reverse();
  const days = useMemo(() => yearDays(year), [year]);
  const cells = useRef<HTMLDivElement>(null);
  const initialDate = useRef(selected);
  const tabbable = focusedDay ?? selected ?? (year === currentYear ? today : `${year}-12-31`);

  useEffect(() => {
    const panel = cells.current;
    if (!panel) return;
    const date = initialDate.current?.startsWith(`${year}-`) ? initialDate.current : today;
    const current = panel.querySelector<HTMLElement>(`[data-date="${date}"]`);
    panel.scrollLeft = current ? current.offsetLeft - panel.clientWidth + 28 : 0;
  }, [year, today]);

  return <section className="completion-history" aria-labelledby="completion-title">
    <div className="history-header">
      <h2 id="completion-title">完成记录</h2>
      <select aria-label="完成记录年份" value={year} onChange={(event) => {
        setYear(event.target.value); setFocusedDay(null); onSelect(null);
      }}>
        {years.map((value) => <option key={value} value={value}>{value} 年</option>)}
      </select>
    </div>
    <div className="history-scroll" ref={cells} tabIndex={0} aria-label={`${year} 年每日完成任务`}>
      <div className="history-grid" style={{ gridTemplateColumns: `repeat(${days.length / 7}, var(--history-cell))` }}
        onKeyDown={(event) => {
          const offset = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 }[event.key];
          if (!offset || !(event.target instanceof HTMLButtonElement)) return;
          event.preventDefault();
          const next = days[days.indexOf(event.target.dataset.date ?? "") + offset];
          if (next) event.currentTarget.querySelector<HTMLButtonElement>(`[data-date="${next}"]`)?.focus();
        }}>
        {days.map((date, index) => date.startsWith(`${year}-`) && date.endsWith("-01") &&
          <span key={date} className="history-month" aria-hidden="true" style={{ gridColumn: Math.floor(index / 7) + 1 }}>
            {Number(date.slice(5, 7))} 月
          </span>)}
        {days.map((date, index) => {
          const column = Math.floor(index / 7) + 1;
          const inYear = date.slice(0, 4) === year;
          const count = counts.get(date) ?? 0;
          const label = `${calendarDateLabel(date)}，完成 ${count} 项任务`;
          const level = count === 0 ? 0 : Math.min(count, 4);
          return <div key={date} style={{ gridRow: index % 7 + 2, gridColumn: column }} className="history-slot">
            {inYear && date <= today && <button type="button" className="history-cell" data-date={date} data-level={level}
              aria-label={label} aria-pressed={selected === date} title={label} tabIndex={tabbable === date ? 0 : -1}
              onFocus={() => setFocusedDay(date)} onClick={() => onSelect(date)} />}
            {inYear && date > today && <span className="history-cell history-future" aria-hidden="true" />}
          </div>;
        })}
      </div>
    </div>
    <div className="history-footer">
      <span>{selected ? calendarDateLabel(selected) : "选择日期查看当天完成的任务"}</span>
      {selected && <button type="button" className="calendar-today" onClick={() => onSelect(null)}>查看全部</button>}
    </div>
  </section>;
}
