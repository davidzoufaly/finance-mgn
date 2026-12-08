import { NodeHttpServer, NodeRuntime } from '@effect/platform-node';
import { Config, Effect, Layer } from 'effect';
import { HttpRouter, HttpStaticServer } from 'effect/http';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { ApiRoutes } from './http.ts';
import { Db } from './services/Db.ts';
import { Finance } from './services/Finance.ts';
import { Market } from './services/Market.ts';
import { Portfolio } from './services/Portfolio.ts';
import { Profiles } from './services/Profiles.ts';
import { T212 } from './services/T212.ts';
import { Yahoo } from './services/Yahoo.ts';

// the repo's root .env (shared with the ETL, never committed) holds the Trading 212 key; read it when it exists
const envFile = resolve(dirname(fileURLToPath(import.meta.url)), '../../.env');
if (existsSync(envFile)) process.loadEnvFile(envFile);

/** Every service, each given what it needs. */
const Services = Layer.mergeAll(Finance.layer, Portfolio.layer, T212.layer, Profiles.layer, Market.layer).pipe(
  Layer.provideMerge(Yahoo.layer),
  Layer.provideMerge(Db.layer),
);

/** In production the same server also serves the built page (dist/), any other path falling back to it. */
const Static = Layer.unwrap(
  Effect.gen(function* () {
    const env = yield* Config.String('NODE_ENV').pipe(Config.withDefault('development'));
    return env === 'production' ? HttpStaticServer.layer({ root: './dist', spa: true }) : Layer.empty;
  }),
);

const Server = Layer.unwrap(
  Effect.gen(function* () {
    const port = yield* Config.Port('PORT').pipe(Config.withDefault(8787));
    const { path } = yield* Db;
    yield* Effect.logInfo(`API on http://127.0.0.1:${port}  (db: ${path})`);
    return HttpRouter.serve(Layer.mergeAll(ApiRoutes, Static), { disableListenLog: true }).pipe(
      Layer.provide(NodeHttpServer.layer(createServer, { port, host: '127.0.0.1' })),
    );
  }),
);

Layer.launch(Server.pipe(Layer.provide(Services))).pipe(NodeRuntime.runMain);
