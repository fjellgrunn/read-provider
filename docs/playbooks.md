# Integration and rollback

1. Pin the [fixture](https://github.com/fjellgrunn/conformance/blob/a5b93636f52f03c51a8dbbd40d94ade1e567ea5a/fixtures/fjell-adaptive-v1/read-1/build-84.json).
   Verify its SHA256 against the profile. Replay each step in order. Reject an
   unauthorized request before examining any gaps. Discard inferences keyed to a
   superseded owner revision even when confirmedCount stays the same.
2. Start with optimize false. Compare every binding, gap, total and ordered ID
   against a separate instance with optimize true. Optimization retains one
   answer in memory and clears it on every effective owner change. It performs
   no SQL changes. The view accepts empty filters and shard/id order only.
3. At most 64 owners (ASCII alphanumeric first, then alphanumeric, underscore or
   hyphen, 64 characters maximum), 4096 tests per owner, 256 messages per batch,
   5 distinct parents and 128 outstanding continuation tokens. The largest aggregate is
   262144. A page defaults to 256 identities, maximum 4096. Read next until
   absent. Counts describe the whole cut and must never be added across pages.
   Retry tokens remain valid until eviction, an answer change or close. On an
   invalid token start the read over. Never combine pages from different grants.
4. Abort on any authorization or answer mismatch. Call disableOptimization to
   clear memoization while preserving logical state. On provider rollback,
   scope change or revocation call close, discard continuations and restore
   from the authoritative store under a fresh grant. Recheck the original cut.
   Do not treat eviction as deletion. Represent an emptied partition with a
   higher revision, total and failed zero, and ids [].
5. The provider is TypeScript only. Python and Rust conformance probes check the
   fixture semantics. They are not packaged provider implementations. Peer
   delivery and a combined application require separate consumer verification.
