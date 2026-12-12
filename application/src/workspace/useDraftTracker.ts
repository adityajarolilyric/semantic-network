import { useEffect, useRef } from 'react'

/** Track the editor draft, including edits made through formula chips and field selectors. */
export function useDraftTracker(
  draft: unknown,
  savedInput: unknown,
  onDirty?: (dirty: boolean) => void,
) {
  const serialized = JSON.stringify(draft)
  const baseline = useRef(serialized)
  const previousInput = useRef(savedInput)
  if (previousInput.current !== savedInput) {
    previousInput.current = savedInput
    baseline.current = serialized
  }
  useEffect(() => {
    onDirty?.(serialized !== baseline.current)
  }, [serialized, savedInput, onDirty])
}
