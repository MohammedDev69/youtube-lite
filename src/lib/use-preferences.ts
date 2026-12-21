import { useCallback, useState } from "react";
import { loadPreferences, savePreferences, type Preferences } from "./preferences";

export function usePreferences(): [Preferences, (next: Preferences) => void] {
  const [preferences, setPreferences] = useState<Preferences>(() => loadPreferences());
  const update = useCallback((next: Preferences) => {
    setPreferences(next);
    savePreferences(next);
  }, []);
  return [preferences, update];
}