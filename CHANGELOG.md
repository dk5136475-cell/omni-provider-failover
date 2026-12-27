# Changelog

## 0.2.0

- Added fetchJson and ProviderHttpError for HTTP status handling, including Retry-After.
- Added an overall request deadline alongside per-attempt timeouts.
- Added per-request provider restrictions and cooldown snapshots.
- Fixed mixed-case Retry-After handling and cleaned up abort listeners after completed attempts.
- Added a loopback HTTP example, an offline browser playground and an isolated package installation check.

The original createFailover call shape and default routing policy still work. All new options are opt-in.

## 0.1.0

Initial implementation of ordered failover with per-provider timeouts, cooldowns, cancellation and TypeScript declarations.
