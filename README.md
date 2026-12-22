# .gcode.3mf Inspector

[日本語版 README はこちら](README.ja.md)

A read-only viewer for the print settings stored inside **`.gcode.3mf`** files sliced/exported from Bambu Studio (not the regular project `.3mf` you save). It is meant for analyzing the sliced files you already have, such as the ones kept in a [Bambuddy](https://github.com/maziggy/bambuddy) print archive: check what settings an old print used, or find out what changed between a print that worked and one that didn't.

A `.gcode.3mf` does not contain the 3D model itself (only the sliced G-code, thumbnails and a few info files), but it does carry all of your Bambu Studio slicer settings as metadata. This tool reads that metadata.

It is a **single HTML file**. It runs entirely in your browser and never sends your files anywhere.

**[▶ Try it in your browser (demo)](https://do-gugan.github.io/gcode3mf-inspector/html/gcode3mf-inspector.html)**

The files you open are processed entirely inside your browser and are never uploaded to a server. If you would rather not rely on the hosted page, you can [download the HTML file and run it on your own computer](#usage).

> Version 0.2.1. This is an unofficial tool and is not affiliated with Bambu Lab or Bambuddy.
> It was built by vibe coding with [Claude Code](https://claude.com/claude-code).

![Compare view: three versions of a print side by side](docs/screenshot-compare.png)

## Features

- **Single file view**: thumbnail, a summary (printer, nozzle, process, filaments, estimated time, weight, layers, variable layer height, printed objects with dimensions) and every setting in the file (about 600 keys)
- **Compare view**: put 2–5 files side by side, or compare plates inside one file
  - Differences from the base column are highlighted, including individual elements of array values (per filament slot or extruder)
  - Filters: different values / changed from system preset and different / changed from system preset / all, plus search by key or value
  - Plates are mapped by number or by name, and can be switched by hand. Plates with the same name can switch together
  - Summary and results (time, weight, layers, object sizes) are compared too. An estimated scale ratio is shown for objects with the same name
  - A warning is shown when the settings are identical but the results differ (a sign of changes that `.gcode.3mf` does not record)
- **Normalization**: the effective values in the G-code (`CONFIG_BLOCK`) and the project settings (JSON) use different notations. Both are normalized before comparing, and you can list the real differences between them
- **Raw key names** are shown on hover
- Handles multi-plate files, unsliced plates and plain `.gcode` files
- UI in English and Japanese, chosen from your browser language (switchable)

![Single view: summary and the settings changed from the system preset](docs/screenshot-single.png)

## Usage

1. Download `html/gcode3mf-inspector.html` from this repository (or from the [Releases page](https://github.com/do-gugan/gcode3mf-inspector/releases)) and **save it on your computer**.
2. Open the saved file in your browser (double-click it). Chrome, Edge, Safari and Firefox on Windows and macOS are supported.
3. Drag and drop one or more `.gcode.3mf` files onto the window, or click **Open files…**.
4. Use **Single** or **Compare** at the top to switch views.

### Your files never leave your computer

- All processing happens locally in your browser. There is no server and nothing to install.
- The page ships with a Content-Security-Policy that blocks every network connection (`connect-src 'none'`), and it loads no external scripts, fonts or images.
- When you use a copy saved on your own computer, you can even run it offline. If you prefer not to trust a hosted copy, use a saved one.

## Performance

The G-code is read from the start in small pieces, and only the parts the viewer needs (header, settings and layer heights) are kept; the toolpath is discarded as it streams by. Large files therefore use little memory: in a test, opening three files with 135 MB of G-code each (36 MB `.gcode.3mf`) at once used about 300 MB of browser memory (about 650 MB in v0.1).

Real print files have mostly been tested with relatively light projects of around one hour of print time. If it feels slow, try comparing fewer files at a time.

## What `.gcode.3mf` files do not record

Bambu Studio does not store the following in a sliced `.gcode.3mf`, so no viewer can show them directly:

- Disabled (unprinted) objects
- Per-object settings, modifiers, negative parts, support blockers/enforcers
- Scale values (the viewer estimates sizes from the placement bounding boxes and object heights)

Changes in these only appear in the results, such as weight, time and filament length.

## Building from source

The distributed HTML is generated from the files in `src/`:

```
npm install     # installs fflate (the only dependency, bundled into the HTML)
npm run build   # writes html/gcode3mf-inspector.html
```

| File | Purpose |
|---|---|
| `src/template.html` | Page layout and CSS |
| `src/core.js` | Parsing and normalization of `.gcode.3mf` / G-code (no DOM) |
| `src/app.js` | User interface |
| `src/i18n.js` | Locale registry |
| `src/locales/*.js` | UI text, one file per language |
| `src/keytypes.js` | Which keys are arrays or single values (used to read G-code values) |
| `src/build.js` | Inlines everything into one HTML file |

## Translating

UI text lives in `src/locales/`. To add a language:

1. Copy `src/locales/en.js` to `src/locales/<code>.js` (for example `de.js`).
2. Change the first line to `registerLocale('<code>', { name: '<language name>', ...`.
3. Translate the values. Keep the `{placeholders}` as they are. In `about.*` texts, `` `code` `` and `**bold**` are supported.
4. Run `npm run build`. The new language appears in the language menu automatically.

Missing keys fall back to English, so a partial translation also works.

## Contributing

Pull requests and forks are welcome, for translations and anything else. This is not an actively maintained product, so feel free to fork it and adapt it to your own needs.

## Roadmap (whenever I feel like it)

- Human-readable setting names and grouping (labels taken from Bambu Studio)
- Copying the differences as Markdown (for commit messages or Bambuddy notes)
- G-code toolpath preview

## License

[GNU Affero General Public License v3.0 or later](LICENSE) © 2026 do-gugan

Bundles [fflate](https://github.com/101arrowz/fflate) (MIT License).
Bambu Studio and Bambu Lab are trademarks of their respective owners.
