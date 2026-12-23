# ☠ Pirate Shop Auto-Claim

A Tampermonkey userscript that claims **every free item in the Fortnite Item Shop** while your **Pirate Shop Access** token is active, so you don't have to open hundreds of items and press Purchase on each one.

![Dashboard](docs/dashboard.webp)

## Features

- **Fast mode (new in v3):** reads the shop straight from fortnite.com's own data and claims through the same request the Confirm button sends. A full shop takes seconds, with no item pages and no extra tabs.
- **Bundles first:** bundles are claimed before anything else (biggest first). The shop is then checked again, and items you already got from a bundle are skipped instead of being claimed one by one.
- **Built not to spend V-Bucks:** in fast mode every claim is sent with an expected price of **0**, so the server refuses anything that isn't actually free. In classic mode an item is only bought when its own page says it's free; if the price can't be read, the item is skipped. In both modes the run stops if your V-Bucks balance goes down.
- **Account checks:** tells you when you're signed out or the account has no active Pirate Shop Access token, and buys nothing.
- **Full shop coverage:** includes personalised sections such as **Curated Picks**; any card that shows **FREE** on the page but is missing from the shop data is looked up through its own item page. Items you already own are skipped.
- **Classic mode fallback:** if the shop data can't be read, the script switches to the old behaviour automatically: it opens each item in a background worker tab and clicks Purchase (bundles first there too), handling the lyrics warning and never pressing Cancel, Gift, Wishlist or Buy V-Bucks. It stops by itself when you're signed out or when items start costing V-Bucks because the token has run out.
- **Live dashboard:**
  - centered glass panel with the page blurred behind it
  - animated `0 / N ITEMS CLAIMED` counter and progress bar
  - item thumbnails with a BUNDLE tag, a ✓ / ! badge per item and an orange ✓ for items that came with a bundle
  - Found / Remaining / Already owned / Via bundles / Failed / ETA / V-Bucks stats
  - the corner button shows how many free items are still unclaimed
- **Sounds:** a short blip per claimed item and a chime + confetti when finished. The **Only sound when finished** toggle mutes the per-item blip.
- **Retries:** failed items get a second, slower pass with a fresh security token, and the log lists the most common failure reasons (hover a red tile to see its own). **Run again** retries anything still failed or interrupted.

## What is Pirate Shop Access?

A rare token from the Fortnite *Treasure Hunters* event. Once activated, it makes Item Shop cosmetics free to claim for 14 days.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) for your browser.
2. **[Click here to install](https://raw.githubusercontent.com/MrHakan/fortnite-pirate-shop-autoclaim/main/pirate-shop-autoclaim.user.js)**. Tampermonkey opens an install page; new versions are picked up automatically.
3. Log in on [fortnite.com](https://www.fortnite.com/item-shop) with your Pirate Shop Access active.

## Usage

1. Go to **fortnite.com/item-shop**.
2. Click **☠ Auto-Claim** (bottom-right corner) and press **Start**.
3. Watch the dashboard. In fast mode everything happens in the Item Shop tab; in classic mode keep the worker tab open. You can minimize the panel with ✕; the corner button shows live progress.
4. When it's done, reload the Item Shop to see everything as owned.

## Settings

Settings are at the top of the script (`CFG`):

| Setting | Default | Description |
|---|---|---|
| `mode` | `'auto'` | `'auto'` uses fast mode and falls back to classic, `'fast'` or `'classic'` forces one. |
| `concurrency` | `4` | Fast mode: how many single items are claimed in parallel. |
| `bundleConcurrency` | `4` | Fast mode: how many bundles are claimed in parallel. Items two bundles share are caught by the re-check after the bundles. |
| `requestTimeout` | `25000` | Fast mode: a request that hangs this long (ms) is cancelled and retried. |
| `claimRetries` | `4` | Fast mode: attempts per item when the server is busy or rate-limits. |
| `fastViewAll` | `false` | Fast mode: also read the **VIEW ALL** pages. The Item Shop home data normally lists every offer already. |
| `workerTabActive` | `false` | Classic mode: open the worker tab in the foreground. Turn this on if the background tab stalls. |
| `priceTimeout` | `4000` | Classic mode: how long to wait for an item page to show its price (ms). No readable price means the item is not bought. |
| `paidStopAfter` | `3` | Classic mode: stop when this many items in a row turn out to cost V-Bucks. |
| `scanStep` / `scanDelay` | `1.5` / `220` | Scan speed. Lower the step or raise the delay if items are missed. |
| `claimTexts` / `confirmTexts` | … | Button labels the script will click. |
| `blockTexts` | … | Buttons the script will never click. |
| `tickSound` | `true` | Default for the per-item blip; the dashboard toggle overrides it. |

## Development

The script is a single file with no build step. The tests run it in Chromium against a small stand-in for the Item Shop (`test/shop.js`), so no Epic account is needed:

```bash
npm install
npx playwright install chromium
npm test
```

Installed copies update themselves from `main`, so whatever is pushed there with a higher `@version` reaches every user.

## Disclaimer

This is an unofficial fan project and is not affiliated with or endorsed by Epic Games. Fortnite is a trademark of Epic Games, Inc. The script only acts on your own account through the official web shop, but automating the website may be against Epic's terms, so use it at your own risk.

## License

[MIT](LICENSE)
