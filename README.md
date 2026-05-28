# Easy Download

Easy Download is a Chrome extension to download many PDF links, then zip or merge them locally. This repo is ready to use: no build steps, no extra installs.

## Download and Extract (Windows)
1. Open the project GitHub page.
2. Click **Code** > **Download ZIP**.
3. Wait for the ZIP to finish downloading (usually in Downloads).
4. Right-click the .zip file > **Extract All...**.
5. Choose a short path for extraction, for example `E:\source code\`.
6. Click **Extract** and wait until it finishes.
7. Open the extracted folder and make sure it contains [manifest.json](manifest.json).

> If you cloned with Git, skip extraction and open the project folder directly.

## A-Z Quick Start (Low-code)
1. Download this repository (zip) or clone it.
2. Open Chrome and go to:
   - `chrome://extensions`
3. Turn on **Developer mode** (top-right).
4. Click **Load unpacked**.
5. Select the project folder (the one containing [manifest.json](manifest.json)).
6. Click the extension icon **Easy Download**.
7. A new tab opens. Paste PDF links (one per line).
8. Click **Create ZIP** or **Merge PDFs**.
9. If some links fail, a confirmation dialog appears. Choose **Continue** to download without the failed files.

## What’s Included (No extra installs)
- All required libraries are already in [vendor](vendor).
- Icons are included in [assets](assets).

## How It Works (User Tips)
- Max 1000 links, each up to 10 MB.
- Downloads run in batches of 5 with a short delay to reduce rate limits.
- Non-PDF or blocked links are skipped and shown as failed.

## Troubleshooting
- If a PDF is blocked by the server, it will fail and show in the **Failed** list.
- If the icon doesn’t update, reload the extension in `chrome://extensions`.
- If downloads do not start, ensure Chrome allows downloads for extensions.

## Permissions
- `downloads`: save ZIP/PDF to your computer.
- `<all_urls>`: fetch PDFs from pasted links.
