# Folder file format

Tandemo can export a folder to a file and import that file again. You can also write an import file yourself, in a text editor or from a script. This page describes that file.

There are two kinds of file:

- **`.json` (version 1):** the questions and answers. A folder without audio exports as this.
- **`.tandemo.zip` (version 2):** the same JSON, as `folder.json`, plus the cards' audio clips in a `media/` folder. A folder where any card has audio exports as this.

How to use them:

- **Export:** open a folder on the Decks page and click **Export** next to the folder name. The browser downloads `<folder name>.json`, or `<folder name>.tandemo.zip` if the folder has audio.
- **Import as a new folder:** on the Decks page, click **Import folder…** under the folder list and choose a `.json` or `.tandemo.zip` file. The cards go into a **new** folder.
- **Import into an existing folder:** open the folder and click **Import cards** next to its name. The file's cards are added after the cards already in the folder. The file's `name` is ignored.

## Example

```json
{
  "format": "nandemo-folder",
  "version": 1,
  "name": "Japanese N5 verbs",
  "exportedAt": "2026-11-17T22:30:00.000Z",
  "cards": [
    { "question": "食べる", "answer": "to eat" },
    { "question": "飲む", "answer": "to drink" },
    { "question": "What does 行く mean?", "answer": "to go" }
  ]
}
```

The smallest file that imports:

```json
{ "cards": [{ "question": "2 + 2", "answer": "4" }] }
```

## Example with audio (version 2)

`Kanji N4.tandemo.zip` holds:

```
folder.json
media/
  3f9c1e…a07b.mp3
  b41d07…9e2c.mp3
```

and its `folder.json` is:

```json
{
  "format": "nandemo-folder",
  "version": 2,
  "name": "Kanji N4",
  "exportedAt": "2026-12-04T10:00:00.000Z",
  "cards": [
    {
      "question": "消\n消しゴム\n消防車",
      "answer": "ショウ / け(す)\nけしゴム — eraser\nしょうぼうしゃ — fire engine",
      "audio": [
        { "text": "消しゴム", "file": "3f9c1e…a07b.mp3" },
        { "text": "消防車", "file": "b41d07…9e2c.mp3" }
      ]
    },
    { "question": "木", "answer": "モク / き" }
  ]
}
```

(The file names are shortened here. Export names each clip by its 64-character hash.)

## Fields

The file (or `folder.json` in a zip) is one JSON object, saved as UTF-8.

| Field        | Required | Type   | What it is |
|--------------|----------|--------|------------|
| `cards`      | Yes      | list   | The cards, in order. Each card is an object with `question` and `answer`, and optionally `audio`. |
| `name`       | No       | text   | The name of the new folder. If it is missing or empty, the file name without `.json`, `.zip` or `.tandemo.zip` (or `.nandemo.zip`) is used. |
| `format`     | No       | text   | If it is present, it must be `"nandemo-folder"`. |
| `version`    | No       | number | If it is present, it must be `1` or `2`. Export writes `2` only for a zip with audio. |
| `exportedAt` | No       | text   | When the file was exported (an ISO 8601 date). Import ignores it. |

Each card in `cards`:

| Field      | Required | Type | Rules |
|------------|----------|------|-------|
| `question` | Yes      | text | Not empty, and 500 characters or fewer. |
| `answer`   | Yes      | text | Not empty, and 500 characters or fewer. |
| `audio`    | No       | list | Only in a `.tandemo.zip`. The card's clips, at most 20. See below. |

Each clip in `audio`:

| Field  | Required | Type | Rules |
|--------|----------|------|-------|
| `text` | Yes      | text | A line of the card's question, exactly as it is there (spaces at the start and end don't count). The 🔊 button appears after that line. |
| `file` | Yes      | text | The clip's file name inside the zip's `media/` folder, such as `3f9c1e…a07b.mp3`. It must end in `.mp3`, `.ogg`, `.m4a` or `.wav`, and can't contain `/`, `\` or start with `.`. The file must be in the zip. |

Import removes spaces and line breaks from the start and end of every question, answer and clip text, and ignores all other fields. Two cards can use the same `file`; it is uploaded once.

## The zip

- `folder.json` is at the top of the zip, next to the `media/` folder. If you zip a folder yourself and the zip adds one folder around everything, that works too.
- `media/` holds the clips, with no folders inside it. Files that no card names are ignored.
- The file name inside `media/` only has to match `file` in `folder.json`. The clip's text is in `folder.json`, so the name doesn't need to say what the clip is.

## Limits

- **Cards:** an import can have at most **500 cards**, and at least 1.
- **Cards in an existing folder:** importing into a folder can take it up to **500 cards** in total. If the folder's cards plus the file's cards would be more than 500, the import is rejected before anything is sent, and nothing is added. The dialog says how many cards the folder has room for. For example, a folder with 480 cards can take a file with up to 20 cards.
- **Characters:** each question and each answer can have at most **500 characters**. This limit is the same as in the Add card dialog.
- **File size:** a `.json` file (or `folder.json` in a zip) can be at most **5 MB**. A `.tandemo.zip` can be at most **50 MB**.
- **Audio:** each clip can be at most **2 MB**, and a card can have at most **20 clips**. Clips must be MP3, OGG, M4A or WAV; the server checks the file's contents, not just its name.

## What import does

1. The browser reads the whole file and checks every card before it sends anything. In a zip, it also checks that every clip named in `folder.json` is in `media/` and is small enough. If the file has problems, nothing is imported. The dialog shows the first five problems with their card numbers (for example, `Card 12: "answer" is missing or empty.` or `Card 3: audio file media/x.mp3 isn't in the zip.`).
2. For a new folder, you can change the folder name before you import. If you already have a folder with that name, the dialog suggests `Name (2)`, `Name (3)` and so on. For an existing folder, the app checks the 500-card total here.
3. For a zip, the app uploads the clips the cards use, 4 at a time, before it makes the folder. A progress bar shows how many are up. If an upload fails, the app tries it again two more times (not for a file the server refuses, such as one that isn't audio). If it still fails, the import stops and nothing is imported.
4. The app makes the new folder (or uses the open one), then sends the cards **25 at a time**. It does not send all of them in one request. A progress bar shows how many cards are in. If a request fails, the app tries it again two more times.
5. If a request still fails, the import stops. The folder keeps the cards that were added, and the dialog tells you how many. To try again into a new folder, delete that folder and import the file again. Clips already uploaded aren't uploaded twice: the server keeps one copy of each file.

Importing clips never calls Google Text-to-Speech, so it doesn't count toward the daily limit for new clips.

## What is not in the file

The file holds the questions, answers and audio clips. Study progress (ease, interval, due date, reviews) is not exported, and every imported card starts as a new card. The file also does not include the folder's daily-review setting.

## For developers

- The format code is `frontend/src/lib/folderFile.ts` (the JSON, tested in `folderFile.test.ts`) and `frontend/src/lib/folderZip.ts` (the zip). The import dialog is `ImportFolderDialog` in `frontend/src/app/home/page.tsx`.
- Clips are uploaded with `POST /api/media` (multipart: `file`, and optionally `text`). It returns `{ "_id": "<media id>", … }`. The same bytes uploaded twice give the same id.
- Import sends `POST /api/flashcards/batch` with `{ "folderId": "<id>", "cards": [{ "question": "…", "answer": "…", "audio": [{ "text": "…", "media": "<media id>" }] }] }`. `audio` is optional. One request can have at most 25 cards. The server refuses a request that would put more than 500 cards in the folder, and a clip that isn't one you uploaded or made. It checks every card again, so a script that calls the route directly gets the same limits.
- If you change a limit, change it in `folderFile.ts`, in `backend/routes/flashcards.js` (cards, clips per card) or `backend/routes/media.js` (clip size), and on this page.
