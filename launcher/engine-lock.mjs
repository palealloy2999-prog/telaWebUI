// Reserve synchronously, including the handoff between two queued operations.
// The tail represents release only, so a failure cannot poison later turns.
export function createEngineLock() {
  let tail;
  return {
    get busy() {
      return tail !== undefined;
    },
    async run(operation) {
      const previous = tail;
      let release;
      const turn = new Promise((resolve) => {
        release = resolve;
      });
      tail = turn;
      try {
        if (previous) await previous;
        return await operation();
      } finally {
        if (tail === turn) tail = undefined;
        release();
      }
    },
  };
}
