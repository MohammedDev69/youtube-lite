import { describe, expect, it } from "vitest";
import {
  DEFAULT_PREFERENCES,
  LAST_LINK_STORAGE_KEY,
  PREFERENCES_STORAGE_KEY,
  loadPreferences,
  loadRememberedLink,
  savePreferences,
  saveRememberedLink,
} from "./preferences";

function memoryStorage(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => {
      data.set(key, value);
    },
    removeItem: (key: string) => {
      data.delete(key);
    },
    dump: () => Object.fromEntries(data),
  };
}

describe("preferences", () => {
  it("defaults to data saver on and remembered links off", () => {
    expect(loadPreferences(memoryStorage())).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(null)).toEqual(DEFAULT_PREFERENCES);
  });

  it("round-trips saved preferences", () => {
    const storage = memoryStorage();
    savePreferences({ dataSaver: false, rememberLink: true }, storage);
    expect(loadPreferences(storage)).toEqual({ dataSaver: false, rememberLink: true });
    expect(storage.dump()[PREFERENCES_STORAGE_KEY]).toBe('{"dataSaver":false,"rememberLink":true}');
  });

  it("ignores corrupt JSON and non-boolean fields", () => {
    expect(loadPreferences(memoryStorage({ [PREFERENCES_STORAGE_KEY]: "{broken" }))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage({ [PREFERENCES_STORAGE_KEY]: '"text"' }))).toEqual(DEFAULT_PREFERENCES);
    expect(loadPreferences(memoryStorage({ [PREFERENCES_STORAGE_KEY]: '{"dataSaver":"no","rememberLink":1}' }))).toEqual(
      DEFAULT_PREFERENCES,
    );
    expect(loadPreferences(memoryStorage({ [PREFERENCES_STORAGE_KEY]: '{"dataSaver":false}' }))).toEqual({
      dataSaver: false,
      rememberLink: false,
    });
  });

  it("stores, reads, and clears the remembered link", () => {
    const storage = memoryStorage();
    expect(loadRememberedLink(storage)).toBe("");
    saveRememberedLink("https://media.example.com/a.mp4", storage);
    expect(loadRememberedLink(storage)).toBe("https://media.example.com/a.mp4");
    expect(storage.dump()[LAST_LINK_STORAGE_KEY]).toBe("https://media.example.com/a.mp4");
    saveRememberedLink("", storage);
    expect(loadRememberedLink(storage)).toBe("");
  });

  it("does not throw when storage access is blocked", () => {
    const blocked = {
      getItem: () => {
        throw new Error("SecurityError");
      },
      setItem: () => {
        throw new Error("QuotaExceededError");
      },
      removeItem: () => {
        throw new Error("SecurityError");
      },
    };
    expect(loadPreferences(blocked)).toEqual(DEFAULT_PREFERENCES);
    expect(loadRememberedLink(blocked)).toBe("");
    expect(() => savePreferences({ dataSaver: true, rememberLink: false }, blocked)).not.toThrow();
    expect(() => saveRememberedLink("https://media.example.com/a.mp4", blocked)).not.toThrow();
  });
});
