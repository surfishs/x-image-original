# Changelog

All notable changes to this project are documented in this file.
The format is based on Keep a Changelog and this project adheres to Semantic Versioning.

## [Unreleased]

## [2.2] - 2026-12-06

### Added
- Download every image of a tweet from the context menu, either as individual files or as a single ZIP archive, with the media list resolved through the public tweet endpoint and a DOM fallback.

## [2.1] - 2026-12-06

### Added
- Show a persistent progress toast with percentage and transferred/total bytes while downloading, plus a dedicated hint during PNG conversion.

### Changed
- Name saved files after the tweet as `<handle>_<YYYY-MM-DD>_<tweet ID>_<index>_<W>x<H>.<ext>`, falling back to `<media ID>_<W>x<H>` when tweet details cannot be read.
- Set the `@author` metadata to `Surfish`.
- Show a plain `正在获取原图…` progress toast and explain only when a lower image tier is attempted, replacing the internal `(1/4)` counters.
- Rename the userscript from `X/Twitter 图片保存为 PNG` to `X/Twitter 原图下载` so the title reflects the recommended action; PNG conversion remains an optional action.
- Replace the menu hint's internal `name=orig` wording with `预览 <W>×<H> · 保存原图` and append the original file size reported by a `HEAD` probe.
- Skip the `name=orig` hint for avatar and card images, which are served without an `orig` variant.

### Fixed
- Ignore a repeated download request for the same image while one is already running, preventing duplicate saved copies.

## [2.0] - 2026-12-06

### Added
- Right-click menu on X images that saves the original bytes from `pbs.twimg.com` (`name=orig`, up to 4096px-class).
- "Download original as PNG" action that converts the original locally without scaling or resampling.
- "Copy original direct link" action that writes the `name=orig` URL to the clipboard.
- Multi-tier size fallback: `orig` → `4096x4096` → `large` → the page URL.

### Changed
- Saved filenames now include the image ID and real dimensions (`<id>_<W>x<H>.<ext>`).
- Holding `Shift` while right-clicking keeps the browser's native context menu.
- Download and conversion show progress toasts and explain failures.

### Fixed
- Stop forcing `format=png` and dropping `name`, which capped saved images at 1200px wide.

[Unreleased]: https://github.com/surfishs/x-image-original/compare/v2.2...HEAD
[2.2]: https://github.com/surfishs/x-image-original/compare/v2.1...v2.2
[2.1]: https://github.com/surfishs/x-image-original/compare/v2.0...v2.1
[2.0]: https://github.com/surfishs/x-image-original/commits/v2.0
