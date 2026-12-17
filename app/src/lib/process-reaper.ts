// Periodic process reaper for MIMOX BUILDER AI.
//
// Runs in the production server process and:
//   - reaps tracked processes whose ChildProcess has exited but whose registry
//     entry was not terminalised (detached / orphaned processes)
//   - removes terminalised registry entries older than MIMOX_PROCESS_TTL_MS
//   - logs when tracked-process counts exceed configured limits
// It NEVER kills running processes — active project processes are left alone.
// The interval is .unref'd so it never keeps the process alive.
import { reapOrphanedProcesses, processCountOverLimit } from "./kilo-runtime";
import { reapOrphanedTerminals, terminalCountOverLimit } from "./terminal";
import { logger } from "./logger";

let reaperStarted = false;
let interval: NodeJS.Timeout | null = null;

const REAP_INTERVAL_MS = Number(process.env.MIMOX_REAP_INTERVAL_MS || "60000"); // 1 min

export function startReaper(): void {
  if (reaperStarted) return;
  if (process.env.NODE_ENV !== "production") return;
  reaperStarted = true;

  const tick = () => {
    try {
      const k = reapOrphanedProcesses();
      const t = reapOrphanedTerminals();
      const kLimit = processCountOverLimit();
      const tLimit = terminalCountOverLimit();

      if (k.errors.length > 0 || t.errors.length > 0) {
        logger.warn("process_reaper_errors", {
          kiloErrors: k.errors,
          terminalErrors: t.errors,
        });
      }
      if (kLimit.over || tLimit.over) {
        logger.warn("process_limit_exceeded", {
          kilo: { count: kLimit.count, limit: kLimit.limit },
          terminal: { count: tLimit.count, limit: tLimit.limit },
        });
      }
      logger.info("process_reaper_tick", {
        kiloReaped: k.reaped,
        kiloTerminalised: k.terminalised,
        terminalReaped: t.reaped,
        terminalTerminalised: t.terminalised,
      });
    } catch (e) {
      logger.error("process_reaper_tick_failed", { error: (e as Error)?.message ?? String(e) });
    }
  };

  // Run once shortly after boot, then on interval.
  setTimeout(tick, 5000).unref?.();
  interval = setInterval(tick, REAP_INTERVAL_MS);
  interval.unref?.();
}

export function stopReaper(): void {
  if (interval) {
    clearInterval(interval);
    interval = null;
  }
  reaperStarted = false;
}
