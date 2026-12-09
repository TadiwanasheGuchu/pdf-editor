"""Edit one top-level PDF image placement while preserving shared image data."""

from io import BytesIO

import pikepdf
import pymupdf
from fastapi import HTTPException


def find_placement(pdf_page, page, x, y):
    if pdf_page.rotation:
        raise HTTPException(422, "Image geometry editing supports unrotated pages.")
    point = pymupdf.Point(x * pdf_page.rect.width, y * pdf_page.rect.height)
    visible = [
        info for info in pdf_page.get_image_info(xrefs=True)
        if point in pymupdf.Rect(info["bbox"])
    ]
    if len(visible) != 1:
        raise HTTPException(422, "Click a single image with no overlapping images.")
    image = visible[0]
    rect = pymupdf.Rect(image["bbox"])
    instructions = list(pikepdf.parse_content_stream(page))
    resources = page.resources.get("/XObject", {})
    transform = pdf_page.transformation_matrix
    matrix = pymupdf.Matrix(1, 1)
    clipped = False
    stack = []
    matches = []
    for index, instruction in enumerate(instructions):
        operator = str(instruction.operator)
        if operator == "q":
            stack.append((matrix, clipped))
        elif operator == "Q":
            if not stack:
                raise HTTPException(422, "The page contains an unsupported graphics state.")
            matrix, clipped = stack.pop()
        elif operator == "cm":
            matrix = pymupdf.Matrix(*(float(value) for value in instruction.operands)) * matrix
        elif operator in {"W", "W*"}:
            clipped = True
        elif operator == "Do" and not clipped:
            resource = resources.get(str(instruction.operands[0]))
            if resource is None or resource.objgen[0] != image["xref"]:
                continue
            if resource.get("/Subtype") != pikepdf.Name.Image:
                continue
            if matrix.a <= 0 or matrix.d <= 0 or abs(matrix.b) > 1e-6 or abs(matrix.c) > 1e-6:
                continue
            candidate = pymupdf.Rect(0, 0, 1, 1) * matrix * transform
            if all(abs(a - b) < 0.05 for a, b in zip(candidate, rect)):
                matches.append((index, matrix))
    if len(matches) != 1 or stack or rect.is_empty or rect not in pdf_page.rect:
        raise HTTPException(422, "This image placement uses an unsupported layout or clipping.")
    index, matrix = matches[0]
    return instructions, index, matrix, rect


def reshape_image(pdf, page, placement, target, transform):
    instructions, index, matrix, _ = placement
    pdf_rect = target * ~transform
    desired = pymupdf.Matrix(pdf_rect.width, 0, 0, pdf_rect.height, pdf_rect.x0, pdf_rect.y0)
    adjustment = desired * ~matrix
    op = pikepdf.Operator
    instructions[index:index + 1] = [
        ([], op("q")),
        ([round(value, 8) for value in adjustment], op("cm")),
        instructions[index],
        ([], op("Q")),
    ]
    page.Contents = pdf.make_stream(pikepdf.unparse_content_stream(instructions))
    output = BytesIO()
    pdf.save(output)
    return output.getvalue()
