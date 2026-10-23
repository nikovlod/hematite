# Hematite

A fast markdown vault editor for Android, built with Expo. Opens any Obsidian-style folder of `.md` files.

## Run
    npm install
    npx expo install --fix      # aligns package versions to your Expo SDK
    npx expo run:android --variant release

Use a **release** build to judge launch speed. Dev builds load JS from Metro and are always slow to start.

## Why it launches fast
- The first frame needs one small JSON file (last note text + cached file list). No vault scan, no plugins.
- The splash hides on the first layout, then the vault re-indexes in the background and the open note re-reads from disk.
- No custom fonts, no remote assets, Hermes + New Architecture.

## Works now (v0.5)
Live preview editing (only the block you are typing in shows markdown marks; everything else is rendered), auto-closing brackets and markdown marks, list continuation, editable table grid, folder tree (long-press a folder for new note/folder), search by name/text/#tag, tag pane, `[[` autocomplete, properties (YAML frontmatter) card, image embeds (`![[pic.png]]`), daily note, autosave, formatting toolbar, backlinks, outline, undo/redo, rename (rewrites links), move to folder, delete note/folder, callouts, tables, code blocks, add images from the gallery.

The vault is a plain folder you choose (e.g. Documents/Vault). Hematite writes nothing into it except your notes, so git works on it directly (Termux, MGit, etc.).
## Next
Templates, unlinked mentions, canvas, graph, themes, plugins, sync (all skipped on purpose).
