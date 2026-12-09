# Folio PDF editor

Folio renders PDFs in the browser. The local Python service edits text and images, runs OCR on scans, and exports validated PDF/A-2b archives.

## Run locally on Windows

Install Node.js 24 and Python 3.12 or newer. Open two PowerShell terminals in the project folder.

In the first terminal, start the Python API.

```powershell
py -3 -m venv .venv
.\.venv\Scripts\python.exe -m pip install -r server/requirements.txt
.\.venv\Scripts\python.exe -m uvicorn server.app:app --host 127.0.0.1 --port 8004
```

In the second terminal, start Folio.

```powershell
npm ci
npm run dev -- --port 3000 --strictPort
```

Open [Folio](http://localhost:3000). Keep both terminals running. On macOS or Linux, use `python3 -m venv .venv` and `.venv/bin/python` for the Python commands.

## Replace a line

1. Open a PDF and select **Edit text**.
2. Click a text line to see its font and size. On the sample PDF, try the line “Look closely.”
3. Enter a replacement and select **Replace and open copy**.
4. Select **Export PDF** to save the edited file.

This phase supports separated horizontal lines in standard Helvetica, Times, and Courier styles. Replacements use printable ASCII and must fit the existing line width. The new editing copy includes earlier page edits. Its undo history starts fresh, and the PDF you opened stays on disk.

PyMuPDF is available under the AGPL and a commercial license. Review its licensing terms before distributing the Python service.

## Add text or an image

- Select **Add text**, click the upper-left position on the page, then enter a line and choose its font, size, and color. Standard fonts support printable Windows-1252 characters.
- Select **Add image**, click where the image should start, then choose a PNG or JPEG and set its width in PDF points. Folio keeps the image's aspect ratio.
- Use **Add and open copy** to inspect the result, then **Export PDF** to save it. If the content extends beyond the visible page, try a smaller size or click a different placement.

## Move or resize existing content

- For text, choose **Edit text**, click a line, and select **Move or resize**. Set the distance from the visible page's left and top edges and the font size, then choose **Apply position and size**.
- For an image, choose **Edit image**, click the image, and set its position and width. The image keeps its current proportions. Select **Apply position and width**.
- Folio opens an edited copy after either change. Use **Export PDF** to save it.

Geometry editing supports unrotated pages, isolated horizontal text lines in standard fonts, and directly drawn rectangular images with no overlapping images or custom clipping. Text styles outside that scope, inline images, and images nested in form objects remain viewable.


## Make scans searchable and export archives

Install [Tesseract](https://tesseract-ocr.github.io/tessdoc/Installation.html) with English data and [Ghostscript](https://ghostscript.com/releases/gsdnld.html) 10.7 or newer. Add the folders containing `tesseract.exe` and `gswin64c.exe` to your Windows PATH, then open a fresh PowerShell window. OCRmyPDF is installed by `server/requirements.txt`.

For PDF/A export, also install Java and the [veraPDF CLI](https://docs.verapdf.org/install/). Before starting Uvicorn, point Folio to the actual CLI JAR in the veraPDF installation's `bin` folder. Replace the path in this example with yours.

```powershell
tesseract --list-langs
gswin64c --version
java -version
$env:FOLIO_VERAPDF = 'C:\Program Files\veraPDF\bin\cli-1.30.4.jar'
java -jar $env:FOLIO_VERAPDF --version
.\.venv\Scripts\python.exe -m uvicorn server.app:app --host 127.0.0.1 --port 8004
```

- Use **OCR scan** on a scanned PDF. Folio adds searchable English text to image-only pages and preserves the existing text on pages that already have it. Use **Export PDF** to save the searchable copy.
- Use **Export PDF/A** to convert the current document and download a PDF/A-2b archive after veraPDF confirms compliance. PDF/A export also runs OCR on scanned pages.
- OCR and archiving accept PDFs up to 50 MB. OCR accuracy depends on scan quality. Review recognized text against the source where accuracy matters.

On Linux or macOS, install the same tools with your package manager or the upstream installer. If `verapdf` is on PATH, Folio finds it automatically. You can also set `FOLIO_VERAPDF` to an executable or CLI JAR.
