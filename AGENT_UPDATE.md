# Updating a Voyage save with an AI agent

These instructions are for an AI agent, such as Claude Code or Codex, that updates a player's save for one of Dsar's worlds: **MHA: Your Story**, **Marvel-DC Combined**, **Astravael: Nexara**, **Turns Out I Was Reborn into a Fantasy World** or **Frieren: Beyond Journey's End - Your Story**. The player can hand this file to the agent as it is.

The agent runs the same updater as the web page, from the command line, on a save file on the player's computer. The player's story, character, party, inventory and custom content are kept. Only the world's published content that the game never changed is brought up to date. [walkthrough.html](walkthrough.html) explains this for people.

> **No guarantee.** This is a community tool and it may not always work. Voyage can change its save format or rules at any time, and every save is different. The player must make a backup copy first; if anything goes wrong, they keep playing the backup. Tell the player this before you start.

## Rules

1. **The player makes the backup and downloads the save.** Those happen in their Voyage account. Never sign in for them, and never type a password.
2. **Never press Save changes without the player's yes.** Show them the summary first.
3. **Only this one save.** Never publish, edit, or open a world in Voyage Studio, and never touch other adventures.
4. **Keep the save private.** It holds the player's whole story. Don't upload it, paste it into a chat or web service, or copy it anywhere except the output folder.
5. **Don't read the whole save into your context.** It is 15 to 30 MB. Use the tool's summary and report files.
6. **If Voyage refuses the save, stop.** Close the editor without saving and report Voyage's exact message to the player. Never delete or trim content to make Voyage accept it.

## What you need

- A copy of this repository, and Node.js 22 or newer. Nothing else to install.
- Internet access to `raw.githubusercontent.com`. The tool downloads the public release files and checks each one against the hash in `catalog.json`.
- From the player:
  - the world: `mha`, `marvel-dc`, `nexara`, `isekai` or `frieren`;
  - the path to their save file;
  - confirmation that they made a backup.

## Steps

### 1. Ask the player to back up and download the save

Ask them to do this, then wait for them to say it's done:

> In Voyage, open **Settings → Game → Save a Copy**. Then open **Settings → Creator Tools → State Editor**, press the download button at the top (**Download whole game state JSON**), and tell me where the file was saved.

### 2. Detect the starting release

```sh
node tools/update_save.mjs detect --world mha --save "/path/to/save.json"
```

It prints the save format, the best-matching starting release with its match rate, the top five matches, a confidence line, and the latest release.

- **Confidence is strong:** tell the player the detected release and continue unless they object.
- **Confidence is LOW:** show them the top matches and ask which release their game started on. Releases are named by date: 12.08 is December 8. The date they started playing usually settles it.

Getting this right matters. The updater finds the player's own changes by comparing the save with the starting release.

If the tool says the save format is unknown, stop. The updater doesn't support that Voyage format yet, and nothing has been written.

### 3. Build the update

```sh
node tools/update_save.mjs update --world mha --save "/path/to/save.json" --base 11.16 --target latest --out "/path/to/empty/folder"
```

The output folder must be new or empty. The tool never changes the input save. It writes:

- `SUMMARY.md`: the State Editor files to paste in order (each with its place in the editor's tree), changes per section, conflicts, what needs a new game, and warnings;
- `sections/NN_<name>.json`: one file per changed State Editor file, numbered in paste order (a changed party is split into its files: Party State, Story › Quests, Story › Narrative Events, Mechanics › Advanced › Triggers / Trigger Writable / Quest Triggers);
- `updated_save.json`: the whole updated save, kept for reference (don't paste it whole);
- `report.json`: the full machine-readable report.

If it prints **BLOCKED**, nothing usable was written. Report the reason to the player and stop.

### 4. Show the player the summary

Give them a short version of `SUMMARY.md`:

- how many sections change;
- the main additions;
- every **conflict**: the save's version was kept, and the release's change was skipped;
- everything that **needs a new game**, such as new art or new story starts.

Ask whether to go ahead.

### 5. Apply the files

Use one of these two ways.

**A. The player pastes (works for everyone).** Give them this list from `SUMMARY.md`. Since Voyage 2.67.3 (December 15, 2026) the State Editor is a Studio-style file tree (Room Setup, Story, Map, Characters, Items, Mechanics, AI, Audio, Party State). For each row, in order:

1. Open the row's file and copy all of its text.
2. In the State Editor, open the file named in the row (for example **Mechanics › Advanced › Trigger Writable**) in the left-hand tree, or type its last name into **Search files**.
3. Switch it to JSON with the **{ }** button, click into the editor, select all, and paste.

Voyage keeps each pasted file as a draft. After the last one, they press **Review changes → Save changes** once.

**B. You paste (if you can control the player's browser).** Work only in the player's own, already signed-in Voyage tab, with that adventure and the State Editor open.

For each file in `sections/`, in order:

1. Put the file's text on the system clipboard:
   - Windows PowerShell: `Get-Content -Raw -Encoding utf8 <file> | Set-Clipboard`
   - macOS: `pbcopy < <file>`
   - Linux: `xclip -selection clipboard < <file>`
2. In the State Editor, open the file the row names in the left-hand tree. If the tree is hidden, widen the window. Switch it to JSON with **{ }** (button label "View JSON").
3. Click into the editor, press Ctrl+A (⌘+A on a Mac), then Ctrl+V (⌘+V).
4. Check that the footer now says **Unsaved changes**.

If a paste doesn't register, you can set the text from page JavaScript instead. The State Editor uses Monaco:

```js
const ed = monaco.editor.getEditors()[0], m = ed.getModel();
ed.executeEdits('save-updater', [{ range: m.getFullModelRange(), text: SECTION_TEXT }]);
```

Never paste the whole save into **All sections** unless a row says the file has no place of its own. That much text can freeze Voyage's editor. Never add or remove entries by hand: the editor locks IDs and answers "IDs cannot be edited".

When every file is in, tell the player and ask before pressing **Review changes → Save changes**.

### 6. Check the result

If Voyage accepts, the editor closes. Ask the player to reload and play one turn. The story, character and party should be where they left off.

If Voyage shows an error, don't save. Report the message word for word. The player's backup copy is untouched.

### 7. Clean up

The output folder holds a full copy of the player's story. Ask whether to keep it or delete it.

## What the updater protects

The updater only works on records that exist in a published release of the world. Everything else in the save is passed through unchanged.

- **The player's character:** stats, level, traits, inventory, and abilities, including custom ones.
- **The story:** chat history, party state, and game state, including the clock and which triggers have already run.
- **Custom content:** story-generated or player-added NPCs, places and other records.
- **Played changes:**
  - a field the game changed keeps the save's value;
  - if the release changed the same field, it is reported as a conflict and the save's value is kept;
  - entries the save deleted stay deleted;
  - names changed in play stay;
  - area ownership stays.
- **Images:** existing image links are kept. New image links are left out, because Voyage refuses images uploaded from another account. New art arrives only in a new game.
