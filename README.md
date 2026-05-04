# Paper to Excel

Upload photos or scans of paper records (tables, forms, invoices, logs) and automatically extract the data into a clean, downloadable Excel spreadsheet — powered by Claude AI vision.

All processing happens directly in your browser. Your API key and files are never sent to any server other than the Anthropic API.

## Features

- Drag-and-drop or click-to-browse file upload (JPG, PNG, WEBP, PDF)
- Multiple files at once — each becomes its own sheet
- Live status per file (pending → processing → done / error)
- Data preview table before downloading
- One-click Excel download (`extracted_records.xlsx`) via SheetJS
- Auto-sized column widths

## Getting started

### 1. Get an Anthropic API key

Sign in or create an account at [console.anthropic.com](https://console.anthropic.com), then generate an API key from the **API Keys** section.

### 2. Run locally

```bash
npm install
npm run dev
```

Open `http://localhost:5173` in your browser, paste your API key, upload files, and click **Extract Data**.

### 3. Build for production

```bash
npm run build
```

Output goes to `dist/`. Deploy the contents of that folder to any static host (Netlify, Vercel, GitHub Pages, etc.).

## Tech stack

| Layer | Library |
|-------|---------|
| UI framework | React + Vite |
| AI / Vision | Anthropic Claude (`claude-sonnet-4-20250514`) |
| Excel export | SheetJS (`xlsx`) |
| Styling | Plain CSS (no UI library) |

## Notes

- The Claude model used is `claude-sonnet-4-20250514` with vision. It reads the image and returns a structured JSON of headers and rows.
- PDF files are sent as documents; image files are sent as vision content.
- Very large files may hit Claude's token limits — resize or compress them first if needed.
- API key is held in React state only and is cleared when the page is closed.
