const globalForShutdown = globalThis as typeof globalThis & {
  __dbmanagerShutdownRegistered?: boolean;
};

export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { startBackupScheduler, stopBackupScheduler } = await import(
      "@/lib/scheduler"
    );
    const { checkpointAndCloseDb } = await import("@/lib/db");

    startBackupScheduler();

    if (!globalForShutdown.__dbmanagerShutdownRegistered) {
      globalForShutdown.__dbmanagerShutdownRegistered = true;

      // Stop scheduling new ticks on termination signals without calling process.exit(),
      // allowing Next.js to drain in-flight requests cleanly.
      const handleStopSignal = () => {
        stopBackupScheduler();
      };
      process.once("SIGTERM", handleStopSignal);
      process.once("SIGINT", handleStopSignal);

      // Synchronously checkpoint WAL and close SQLite right before process exit.
      process.once("exit", () => {
        stopBackupScheduler();
        checkpointAndCloseDb();
      });
    }
  }
}
