export const PREFERENCES_STORAGE_KEY = "youtube-lite:preferences:v1";
export const LAST_LINK_STORAGE_KEY = "youtube-lite:last-link:v1";

export interface Preferences {
  /** Cap automatic HLS quality to the player size to save bandwidth. */
  dataSaver: boolean;
  /** Keep the last played link in this browser's local storage. */
  rememberLink: boolean;
}

export const DEFAULT_PREFERENCES: Preferences = {
  dataSaver: true,
  rememberLink: false,
};

type StorageLike = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function defaultStorage(): StorageLike | null {
  try {
    if (typeof window === "undefined") return null;
    return window.localStorage;
  } catch {
    // Storage can be unavailable in private or hardened browser modes.
    return null;
  }
}

export function loadPreferences(storage: StorageLike | null = defaultStorage()): Preferences {
  try {
    const raw = storage?.getItem(PREFERENCES_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_PREFERENCES };
    const parsed: unknown = JSON.parse(raw);
    if (typeof parsed === "object" && parsed !== null) {
      const record = parsed as Record<string, unknown>;
      return {
        dataSaver: typeof record.dataSaver === "boolean" ? record.dataSaver : DEFAULT_PREFERENCES.dataSaver,
        rememberLink: typeof record.rememberLink === "boolean" ? record.rememberLink : DEFAULT_PREFERENCES.rememberLink,
      };
    }
  } catch {
    // Corrupt or blocked storage falls back to defaults.
  }
  return { ...DEFAULT_PREFERENCES };
}

export function savePreferences(preferences: Preferences, storage: StorageLike | null = defaultStorage()): void {
  try {
    storage?.setItem(PREFERENCES_STORAGE_KEY, JSON.stringify(preferences));
  } catch {
    // Ignore quota or security errors; preferences still apply for this visit.
  }
}

export function loadRememberedLink(storage: StorageLike | null = defaultStorage()): string {
  try {
    return storage?.getItem(LAST_LINK_STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

export function saveRememberedLink(url: string, storage: StorageLike | null = defaultStorage()): void {
  try {
    if (url === "") storage?.removeItem(LAST_LINK_STORAGE_KEY);
    else storage?.setItem(LAST_LINK_STORAGE_KEY, url);
  } catch {
    // Ignore quota or security errors.
  }
}
