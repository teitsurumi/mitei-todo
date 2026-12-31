import { useEffect, useRef, useState } from "react";
import type { CSSProperties, ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ExternalLink, X } from "lucide-react";
import { api } from "./tasks";
import type { Settings } from "./tasks";

export function FloatingPanel({ settings, children, feedback, showMain, hide }: {
  settings: Settings | null; children: ReactNode; feedback: ReactNode; showMain: () => void; hide: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [resizeError, setResizeError] = useState("");
  const resize = useRef(Promise.resolve());
  const autoHide = settings?.autoHideFloating ?? false;
  const delay = settings?.revealDelaySeconds ?? 2;
  const interested = focused || hovering;
  const compact = autoHide && !resizeError && !expanded;

  useEffect(() => {
    if (!autoHide) return;
    const window = getCurrentWindow();
    let cancelled = false;
    let observedFocus = false;
    const subscription = window.onFocusChanged(({ payload: active }) => {
      observedFocus = true;
      if (cancelled) return;
      setFocused(active);
      if (!active) {
        setHovering(false);
        setExpanded(false);
      }
    });
    void subscription.then(async () => {
      const active = await window.isFocused();
      if (!cancelled && !observedFocus) setFocused(active);
    }).catch((err) => { if (!cancelled) setResizeError(String(err)); });
    return () => {
      cancelled = true;
      void subscription.then((unlisten) => unlisten()).catch(() => {});
    };
  }, [autoHide]);

  useEffect(() => {
    if (!autoHide || !interested) {
      setExpanded(false);
      return;
    }
    if (expanded) return;
    const timer = window.setTimeout(() => setExpanded(true), delay * 1000);
    return () => clearTimeout(timer);
  }, [autoHide, delay, expanded, interested]);

  useEffect(() => {
    resize.current = resize.current.then(() => api.resizeFloating(compact))
      .catch((err) => setResizeError(String(err)));
  }, [compact]);

  return <div className="floating-window" data-compact={compact}
    style={{ "--surface-opacity": (settings?.opacity ?? 90) / 100 } as CSSProperties}
    onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}>
    {compact ? <button type="button" className="floating-launcher" aria-label="展开悬浮窗"
      title={`停留 ${delay} 秒展开悬浮窗`} onClick={() => setExpanded(true)}>
      <Check size={23} strokeWidth={2.7} />
    </button> : <>
      <header className="floating-header" data-tauri-drag-region>
        <span className="brand-mark" data-tauri-drag-region><Check size={17} data-tauri-drag-region /></span>
        <strong data-tauri-drag-region>待办时间线</strong>
        <div className="header-actions">
          <button className="icon-button" aria-label="打开主窗口" onClick={showMain}><ExternalLink size={16} /></button>
          <button className="icon-button" aria-label="隐藏悬浮窗" onClick={hide}><X size={19} /></button>
        </div>
      </header>
      <div className="floating-tasks">
        {resizeError && <p className="floating-error" role="alert">无法自动收起悬浮窗。{resizeError}</p>}
        {children}
      </div>
      {feedback}
    </>}
  </div>;
}
