// Wait a full interval after each response. Disposing also invalidates a late response.
export function startPolling(task, delay) {
  let timer;
  const controller = new AbortController();
  async function run() {
    try {
      await task(controller.signal);
    } finally {
      if (!controller.signal.aborted) timer = setTimeout(run, delay);
    }
  }
  void run();
  return () => {
    controller.abort();
    clearTimeout(timer);
  };
}
