import { Effect, Fiber, FiberHandle } from 'effect';

/**
 * One run of `effect` at a time, kept alive by the enclosing scope (the server): `join` starts it or joins
 * the run already going, `kick` starts it in the background and returns at once, `running` tells whether
 * one is going.
 */
export const singleFlight = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const handle = yield* FiberHandle.make<A, E>();
    let current: Fiber.Fiber<A, E> | undefined;
    // deferred start, so `current` is set before the fiber can finish and clear it
    const start = Effect.suspend(() =>
      current
        ? Effect.succeed(current)
        : FiberHandle.run(handle, { startImmediately: false })(
            effect.pipe(
              Effect.ensuring(
                Effect.sync(() => {
                  current = undefined;
                }),
              ),
            ),
          ).pipe(
            Effect.tap((f) =>
              Effect.sync(() => {
                current = f;
              }),
            ),
          ),
    );
    return {
      join: Effect.flatMap(start, Fiber.join),
      kick: Effect.asVoid(start),
      running: Effect.sync(() => current !== undefined),
    };
  });
