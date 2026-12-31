# Changelog

## [0.3.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-pgwire-server-v0.2.2...oliphaunt-pgwire-server-v0.3.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218))

### Features

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218)) ([0e181e5](https://github.com/f0rr0/oliphaunt/commit/0e181e55918f0ec8c2ee35330e62d913827228b8))


### Dependencies

* Require oliphaunt-wasix-rust@0.4.0 for the default extension install.

## [0.2.2](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-pgwire-server-v0.2.1...oliphaunt-pgwire-server-v0.2.2) (2026-12-17)


### Features

* **extensions:** add PostGIS raster and companion support ([#123](https://github.com/f0rr0/oliphaunt/issues/123)) ([e3ce4d0](https://github.com/f0rr0/oliphaunt/commit/e3ce4d0ef67dfcddbfc9cd5fce795b06ae6cdb5f))
* **extensions:** update pg_textsearch to 1.5.1 ([#124](https://github.com/f0rr0/oliphaunt/issues/124)) ([a9206c2](https://github.com/f0rr0/oliphaunt/commit/a9206c24fdac6247a5c6cc54ef99524528beb58f))


### Bug Fixes

* **ci:** stabilize Apple artifacts and harden cross-platform builds ([#302](https://github.com/f0rr0/oliphaunt/issues/302)) ([896a629](https://github.com/f0rr0/oliphaunt/commit/896a629034fb8bff861d4657390ecea058cc8778))
* **release:** bind publication to package contracts and consumers ([#288](https://github.com/f0rr0/oliphaunt/issues/288)) ([027ffdc](https://github.com/f0rr0/oliphaunt/commit/027ffdcca83824a7a455926d4546a6b98b09c3c2))


### Dependencies

* Require oliphaunt-wasix-rust@0.3.3 for the default extension install.

## [0.2.1]() (2026-10-07)


### Bug Fixes

* **build:** scope package-test inputs and honor compiler caching ([#254](https://github.com/f0rr0/oliphaunt/issues/254)) ([b0e90b2](https://github.com/f0rr0/oliphaunt/commit/b0e90b279077f0d40e9270512a11ada156818f87))

## [0.2.0]() (2026-09-29)


### ⚠ BREAKING CHANGES

* **mobile:** native runtime ABI advances to 12 for streaming archive APIs; rebuild native clients and workers with matching artifacts.
* **sdk:** Native extension lists use typed selections, and native TypeScript restore accepts a directory storage descriptor instead of a path.
* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153))
* Rust WASIX removes temporary/application-data storage variants, and browser IndexedDB uses the new per-database v3 layout without migrating prior generations.
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127))

### Features

* introduce oliphaunt ([a4f438c](https://github.com/f0rr0/oliphaunt/commit/a4f438c3b2770a841efc8eb9864b474eb76e6114))
* **mobile:** add unified iOS and Android broker modes ([#219](https://github.com/f0rr0/oliphaunt/issues/219)) ([6f205e9](https://github.com/f0rr0/oliphaunt/commit/6f205e966c6ce404f252ddcc5c5c1b0b8da47e31))
* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153)) ([4384d1b](https://github.com/f0rr0/oliphaunt/commit/4384d1bdfafee07e4e1963ac68027b4bcf002a1e))
* unify native and WASIX runtimes and SDKs ([#129](https://github.com/f0rr0/oliphaunt/issues/129)) ([fae2bd7](https://github.com/f0rr0/oliphaunt/commit/fae2bd7bde00ae436d9b62ba6a37d919679ac790))


### Bug Fixes

* **ci:** serialize extension source acquisition ([#195](https://github.com/f0rr0/oliphaunt/issues/195)) ([c1fd04e](https://github.com/f0rr0/oliphaunt/commit/c1fd04e797f30c20289cb7d2dc2c62bb4a4e2e6e))
* **ci:** unify Bun test entrypoints and import Swift signing keys ([#214](https://github.com/f0rr0/oliphaunt/issues/214)) ([a7724ef](https://github.com/f0rr0/oliphaunt/commit/a7724efe3ebda8c7f2e1af64d66b64fed645e3bf))
* **runtime:** close mobile package and readiness gaps [skip ci] ([60b9df9](https://github.com/f0rr0/oliphaunt/commit/60b9df9de1d710d6faeb34114ac66409b689cf22))
* **sdk:** align resource loading and extension selection ([#216](https://github.com/f0rr0/oliphaunt/issues/216)) ([b25d496](https://github.com/f0rr0/oliphaunt/commit/b25d49655de694525544c5553e77bdd83b2e1632))


### Code Refactoring

* **ci:** align product and release task boundaries ([#170](https://github.com/f0rr0/oliphaunt/issues/170)) ([009a5f5](https://github.com/f0rr0/oliphaunt/commit/009a5f5ec0659d70f6a22902c071a81e0806fabe))
* **ci:** model independent product dependencies ([#173](https://github.com/f0rr0/oliphaunt/issues/173)) ([2d5f90c](https://github.com/f0rr0/oliphaunt/commit/2d5f90c837ef7ecd8b43c2547e4b3c9b04767121))
* model product dependencies and simplify qualification ([#209](https://github.com/f0rr0/oliphaunt/issues/209)) ([e058785](https://github.com/f0rr0/oliphaunt/commit/e0587850e153fb8f8866711aa73717ca37bdb657))
* organize sources by native and WASIX runtime families ([#215](https://github.com/f0rr0/oliphaunt/issues/215)) ([a8f9bfe](https://github.com/f0rr0/oliphaunt/commit/a8f9bfe75f4cff0426f0089eb248783efacbde2e))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127)) ([c45082d](https://github.com/f0rr0/oliphaunt/commit/c45082dc522f04ed0f020464282ed79150f83ecc))

## Changelog

## Unreleased

Extract the existing WASIX socket server and command-line interface into its own product.
