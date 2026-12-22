# Charlight

**Clocks, 3D objects and videos made of code.**

Light up characters to tell the time, drop in a 3D model, logo or word and watch it turn, or turn a video into moving characters. Export it as a video, or download a program that draws it in your terminal. It all runs in your browser.

[![License: MIT](https://img.shields.io/badge/license-MIT-111111)](LICENSE)
[![Live site](https://img.shields.io/badge/try%20it-charlight.vercel.app-111111)](https://charlight.vercel.app)

```
          @@@@@@@@$*
       @@@@@@@@@@@@@@$*
     @@@@@$##***##$$@@$#!
   #@@@@$*=;~---:;!*$$$$#!,
   @@@@#!:,..    .~=*$$$$*=
  $@@@$*;-.        :*$@@$#!-
  #@@@#*;-.        ;#@@@$#=-
  *$@@$#!;-        $@@@@$*;,
   #$@$$##*=;    $@@@@@$#=~
   ~*#$$$$$$@@@@@@@@@@$*~.
     =*#$$@@@@@@@@@@$*!:,
       :=!*######**!;~.
          .-~~~~~-..
```

## Why it is different

- **It opens Blender files directly.** No export step: `.blend` is read in the browser, along with GLB, FBX, OBJ, STL, USDZ and more.
- **You can take the code with you.** Any object, including your own model and its animation, downloads as one Python, JavaScript or C file with no libraries to install.
- **Nothing is uploaded.** There is no server and no account. Your files stay on your device.

## What it does

**Clock**
- Clock, countdown and stopwatch, drawn by lighting up characters of any text
- A true quine mode: the clock, countdown or stopwatch is drawn from its own source code, and saves as one HTML file
- Built-in digits, or draw your own pixel by pixel

**3D objects**
- Built-in shapes, words in any language, 3D models, logos, photos, GIFs and videos
- Models keep their own animation, plus six looping motions
- Five entrance effects, including code that types itself, compiles and reveals the object
- Your choice of characters, colours, light and detail, up to 400 characters across

**Video**
- Any MP4, WebM or MOV becomes an animation made of characters, with its sound kept in the export
- Up to 30 seconds at a time: a longer video opens in a trimmer where you choose the part
- Contrast, smooth shading, outlines, the video's own colours, and any frame size
- Download the clip as a single Python or Node.js file that plays it in a terminal, in colour

**Output**
- MP4 or WebM, rendered frame by frame in current browsers, so clips do not stutter
- 14 frame sizes from Shorts to 4K, or type your own
- PNG frames, share links, embeds and runnable code

## Run it yourself

You need Node 22.12 or newer.

```
git clone https://github.com/atomictime01-netizen/charlight.git
cd charlight && npm install
npm run dev
```

Then open http://localhost:5199. `npm test` runs the tests, and `npm run build` makes a static site in `dist/` that any web host can serve.

## Supported files

| Kind | Formats |
| --- | --- |
| Tested | BLEND, GLB, GLTF, FBX, OBJ + MTL, STL, PLY, USDZ, USDC, USDA, DAE, 3MF, WRL, VOX, ZIP |
| Included, not yet tested | 3DS, LWO, AMF, KMZ, DRC |
| Pictures and video | SVG, JPG, GIF and MP4 tested. PNG, WebP, WebM and MOV included |

**Blender limits:** image textures and Blender animation do not come through, so export GLB to keep them. Mirror, subdivision, array and solidify modifiers are applied, and others are skipped with a notice. Curves and text need converting to mesh first. Files from Blender 2.93 and 3.6 are tested against Blender's own measurements, and Blender 5 files are lightly tested.

**Browsers:** built and tested in Chrome. Firefox and Safari have not been tested yet, and reports are welcome. GIF uploads need a browser that can decode GIF frames.

## How it works

Each frame, the object is rendered very small, about one pixel block per character, and each block is swapped for a character by brightness. The clock does the reverse: the text stays still and a digit-shaped mask decides which characters are lit.

| Where | What |
| --- | --- |
| `src/video/` | Video tab: exact frame reading, pictures to characters, the trimmer and export with sound |
| `src/engine/` | Glyphs, digit mask, time, quine, motion, effects and the canvas painter |
| `src/three/` | Loading files, reading Blender files, and turning renders into characters |
| `src/codegen/` | The Python, JavaScript and C programs you can download |
| `src/state.ts` | Every setting, its limits, and the share-link format |
| `src/export.ts` | Frame-by-frame video export |
| `src/ui/` | The studio and its controls |
| `embed.html` | The page behind the embed snippet |

## Contributing

Bug reports, files that fail to load, and pull requests are all welcome. Start with [CONTRIBUTING.md](CONTRIBUTING.md). Please report security problems privately, as described in [SECURITY.md](SECURITY.md). Changes are listed in [CHANGELOG.md](CHANGELOG.md).

## Credits

Inspired by the [Quine Clock](https://aem1k.com/qlock/) by Martin Kleppe and [donut.c](https://www.a1k0n.net/2011/07/20/donut-math.html) by Andy Sloane. Built with [three.js](https://threejs.org), [mediabunny](https://github.com/Vanilagy/mediabunny) and [fzstd](https://github.com/101arrowz/fzstd).

## License

[MIT](LICENSE). Use it, change it and sell what you make with it, as long as the copyright notice stays with copies of the code. Videos, images and programs you make with Charlight are yours.

Libraries and fonts included here keep their own licences, listed in [THIRD_PARTY_NOTICES.txt](public/THIRD_PARTY_NOTICES.txt).
