import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

interface UnsavedGuardValue {
  dirty: boolean;
  setDirty: (dirty: boolean) => void;
  confirmDiscard: () => boolean;
}

const UnsavedGuardContext = createContext<UnsavedGuardValue | null>(null);

export function UnsavedGuardProvider({ children }: { children: ReactNode }) {
  const [dirty, setDirty] = useState(false);
  const value = useMemo<UnsavedGuardValue>(
    () => ({
      dirty,
      setDirty,
      confirmDiscard: () =>
        !dirty || window.confirm("Discard unsaved label changes?"),
    }),
    [dirty],
  );
  return <UnsavedGuardContext.Provider value={value}>{children}</UnsavedGuardContext.Provider>;
}

export function useUnsavedGuard(): UnsavedGuardValue {
  const context = useContext(UnsavedGuardContext);
  if (!context) throw new Error("useUnsavedGuard must be used inside UnsavedGuardProvider");
  return context;
}
