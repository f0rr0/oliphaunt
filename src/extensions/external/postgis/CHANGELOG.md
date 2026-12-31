# Changelog

## [0.5.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-extension-postgis-v0.4.0...oliphaunt-extension-postgis-v0.5.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218))
* replace exact host support liboliphaunt-native@0.3.4 with liboliphaunt-native@0.4.0; liboliphaunt-wasix@0.3.3 with liboliphaunt-wasix@0.4.0

### Features

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218)) ([0e181e5](https://github.com/f0rr0/oliphaunt/commit/0e181e55918f0ec8c2ee35330e62d913827228b8))


### Bug Fixes

* align the supported runtime versions

## [0.4.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-extension-postgis-v0.3.2...oliphaunt-extension-postgis-v0.4.0) (2026-12-17)


### ⚠ BREAKING CHANGES

* replace exact host support liboliphaunt-native@0.3.3 with liboliphaunt-native@0.3.4; liboliphaunt-wasix@0.3.2 with liboliphaunt-wasix@0.3.3

### Features

* **extensions:** add PostGIS raster and companion support ([#123](https://github.com/f0rr0/oliphaunt/issues/123)) ([e3ce4d0](https://github.com/f0rr0/oliphaunt/commit/e3ce4d0ef67dfcddbfc9cd5fce795b06ae6cdb5f))


### Bug Fixes

* align the supported runtime versions
* **ci:** stabilize Apple artifacts and harden cross-platform builds ([#302](https://github.com/f0rr0/oliphaunt/issues/302)) ([896a629](https://github.com/f0rr0/oliphaunt/commit/896a629034fb8bff861d4657390ecea058cc8778))
* **release:** bind publication to package contracts and consumers ([#288](https://github.com/f0rr0/oliphaunt/issues/288)) ([027ffdc](https://github.com/f0rr0/oliphaunt/commit/027ffdcca83824a7a455926d4546a6b98b09c3c2))

## [0.3.2]() (2026-10-09)


### Bug Fixes

* support liboliphaunt-native@0.3.3

## [0.3.1]() (2026-10-07)


### Bug Fixes

* **release:** validate published consumer compatibility ([#259](https://github.com/f0rr0/oliphaunt/issues/259)) ([e918d6a](https://github.com/f0rr0/oliphaunt/commit/e918d6adf3deeafb38205ce61402e40896d2f3c1))

## [0.3.0]() (2026-09-29)


### ⚠ BREAKING CHANGES

* **sdk:** Native extension lists use typed selections, and native TypeScript restore accepts a directory storage descriptor instead of a path.
* Rust WASIX removes temporary/application-data storage variants, and browser IndexedDB uses the new per-database v3 layout without migrating prior generations.
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127))

### Features

* introduce oliphaunt ([a4f438c](https://github.com/f0rr0/oliphaunt/commit/a4f438c3b2770a841efc8eb9864b474eb76e6114))
* unify native and WASIX runtimes and SDKs ([#129](https://github.com/f0rr0/oliphaunt/issues/129)) ([fae2bd7](https://github.com/f0rr0/oliphaunt/commit/fae2bd7bde00ae436d9b62ba6a37d919679ac790))


### Bug Fixes

* **ci:** unify Bun test entrypoints and import Swift signing keys ([#214](https://github.com/f0rr0/oliphaunt/issues/214)) ([a7724ef](https://github.com/f0rr0/oliphaunt/commit/a7724efe3ebda8c7f2e1af64d66b64fed645e3bf))
* **runtime:** close mobile package and readiness gaps [skip ci] ([60b9df9](https://github.com/f0rr0/oliphaunt/commit/60b9df9de1d710d6faeb34114ac66409b689cf22))
* **sdk:** align resource loading and extension selection ([#216](https://github.com/f0rr0/oliphaunt/issues/216)) ([b25d496](https://github.com/f0rr0/oliphaunt/commit/b25d49655de694525544c5553e77bdd83b2e1632))


### Code Refactoring

* **ci:** model independent product dependencies ([#173](https://github.com/f0rr0/oliphaunt/issues/173)) ([2d5f90c](https://github.com/f0rr0/oliphaunt/commit/2d5f90c837ef7ecd8b43c2547e4b3c9b04767121))
* model product dependencies and simplify qualification ([#209](https://github.com/f0rr0/oliphaunt/issues/209)) ([e058785](https://github.com/f0rr0/oliphaunt/commit/e0587850e153fb8f8866711aa73717ca37bdb657))
* organize sources by native and WASIX runtime families ([#215](https://github.com/f0rr0/oliphaunt/issues/215)) ([a8f9bfe](https://github.com/f0rr0/oliphaunt/commit/a8f9bfe75f4cff0426f0089eb248783efacbde2e))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127)) ([c45082d](https://github.com/f0rr0/oliphaunt/commit/c45082dc522f04ed0f020464282ed79150f83ecc))

## [0.2.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-extension-postgis-v0.1.1...oliphaunt-extension-postgis-v0.2.0) (2026-09-05)


### ⚠ BREAKING CHANGES

* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127))

### Features

* unify native and WASIX runtimes and SDKs ([#129](https://github.com/f0rr0/oliphaunt/issues/129)) ([fae2bd7](https://github.com/f0rr0/oliphaunt/commit/fae2bd7bde00ae436d9b62ba6a37d919679ac790))


### Code Refactoring

* **ci:** model independent product dependencies ([#173](https://github.com/f0rr0/oliphaunt/issues/173)) ([2d5f90c](https://github.com/f0rr0/oliphaunt/commit/2d5f90c837ef7ecd8b43c2547e4b3c9b04767121))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127)) ([c45082d](https://github.com/f0rr0/oliphaunt/commit/c45082dc522f04ed0f020464282ed79150f83ecc))

## [0.1.1](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-extension-postgis-v0.1.0...oliphaunt-extension-postgis-v0.1.1) (2026-08-08)


### Bug Fixes

* **runtime:** close mobile package and readiness gaps [skip ci] ([60b9df9](https://github.com/f0rr0/oliphaunt/commit/60b9df9de1d710d6faeb34114ac66409b689cf22))

## 0.1.0 (2026-07-28)


### Features

* introduce oliphaunt ([a4f438c](https://github.com/f0rr0/oliphaunt/commit/a4f438c3b2770a841efc8eb9864b474eb76e6114))
