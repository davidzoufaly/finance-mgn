import { Config, Context, Effect, Layer } from 'effect';
import { ApiError } from '../api.ts';
import { DB_PATH, makeRepo, openDatabase, type Repo } from '../db.ts';
import { makePortfolioStore, type PortfolioStore } from '../store/portfolio.ts';
import { makeProfilesStore, type ProfilesStore } from '../store/profiles.ts';
import { makeT212Store, type T212Store } from '../store/t212.ts';
import { type GeneralStrategyStore, makeGeneralStrategyStore } from '../store/strategy.ts';
import { makeWatchlistStore, type WatchlistStore } from '../store/watchlist.ts';

/** An `Error` thrown by sync store code as the user-facing ApiError (the stores throw Czech messages). */
export const toApiError = (e: unknown) => new ApiError({ error: e instanceof Error ? e.message : String(e) });

/**
 * The SQLite database: opened (and migrated) once when the server starts, closed when it stops. The stores
 * are plain sync code over node:sqlite; `run` is the one door into them, so every query is an Effect and a
 * thrown error becomes an `ApiError`.
 */
export class Db extends Context.Service<
  Db,
  {
    readonly path: string;
    readonly repo: Repo;
    readonly portfolio: PortfolioStore;
    readonly t212: T212Store;
    readonly profiles: ProfilesStore;
    readonly watchlist: WatchlistStore;
    readonly strategyGeneral: GeneralStrategyStore;
    run<A>(f: () => A): Effect.Effect<A, ApiError>;
  }
>()('warren/Db') {
  static readonly layer = Layer.effect(
    Db,
    Effect.gen(function* () {
      const path = yield* Config.String('FINANCE_DB').pipe(Config.withDefault(DB_PATH));
      const db = yield* Effect.acquireRelease(
        Effect.sync(() => openDatabase(path)),
        (open) => Effect.sync(() => open.close()),
      );
      return Db.of({
        path,
        repo: makeRepo(db),
        portfolio: makePortfolioStore(db),
        t212: makeT212Store(db),
        profiles: makeProfilesStore(db),
        watchlist: makeWatchlistStore(db),
        strategyGeneral: makeGeneralStrategyStore(db),
        run: (f) => Effect.try({ try: f, catch: toApiError }),
      });
    }),
  );
}
