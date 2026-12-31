import { useEffect, useRef } from "react";
import type { ReactNode } from "react";
import { X } from "lucide-react";

export function Modal({ label, children, close, feedback, wide = false }: {
  label: string; children: ReactNode; close: () => void; feedback?: ReactNode; wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    if (!ref.current?.open) ref.current?.showModal();
  }, []);
  return (
    <dialog ref={ref} className={wide ? "modal modal-wide" : "modal"} aria-label={label}
      onCancel={(event) => { event.preventDefault(); close(); }}
      onClick={(event) => { if (event.target === event.currentTarget) close(); }}>
      <div className="modal-inner">
        <header className="modal-title"><h2>{label}</h2>
          <button className="icon-button" type="button" onClick={close} aria-label="关闭"><X size={19} /></button>
        </header>
        {children}
        {feedback}
      </div>
    </dialog>
  );
}
