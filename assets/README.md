<div align="center">

<img src="assets/icon.png" alt="Hematite logo" width="120" height="120">

# Hematite

**A fast, Obsidian-style Markdown vault editor for Android, built with React Native and Expo.**

Open any folder of plain `.md` files, write with live preview, link your notes together, and keep everything
in files you own, so you can sync them with git whenever you like.

![Platform](https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white)
![Expo SDK](https://img.shields.io/badge/Expo-SDK%2054-000020?logo=expo&logoColor=white)
![React Native](https://img.shields.io/badge/React%20Native-0.81-61DAFB?logo=react&logoColor=black)
![Editor](https://img.shields.io/badge/editor-CodeMirror%206-D30707)
![License](https://img.shields.io/badge/license-MIT-blue)
![Status](https://img.shields.io/badge/status-early%20development-orange)

</div>

---

## Table of contents

- [About](#about)
- [Features](#features)
- [Screenshots](#screenshots)
- [Getting started](#getting-started)
- [Building an APK](#building-an-apk)
- [Using Hematite](#using-hematite)
- [Syncing with git](#syncing-with-git)
- [Project structure](#project-structure)
- [How it works](#how-it-works)
- [Customising the look](#customising-the-look)
- [Troubleshooting](#troubleshooting)
- [Known limitations](#known-limitations)
- [Roadmap](#roadmap)
- [Contributing](#contributing)
- [License](#license)
- [Acknowledgements](#acknowledgements)

---

## About

Hematite is an alternative Markdown note app for Android in the spirit of [Obsidian](https://obsidian.md).
It works on a **vault**: an ordinary folder of Markdown files that you pick once. Nothing is locked inside the app.
Your notes stay plain text in a folder you control, so any other tool can open them.

It was built around three goals:

1. **Start fast.** The app shows your last note from a small cache on the first frame. It has no splash screen, no plugins to load, and no up-front scan of the vault. The vault is indexed in the background.
2. **Edit the way Obsidian does.** The line you are typing in shows its Markdown marks, and every other line is drawn rendered (live preview), in one continuous text area with normal selection, arrow keys and keyboard behaviour.
3. **Keep your files yours.** Hematite writes only your notes and the images you add. It never adds its own files to your vault, so git and other sync tools work on it directly.

> Hematite is an independent project and is **not affiliated with or endorsed by Obsidian**.
> The name comes from the iron ore whose streak is red-brown, which is also the app's accent colour.

---

## Features

### Vaults and files
- Choose any folder as a vault using Android's folder picker. The permission persists across launches.
- **Multiple vaults**: add, switch between, and remove vaults. Each vault remembers its own file list and last open note.
- **Folder tree** with expand and collapse, new note, new folder, delete folder, and a daily note (`YYYY-MM-DD`).
- **Press and hold** notes to select several, then **move** them to a folder or **delete** them together.
- Rename a note by tapping its title. `[[wikilinks]]` in other notes are updated automatically.
- Move a note to another folder from the note's menu.
- Hidden folders (`.obsidian`, `.git`, and so on) are skipped and never touched.

### Editor
- **Live preview** powered by CodeMirror 6: headings, **bold**, *italic*, ~~strikethrough~~, ==highlight==, `inline code`, code blocks, quotes, lists, tasks, horizontal rules, links, `[[wikilinks]]` and `#tags` are rendered, and the line you are editing shows its raw marks.
- **Auto-pairing** of brackets, quotes and Markdown marks, with the cursor placed between them. Typing `*` then `*` gives `**|**`.
- **Smart lists**: Enter continues bullets, numbers and tasks; Enter on an empty item leaves the list.
- **Task checkboxes** you can tap.
- **Callouts** (`> [!note]`, `warning`, `tip`, and more) drawn as tinted boxes with icons.
- **Formatting toolbar** that sits above the keyboard.
- Unlimited undo and redo.
- A floating **Read / Edit** button that moves with the keyboard.
- Autosave after a short pause, when you leave the note, and when the app goes to the background.

### Linking and organising
- `[[Wikilinks]]` with **autocomplete** and tap-to-open.
- **Backlinks** panel for each note.
- **Tags**: `#tag` autocomplete, a tag list, and tapping a tag opens a search for it.
- **Properties** (YAML frontmatter) shown as a tidy table, with a **form editor** and autocomplete for property names, tags and earlier values.
- **Outline**: a full-screen, searchable heading tree with expand and collapse.

### Search
- **Global search** across file names and note text. Results show the matching lines, and tapping one opens the note **at that line** with the text highlighted.
- `#tag` search.
- **Find and replace** inside a note, with match counter and replace-all.

### Rich content
- **Tables** drawn as real tables that scroll sideways. Tap a table to edit it in a **grid editor** (add or remove rows and columns, column alignment). A `</>` button shows the raw Markdown.
- **Images**: `![[picture.png]]`, `![alt](path)` and web images (`![alt](https://…)`). Tap to **zoom** (pinch and double-tap). Add pictures from your gallery; they are saved into an `attachments/` folder.
- **LaTeX** with KaTeX: inline `$x^2$` and block `$$ … $$`.
- **Flowcharts** you build with **boxes and arrows** (drag, connect, label, undo and redo). They are stored as Mermaid text, so desktop Obsidian can draw them too.
- Inline Markdown (bold, links, math, tags) works inside table cells.

### Navigation and polish
- **Swipe gestures**: swipe right on a note for the notes list, swipe left for the outline, swipe left on the list to return to the note.
- Dark, steel-and-rust theme, a clean sans-serif reading font, and a logo to match.
- **No splash screen**, and a cached first frame for fast starts.

### Settings
- Colours for **Heading 1 to Heading 6** (each separately), bold, italic, highlight, code, links, tags and strikethrough.
- **Table appearance**: max column width, text size, spacing, borders, striped rows, header style and colours, with a live preview.

---

## Screenshots

> Add screenshots to `docs/screenshots/` and link them here.

| Notes list | Live preview | Flowchart editor |
| :---: | :---: | :---: |
| _coming soon_ | _coming soon_ | _coming soon_ |

---

## Getting started

### Prerequisites

- **Node.js 18 or newer** and npm
- An **Android phone or emulator** (Android 8.0 or newer is recommended)
- A **development build** of the app. Hematite uses native modules (`react-native-webview`, `expo-image-picker`, and others), so it is run as a development client rather than in Expo Go.
- For cloud builds: a free [Expo](https://expo.dev) account and `eas-cli`
- For local builds: JDK 17 and the Android SDK

### Install and run

```bash
# 1. Get the code and move into the project folder (the one that contains package.json)
git clone https://github.com/<your-user>/hematite.git
cd hematite

# 2. Install dependencies
npm install
npx expo install --fix        # aligns native package versions with your Expo SDK

# 3. Build the editor page (CodeMirror, KaTeX and the Hematite editor, bundled into one file)
npm run build:editor

# 4. Start the app on a connected device or emulator
npx expo run:android
```

> **Important:** run every `npm` command from the folder that contains `package.json`.
> Running them from a parent folder fails with `ENOENT … package.json`.

### Scripts

| Command | What it does |
| --- | --- |
| `npm start` | Starts the Metro bundler for a development build |
| `npm run android` | Builds and runs a release build on a connected Android device |
| `npm run build:editor` | Bundles `editor-web/` into `src/editorHtml.js`. **Run it again after changing anything in `editor-web/`.** |

The repository ships a small placeholder for `src/editorHtml.js` that shows
"Run npm run build:editor". Replace it by running the build step above.

---

## Building an APK

Hematite includes an `eas.json` with a `preview` profile that produces an installable APK, and a
`production` profile that produces an AAB for the Play Store.

```bash
npm install -g eas-cli
eas login

git init && git add . && git commit -m "init"   # EAS uploads the project using git
eas init                                          # links the project and writes a projectId to app.json
eas build -p android --profile preview            # builds an APK in the cloud
```

When the build finishes, open the link or QR code on your phone, download the APK and allow
"Install unknown apps" for your browser.

Icons and the launch screen are part of the native app, so changing them (or adding a native package)
needs a new build. JavaScript-only changes reload instantly in a development build.

Change the package name `dev.hematite.app` in `app.json` before your first build if you want a different one.
It is hard to change after you publish.

---

## Using Hematite

### Choosing a vault

On first launch, tap **Open vault folder** and pick a normal folder such as `Documents/Vault`. Android does not
allow apps to open the storage root or the `Downloads` folder, so pick a folder inside `Documents`.

Tap the vault name at the top of the notes list to switch vaults, add another, or (with a long press) remove one
from Hematite. Removing a vault never deletes its files.

### Gestures

| Where | Gesture | Result |
| --- | --- | --- |
| Note | Swipe right | Open the notes list |
| Note | Swipe left | Open the outline |
| Notes list | Swipe left | Back to the note you were in |
| Outline | Swipe right | Close the outline |
| Notes list | Press and hold a note | Start selecting notes |
| Notes list | Press and hold a folder | New note, new folder, or delete the folder |
| Note | Tap the title | Rename the note |

Swipes are ignored on wide tables, formulas, flowcharts and the image viewer, and while text is selected, so those
keep their own sideways gestures.

### The toolbar

The toolbar above the keyboard scrolls sideways.

| Button | Action |
| --- | --- |
| ↶ ↷ | Undo and redo |
| **B** *I* `</>` `==` | Bold, italic, inline code, highlight |
| **H** | Cycle heading level (none, `#`, `##`, `###`) |
| • 1. ☐ | Bullet, numbered and task lists |
| `[[ ]]` | Insert a wikilink |
| ⇥ ⇤ | Indent and outdent |
| ▦ | Insert a table (opens the grid editor) |
| `---` | Add or edit the properties block |
| ⎔ | Insert a flowchart (opens the box-and-arrow editor) |
| `$` `$$` | Inline math and block math |
| ❝ | Insert a callout (pick a type) |
| 🖼 | Add an image from your gallery |

When your cursor is in a raw table, extra buttons appear for adding and removing rows and columns.

The **⋯** menu on a note holds **Properties**, **Find**, **Backlinks**, **Outline**, **Rename**, **Move** and **Delete**.

### Markdown cheat sheet

````markdown
# Heading 1            ## Heading 2            ### Heading 3

**bold**   *italic*   ~~strikethrough~~   ==highlight==   `inline code`

- bullet            1. numbered            - [ ] task          - [x] done

> A quote

> [!warning] Callout title
> Callout text. Types: note, abstract, info, todo, tip, success,
> question, warning, failure, danger, bug, example, quote.

[[Another note]]   [[Another note|shown text]]   #tag   [a web link](https://example.com)

![[attachments/photo.jpg]]       ![alt text](https://example.com/picture.png)

| Name  | Type |
| ----- | ---- |
| Alpha | Text |

Inline math $E = mc^2$, and a block:

$$
\int_0^1 x^2 \, dx = \tfrac{1}{3}
$$

---
tags: [project, idea]
status: draft
---
````

A properties block must be the very first thing in the note.

### Flowcharts

Tap **⎔** on the toolbar to open the editor.

- Drag a box to move it, drag empty space to pan, pinch to zoom.
- Tap a box to edit its text and shape. **＋ Box** adds a new box connected to the selected one.
- **→ Connect**, then tap the starting box and the target box, to draw an arrow. Tap an arrow to label it, change its style, reverse it or delete it.
- **Tidy** lays everything out again, and the direction button switches between top-down and left-to-right.
- ↶ and ↷ undo and redo.

A flowchart is saved as a normal Mermaid block. Box positions are kept in `%% pos` comment lines, which Mermaid ignores:

````markdown
```mermaid
flowchart TD
  A["Start"]
  B{"Is it ready?"}
  A --> B
  B -->|yes| C["Ship it"]
%% pos A 0 0
%% pos B 0 120
%% pos C 0 240
```
````

Hand-written simple flowcharts (rectangles, rounded boxes, diamonds, circles, and `-->`, `---`, `-.->`, `==>` arrows with
`|labels|`) also display and can be edited. `subgraph`, `style` and `classDef` lines are kept as text but not drawn.

### Properties

Open **⋯ then Properties** for a form with a type per property (text, list, yes/no), chips for lists such as `tags`,
and suggestions from your vault. Nothing changes in the note until you press **Done**, and the change is one undoable
step. Properties you do not touch keep their exact original lines, including comments. Values with nested or
multi-line content are shown as read-only in the form.

---

## Syncing with git

Hematite works on a plain folder, so you can put that folder under git.

- Pick a vault inside shared storage, for example `Documents/Vault`.
- Run git on it with an app such as [Termux](https://termux.dev) or MGit.
- Hematite writes only your `.md` files and the pictures you add (to `attachments/`). The app's own cache lives in its private storage, so `git status` stays clean.
- Folders that start with a dot, such as `.git`, are never read or changed.

> **Check once:** on some Android versions, writing a shorter text over a longer file through the folder picker can leave old
> bytes at the end. After your first save, shorten a note, save again, and run `git diff` on that file. If you see leftover
> text, please open an issue.

---

## Project structure

```text
hematite/
├── App.js                  # App shell: screens, vaults, swipe handling, settings plumbing
├── app.json                # Expo config: name, icon, adaptive icon, launch screen
├── eas.json                # EAS build profiles (preview APK, production AAB)
├── package.json
├── assets/
│   ├── icon.png            # App icon
│   ├── adaptive-icon.png   # Android adaptive icon foreground
│   ├── adaptive-icon-mono.png  # Android 13 themed icon
│   ├── splash-blank.png    # Transparent image used in place of a splash
│   └── logo.svg            # Logo as a vector
├── editor-web/             # The editor that runs inside the WebView
│   ├── editor.js           # CodeMirror 6 setup, live preview, widgets, commands, autocomplete
│   ├── flowchart.js        # Flowchart parser, layout, drawing and the box-and-arrow editor
│   ├── tableeditor.js      # Grid editor for tables
│   ├── index.html          # Page shell and all editor CSS
│   └── build.mjs           # Bundles everything (and KaTeX) into src/editorHtml.js
└── src/
    ├── Editor.js           # Note screen: top bar, WebView host, toolbar, find bar, panels
    ├── NoteList.js         # Notes list: tree, search, vault switcher, multi-select
    ├── OutlineScreen.js    # Full-screen outline
    ├── PropertiesSheet.js  # Form editor for properties
    ├── properties.js       # Reads and writes YAML properties
    ├── Settings.js         # Colours and table settings
    ├── vault.js            # File access through Android's Storage Access Framework
    ├── notesIndex.js       # In-memory index: search, backlinks, tags, vocabulary
    ├── markdown.js         # Frontmatter and tag parsing
    ├── appearance.js       # Syntax colours and table settings (defaults and runtime)
    ├── storage.js          # The small cache file that makes launches fast
    ├── theme.js            # App colours
    ├── editorHtml.js       # GENERATED by `npm run build:editor`
    ├── Rendered.js         # Helper for the outline (older rendering code also lives here)
    └── blocks.js           # Left over from the earlier native editor; safe to delete
```

---

## How it works

### Architecture

```text
┌──────────────────────────── React Native (Expo) ────────────────────────────┐
│  App.js ── screens, vaults, settings                                        │
│  NoteList / Settings / OutlineScreen / PropertiesSheet  (native UI)         │
│  Editor.js ── top bar, toolbar, find bar ──┐                                │
│                                            │  messages (JSON)               │
│                              ┌─────────────▼──────────────┐                 │
│                              │  WebView: editorHtml.js    │                 │
│                              │  CodeMirror 6 + KaTeX      │                 │
│                              │  flowchart + table editors │                 │
│                              └────────────────────────────┘                 │
│  vault.js ── Android Storage Access Framework ── your folder of .md files   │
└─────────────────────────────────────────────────────────────────────────────┘
```

- **Why a WebView editor?** A native text box can colour text but cannot hide Markdown marks or draw images, tables,
  callouts, math and flowcharts in the middle of the text. CodeMirror 6 can, in one continuous text area. Earlier versions
  used one native text box per line, which made selection, arrow keys and the keyboard awkward.
- **Fast start.** `storage.js` keeps a small snapshot (vault location, file list, last note). The first frame is drawn from it.
  The vault is then listed and indexed in the background, and the open note is quietly re-read from disk.
- **Saving.** Edits are saved after 2.5 seconds without typing, when you leave the note, and when the app goes to the background.
- **Search.** `notesIndex.js` keeps note text in memory after the background read, so search, backlinks, tags and property
  suggestions work without touching the disk.
- **Images.** Vault images are read by the app and sent to the editor as data URLs. Web images load directly.

### The editor bridge

The app and the editor page talk through JSON messages.

| Direction | Message | Purpose |
| --- | --- | --- |
| App → editor | `init`, `setText` | Load a note, or refresh it from disk |
| App → editor | `cmd` | Run a command: bold, heading, table, find, goto, and so on |
| App → editor | `files`, `vocab` | Note names, tags and property names for suggestions |
| App → editor | `image`, `readOnly` | Image data; switch Read and Edit mode |
| Editor → app | `ready`, `change` | Editor loaded; the text changed |
| Editor → app | `openLink`, `openTag`, `openUrl` | A link, tag or web address was tapped |
| Editor → app | `image`, `find`, `context`, `swipe` | Image request, find count, cursor in a table, swipe gesture |
| Editor → app | `editProperties` | The properties table was tapped |

---

## Customising the look

Everything below is in the app's **Settings** screen, with no source editing needed:

- Colours for **Heading 1 to 6**, bold, italic, highlight, code, links, tags and strikethrough.
- Tables: maximum column width (as a percentage of the screen), text size, row and column spacing, borders, striped rows,
  bold header, header background and border colour.

Settings are saved on the device and applied the next time you open a note.

To change the app's base colours, edit `src/theme.js` and the `:root` variables at the top of `editor-web/index.html`
(then run `npm run build:editor`).

---

## Troubleshooting

| Problem | What to try |
| --- | --- |
| The editor shows "Run npm run build:editor" | Run `npm run build:editor` from the project folder, then reload |
| `npm error ENOENT … package.json` | You are in the wrong folder. `cd` into the project folder that contains `package.json` |
| A change to `editor-web/` has no effect | Run `npm run build:editor` again and reload |
| New icon or launch screen does not appear | Those are native. Make a new build with EAS or `npx expo prebuild --clean` |
| Build fails after adding a package | Run `npx expo install --fix`, then build again |
| The vault folder cannot be picked | Pick a folder inside `Documents`, not the storage root or `Downloads` |
| Search or suggestions are empty for a moment | The vault is still being read in the background after opening |
| The cursor jumps while typing | Please open an issue with your Android version and keyboard |

---

## Known limitations

- **Android only.** The vault uses Android's Storage Access Framework, and the app has not been tested on iOS.
- **No sync, graph view, plugins, themes or canvas.** Syncing is left to git and other file tools.
- **Hardware keyboard arrows.** Android does not pass physical arrow keys through to the WebView in the way a desktop browser does.
  Touch navigation and normal on-screen keyboards work.
- **Large vaults.** Android's folder access is slow for very big vaults. The first listing runs in the background, and results fill in as it goes.
- **Images** are drawn only when they sit alone on their own line.
- **Flowcharts** support a subset of Mermaid (see above). The in-app drawing is Hematite's own, so it will not match Mermaid's styling exactly.
- **Early development.** Expect rough edges. Please report what you find.

---

## Roadmap

- [ ] Sliding notes sidebar to match the outline
- [ ] Embed one note inside another with `![[note]]`
- [ ] Quick switcher
- [ ] Autocomplete for LaTeX commands (`\alpha`, `\frac`, and so on)
- [ ] Templates and unlinked mentions
- [ ] Font choice in Settings
- [ ] iOS support

---

## Contributing

Contributions, bug reports and ideas are welcome.

1. Fork the repository and create a branch: `git checkout -b feature/my-change`
2. Make your change. If you edit anything in `editor-web/`, run `npm run build:editor` to test it.
3. Keep to the existing style: plain JavaScript (no TypeScript), single quotes, semicolons, small functions with a short comment when the reason is not obvious.
4. Open a pull request that describes what changed and how you tested it.

When you report a bug, please include your Android version, the phone model, the keyboard you use, and, for crashes, the `adb logcat` output.

---

## License

Released under the **MIT License**. Add a `LICENSE` file with the MIT text and your name before publishing.

---

## Acknowledgements

- [Obsidian](https://obsidian.md) for the idea of a vault of plain Markdown files and for the writing experience this project aims for.
- [CodeMirror 6](https://codemirror.net) for the editor engine.
- [KaTeX](https://katex.org) for fast LaTeX rendering.
- [Expo](https://expo.dev) and [React Native](https://reactnative.dev) for the app framework.
- [Mermaid](https://mermaid.js.org) for the flowchart text format.
