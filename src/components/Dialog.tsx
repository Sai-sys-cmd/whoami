import { X } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";

/** The browser's own dialog, so focus, Escape and screen readers already work. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    if (!dialog.open) dialog.showModal();
  }, []);

  return (
    <dialog
      ref={ref}
      className="dialog"
      aria-labelledby="dialog-title"
      onClose={onClose}
      onPointerDown={(event) => event.target === ref.current && ref.current.close()}
    >
      <div className="dialog-inside">
        <header>
          <h2 id="dialog-title">{title}</h2>
          <button type="button" className="icon-button" aria-label="Close" onClick={() => ref.current!.close()}>
            <X />
          </button>
        </header>
        {children}
      </div>
    </dialog>
  );
}
