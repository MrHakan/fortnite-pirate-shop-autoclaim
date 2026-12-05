# ☠ Pirate Shop Auto-Claim

A Tampermonkey userscript that claims **every free item in the Fortnite Item Shop** while your **Pirate Shop Access** token is active, so you don't have to open hundreds of items and press Purchase on each one.

![Dashboard](docs/dashboard.webp)

## Features

- **Full shop scan:** scrolls the Item Shop quickly, then also scans every **VIEW ALL** page (Jam Tracks etc.).
- **Skips what you already own:** only items marked **FREE** go into the queue.
- **Background worker tab:** claiming happens in a separate tab while you watch the dashboard on the Item Shop.
- **Clicks through dialogs:** handles the Purchase button and the "lyrics not suitable for all audiences" warning (Continue), and never presses Cancel, Gift, Wishlist or Buy V-Bucks.
- **Live dashboard:**
  - centered glass panel with the page blurred behind it
  - animated `0 / N ITEMS CLAIMED` counter and progress bar
  - item thumbnails that pop in as they are found, with a ✓ / ! badge per item
  - Found / Remaining / Already owned / Failed / ETA stats
- **Sounds:** a short blip per claimed item and a chime + confetti when finished. The **Only sound when finished** toggle mutes the per-item blip.
- **Resumable:** progress is saved, so a reload continues where it stopped. Press **Run again** to retry anything that failed.

## What is Pirate Shop Access?

A rare token from the Fortnite *Treasure Hunters* event. Once activated, it makes Item Shop cosmetics free to claim for 14 days.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. **[Click here to install](https://raw.githubusercontent.com/MrHakan/fortnite-pirate-shop-autoclaim/main/pirate-shop-autoclaim.user.js)**. Tampermonkey opens an install page; new versions are picked up automatically.
3. Log in on [fortnite.com](https://www.fortnite.com/item-shop) with your Pirate Shop Access active.

## Usage

1. Go to **fortnite.com/item-shop**.
2. Click **☠ Auto-Claim** (bottom-right corner) and press **Start**.
3. Keep the worker tab open and watch the dashboard. You can minimize the panel with ✕; the corner button shows live progress.

## Settings

Settings are at the top of the script (`CFG`):

| Setting | Default | Description |
|---|---|---|
| `workerTabActive` | `false` | Open the worker tab in the foreground. Turn this on if the background tab stalls. |
| `scanStep` / `scanDelay` | `1.5` / `220` | Scan speed. Lower the step or raise the delay if items are missed. |
| `claimTexts` / `confirmTexts` | … | Button labels the script will click. |
| `blockTexts` | … | Buttons the script will never click. |
| `tickSound` | `true` | Default for the per-item blip; the dashboard toggle overrides it. |

## Disclaimer

This is an unofficial fan project and is not affiliated with or endorsed by Epic Games. Fortnite is a trademark of Epic Games, Inc. The script only clicks buttons on your own account's web page, but automating the website may be against Epic's terms, so use it at your own risk.

## License

[MIT](LICENSE)
