"""Run OCR and validate PDF/A exports with local tools."""

import logging
import os
import shutil
import subprocess
import sys
from pathlib import Path
from tempfile import TemporaryDirectory
import xml.etree.ElementTree as ET

from fastapi import APIRouter, File, HTTPException, UploadFile
from fastapi.responses import Response

router = APIRouter(prefix="/api/document")
logger = logging.getLogger(__name__)
MAX_PDF_BYTES = 50 * 1024 * 1024


def run_tool(command, timeout, missing_help):
    try:
        return subprocess.run(
            command, capture_output=True, text=True, encoding="utf-8",
            errors="replace", timeout=timeout, check=False,
        )
    except OSError as error:
        raise HTTPException(503, missing_help) from error
    except subprocess.TimeoutExpired as error:
        raise HTTPException(504, "Processing took too long. Try a smaller PDF.") from error


def validate_pdfa(output, validator):
    command = ["java", "-jar", validator] if Path(validator).suffix.lower() == ".jar" else [validator]
    result = run_tool(
        [*command, "--format", "xml", "--flavour", "2b", str(output)],
        timeout=60,
        missing_help="Install veraPDF and configure its command to validate PDF/A exports.",
    )
    try:
        xml = ET.fromstring(result.stdout)
        reports = xml.findall(".//{*}validationReport")
    except ET.ParseError:
        reports = []
    if (
        result.returncode != 0
        or len(reports) != 1
        or reports[0].get("isCompliant") != "true"
        or reports[0].get("profileName") != "PDF/A-2b validation profile"
    ):
        logger.warning("veraPDF could not confirm PDF/A-2b compliance (exit %s): %s", result.returncode, result.stderr[-1500:])
        raise HTTPException(422, "veraPDF did not confirm PDF/A-2b compliance. No archive was downloaded.")


def process(file, archival):
    validator = None
    if archival:
        validator = os.environ.get("FOLIO_VERAPDF") or shutil.which("verapdf")
        if not validator:
            raise HTTPException(503, "Install veraPDF and set FOLIO_VERAPDF to its CLI executable or JAR before exporting PDF/A.")

    data = file.file.read(MAX_PDF_BYTES + 1)
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(413, "OCR and PDF/A export support PDFs up to 50 MB.")
    if b"%PDF-" not in data[:1024]:
        raise HTTPException(422, "Choose a PDF to process.")

    with TemporaryDirectory(prefix="folio-pdf-") as temporary:
        source = Path(temporary) / "input.pdf"
        output = Path(temporary) / "output.pdf"
        source.write_bytes(data)
        result = run_tool(
            [
                sys.executable, "-m", "ocrmypdf", "--mode", "skip", "--jobs", "2",
                "--optimize", "0", "--language", "eng", "--output-type",
                "pdfa-2" if archival else "pdf", str(source), str(output),
            ],
            timeout=300,
            missing_help="Install OCRmyPDF and Tesseract before processing PDFs.",
        )
        if result.returncode != 0 or not output.is_file():
            logger.warning("OCRmyPDF failed (exit %s): %s", result.returncode, result.stderr[-1800:])
            if result.returncode == 3 or "No module named ocrmypdf" in result.stderr:
                raise HTTPException(503, "Install OCRmyPDF, Tesseract with English data, and Ghostscript, then restart the Python service.")
            raise HTTPException(422, "Could not process this PDF. Check the Python service output for details.")
        if validator:
            validate_pdfa(output, validator)
        return Response(output.read_bytes(), media_type="application/pdf")


@router.post("/ocr")
def recognize_text(file: UploadFile = File()):
    return process(file, archival=False)


@router.post("/pdfa")
def export_pdfa(file: UploadFile = File()):
    return process(file, archival=True)
