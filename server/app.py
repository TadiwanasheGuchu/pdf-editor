"""Local PDF text inspection and replacement for Folio."""

from contextlib import contextmanager
from io import BytesIO

import pikepdf
import pymupdf
from fastapi import FastAPI, File, Form, HTTPException, UploadFile
from fastapi.responses import Response
from PIL import Image

from .archive import router as archive_router
from .image_geometry import find_placement, reshape_image

app = FastAPI()
app.include_router(archive_router)
MAX_PDF_BYTES = 50 * 1024 * 1024
STANDARD_FONTS = {
    "Helvetica": "helv", "Helvetica-Bold": "hebo",
    "Helvetica-Oblique": "heit", "Helvetica-BoldOblique": "hebi",
    "Times-Roman": "tiro", "Times-Bold": "tibo",
    "Times-Italic": "tiit", "Times-BoldItalic": "tibi",
    "Courier": "cour", "Courier-Bold": "cobo",
    "Courier-Oblique": "coit", "Courier-BoldOblique": "cobi",
}


@contextmanager
def open_page(file: UploadFile, index: int):
    data = file.file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(413, "Text editing supports PDFs up to 50 MB.")
    try:
        pdf = pymupdf.open(stream=data, filetype="pdf")
    except (RuntimeError, ValueError) as error:
        raise HTTPException(422, "Could not read the PDF.") from error
    with pdf:
        if not pdf.is_pdf or pdf.needs_pass or not 0 <= index < len(pdf):
            raise HTTPException(422, "This PDF page could not be opened for editing.")
        yield pdf, pdf[index]


@contextmanager
def unrotated(page):
    rotation = page.rotation
    page.set_rotation(0)
    try:
        yield rotation
    finally:
        page.set_rotation(rotation)


def find_line(page, x, y):
    point = pymupdf.Point(x * page.rect.width, y * page.rect.height) * page.derotation_matrix
    blocks = page.get_text("dict", flags=pymupdf.TEXTFLAGS_DICT & ~pymupdf.TEXT_PRESERVE_IMAGES)["blocks"]
    lines = [line for block in blocks for line in block.get("lines", [])]
    matches = [line for line in lines if point in pymupdf.Rect(line["bbox"])]
    if len(matches) != 1:
        raise HTTPException(422, "Click a clearly separated line of PDF text.")

    line = matches[0]
    spans = [span for span in line["spans"] if span["text"].strip()]
    if not spans:
        raise HTTPException(422, "Click a line that contains PDF text.")
    span = spans[0]
    rect = pymupdf.Rect(line["bbox"])
    base_font = STANDARD_FONTS.get(span["font"])
    uses_standard_font = any(
        font[2] == "Type1" and font[3] == span["font"]
        for font in page.get_fonts()
    )
    separate = all(other is line or not rect.intersects(pymupdf.Rect(other["bbox"])) for other in lines)
    editable = (
        len(spans) == 1
        and line["dir"] == (1.0, 0.0)
        and base_font is not None
        and uses_standard_font
        and separate
        and span.get("alpha", 255) == 255
    )
    return line, spans, rect, base_font if editable else None


@app.post("/api/text/inspect")
def inspect_text(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
):
    with open_page(file, page) as (_, pdf_page):
        line, spans, rect, font = find_line(pdf_page, x, y)
        span = spans[0]
        geometry = None
        if font and not pdf_page.rotation and span["text"].isprintable() and encodable(span["text"]):
            geometry = {"left": span["origin"][0], "top": rect.y0, "size": span["size"]}
        return {
            "geometry": geometry,
            "text": "".join(span["text"] for span in line["spans"]),
            "styles": [{"font": span["font"], "size": span["size"]} for span in spans],
            "editable": font is not None,
        }


@app.post("/api/text/replace")
def replace_text(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
    replacement: str = Form(min_length=1, max_length=500),
):
    if not replacement.strip() or any(not 32 <= ord(char) <= 126 for char in replacement):
        raise HTTPException(422, "Enter one line of printable ASCII text.")
    with open_page(file, page) as (pdf, pdf_page):
        _, spans, rect, font = find_line(pdf_page, x, y)
        if font is None:
            raise HTTPException(422, "This line uses an unsupported font or layout.")
        span = spans[0]
        width = pymupdf.get_text_length(replacement, fontname=font, fontsize=span["size"])
        if span["origin"][0] + width > rect.x1 + 0.05:
            raise HTTPException(422, "The replacement is too wide for the original line.")

        rewrite_line(pdf_page, rect, span, replacement, font, span["origin"], span["size"])
        return saved_pdf(pdf)


def encodable(text):
    try:
        text.encode("cp1252")
    except UnicodeEncodeError:
        return False
    return True


def saved_pdf(pdf):
    return Response(pdf.tobytes(garbage=4, deflate=True), media_type="application/pdf")


def rewrite_line(page, rect, span, text, font, origin, size):
    if any(page.annots(types=(pymupdf.PDF_ANNOT_REDACT,))):
        raise HTTPException(422, "This page already has pending redaction annotations.")
    page.add_redact_annot(rect, fill=False, cross_out=False)
    page.apply_redactions(
        images=pymupdf.PDF_REDACT_IMAGE_NONE,
        graphics=pymupdf.PDF_REDACT_LINE_ART_NONE,
        text=pymupdf.PDF_REDACT_TEXT_REMOVE,
    )
    with unrotated(page):
        inserted = page.insert_text(
            origin, text, fontname=font, fontsize=size,
            color=pymupdf.sRGB_to_pdf(span["color"]),
        )
    if inserted != 1:
        raise HTTPException(422, "Could not insert the edited line on this page.")


@app.post("/api/text/geometry")
def change_text_geometry(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
    left: float = Form(ge=0, allow_inf_nan=False),
    top: float = Form(ge=0, allow_inf_nan=False),
    size: float = Form(gt=0, le=1000, allow_inf_nan=False),
):
    with open_page(file, page) as (pdf, pdf_page):
        _, spans, rect, font = find_line(pdf_page, x, y)
        span = spans[0]
        text = span["text"]
        if not font or pdf_page.rotation or not text.isprintable() or not encodable(text):
            raise HTTPException(422, "This text line cannot be moved or resized.")
        metrics = pymupdf.Font(font)
        width = metrics.text_length(text, fontsize=size)
        baseline = top + size * metrics.ascender
        if left + width > pdf_page.rect.width or baseline - size * metrics.descender > pdf_page.rect.height:
            raise HTTPException(422, "The line extends past the visible page.")
        rewrite_line(pdf_page, rect, span, text, font, (left, baseline), size)
        return saved_pdf(pdf)


@app.post("/api/content/text")
def add_text(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
    text: str = Form(min_length=1, max_length=500),
    font: str = Form(),
    size: float = Form(ge=6, le=144),
    color: str = Form(pattern=r"^#[0-9a-fA-F]{6}$"),
):
    if not text.strip() or not text.isprintable():
        raise HTTPException(422, "Enter one line of printable text.")
    if not encodable(text):
        raise HTTPException(422, "This font supports Windows-1252 characters only.")
    if font not in STANDARD_FONTS:
        raise HTTPException(422, "Choose a supported font.")

    with open_page(file, page) as (pdf, pdf_page):
        page_rect = pdf_page.rect
        left, top = x * page_rect.width, y * page_rect.height
        base_font = STANDARD_FONTS[font]
        metrics = pymupdf.Font(base_font)
        width = metrics.text_length(text, fontsize=size)
        baseline = top + size * metrics.ascender
        if left + width > page_rect.width or baseline - size * metrics.descender > page_rect.height:
            raise HTTPException(422, "The text extends past the page. Use a smaller size or place it farther from the edge.")
        point = pymupdf.Point(left, baseline) * pdf_page.derotation_matrix
        with unrotated(pdf_page) as rotation:
            inserted = pdf_page.insert_text(
                point, text, fontname=base_font, fontsize=size,
                color=pymupdf.sRGB_to_pdf(int(color[1:], 16)), rotate=rotation,
            )
        if inserted != 1:
            raise HTTPException(422, "Could not insert text on this page.")
        return Response(pdf.tobytes(garbage=4, deflate=True), media_type="application/pdf")


@app.post("/api/content/image")
def add_image(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
    image: UploadFile = File(),
    width: float = Form(gt=0, le=10000),
):
    image_limit = 15 * 1024 * 1024
    data = image.file.read(image_limit + 1)
    if len(data) > image_limit:
        raise HTTPException(413, "Use an image smaller than 15 MB.")
    if not data.startswith((b"\x89PNG\r\n\x1a\n", b"\xff\xd8\xff")):
        raise HTTPException(422, "Choose a PNG or JPEG image.")
    try:
        with Image.open(BytesIO(data), formats=["PNG", "JPEG"]) as source:
            image_width, image_height = source.size
            if image_width * image_height > 25_000_000:
                raise HTTPException(422, "Choose an image with at most 25 million pixels.")
            source.verify()
    except (OSError, SyntaxError, ValueError, Image.DecompressionBombError) as error:
        raise HTTPException(422, "Could not read the image.") from error

    with open_page(file, page) as (pdf, pdf_page):
        page_rect = pdf_page.rect
        left, top = x * page_rect.width, y * page_rect.height
        height = width * image_height / image_width
        if left + width > page_rect.width or top + height > page_rect.height:
            raise HTTPException(422, "The image extends past the page. Use a smaller width or place it farther from the edge.")
        rect = pymupdf.Rect(left, top, left + width, top + height) * pdf_page.derotation_matrix
        try:
            with unrotated(pdf_page) as rotation:
                pdf_page.insert_image(rect, stream=data, rotate=rotation)
        except (RuntimeError, ValueError) as error:
            raise HTTPException(422, "Could not insert this image.") from error
        return Response(pdf.tobytes(garbage=4, deflate=True), media_type="application/pdf")


@contextmanager
def open_image_page(file, page, x, y):
    with open_page(file, page) as (_, pdf_page):
        try:
            file.file.seek(0)
            with pikepdf.open(file.file) as pdf:
                pdf_image_page = pdf.pages[page]
                placement = find_placement(pdf_page, pdf_image_page, x, y)
                yield pdf, pdf_page, pdf_image_page, placement
        except (pikepdf.PdfError, ValueError, ArithmeticError) as error:
            raise HTTPException(422, "Could not edit this image placement.") from error


@app.post("/api/image/inspect")
def inspect_image(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
):
    with open_image_page(file, page, x, y) as (_, _, _, placement):
        rect = placement[3]
        return {"left": rect.x0, "top": rect.y0, "width": rect.width}


@app.post("/api/image/geometry")
def change_image_geometry(
    file: UploadFile = File(),
    page: int = Form(ge=0),
    x: float = Form(ge=0, le=1),
    y: float = Form(ge=0, le=1),
    left: float = Form(ge=0, allow_inf_nan=False),
    top: float = Form(ge=0, allow_inf_nan=False),
    width: float = Form(gt=0, allow_inf_nan=False),
):
    with open_image_page(file, page, x, y) as (pdf, pdf_page, image_page, placement):
        rect = placement[3]
        height = width * rect.height / rect.width
        if left + width > pdf_page.rect.width + 0.01 or top + height > pdf_page.rect.height + 0.01:
            raise HTTPException(422, "The image extends past the visible page.")
        target = pymupdf.Rect(left, top, left + width, top + height)
        data = reshape_image(pdf, image_page, placement, target, pdf_page.transformation_matrix)
        return Response(data, media_type="application/pdf")
