"""Enlarges sheet music that was scanned or saved too small for Audiveris to read.

Audiveris looks for staff lines and note heads, and at under about 150 dots per inch a note
head is only a few pixels wide. Audiveris then misses many notes and whole bars. Enlarging
the picture smoothly first (Lanczos) gives it shapes it can read. Pages that are already
sharp, or drawn rather than scanned, are kept as they are.

  python3 sharpen.py in.pdf out.pdf    writes out.pdf and prints "sharpened N" when it changed pages
"""
import sys
import pymupdf as fitz  # pip install pymupdf pillow
from PIL import Image

WANTED = 300  # dots per inch Audiveris reads best
SMALL = 200   # below this, a scan is enlarged

def page_picture(page):
    """The picture that covers a scanned page, and its dots per inch, or None."""
    best = None
    for info in page.get_images(full=True):
        for box in page.get_image_rects(info[0]):
            if box.width * box.height < 0.15 * page.rect.width * page.rect.height:
                continue
            ppi = info[2] / (box.width / 72)
            if not best or box.width * box.height > best[1].width * best[1].height:
                best = (info[0], box, ppi)
    return best

def main(src, dst):
    doc = fitz.open(src)
    out = fitz.open()
    changed = 0
    for page in doc:
        found = page_picture(page)
        if not found or found[2] >= SMALL:
            out.insert_pdf(doc, from_page=page.number, to_page=page.number)
            continue
        xref, box, ppi = found
        pix = fitz.Pixmap(doc, xref)
        if pix.alpha or pix.n > 3:
            pix = fitz.Pixmap(fitz.csRGB, pix)
        img = Image.frombytes('L' if pix.n == 1 else 'RGB', (pix.width, pix.height), pix.samples).convert('L')
        scale = min(WANTED / ppi, 6)
        img = img.resize((round(img.width * scale), round(img.height * scale)), Image.LANCZOS)
        new = out.new_page(width=page.rect.width, height=page.rect.height)
        tmp = fitz.Pixmap(fitz.csGRAY, img.width, img.height, img.tobytes(), False)
        new.insert_image(box, pixmap=tmp)
        changed += 1
    if changed:
        out.save(dst, deflate=True)
    print(f'sharpened {changed}')

if __name__ == '__main__':
    main(sys.argv[1], sys.argv[2])
