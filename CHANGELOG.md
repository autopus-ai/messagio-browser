# Changelog

All notable changes to @messagio/sdk-browser are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/) (0.x: a minor release may break compatibility).

## [0.2.1] - 2026-12-23

### Fixed

- Scope first-party state to the endpoint and publishable key. Reapply the user's
  current consent on upgrade. Unscoped identifiers, grants and events are not imported.
- Persist analytics events individually across tabs. Invalidate stale sessions on
  reset or withdrawal and retain original event IDs until a valid batch response.
- Respect long Retry-After delays and preserve unconfirmed push receipts.

## [0.2.0] - 2026-12-22

- Added the help center launcher and updated product analytics support.

## [0.1.0]

### Added

- First public release.
