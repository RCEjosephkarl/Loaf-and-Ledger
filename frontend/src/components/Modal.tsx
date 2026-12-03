import { useEffect, useId, type ReactNode } from "react";
import { IconClose } from "@/components/Icons";

interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  titleExtra?: ReactNode;
  subtitle?: string;
  maxWidth?: number;
  children: ReactNode;
}

export function Modal({
  open,
  onClose,
  title,
  titleExtra,
  subtitle,
  maxWidth = 520,
  children,
}: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <section
        className="card modal-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        style={{ maxWidth }}
      >
        <div className="card__head">
          <div>
            <h3 id={titleId} className="modal-dialog__title">
              {title}
              {titleExtra}
            </h3>
            {subtitle && <span className="eyebrow">{subtitle}</span>}
          </div>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            aria-label={`Close ${title}`}
            onClick={onClose}
          >
            <IconClose size={18} />
          </button>
        </div>
        <div className="card__body">{children}</div>
      </section>
    </div>
  );
}
