export async function register() {
  if (process.env.NEXT_RUNTIME !== "nodejs") return;
  const { startSimplefinCron } = await import("./lib/simplefin-cron");
  startSimplefinCron();
}
