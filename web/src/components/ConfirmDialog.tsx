export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel,
  cancelLabel,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel: string;
  cancelLabel?: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  if (!open) return null;

  return (
    <>
      <div
        className="dialogOverlay"
        role="dialog"
        aria-modal="true"
        aria-labelledby="dialog-title"
        aria-describedby="dialog-description"
      >
        <div className="dialogPanel">
          <h2 id="dialog-title" className="dialogTitle">
            {title}
          </h2>
          <p id="dialog-description" className="dialogDescription">
            {description}
          </p>
          <div className="dialogActions">
            <button
              type="button"
              className="buttonLink quiet"
              onClick={onCancel}
              autoFocus
            >
              {cancelLabel ?? "Cancel"}
            </button>
            <button type="button" className="danger" onClick={onConfirm}>
              {confirmLabel}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
