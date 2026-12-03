# Pinrise Maps Extension: Google Maps Business Inspector

A Chrome extension (Manifest V3) that adds a small card to the Google Maps side panel when you open a business, showing
**how complete the Google Business Profile is**: rating, review count, main category, website, phone, opening hours,
address, whether the owner has claimed it, photo count, a **completeness score from 0 to 100** and 3–5 quick tips.

- **Private by design**: reads only what is already visible on the Maps page you are viewing. **No `permissions`**, no
  network requests, no storage, no analytics, no remote code.
- **7 languages**: English, Spanish, German, Italian, Polish, Ukrainian, Russian (`_locales/`).
- **Light footprint**: one content script, closed Shadow DOM for the card, animations only on `transform`/`opacity`,
  respects `prefers-reduced-motion`.

Useful for business owners checking their own listing, for comparing yourself with competitors nearby, and for
marketers who audit local businesses.

## Install

**From source (developer mode):**

1. Download or clone this repo.
2. Open `chrome://extensions`, turn on **Developer mode** (top right).
3. Click **Load unpacked** and select the repo folder (the one with `manifest.json`).
4. Open [Google Maps](https://www.google.com/maps), search for a business and open its profile. The "Pinrise profile check"
   card appears under the business name; click it for details.

**Chrome Web Store:** coming soon.

Works in Chrome, Edge, Brave and other Chromium browsers.

## How the score is calculated (0–100)

| Signal | Points |
|---|---|
| Main category shown | 10 |
| Website | 15 |
| Phone | 15 |
| Opening hours | 15 |
| Address | 5 |
| Owner has claimed the profile | 5 |
| Rating (≥4.5 / ≥4.2 / ≥4.0) | 10 |
| Reviews (≥150 / ≥50 / ≥20 / ≥5) | 15 |
| Photos (only if Google shows the count; otherwise excluded from the maximum) | 10 |

## Project structure

```
manifest.json               MV3, default_locale=en, no permissions
content/content.js          reads the place panel and renders the card (closed Shadow DOM)
popup/popup.html|css|js     toolbar popup
_locales/<lang>/messages.json
icons/icon{16,32,48,128}.png
```

## How it reads Google Maps

The card is inserted only when the URL contains `/maps/place/` (or `cid=`) and a place panel is found. Every lookup is
wrapped in `try/catch`; if a field isn't found it's shown as "Not shown", and if the panel itself isn't found the card is
simply not shown. Selectors rely mostly on stable attributes (`data-item-id`, `role`, `aria-label`, `jsaction`), with
class names only as a first try. SPA navigation is handled with a throttled `MutationObserver`.

Google changes Maps markup from time to time. If something stops being detected, please
[open an issue](../../issues) with the Maps language and a description of the profile (no personal data, please).

## Privacy

The extension does not collect, store, transmit or sell any data. It makes no network requests and requests no browser
permissions. The "Full free audit on Pinrise" button opens `pinrise.me` in a new tab with the business name in the address
so the audit form can be prefilled; from there the pinrise.me privacy policy applies.

## Not affiliated with Google

This project is not affiliated with or endorsed by Google. Google and Google Maps are trademarks of Google LLC.

## About

Made by [Pinrise](https://pinrise.me/?utm_source=github&utm_medium=readme&utm_campaign=maps-extension), done-for-you local
SEO for Google Maps. Also open source: [Google Reviews Badge](https://github.com/DenBond-art/google-reviews-badge).

License: [MIT](LICENSE).
