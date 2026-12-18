import { realpathSync } from "node:fs";
import { pathToFileURL } from "node:url";

/** Safely detects direct CLI execution, including symlinks and URL characters. */
export function isCliEntry(moduleUrl: string, entryPath: string | undefined): boolean {
  if (entryPath === undefined) {
    return false;
  }

  try {
    return pathToFileURL(realpathSync(entryPath)).href === moduleUrl;
  } catch {
    return false;
  }
}
