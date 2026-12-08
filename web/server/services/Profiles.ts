import { Context, Effect, Layer } from 'effect';
import type { SymbolProfile } from '../../shared/types.ts';
import type { ApiError } from '../api.ts';
import { Db } from './Db.ts';
import { singleFlight } from './singleFlight.ts';
import { Yahoo } from './Yahoo.ts';

/**
 * Yahoo's profile of each holding (sector, country, a fund's sector weights), for the sector and region
 * views: asked for in the background, one run at a time, and kept for a month.
 */
export class Profiles extends Context.Service<
  Profiles,
  {
    readonly list: Effect.Effect<Record<string, SymbolProfile>, ApiError>;
    /** Asks Yahoo for the profiles of `symbols` that are missing or old, in the background. */
    inBackground(symbols: string[]): Effect.Effect<void>;
  }
>()('warren/Profiles') {
  static readonly layer = Layer.effect(
    Profiles,
    Effect.gen(function* () {
      const db = yield* Db;
      const yahoo = yield* Yahoo;
      const store = db.profiles;
      // the symbols the last call asked for; a run started by it reads them
      let wanted: string[] = [];

      const refresh = Effect.gen(function* () {
        for (const symbol of yield* db.run(() => store.due(wanted))) {
          const p = yield* yahoo.profile(symbol);
          if (p !== undefined) yield* db.run(() => store.save(symbol, p));
        }
      }).pipe(Effect.ignore);

      const flight = yield* singleFlight(refresh);

      return Profiles.of({
        list: db.run(() => store.list()),
        inBackground: (symbols) =>
          Effect.gen(function* () {
            if (yield* flight.running) return;
            if ((yield* db.run(() => store.due(symbols))).length === 0) return;
            wanted = symbols;
            yield* flight.kick;
          }).pipe(Effect.ignore),
      });
    }),
  );
}
