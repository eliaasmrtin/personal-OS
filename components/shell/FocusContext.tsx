"use client";

import { createContext, useContext, useState } from "react";

interface FocusContextValue {
  focusMode: boolean;
  setFocusMode: (value: boolean) => void;
}

const FocusContext = createContext<FocusContextValue>({
  focusMode: false,
  setFocusMode: () => {},
});

export function FocusProvider({ children }: { children: React.ReactNode }) {
  const [focusMode, setFocusMode] = useState(false);
  return (
    <FocusContext.Provider value={{ focusMode, setFocusMode }}>
      {children}
    </FocusContext.Provider>
  );
}

export function useFocusMode() {
  return useContext(FocusContext);
}
