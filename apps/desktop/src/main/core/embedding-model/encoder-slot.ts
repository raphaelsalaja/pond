interface Disposable {
  dispose: () => Promise<void>;
}

/**
 * Keeps one encoder open and hands it to one caller at a time. Each encoder holds hundreds of
 * megabytes on the GPU, and reopening one takes less time than embedding a single picture.
 */
export function createEncoderSlot<Name extends string, Part extends Disposable>(
  open: (name: Name) => Promise<Part>,
) {
  let held: { name: Name; part: Part } | null = null;
  let last: Promise<unknown> = Promise.resolve();

  async function close(): Promise<void> {
    const closing = held;
    held = null;
    await closing?.part.dispose();
  }

  /** Nothing is closed while a caller still uses it, and a failed turn doesn't stop the next one. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = last.then(work);
    last = turn.catch(() => undefined);
    return turn;
  }

  return {
    use: <T>(name: Name, work: (part: Part) => Promise<T>): Promise<T> =>
      inTurn(async () => {
        if (held?.name !== name) await close();
        held ??= { name, part: await open(name) };
        return work(held.part);
      }),
    dispose: (): Promise<void> => inTurn(close),
  };
}
