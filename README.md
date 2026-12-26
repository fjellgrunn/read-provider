# Fjell read provider

TypeScript source component 0.1.0. Resolve the authorized failures of one build
across independently advancing partitions. This implements the latest-only
[read-1 profile](https://github.com/fjellgrunn/specification/blob/eaea307349c9fc52f56a4ccca7fab1ab10fc7c38/docs/read-1.md).
No runtime dependencies. Requires Node 22.14+ or 24. Use a reviewed immutable
source commit with npm. The package is private to prevent registry publication.

```sh
npm ci --ignore-scripts
npm test
npm run example
```

With a disposable PostgreSQL database named provider on 127.0.0.1, set
FJELL_TEST_DSN to its postgresql:// connection URL and run `npm run test:pg`.
The test uses @fjell/lib-sequelize 5.2.1, a unique table and a temporary index.
It verifies both the authorized result and every returned parent before and
after adding and removing the index. Only the disposable test creates objects.

## Host integration

```ts
const provider = createProvider({ scope, owners, authorize: checkLiveGrant, optimize: false });
provider.accept(authenticatedOwner, validatedSnapshots);
const { read } = provider;
const { binding, answer, next } = read("failed-tests/1", scope, required, "ids");
```

Use one instance per authorized audience, schema, build key, policy and owner
set. The synchronous authorization callback must compare the **current**
authenticated principal and policy with that grant, returning true only while
valid. Expose a host wrapper for read. Keep accept and lifecycle methods private.
Resolve the issuer, build, grant and all record permissions before supplying
data. Never use client-supplied owner names as authenticated issuers. Validate
the request size and parse JSON at ingress. Inputs are plain JSON data.

Owner revisions advance independently. Retained detail is invalidated on
revision advance even if counts stay constant. A gap can coexist with useful
exact identities from other owners. Check confirmedCount for null before acting.
No automatic history lookup, writes, credential handling or durable message
queue. Restore from authoritative snapshots before serving after a restart.
See [operations](docs/playbooks.md), [agent instructions](AGENTS.md) and the
[executable example](examples/demo.mjs).
