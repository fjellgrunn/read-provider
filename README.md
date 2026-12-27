# Fjell Read Provider

`@fjell/read-provider` is a TypeScript library for reading a result at a specified revision of each data source. It keeps the latest authorized snapshot per source in memory and reports which inputs are missing, stale or incomplete.

Version 0.1.0 implements one view, `failed-tests/1`. Its inputs are disjoint groups of tests from a single build. It implements the [read-1 profile](https://github.com/fjellgrunn/specification/blob/eaea307349c9fc52f56a4ccca7fab1ab10fc7c38/docs/read-1.md). The host supplies the data and checks access.

[QuickStart](https://getfjell.com/example-adaptive.html#builds) · [Source 0.1.0](https://github.com/fjellgrunn/read-provider/tree/555472e3fe95b4f71dab02a5a5dfe075641da317) · [API](agent/api.md)

## Read at a required revision

Ask for `{linux: 2, mac: 2, win: 1}`. Read the result in two steps.

1. Check `confirmedCount`. A value of `null` means that the count is unknown. The observed count can include stale data.
2. Check `gaps` before using `ids`. The [fixture](fixtures/build-84.json) confirms 2 failures out of 9 before the Mac source supplies its ID list. The next response includes both IDs.

If a source advances beyond the requested revision, the provider can report `unavailable-history`. It does not reconstruct past state. Use an authoritative history store for that requirement.

## Run the example

Use a clean source checkout and Node.js 22.14+ or 24 with npm. The package has no runtime dependencies and is distributed through GitHub.

```sh
npm ci --ignore-scripts
npm test
npm run example
```

With a disposable PostgreSQL database named provider on 127.0.0.1, set
`FJELL_TEST_DSN` to its PostgreSQL connection URL and run `npm run test:pg`.
The test uses `@fjell/lib-sequelize` 5.2.1, a unique table and a temporary index.
It verifies both the authorized result and every returned parent before and
after adding and removing the index. Only the disposable test creates objects.

## Host integration

```ts
import { createProvider } from "@fjell/read-provider";

const provider = createProvider({ scope, owners, authorize: checkLiveGrant, optimize: false });
provider.accept(authenticatedOwner, validatedSnapshots);
const { read } = provider;
const { binding, answer, next } = read("failed-tests/1", scope, required, "ids");
```

The snippet assumes the host has already set the scope, owners, callback and validated snapshots. Use one instance per authorized audience, schema, build key, policy and owner
set. The synchronous authorization callback must compare the **current**
authenticated principal and policy with that grant, returning true only while
valid. Expose a host wrapper for read. Keep accept and lifecycle methods private.
Resolve the issuer, build, grant and all record permissions before supplying
data. Never use client-supplied owner names as authenticated issuers. Validate
the request size and parse JSON at ingress. Inputs are plain JSON data.

Owner revisions advance independently. Retained detail is invalidated on
revision advance even if counts stay constant. A gap can coexist with useful
exact identities from other owners. Check `confirmedCount` for `null` before acting.
No automatic history lookup, writes, credential handling or durable message
queue. Restore from authoritative snapshots before serving after a restart.
See [operations](docs/playbooks.md), [agent instructions](AGENTS.md) and the
[executable example](examples/demo.mjs).
