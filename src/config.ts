import { readFileSync } from "fs";
import { fileURLToPath } from "url";
import { dirname, join } from "path";

export interface ReadingWindow {
  hour: number;
  minute: number;
  durationMinutes: number;
}

export interface Config {
  readingWindows: ReadingWindow[];
}

const __dirname = dirname(fileURLToPath(import.meta.url));
const projectRoot = join(__dirname, "..");

function loadJsonFile(path: string): unknown | null {
  try {
    return JSON.parse(readFileSync(path, "utf-8"));
  } catch {
    return null;
  }
}

export function loadConfig(): Config {
  const defaults = loadJsonFile(join(projectRoot, "config.default.json")) as Config;
  const overrides = loadJsonFile(join(projectRoot, "config.json")) as Partial<Config> | null;

  return {
    ...defaults,
    ...overrides,
  };
}
