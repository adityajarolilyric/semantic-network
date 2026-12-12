import { useEffect, useRef } from 'react'
import { FileWarning } from 'lucide-react'

export function UnsavedChangesDialog({
  onStay,
  onDiscard,
}: {
  onStay: () => void
  onDiscard: () => void
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    dialog.current?.showModal()
  }, [])
  return (
    <dialog
      ref={dialog}
      className="unsaved-changes-dialog"
      aria-labelledby="unsaved-title"
      onCancel={(event) => {
        event.preventDefault()
        onStay()
      }}
    >
      <span className="unsaved-icon">
        <FileWarning size={24} />
      </span>
      <h2 id="unsaved-title">Keep your changes?</h2>
      <p>
        This setup has unsaved changes. Stay here to save them, or discard them before opening
        something else.
      </p>
      <div>
        <button type="button" className="secondary-button" onClick={onDiscard}>
          Discard changes
        </button>
        <button type="button" className="primary-button" onClick={onStay} autoFocus>
          Stay and edit
        </button>
      </div>
    </dialog>
  )
}
