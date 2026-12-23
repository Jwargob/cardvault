# Card Vault

Scan, value, browse, store and build decks from your Magic collection. It runs in the browser on your PC and phone.

The quickest way through setup is to open Claude Code in this folder and say:
**"Follow README.md with me, one step at a time."**

## Part 1: Publish it (free, on GitHub Pages)

You need [Git](https://git-scm.com/download/win) and the [GitHub CLI](https://cli.github.com/). In PowerShell, from this folder:

```powershell
gh auth login
git init -b main
git add .
git commit -m "Card Vault"
gh repo create cardvault --public --source . --push
gh api -X POST "repos/{owner}/cardvault/pages" -f build_type=workflow
gh workflow run deploy.yml
```

The repository has to be public for free GitHub Pages. It holds only the app's code. Your collection is never put in it.

The first run downloads a small picture of every distinct Magic card to build the scanner's index. Allow an hour or more, once. Watch it with `gh run watch`, or in the repository's **Actions** tab. An earlier run that failed at "configure-pages" is normal: it started before Pages was switched on.

Your app is then at `https://YOUR-GITHUB-NAME.github.io/cardvault/`. On your phone, open that address and choose **Add to Home Screen**.

Cards and prices refresh every morning. GitHub pauses scheduled runs in public repositories after 60 days without a commit. If "Card data" in Settings looks old, open the Actions tab and press **Enable workflow**.

## Part 2: Sync your phone and PC (free, on Firebase)

Without this, each device keeps its own separate collection.

1. At [console.firebase.google.com](https://console.firebase.google.com), create a project. You don't need Analytics or a paid plan.
2. **Authentication**: turn on **Email/Password**. Under **Users**, add yourself. Under **Settings > User actions**, turn off sign-up so nobody else can make an account.
3. **Firestore Database**: create one in production mode. Open **Rules**, replace everything with the contents of `firestore.rules`, and publish.
4. **Project settings > Your apps**: add a **Web app** and copy the `firebaseConfig` values.
5. Paste them into `config.js` in place of `null`:

   ```js
   export const firebaseConfig = { apiKey: "...", authDomain: "...", projectId: "...", appId: "..." };
   ```
6. Publish the change: `git commit -am "Turn on sync"` then `git push`.
7. In the app, open **Settings** and sign in on each device.

These config values are meant to be public. The login and the rules are what protect your data. Firebase may rename menus over time.

If you scanned cards before turning sync on, they upload the first time you sign in.

## Part 3: Share with friends (optional, needs part 2)

In **Settings > Share your collection**, press **Create a link** and send it to friends. They need no account and cannot change anything.

- **They see:** the cards you own with set, finish and number of copies, plus your decks if you leave that on.
- **They never receive:** storage locations, conditions, your sell list or your email.
- **Prices** are hidden unless you turn them on. Card prices are public, though, so hiding them doesn't stop someone looking them up.
- The link updates itself a few seconds after you change your collection, while the app is open.
- Anyone with the link can open it, including people your friends pass it to. **Stop sharing** ends it for everyone.

If you set up sync with an earlier version, publish the new `firestore.rules` in Firebase first (part 2, step 3). Without that, creating a link fails with a permission error.

## Scanning well

- **Surface:** use a plain mat that contrasts with the card border. Light suits black borders, dark suits white borders.
- **Light:** put lamps to the sides, not overhead. Glare on foils and sleeves is the main cause of misses.
- **Webcam, whole layout:** lay out 9 to 20 cards with a finger-width gap and press **Add all cards in view**.
- **One at a time:** swap cards and it adds each one by itself. For two copies in a row, lift the first away for half a second.
- **Sort by finish first:** scan foils as one batch with Finish set to Foil. A camera can't reliably tell.
- **Same art, several sets:** one-at-a-time mode reads the tiny set code to settle it. If it can't, the card is marked **Printing to check**, and that list puts the costliest possible mix-ups first. If you know which sets a pile is from, enter them under **Only these sets**.

Set codes in the bottom-left corner only started in mid-2014. Older cards that were reprinted with the same art need confirming by eye.

## Storage plan

Scan first, then open **Storage**. It compares filing by set with filing by color using your actual cards, then lists each box and divider with counts. **Use this plan** freezes the dividers. From then on, the scan screen names the exact box and divider, and Storage lists only the cards that need to move.

## Files

| File | What it does |
|---|---|
| `js/hash.js`, `js/detect.js` | Find a card in the picture and match it |
| `js/scan.js`, `js/scan-worker.js`, `js/ocr.js` | Camera screen, background matching, set code reading |
| `js/store.js` | Saving on the device, and sync |
| `js/share.js` | View-only link: settings, publishing and the page friends see |
| `js/plan.js` | Storage recommendations |
| `js/decks.js`, `js/app.js` | Decks, and all other screens |
| `tools/build-index.mjs` | Daily card, price and scanner index |

Run it on your PC: `npm install`, `npm run build` (long the first time), then `npm start` and open http://localhost:8080.

The match limits are `SURE` and `MARGIN` in `js/detect.js`. Lower `SURE` if you ever see wrong cards added. Raise it a little if good photos are being missed.

Card data and images come from [Scryfall](https://scryfall.com). Card Vault is unofficial Fan Content permitted under the Fan Content Policy. Not approved or endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.
