import { useState } from "react";
import type { ReactNode } from "react";
import { Bell, Database, Download, HardDrive, Moon, PanelTop, Settings2, Sun, Upload } from "lucide-react";
import { Modal } from "./Modal";
import { api } from "./tasks";
import type { FloatingOptions, Settings } from "./tasks";

const categories = [
  { id: "general", title: "常规", icon: Settings2, windowsOnly: false },
  { id: "floating", title: "悬浮窗", icon: PanelTop, windowsOnly: true },
  { id: "storage", title: "数据目录", icon: HardDrive, windowsOnly: true },
  { id: "notifications", title: "系统提醒", icon: Bell, windowsOnly: false },
  { id: "backup", title: "备份与恢复", icon: Database, windowsOnly: false },
] as const;
type Category = typeof categories[number]["id"];
type Run = (work: () => Promise<string | void>) => void;

function FloatingForm({ settings, busy, run, reload }: {
  settings: Settings; busy: boolean; run: Run; reload: () => Promise<void>;
}) {
  const [alwaysOnTop, setAlwaysOnTop] = useState(settings.alwaysOnTop);
  const [opacity, setOpacity] = useState(settings.opacity);
  const [autoHideFloating, setAutoHide] = useState(settings.autoHideFloating);
  const [delay, setDelay] = useState(String(settings.revealDelaySeconds));
  const seconds = Number(delay);
  const validDelay = Number.isInteger(seconds) && seconds >= 1 && seconds <= 10;
  const changed = alwaysOnTop !== settings.alwaysOnTop || opacity !== settings.opacity
    || autoHideFloating !== settings.autoHideFloating || seconds !== settings.revealDelaySeconds;

  return <>
    <form className="floating-settings-form" onSubmit={(event) => {
      event.preventDefault();
      if (!validDelay) return;
      const options: FloatingOptions = { alwaysOnTop, opacity, autoHideFloating, revealDelaySeconds: seconds };
      run(async () => { await api.floatingSettings(options); await reload(); });
    }}>
      <label className="setting-switch">悬浮窗始终置顶
        <input type="checkbox" checked={alwaysOnTop} disabled={busy} onChange={(event) => setAlwaysOnTop(event.target.checked)} />
      </label>
      <label className="floating-opacity">悬浮窗不透明度 <output>{opacity}%</output>
        <input type="range" min={55} max={100} value={opacity} disabled={busy} onChange={(event) => setOpacity(Number(event.target.value))} />
      </label>
      <label className="setting-switch">失去焦点时收起悬浮窗
        <input type="checkbox" checked={autoHideFloating} disabled={busy} onChange={(event) => {
          setAutoHide(event.target.checked);
          if (!event.target.checked && !validDelay) setDelay(String(settings.revealDelaySeconds));
        }} />
      </label>
      {autoHideFloating && <>
        <p>收起时保留桌面入口。聚焦入口或将鼠标停在入口上达到设定时间后，展开任务。</p>
        <label className="setting-delay">停留时间
          <input type="number" min={1} max={10} step={1} required value={delay} disabled={busy}
            onChange={(event) => setDelay(event.target.value)} /> 秒
        </label>
      </>}
      <button className="button primary" type="submit" disabled={busy || !changed || !validDelay}>应用</button>
    </form>
    <button className="button secondary" type="button" disabled={busy} onClick={() => run(() => api.toggleFloating())}>显示或隐藏悬浮窗</button>
  </>;
}

export function SettingsPanel({ settings, busy, close, run, reload, feedback }: {
  settings: Settings | null; busy: boolean; close: () => void;
  run: Run; reload: () => Promise<void>; feedback: ReactNode;
}) {
  const [selected, setSelected] = useState<Category | null>(null);
  const tabs = categories.filter(({ windowsOnly }) => !windowsOnly || settings?.platform === "windows");
  const active = tabs.find((tab) => tab.id === selected) ?? tabs[0];

  return <Modal label="设置" close={close} feedback={feedback} wide>
    <div className="settings-layout">
      <div className="settings-tabs" role="tablist" aria-label="设置分类" aria-orientation="vertical"
        onKeyDown={(event) => {
          const index = tabs.indexOf(active);
          const last = tabs.length - 1;
          const next = event.key === "ArrowDown" ? (index + 1) % tabs.length :
            event.key === "ArrowUp" ? (index + last) % tabs.length :
            event.key === "Home" ? 0 : event.key === "End" ? last : null;
          if (next === null) return;
          event.preventDefault();
          setSelected(tabs[next].id);
          event.currentTarget.querySelectorAll("button")[next]?.focus();
        }}>
        {tabs.map(({ id, title, icon: Icon }) => <button key={id} id={`settings-tab-${id}`}
          type="button" className="settings-tab" role="tab" aria-selected={active.id === id}
          aria-controls={`settings-panel-${id}`} tabIndex={active.id === id ? 0 : -1}
          onClick={() => setSelected(id)}><Icon size={16} />{title}</button>)}
      </div>
      <section className="settings-section" id={`settings-panel-${active.id}`} role="tabpanel"
        aria-labelledby={`settings-tab-${active.id}`} tabIndex={0}>
        <h3>{active.title}</h3>
        {active.id === "general" && settings && <>
          <div className="setting-switch theme-setting">
            <span>应用主题</span>
            <div className="segmented-control" role="group" aria-label="应用主题">
              <button type="button" disabled={busy} aria-pressed={settings.theme === "light"}
                onClick={() => run(async () => { await api.setTheme("light"); await reload(); })}><Sun size={15} />白色</button>
              <button type="button" disabled={busy} aria-pressed={settings.theme === "dark"}
                onClick={() => run(async () => { await api.setTheme("dark"); await reload(); })}><Moon size={15} />黑色</button>
            </div>
          </div>
          {settings.platform === "windows" && <label className="setting-switch">登录 Windows 后启动到托盘
            <input type="checkbox" checked={settings.autostart} disabled={busy} onChange={(event) => {
              const enabled = event.target.checked;
              run(async () => { await api.autostart(enabled); await reload(); });
            }} />
          </label>}
        </>}
        {active.id === "floating" && settings && <FloatingForm
          key={`${settings.opacity}:${settings.alwaysOnTop}:${settings.autoHideFloating}:${settings.revealDelaySeconds}`}
          settings={settings} busy={busy} run={run} reload={reload} />}
        {active.id === "storage" && settings && <>
          <p className="directory" title={settings.directory}>{settings.directory}</p>
          <p>迁移会复制当前数据库，原目录的文件可用作备份。</p>
          <div className="button-group">
            <button className="button secondary" disabled={busy} onClick={() => run(async () => {
              if (await api.move(false)) { await reload(); return "数据目录已迁移。"; }
            })}>迁移到新目录</button>
            <button className="button secondary" disabled={busy} onClick={() => run(async () => {
              if (await api.move(true)) { await reload(); return "已打开所选目录中的数据库。"; }
            })}>打开已有目录</button>
          </div>
        </>}
        {active.id === "notifications" && (settings?.platform === "android" ? <>
          <p>Android 在省电模式下可能延后通知。系统通知关闭时，请在 Android 设置中重新启用。</p>
          <button className="button secondary" disabled={busy} onClick={() => run(async () =>
            await api.requestReminders() ? "系统通知已启用。" : "系统通知未启用，请检查系统设置。"
          )}>检查通知权限</button>
        </> : <p>Windows 托盘驻留期间会检查到期提醒。退出期间错过的提醒会在下次启动时补发。</p>)}
        {active.id === "backup" && <>
          <p>备份包含任务、清单和日期标记。导入时保留已有记录，同一备份可以重复导入。</p>
          <div className="button-group">
            <button className="button secondary" disabled={busy} onClick={() => run(async () =>
              await api.exportBackup() ? "备份已导出。" : undefined
            )}><Download size={16} /> 导出备份</button>
            <button className="button secondary" disabled={busy} onClick={() => run(async () => {
              const imported = await api.importBackup();
              if (imported) return imported.warning ?? `已导入 ${imported.value.tasks} 项任务、${imported.value.lists} 个清单。`;
            })}><Upload size={16} /> 导入备份</button>
          </div>
        </>}
      </section>
    </div>
  </Modal>;
}
