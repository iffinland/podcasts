# Changelog

## 1.1.0 — 1 January 2027

- New Q-Podcasts Player widget for the Qortal Home screen.
- The Back button of Hub works inside the app, back to the first page too.
- Links that contain a name with a space open, in descriptions and as shared episodes.
- Unfinished text in the episode form is kept until it is published or discarded.
- Embed code no longer contains the address of the publisher's own node.
- The name chosen in Hub is used first, then the primary name.
- Tips are counted only when the payment is on the blockchain. Tips to oneself do not count.
- Dark theme, following Hub. The light look is unchanged.
- The app and the widget never play at the same time.

See [release notes](docs/releases/1.1.0.md).

## 1.0.1-rc.3 — 21 November 2026

Runtime approved. Includes the cumulative RC.1–RC.3 changes:

- Startup/request scheduling, shared feeds, lazy loading and WOFF2 optimization.
- Full catalog discovery, persistent revision-aware caches and partial-statistics handling.
- Durable publication recovery, exact content verification and duplicate-submission guards.
- QDN audio progress, stale-load cancellation, cover retry and optimized cover uploads.
- 48 regression tests and checked release packaging through GitHub Actions.

See [release notes](docs/releases/1.0.1-rc.3.md) and the detailed [RC.1](docs/optimization-rc1.md), [RC.2](docs/catalog-statistics-rc2.md) and [RC.3](docs/recovery-media-rc3.md) reports.
