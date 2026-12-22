# Changelog

Notable changes to Charlight. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/).

## [Unreleased]

### Added

- MIT license, third-party notices and contributor documents
- Quine mode for the countdown and stopwatch; a saved one starts when the file opens
- Video tab: turn an MP4, WebM or MOV into an animation made of characters, and export it with its sound
- A trimmer for videos longer than 30 seconds, to choose the part that gets converted
- Video clips can be downloaded as one Python or Node.js file that plays them in a terminal

### Fixed

- Quine digits lost a corner where they reached past the end of the program or the edge of its grid; the program is now padded to fill the grid exactly
- A quine could come out one character longer than its grid

### Changed

- In quine mode the Size setting is hidden when it cannot change anything, and the colon no longer blinks in the preview

## 0.1.0 - 2026-12-02

### Added

- Clock, countdown and stopwatch drawn by lighting up characters of code
- Quine mode, which draws the clock from its own source and saves as one HTML file
- 3D shapes, words, models, pictures, GIFs and videos drawn as moving characters
- Direct reading of Blender files, plus GLB, FBX, OBJ, STL, USDZ and other formats, zips and multi-part uploads
- Six looping motions and five entrance effects
- Runnable Python, JavaScript and C files for any object
- MP4, WebM and PNG export, share links and embeds
- 14 frame sizes up to 4K, and custom sizes
