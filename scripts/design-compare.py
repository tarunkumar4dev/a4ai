# Side-by-side images for the design audit (docs/design-audit/compare/): before | after of a screen, and the
# landing page next to the new teacher home. Inputs come from the capture run (tests/capture/capture-ui.spec.ts).
#   python scripts/design-compare.py
import os
from PIL import Image, ImageDraw

ROOT = os.path.join(os.path.dirname(__file__), "..", "docs", "design-audit")
OUT = os.path.join(ROOT, "compare")
os.makedirs(OUT, exist_ok=True)


def side_by_side(items, out, height):
    """items: [(label, path)] → one image, each scaled to `height`, labelled on top."""
    ims = []
    for label, path in items:
        im = Image.open(path).convert("RGB")
        w = round(im.width * height / im.height)
        ims.append((label, im.resize((w, height), Image.LANCZOS)))
    gap, top = 24, 36
    sheet = Image.new("RGB", (sum(i.width for _, i in ims) + gap * (len(ims) + 1), height + top + gap), "#F7F8FA")
    dr = ImageDraw.Draw(sheet)
    x = gap
    for label, im in ims:
        dr.text((x, 12), label, fill="#1B1B1B")
        sheet.paste(im, (x, top))
        x += im.width + gap
    sheet.save(out, optimize=True)
    print("wrote", os.path.relpath(out, ROOT), sheet.size)


b, a = os.path.join(ROOT, "before"), os.path.join(ROOT, "after")
for vp, h in (("desktop", 900), ("mobile", 844)):
    side_by_side([("Before", f"{b}/teacher-home-{vp}.png"), ("After", f"{a}/teacher-home-{vp}.png")],
                 f"{OUT}/teacher-home-{vp}.png", h)
    side_by_side([("Landing page", f"{a}/landing-{vp}.png"), ("Teacher home (after)", f"{a}/teacher-home-{vp}.png")],
                 f"{OUT}/landing-vs-teacher-home-{vp}.png", h)
side_by_side([("Before (full page)", f"{b}/teacher-home-desktop-full.png"), ("After (full page)", f"{a}/teacher-home-desktop-full.png")],
             f"{OUT}/teacher-home-desktop-full.png", 1600)
for name in ("teacher-attendance", "teacher-fees", "teacher-my-tests"):
    side_by_side([("Before", f"{b}/{name}-desktop.png"), ("After (new shell, old content)", f"{a}/{name}-desktop.png")],
                 f"{OUT}/{name}-desktop.png", 900)
