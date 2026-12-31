import { useEffect, useRef, useState } from "react";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Check, ExternalLink, X } from "lucide-react";
import { api } from "./tasks";
import type { Settings } from "./tasks";
import "./FloatingPanel.css";

interface LauncherGesture {
  pointerId: number;
  x: number;
  y: number;
  dragging: boolean;
  ending: boolean;
  movePending: boolean;
  queue: Promise<void>;
}

export function FloatingPanel({ settings, children, feedback, showMain, hide }: {
  settings: Settings | null; children: ReactNode; feedback: ReactNode; showMain: () => void; hide: () => void;
}) {
  const [focused, setFocused] = useState(false);
  const [ignoreDragFocus, setIgnoreDragFocus] = useState(false);
  const [hovering, setHovering] = useState(false);
  const [expanded, setExpanded] = useState(false);
  const [resizeError, setResizeError] = useState("");
  const [pointerHeld, setPointerHeld] = useState(false);
  const gesture = useRef<LauncherGesture | null>(null);
  const resize = useRef(Promise.resolve());
  const autoHide = settings?.autoHideFloating ?? false;
  const delay = settings?.revealDelaySeconds ?? 2;
  const interested = hovering || (focused && !ignoreDragFocus);
  const compact = autoHide && !resizeError && !expanded;
  const counting = compact && interested && !pointerHeld;
  const ready = settings !== null;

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
        setIgnoreDragFocus(false);
        setHovering(false);
        setExpanded(false);
      } else if (gesture.current?.dragging) {
        setIgnoreDragFocus(true);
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
    if (!counting) return;
    const timer = window.setTimeout(() => {
      if (!gesture.current) setExpanded(true);
    }, delay * 1000);
    return () => clearTimeout(timer);
  }, [autoHide, counting, delay, interested]);

  useEffect(() => {
    if (!ready) return;
    resize.current = resize.current.then(() => api.resizeFloating(compact))
      .catch((err) => setResizeError(String(err)));
  }, [compact, ready]);

  function queueDrag(current: LauncherGesture, phase: "start" | "move" | "end") {
    current.queue = current.queue.then(() => api.dragFloating(phase))
      .catch((err) => setResizeError(String(err)));
    return current.queue;
  }

  function startPointer(event: PointerEvent<HTMLButtonElement>) {
    if (event.button !== 0 || !event.isPrimary || gesture.current) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    const current: LauncherGesture = {
      pointerId: event.pointerId, x: event.screenX, y: event.screenY,
      dragging: false, ending: false, movePending: false, queue: resize.current,
    };
    gesture.current = current;
    setPointerHeld(true);
    void queueDrag(current, "start");
  }

  function updateDrag(event: PointerEvent<HTMLButtonElement>, current: LauncherGesture) {
    if (current.dragging || Math.hypot(event.screenX - current.x, event.screenY - current.y) < 4) return;
    current.dragging = true;
    // Windows can keep the launcher focused after the pointer leaves a drag.
    setIgnoreDragFocus(true);
  }

  function movePointer(event: PointerEvent<HTMLButtonElement>) {
    const current = gesture.current;
    if (!current || current.ending || current.pointerId !== event.pointerId) return;
    updateDrag(event, current);
    if (!current.dragging || current.movePending) return;
    current.movePending = true;
    void queueDrag(current, "move").finally(() => { current.movePending = false; });
  }

  function endPointer(event: PointerEvent<HTMLButtonElement>, cancelled = false) {
    const current = gesture.current;
    if (!current || current.ending || current.pointerId !== event.pointerId) return;
    current.ending = true;
    if (!cancelled) {
      updateDrag(event, current);
      if (current.dragging) void queueDrag(current, "move");
    }
    void queueDrag(current, "end").then(() => {
      gesture.current = null;
      setPointerHeld(false);
      if (!current.dragging && !cancelled) activateLauncher();
    });
  }

  function activateLauncher() {
    setIgnoreDragFocus(false);
    setExpanded(true);
  }

  return <div className="floating-window" data-compact={compact}
    style={{ "--surface-opacity": (settings?.opacity ?? 90) / 100 } as CSSProperties}
    onPointerEnter={() => setHovering(true)} onPointerLeave={() => setHovering(false)}>
    {compact ? <button type="button" className="floating-launcher" aria-label="展开悬浮窗"
      data-active={interested} data-counting={counting} data-held={pointerHeld}
      title={`停留 ${delay} 秒展开悬浮窗，按住可拖动`}
      onPointerDown={startPointer} onPointerMove={movePointer} onPointerUp={endPointer}
      onPointerCancel={(event) => endPointer(event, true)} onLostPointerCapture={(event) => endPointer(event, true)}
      onClick={(event) => { if (event.detail === 0 && !gesture.current) activateLauncher(); }}>
      <span className="launcher-orb" aria-hidden="true">
        <span className="launcher-glint" />
        <span className="launcher-crt" />
      </span>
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
