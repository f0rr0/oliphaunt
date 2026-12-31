# Changelog

## [0.10.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-swift-v0.9.0...oliphaunt-swift-v0.10.0) (2026-12-31)


### ⚠ BREAKING CHANGES

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218))

### Features

* **runtime:** harden ownership and expose resource budgets ([#218](https://github.com/f0rr0/oliphaunt/issues/218)) ([0e181e5](https://github.com/f0rr0/oliphaunt/commit/0e181e55918f0ec8c2ee35330e62d913827228b8))


### Dependencies

* Require liboliphaunt-native@0.4.0 for the default extension install.

## [0.9.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-swift-v0.8.2...oliphaunt-swift-v0.9.0) (2026-12-17)


### Features

* **extensions:** add PostGIS raster and companion support ([#123](https://github.com/f0rr0/oliphaunt/issues/123)) ([e3ce4d0](https://github.com/f0rr0/oliphaunt/commit/e3ce4d0ef67dfcddbfc9cd5fce795b06ae6cdb5f))


### Bug Fixes

* **broker:** normalize accepted sockets to blocking mode ([#284](https://github.com/f0rr0/oliphaunt/issues/284)) ([306e2dc](https://github.com/f0rr0/oliphaunt/commit/306e2dc4a57f6165a79f0bbf30337174ba54261e))
* **ci:** stabilize Apple artifacts and harden cross-platform builds ([#302](https://github.com/f0rr0/oliphaunt/issues/302)) ([896a629](https://github.com/f0rr0/oliphaunt/commit/896a629034fb8bff861d4657390ecea058cc8778))
* **release:** bind publication to package contracts and consumers ([#288](https://github.com/f0rr0/oliphaunt/issues/288)) ([027ffdc](https://github.com/f0rr0/oliphaunt/commit/027ffdcca83824a7a455926d4546a6b98b09c3c2))
* **sdk:** harden lifecycle and protocol boundaries ([#282](https://github.com/f0rr0/oliphaunt/issues/282)) ([5daf457](https://github.com/f0rr0/oliphaunt/commit/5daf457e162b9dd61c1ddbd9d5702d83759ff858))


### Dependencies

* Require liboliphaunt-native@0.3.4 for the default extension install.

## [0.8.2]() (2026-10-09)


### Bug Fixes

* **mobile:** harden Swift, Kotlin, and React Native integration ([#274](https://github.com/f0rr0/oliphaunt/issues/274)) ([8dfbfd2](https://github.com/f0rr0/oliphaunt/commit/8dfbfd288214ee59e5ef6000a492e73fff81c716))

## [0.8.1]() (2026-10-07)


### Bug Fixes

* **packaging:** restore WASIX initdb and isolate Android C++ runtime ([#245](https://github.com/f0rr0/oliphaunt/issues/245)) ([96c566a](https://github.com/f0rr0/oliphaunt/commit/96c566a7251aae09e441cc0fc4479c58c8809f58))
* **release:** preserve dependency identity across SDK stages ([#253](https://github.com/f0rr0/oliphaunt/issues/253)) ([207fcfa](https://github.com/f0rr0/oliphaunt/commit/207fcfa5cb0cccad89545b84e95356692ee12cd9))

## [0.8.0]() (2026-09-29)


### ⚠ BREAKING CHANGES

* **mobile:** native runtime ABI advances to 12 for streaming archive APIs; rebuild native clients and workers with matching artifacts.
* **sdk:** Native extension lists use typed selections, and native TypeScript restore accepts a directory storage descriptor instead of a path.

### Features

* **mobile:** add unified iOS and Android broker modes ([#219](https://github.com/f0rr0/oliphaunt/issues/219)) ([6f205e9](https://github.com/f0rr0/oliphaunt/commit/6f205e966c6ce404f252ddcc5c5c1b0b8da47e31))


### Bug Fixes

* **sdk:** align resource loading and extension selection ([#216](https://github.com/f0rr0/oliphaunt/issues/216)) ([b25d496](https://github.com/f0rr0/oliphaunt/commit/b25d49655de694525544c5553e77bdd83b2e1632))


### Code Refactoring

* organize sources by native and WASIX runtime families ([#215](https://github.com/f0rr0/oliphaunt/issues/215)) ([a8f9bfe](https://github.com/f0rr0/oliphaunt/commit/a8f9bfe75f4cff0426f0089eb248783efacbde2e))

## [0.7.0](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-swift-v0.6.1...oliphaunt-swift-v0.7.0) (2026-09-05)


### ⚠ BREAKING CHANGES

* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127))

### Features

* **sdk:** unify embedded PostgreSQL public APIs ([#153](https://github.com/f0rr0/oliphaunt/issues/153)) ([4384d1b](https://github.com/f0rr0/oliphaunt/commit/4384d1bdfafee07e4e1963ac68027b4bcf002a1e))
* unify native and WASIX runtimes and SDKs ([#129](https://github.com/f0rr0/oliphaunt/issues/129)) ([fae2bd7](https://github.com/f0rr0/oliphaunt/commit/fae2bd7bde00ae436d9b62ba6a37d919679ac790))


### Bug Fixes

* **ios:** preserve valid framework and cache layouts ([#152](https://github.com/f0rr0/oliphaunt/issues/152)) ([a8cc597](https://github.com/f0rr0/oliphaunt/commit/a8cc597eee58a925c0c23423d9f8360deb0f31da))


### Code Refactoring

* **ci:** align product and release task boundaries ([#170](https://github.com/f0rr0/oliphaunt/issues/170)) ([009a5f5](https://github.com/f0rr0/oliphaunt/commit/009a5f5ec0659d70f6a22902c071a81e0806fabe))
* **ci:** model independent product dependencies ([#173](https://github.com/f0rr0/oliphaunt/issues/173)) ([2d5f90c](https://github.com/f0rr0/oliphaunt/commit/2d5f90c837ef7ecd8b43c2547e4b3c9b04767121))
* **release:** simplify releases and make contrib runtime-owned ([#127](https://github.com/f0rr0/oliphaunt/issues/127)) ([c45082d](https://github.com/f0rr0/oliphaunt/commit/c45082dc522f04ed0f020464282ed79150f83ecc))

## [0.6.1](https://github.com/f0rr0/oliphaunt/compare/oliphaunt-swift-v0.6.0...oliphaunt-swift-v0.6.1) (2026-08-08)


### Bug Fixes

* **runtime:** close mobile package and readiness gaps [skip ci] ([60b9df9](https://github.com/f0rr0/oliphaunt/commit/60b9df9de1d710d6faeb34114ac66409b689cf22))

## 0.6.0 (2026-07-28)


### Features

* introduce oliphaunt ([a4f438c](https://github.com/f0rr0/oliphaunt/commit/a4f438c3b2770a841efc8eb9864b474eb76e6114))
