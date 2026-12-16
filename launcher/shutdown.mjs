// Windows may terminate the console process shortly after SIGHUP.
export function installShutdown(launcher, host = process, timeoutMs = 8000) {
  let closing = false;
  let code = 0;
  async function shutdown() {
    if (closing) return;
    closing = true;
    const deadline = setTimeout(() => host.exit(1), timeoutMs);
    try {
      await launcher.close();
    } catch {
      code = 1;
      console.error('WebUI終了処理に失敗しました');
    } finally {
      clearTimeout(deadline);
      host.exit(code);
    }
  }
  for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) host.on(signal, shutdown);
  host.on('uncaughtException', () => {
    code = 1;
    console.error('未処理の例外のためWebUIを終了します');
    void shutdown();
  });
}
