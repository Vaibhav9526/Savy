<p align="center"><img src="docs/img/banner.png" alt="Savy. Close the tab. Keep everything in it."></p>

Savy is a browser extension that saves the whole page, not just its address. It sorts what you save, finds it when you only half remember it, and lets Claude, Codex or any MCP client read it with you. Everything stays on your computer.

![Savy in use: the library, a rough search, a collection and a saved video with its transcript](docs/img/demo.gif)

## Get Savy

You need Node 22.16 or newer, macOS or Linux, and Chrome, Edge, Brave, Arc, Vivaldi or Chromium.

```sh
npx savy-mcp
```

It sets up Savy and connects the AI apps it finds: Claude Code, Claude Desktop, Codex, Cursor, Windsurf, VS Code and Gemini CLI. It keeps a backup of any settings file it changes. To pick apps yourself, name them, such as `npx savy-mcp --claude --cursor`. For any other MCP app, paste in the settings it prints.

Then load the extension:

1. Open `chrome://extensions` and turn on **Developer mode**.
2. Choose **Load unpacked** and pick the folder the command printed. On a Mac, press `Cmd+Shift+G` in the file picker to paste it.
3. Restart your AI app once so it finds Savy.

No API key, no account, nothing to host.

## Meet Savy

Says little, means it.

![Eight Savy faces and what triggers each one](docs/img/faces.png)

Savy sits in the corner of your library and tells you what is going on. Poke it if you like.

## What it does

| | |
|---|---|
| **Saves everything** | Text, images, video links, PDFs, prices and ingredients. Images are kept offline. |
| **Reads videos** | YouTube transcripts are saved with the video, and each time jumps to that second. |
| **Sorts for you** | Category, tags and a summary. Correct a category once and Savy remembers that site. |
| **Finds the vague ones** | "how to fall asleep" finds your page on sleep hygiene. "spagheti" finds spaghetti. |
| **Watches pages** | A daily check that tells you when a price, the stock or the wording changes. |
| **Groups things** | Collections for a trip, a purchase or some research. |
| **Clears windows** | Save every open tab, close them, and reopen them all later. |
| **Keeps a tab history** | A note of your open tabs every five minutes, for the day Chrome crashes. |
| **Revives bookmarks** | Imports the ones you have and reads each page, so you can search inside. |
| **Sums up your week** | What you saved, what is worth reading, and what you forgot. |

![The Savy library](docs/img/app.png)

## Ask your chat

> Find that article about sleeping better.

> Save these three links to Savy under "New desk".

> Compare everything in my New desk collection.

> What did the neural network video say about layers?

> Organize my Savy library.

<details>
<summary>All 13 MCP tools</summary>

| Reads | Writes |
|---|---|
| `savy_search`, `savy_read`, `savy_read_collection`, `savy_collections`, `savy_media`, `savy_view_image`, `savy_overview`, `savy_recap`, `savy_to_organize`, `savy_open_tabs` | `savy_save`, `savy_update`, `savy_edit_collection` |

None of them can delete a saved tab. `savy_save` accepts public web links only, and Chrome must be running to read them.
</details>

## Shortcuts

| | |
|---|---|
| Save this tab | `Alt+S`, the toolbar button, or right-click |
| Save and close | `Alt+Shift+S` |
| Open the library | `Alt+L` |
| Search from the address bar | `savy`, then Tab, then your words |
| Highlight | Select text, right-click, **Save tab and highlight** |

<details>
<summary>Search operators</summary>

`site:github.com` `category:design` `collection:"Japan trip"` `tag:css` `has:video` `has:file` `has:note` `has:highlight` `is:starred` `is:unread` `is:changed` `is:watched` `is:archived` `"exact phrase"`
</details>

## How it works

```text
page you save  ->  extension  ->  helper  ->  ~/.savy
                                                 |
your chat     <->  MCP server  <-----------------+
```

- `extension/` reads the page and shows the library.
- `server/` holds the helper, the database, search and the MCP server. It has no npm dependencies.
- Chrome starts the helper when needed, so no port is open.
- Search by meaning uses a 7.5 MB word-vector model that ships with Savy. It works best in English.
- `docs/` is the website.

Nothing is uploaded when you save or search. When you ask your chat about a page, the parts it reads go to your AI provider.

## What it cannot do

- Download video files. It keeps the link, title, thumbnail and any transcript it can read.
- Read text a page has not loaded yet, or get past a site's bot check.
- Run on Windows, for now.

## Working on it

```sh
git clone https://github.com/Vaibhav9526/Savy.git && cd Savy
npm test                      # run the tests
node install.js               # run again after changing server/
npm run firefox               # pack the Firefox version into dist/
npx savy-mcp --uninstall      # disconnect everything, keep your saves
```

## Credits

[Geist](https://github.com/vercel/geist-font) is under the SIL Open Font License. The meaning model is a compact version of [potion-base-8M](https://huggingface.co/minishlab/potion-base-8M) by Minish Lab, under the MIT License.
