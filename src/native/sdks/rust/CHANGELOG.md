# Changelog

## Unreleased

- **Breaking:** make root `Oliphaunt` the synchronous, exclusive database API
  for direct and broker topologies, with a separate synchronous
  `OliphauntServer` lifecycle handle. Calls block until completion without an
  SDK owner-queue hop; native direct PostgreSQL still uses `liboliphaunt`'s
  internal backend thread.
- **Migration from 0.1.1:** the previously asynchronous root
  `oliphaunt::Oliphaunt` is now `oliphaunt::AsyncOliphaunt`. Rename that type
  (and its `AsyncOliphauntBuilder`, `AsyncOliphauntServer`, `AsyncSql`, and
  `AsyncTransaction` companions where named) and keep the existing `.await`
  calls. Use the new root `Oliphaunt` only when a blocking API is intended.
- Expose the cloneable asynchronous owner-thread API through named root
  `Async*` types; there is no public Rust `worker` namespace.
- Add default `Oliphaunt::open()` and `AsyncOliphaunt::open()` terminals and
  dedicated cloneable `OliphauntServerBuilder` / `AsyncOliphauntServerBuilder`
  terminals ending in `start()`.
- Add a thread-safe root `CancelHandle` so another thread can interrupt a
  synchronous operation without making the database handle shareable.
- Keep async restore and cancellation asynchronous, apply fair awaitable
  backpressure to ordinary owner work while reserving FIFO lifecycle admission,
  and make explicit close coalesced, phase-aware, and definitive. Capacity
  waiters that miss a close cutoff remain rejected even if that close is
  retryable. Root restore and close execute synchronously.
- Prevent owner failures and dropped reply senders from stranding futures;
  contain raw-stream callback panics and reject callback reentrancy. Typed
  direct and broker stream outcomes now resume a blocking callback
  panic only after confirmed `ReadyForQuery`; independent recovery failure is
  authoritative and poisons the session.
- **Breaking:** accept typed transaction and raw-stream callback errors. Callback
  transactions now return `TransactionResult<T, E>` / `TransactionError<E>`;
  streams accept `()` or `Result<(), E>` and return `RawStreamError<E>`. Literal
  rollback failure, independent database failure, recovered callback abort, and
  recovered async callback panic remain distinct public outcomes.
- **Breaking:** remove raw protocol methods from managed transaction handles;
  arbitrary protocol bytes cannot preserve the SDK-owned transaction boundary.
  Root database raw APIs remain available to protocol adapters which own their
  complete lifecycle. Structured callback-transaction methods reject
  `ROLLBACK`/`ABORT ... AND CHAIN` before dispatch while preserving savepoints
  and `ROLLBACK TO`.
- **Breaking:** make server handles endpoint/lifecycle-only. Use
  `connection_string()` with a PostgreSQL driver or ORM for SQL, transactions,
  cancellation, and raw protocol; server handles retain only `is_closed()` and
  `close()`.
- Validate an explicit native server executable before preparing persistent
  storage, so a deterministic path error cannot initialize or alter PGDATA.
- **Breaking:** make `Error` opaque and expose the shared non-exhaustive
  `ErrorKind` recovery categories plus typed PostgreSQL and transaction-cause
  accessors. `Error` no longer promises equality or destructuring stability.
- **Breaking:** make `Extension` an opaque selector with uppercase associated
  constants, `Extension::ALL`, `Extension::by_sql_name`, and `sql_name`; remove
  the old free constants and PascalCase aliases. Selecting an artifact never
  installs database-local extension objects.
- **Breaking:** remove the redundant `QueryParam` wrapper. Use natural
  `IntoParameter` values or `Parameter::{text,binary,null}` for dynamically
  typed values. Execution rejects an explicitly attached OID 0; leave the OID
  unset for execution-time inference, while `describe` continues to accept 0.
  Multi-statement `exec` now retains each notice on its statement result as
  well as in the operation-wide ordered notice list.
- Keep required transaction settlement admissible across an ordered close
  cutoff, and make every teardown-started close result terminal and replayable
  to concurrent or repeated callers. Pin-release failures are never discarded,
  poison lifecycle state, and failed teardown retains root ownership until
  process exit rather than invoking a second destructor.
- Keep out-of-band cancellation admissible while pre-cutoff SQL drains, with an
  atomic rejection boundary at destructive teardown.
- Split database and server builders so cross-topology options are
  unrepresentable; `broker_executable` is still rejected unless `broker()` is
  selected.
- Snapshot each ABI 10 native operation error through its same-call
  `*_with_error` capture; synchronous cancellation alone uses
  `oliphaunt_copy_last_error` because the C ABI has no cancel capture variant.
- Fail native broker handles permanently after helper exit or IPC failure.
  Recovery now requires an explicit close and new open; the SDK never replaces
  a session invisibly or replays work with an uncertain outcome.

## [0.4.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-rust-v0.3.3...oliphaunt-rust-v0.4.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218))

### Features

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218)) ([0e181e5](https://github.com/f0rr0/oliphaunt/commit/0e181e55918f0ec8c2ee35330e62d913827228b8))

## [0.3.3](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-rust-v0.3.2...oliphaunt-rust-v0.3.3) (2026-12-17)


### Features

* **extensions:** add PostGIS raster and companion support ([#123](https://github.com/f0rr0/oliphaunt/issues/123)) ([e3ce4d0](https://github.com/f0rr0/oliphaunt/commit/e3ce4d0ef67dfcddbfc9cd5fce795b06ae6cdb5f))
* **extensions:** update pg_textsearch to 1.5.1 ([#124](https://github.com/f0rr0/oliphaunt/issues/124)) ([a9206c2](https://github.com/f0rr0/oliphaunt/commit/a9206c24fdac6247a5c6cc54ef99524528beb58f))


### Bug Fixes

* **ci:** stabilize Apple artifacts and harden cross-platform builds ([#302](https://github.com/f0rr0/oliphaunt/issues/302)) ([896a629](https://github.com/f0rr0/oliphaunt/commit/896a629034fb8bff861d4657390ecea058cc8778))
* **release:** bind publication to package contracts and consumers ([#288](https://github.com/f0rr0/oliphaunt/issues/288)) ([027ffdc](https://github.com/f0rr0/oliphaunt/commit/027ffdcca83824a7a455926d4546a6b98b09c3c2))
* **release:** bind qualification to exact package versions ([#280](https://github.com/f0rr0/oliphaunt/issues/280)) ([cd68c6c](https://github.com/f0rr0/oliphaunt/commit/cd68c6c9655f53c50a3a98d4db36cfc256d26a3c))
* **sdk:** harden lifecycle and protocol boundaries ([#282](https://github.com/f0rr0/oliphaunt/issues/282)) ([5daf457](https://github.com/f0rr0/oliphaunt/commit/5daf457e162b9dd61c1ddbd9d5702d83759ff858))

## [0.3.2]() (2026-10-07)


### Bug Fixes

* **build:** scope package-test inputs and honor compiler caching ([#254](https://github.com/f0rr0/oliphaunt/issues/254)) ([b0e90b2](https://github.com/f0rr0/oliphaunt/commit/b0e90b279077f0d40e9270512a11ada156818f87))
* **packaging:** restore WASIX initdb and isolate Android C++ runtime ([#245](https://github.com/f0rr0/oliphaunt/issues/245)) ([96c566a](https://github.com/f0rr0/oliphaunt/commit/96c566a7251aae09e441cc0fc4479c58c8809f58))

## [0.3.1]() (2026-10-05)


### Bug Fixes

* **packaging:** restore WASIX initdb and isolate Android C++ runtime ([#245](https://github.com/f0rr0/oliphaunt/issues/245)) ([96c566a](https://github.com/f0rr0/oliphaunt/commit/96c566a7251aae09e441cc0fc4479c58c8809f58))

## [0.3.0]() (2026-09-29)


### ⚠ BREAKING CHANGES

* **mobile:** native runtime ABI advances to 12 for streaming archive APIs; rebuild native clients and workers with matching artifacts.
* **sdk:** Native extension lists use typed selections, and native TypeScript restore accepts a directory storage descriptor instead of a path.

### Features

* **mobile:** add unified iOS and Android broker modes ([#219](https://github.com/f0rr0/oliphaunt/issues/219)) ([6f205e9](https://github.com/f0rr0/oliphaunt/commit/6f205e966c6ce404f252ddcc5c5c1b0b8da47e31))


### Bug Fixes

* **ci:** unify Bun test entrypoints and import Swift signing keys ([#214](https://github.com/f0rr0/oliphaunt/issues/214)) ([a7724ef](https://github.com/f0rr0/oliphaunt/commit/a7724efe3ebda8c7f2e1af64d66b64fed645e3bf))
* **sdk:** align resource loading and extension selection ([#216](https://github.com/f0rr0/oliphaunt/issues/216)) ([b25d496](https://github.com/f0rr0/oliphaunt/commit/b25d49655de694525544c5553e77bdd83b2e1632))


### Code Refactoring

* model product dependencies and simplify qualification ([#209](https://github.com/f0rr0/oliphaunt/issues/209)) ([e058785](https://github.com/f0rr0/oliphaunt/commit/e0587850e153fb8f8866711aa73717ca37bdb657))
* organize sources by native and WASIX runtime families ([#215](https://github.com/f0rr0/oliphaunt/issues/215)) ([a8f9bfe](https://github.com/f0rr0/oliphaunt/commit/a8f9bfe75f4cff0426f0089eb248783efacbde2e))

## [0.2.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-rust-v0.1.1...oliphaunt-rust-v0.2.0) (2026-09-05)


### ⚠ BREAKING CHANGES

* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127))

### Features

* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153)) ([4384d1b](https://github.com/f0rr0/oliphaunt/commit/4384d1bdfafee07e4e1963ac68027b4bcf002a1e))
* unify native and WASIX runtimes and SDKs ([#129](https://github.com/f0rr0/oliphaunt/issues/129)) ([fae2bd7](https://github.com/f0rr0/oliphaunt/commit/fae2bd7bde00ae436d9b62ba6a37d919679ac790))


### Bug Fixes

* **ci:** preserve native lifecycle server sessions ([#165](https://github.com/f0rr0/oliphaunt/issues/165)) ([b8cab0b](https://github.com/f0rr0/oliphaunt/commit/b8cab0be2b86c6b9fab4c279add89113c5797d23))


### Code Refactoring

* **ci:** align product and release task boundaries ([#170](https://github.com/f0rr0/oliphaunt/issues/170)) ([009a5f5](https://github.com/f0rr0/oliphaunt/commit/009a5f5ec0659d70f6a22902c071a81e0806fabe))
* **ci:** model independent product dependencies ([#173](https://github.com/f0rr0/oliphaunt/issues/173)) ([2d5f90c](https://github.com/f0rr0/oliphaunt/commit/2d5f90c837ef7ecd8b43c2547e4b3c9b04767121))
* **release:** publish frozen candidates ([#181](https://github.com/f0rr0/oliphaunt/issues/181)) ([327b3fc](https://github.com/f0rr0/oliphaunt/commit/327b3fc7caf272b1dbbc355c687a3db34ccc96ac))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127)) ([c45082d](https://github.com/f0rr0/oliphaunt/commit/c45082dc522f04ed0f020464282ed79150f83ecc))

## [0.1.1](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-rust-v0.1.0...oliphaunt-rust-v0.1.1) (2026-08-08)


### Bug Fixes

* **runtime:** close mobile package and readiness gaps [skip ci] ([60b9df9](https://github.com/f0rr0/oliphaunt/commit/60b9df9de1d710d6faeb34114ac66409b689cf22))

## 0.1.0 (2026-07-28)


### Features

* introduce oliphaunt ([a4f438c](https://github.com/f0rr0/oliphaunt/commit/a4f438c3b2770a841efc8eb9864b474eb76e6114))
