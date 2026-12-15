# Flip Tracker

A free inventory and profit tracker for people who resell on eBay and similar marketplaces.
It installs like an app, works offline, and **keeps your data on your own computer**. There's no account, no server and no subscription.

![Flip Tracker icon](icons/icon-192.png)

## What it does

- **Logs what you buy:** item, category, where you got it, date and what you paid. Each item gets a SKU.
- **Logs what you sell with one number:** what you actually received after fees and shipping. Profit is that minus what you paid. Works the same for eBay, Facebook Marketplace or cash.
- **Tracks supplies and fees:** mailers, boxes, tape, labels and monthly fees like an eBay Store subscription are subtracted from your profit.
- **Shows money received and net profit** for today, this week, month, quarter or year, compared with the period before.
- **Photos on each item:** on a phone, tap **Camera** or **Library** in the item form. On a computer, click **Add photos**, or drag or paste images in. Photos are shrunk to about 1600 px so they take little space, show as thumbnails in the item list, and open full size when tapped. They're stored in the app on that device and included in **Download backup**, but not in the linked data file.
- **Handles bulk lots:** pay one price for a pile of items and the cost is split across them, evenly or by rough value.
- **Tracks items you sell for other people** (family or consignment): who it belongs to, your cut, what you owe them and what you've paid. Their share never counts as your profit.
- **Flags stale stock:** items unsold past a cutoff you choose (60 days by default), and how much money is tied up in them.
- **Prints barcode labels:** print a 2.25 × 1.25 in label for each item. Scan it with any USB or Bluetooth barcode scanner to pull the item up and mark it sold.
- **Exports CSV** for Excel or Google Sheets, and does full **backup and restore**.

## Install it (2 minutes)

1. Open the app link in **Chrome** or **Microsoft Edge**: **<https://americanbeard.github.io/Inventory-Manager/>**
2. Click the **Install** icon at the right end of the address bar, or the **Install app** button in the app.
3. Flip Tracker now has its own window and a Start menu / Dock icon, and it works without internet.

It starts empty. Click **Show sample data** if you want to look around with example numbers first. Sample data is never saved and goes away when you add your first item.

## Where your data lives

Your inventory is saved **in the browser on your computer**. Nobody else can see it, including whoever made the app.

Two things keep it safe:

- **Save to a file** (Chrome and Edge): in *Your data*, click **Save to a file…** and pick a spot. Every change is then also written to that `.json` file. If you put it in a OneDrive, Dropbox or Google Drive folder, it's backed up automatically. On a new computer, use **Open a data file…** to pick up where you left off.
- **Download backup**: saves a copy you can restore anytime with **Restore…**.

> ⚠️ If you clear your browser's site data, or uninstall the app and choose to remove its data, anything not saved to a file or backup is gone. Link a file or download a backup regularly.

## Locations and the eBay custom label

Give each item a **Location** (like `A1`) to record where it's stored. New items start in the same location as the last one you added.

Call it whatever fits how you store things: in **Settings**, change "What do you call the place an item is kept?" to Bin, Shelf, Tote, Box or any word you like, and the whole app uses it.

The item form shows the exact text to paste into the eBay listing's **Custom label (SKU)**: the location, then the app SKU, like `A1 IT-0042`. Click **Copy** and paste it on eBay.

- When it sells, eBay shows `A1` first, so you know where to look.
- The importer reads `IT-0042` from the label to match the sale, even if the item has since moved.
- Older listings labelled only `A1` still work: the importer suggests items in that location with a similar title.
- Type a location (like `a1`) in the search box to see everything in it. Printed labels show the location in a black tag.

## Bulk lots

Bought a whole lot for one price, like an IT e-waste clear out for $650? Click **+ Add → Bulk lot**, enter the total, then add a row for each kind of item with **How many** (use the − and + buttons or type a number). Each row shows the cost of one of that item as you go.

Already have a list? Paste it into an item box and each line becomes its own row:

```
Dell Latitude 5490 laptop, 120
Cisco 2960 switch, 40
10x 8GB DDR4 RAM stick, 6
Box of cables
```

- Each row has its own **Location**, so the hard drives can go in A3 while the computers sit on shelf 2. Leave it blank if it isn't put away yet and set it on the item later.
- A pile of mixed stuff, like 300 things from a flea market? Leave the item name blank and set **How many**. Each item is named after the lot ("Flea market Dec 14 #12") and you can rename it when you list it.
- `10x`, `x10` or `10 x` at the start (or `x10` at the end) makes ten of the same item.
- **Evenly** gives every item the same cost ($650 ÷ 13 = $50 each).
- **By estimated value** adds a **Worth each** box to every row (a pasted list uses the number after the comma), so a laptop carries more of the cost than a stick of RAM. Rows without a value count as average.
- Costs always add up to exactly what you paid. Each item gets its own SKU and you can print all the labels at once.
- Found more in the box later? Open the lot (click the purple **Lot** tag on any of its items) and add them. Delete a piece of junk and its share moves to the rest. The cost is re-split across every item in the lot each time, including ones already sold.
- The lot window shows how much of the price you've made back so far.

## Selling for someone else or on consignment

When an item isn't yours, open it and fill in **Belongs to** (their name) and **Your cut** as a percent of what you receive. Use 0% when you hand over all the money, or your agreed split for consignment, such as 30%. "What you paid" is usually $0.

- When it sells, the form shows their share and your profit. Tick **I've paid them** once you've handed it over.
- The **Selling for others** section shows each person: what you're holding for them and for how long, what sold, your profit, what you owe and what you've paid this year. **Mark paid** settles everything owed at once.
- **Statement** downloads a CSV of every item for that person, with dates, the amount received, your share, their share and the date you paid them. Keep these with your tax records. eBay reports the full sale amount, including money you passed on, so they help show which part was your income. Ask a tax preparer how to report it.
- Type a person's name in the search box to see only their items.

## Import your eBay sales

Instead of typing in each sale, load eBay's report and the app fills in the real numbers.

1. In eBay **Seller Hub**, go to **Payments → Reports** and download a **Transaction report** (CSV) for the dates you want.
2. In the app, click **Import eBay sales…** (under *Your data*, or above the item table) and choose the file.
3. Check the preview, then click **Import**.

Each sale is matched to your item by SKU, so **put the app's SKU in the eBay listing's *Custom label (SKU)* field** when you list. The app records the sale date and your exact payout: what's left after eBay's fees (with your Store discount), Promoted Listings and any shipping label bought on eBay. Sales with no matching SKU are listed so you can pick the item, add it as new or skip it. Importing the same report twice is safe: sales already imported are skipped.

## Barcode scanning

**With your phone's camera:** tap **Scan** in the search box at the top, allow the camera the first time, and hold the label inside the box about a hand's width away. It reads the label on its own and opens the item, ready to mark sold. If your phone has a flashlight the app can control (most Android phones), a **Light on** button appears for dim shelves. Android Chrome uses its built-in barcode reader. iPhones use one built into the app. Both work offline.

**With a barcode scanner:** any USB or Bluetooth barcode scanner that reads **Code 128** works. Scanners type like a keyboard, so no setup is needed:

1. Click the search box at the top (or press `/`).
2. Scan an item's label. It opens straight to **Mark as sold**.

Labels are sized for **2.25 × 1.25 in** direct-thermal labels (common on Zebra, Rollo, MUNBYN and DYMO printers). In the print dialog, choose your label printer and set margins to *None*.
Use **Print labels for these** above the item table to print a whole batch, for example everything in stock.

## Customize it

Everything is plain HTML, CSS and JavaScript. There's no build step and nothing to install.

| File | What's in it |
| --- | --- |
| `index.html` | Page layout and all the forms |
| `styles.css` | Colours, fonts, spacing. Change `--blue` at the top to re-theme |
| `app.js` | All the logic: storage, profit math, charts, labels |
| `barcode.js` | The Code 128 barcode generator |
| `sw.js` | Makes it work offline |
| `manifest.webmanifest` | App name and icon for installing |

Common tweaks:

- **Stale cutoff, SKU prefix:** no code needed. Use **Settings** in the app.
- **Supply categories:** edit `SUPCATS` near the top of `app.js`.
- **Label size:** change `@page{size:2.25in 1.25in}` and `.plabel` at the bottom of `styles.css`, plus `width`/`height` in `labelMarkup()` in `app.js`.
- **After any change**, bump `VERSION` in `sw.js` (for example `v1` → `v2`) so installed copies update.

### Run it on your own computer while editing

Service workers need a web server, so double-clicking `index.html` won't fully work. From this folder run:

```
python -m http.server 8080
```

Then open <http://localhost:8080>.

### Host your own copy (free)

1. Fork this repository on GitHub, or publish your copy with GitHub Desktop.
2. On GitHub, open **Settings → Pages**, set **Source** to *Deploy from a branch*, choose `main` and `/ (root)`, and save.
3. After a minute your copy is live at `https://<your-username>.github.io/<repo-name>/`.

## License

MIT. Free to use, change and share. See [LICENSE](LICENSE).
