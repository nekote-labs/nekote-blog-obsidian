# Nekote Blog

Publish notes and their referenced assets from your vault to a [Nekote Blog](https://nekote.blog)
site. Maintained by the Nekote Blog team.

Pick one folder in your vault as the content root, write as usual, and run a single command to
publish. Obsidian-flavored syntax is converted to standard Markdown on the way out. Nothing is ever
written back into your vault by the publish step.

## Requirements

- Obsidian 1.13.0 or later.
- A Nekote Blog account and a blog. See [Disclosures](#disclosures) below.
- Desktop (macOS, Windows, Linux) and mobile (iOS, Android). The plugin uses no Node.js or Electron
  API.

## Usage

1. Open the plugin settings and connect to your blog. Your default browser opens an approval page on
   the Nekote Blog dashboard; approve the device there.
2. In settings, choose one folder as the **content root**.
3. Run **Nekote Blog: Publish** from the command palette, or use the ribbon icon.

To update a single note without touching the rest of your blog, run **Nekote Blog: Publish this
note** from the command palette, the Nekote Blog button in the note header, or the file menu. It
sends only that note and the assets it references; every other post stays exactly as it is. This
needs one full **Publish** first, and moves, renames and deletions are not applied by it — run
**Publish** to bring those across.

Inside the content root, `posts/` holds blog posts and `pages/` holds standalone pages. Subfolders are for
your own organization and do not affect public URLs. Use the `draft` property in frontmatter to
switch between published and draft.

Before uploading, the plugin shows the destination blog and the notes to publish. A full publish
also shows how many posts will be added, updated, deleted or left unchanged. You can expand the
list of posts to be deleted.

If the plugin detects changes from another device, the same screen warns you before you overwrite
them. To keep those changes, cancel and sync your vault first. If another publish finishes while
yours is in progress, the plugin asks again before retrying.

Large file reads and uploads have a separate confirmation showing file counts and sizes. The
plugin also asks for extra confirmation for large changes or when the content root changes.

The text the plugin shows follows your Obsidian display language. English and Japanese are
available; any other language falls back to English.

## Disclosures

### An account is required

The plugin does nothing until it is connected to a blog, which requires a Nekote Blog account. See
[nekote.blog/pricing](https://nekote.blog/pricing) for current plans.

### Network use

The plugin talks to one remote service: the Nekote Blog sync API at `api.nekote.blog`. There is no
setting for an arbitrary URL, so your device token cannot be pointed somewhere else.

All network activity is started by you. There is no request on startup, no background timer, and no
automatic sync on save. Requests happen only when you connect to a blog, refresh the connection
status, or run **Nekote Blog: Publish**. Once a publish is running, the plugin polls the API until
that publish finishes.

Connecting opens `dash.nekote.blog` in your browser so you can approve the device.

### What is sent

- When you connect, the plugin sends the device name shown in the plugin settings so you can
  identify the device on your dashboard.
- Each API request includes the plugin's display language so the server can return messages in
  that language. The plugin sends `ja` if Obsidian is set to Japanese and `en` otherwise.
- Markdown under `posts/` and `pages/` inside your content root, with Obsidian-flavored syntax
  (wikilinks, embeds, callouts, colored highlights) converted to standard Markdown. Frontmatter is
  sent as written.
- Assets actually referenced by that Markdown, or by its `thumbnail` property.
  Files referenced only inside code or HTML comments (`<!-- -->`) are not sent. HTML comments
  themselves are sent as written, but the blog does not show them.
- For each of those files: its path relative to the content root (assets: relative to the vault
  root), a SHA-256 hash, its size, and which assets and published notes it links to.
- A random vault identifier generated on first publish, the content root path, and the revision of
  your last publish, so the server can compute the difference.
- With **Publish this note**, only that one note and the assets it references are sent.

### What is not sent

- Anything outside `posts/` and `pages/` in your content root. The rest of the vault is never read
  for publishing.
- Your vault name, and absolute paths on your machine.
- The body of notes that are not publish targets. A wikilink to one keeps its display text only.
- Obsidian comments (`%% … %%`), including everything inside them. They are removed before sending.
- `.obsidian/` and other hidden configuration.

### Telemetry

The plugin contains no analytics, tracking, or crash-reporting code.

Nekote Blog logs sync activity to help diagnose publishing problems. These logs include details
such as timestamps, device and blog IDs, an ID for each publish operation, file counts, and byte
totals. They also record whether you publish one note or the whole blog, whether this is the first
connection, and the outcome. If a request fails, the logs may include the API request path and
error details.

For each note it processes, Nekote Blog logs the path relative to your content root (for example,
`posts/hello.md`), even when publishing succeeds.

These logs do not include note contents, authentication tokens, or absolute file paths on your
device. The server stores only a hash of your device token. Cloudflare also records request and
response metadata. See the [privacy policy](https://nekote.blog/privacy) for details.

### What is stored on your device

- The device token, and short-lived values used during approval, go into Obsidian's
  `App.secretStorage`. They stay on this device and in this vault, and are not synced.
- Non-secret settings go into the plugin's `data.json`: the connected blog and device names, the
  random vault identifier, the content root, and the revision of your last publish. Tokens are never
  written there.

### Removing your data

- **Disconnect this device** in the plugin settings revokes this device's token.
- Deleting a note from your content root and publishing again removes it from your blog.
- Deleting a blog or a Nekote Blog account happens on the Nekote Blog side. See the
  [privacy policy](https://nekote.blog/privacy) for how that data is handled.

### Writes to your vault

Publishing never modifies your vault. The plugin writes to it only when you ask it to:

- Inserting a frontmatter template into a new or moved note in a publish target folder (this can be
  turned off in settings, and is also available as a command).
- Writing a path into `thumbnail` when you pick an image.
- Copying an image into your import folder when you choose to import one from your device.

## Development

```sh
pnpm install
pnpm run dev            # esbuild watch, emits main.js
pnpm run lint           # eslint + prettier
pnpm run typecheck
pnpm run test
pnpm run build          # production build, no sourcemap
pnpm run check:bundle   # asserts the bundle has no Node.js or Electron dependency
```

To run it in a vault, place `main.js`, `manifest.json`, and `styles.css` in
`.obsidian/plugins/nekote-blog/`.

To avoid copying them by hand, put the destination in a `.env` file at the repository root
(gitignored). `pnpm run build` copies the three files there after building. With nothing set it
copies nothing, so CI and releases are unaffected.

```sh
OBSIDIAN_PLUGIN_DIR=/path/to/vault/.obsidian/plugins/nekote-blog
```

Reload Obsidian afterwards, either with **Reload app without saving** from the command palette or by
toggling the plugin off and on in Community plugins. To try it on a phone or tablet, let your vault
sync deliver that folder.

Assumptions that can only be confirmed on real devices are tracked in
[`docs/on-device-checks.md`](./docs/on-device-checks.md).

### Releasing

Bump the version in `manifest.json` and `versions.json` (`pnpm version <newversion>` updates both),
then push a tag in `x.y.z` form. GitHub Actions builds and creates a release with `main.js`,
`manifest.json`, and `styles.css` attached.

### API contract

The API contract with the server lives in the private `nekote-labs/nekote-blog` repository. This
repository keeps a copy of the schema and fixtures for the matching major version under
[`protocol/v1/`](./protocol/v1/), and depends on no private repository or npm package at runtime.
`tests/protocol-contract.test.ts` compares content hashes so the copy cannot drift unnoticed.

## License

MIT
