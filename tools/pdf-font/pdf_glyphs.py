"""用 fontTools 補上 PDF 自由輸入欄需要的字形。只修改輸出副本。"""

import argparse
from pathlib import Path

from fontTools.pens.boundsPen import BoundsPen
from fontTools.pens.t2CharStringPen import T2CharStringPen
from fontTools.pens.transformPen import TransformPen
from fontTools.ttLib import TTFont
from fontTools.ttLib.tables._c_m_a_p import CmapSubtable


def polygon(pen, points):
    pen.moveTo(points[0])
    for point in points[1:]:
        pen.lineTo(point)
    pen.closePath()


def draw_symbol(pen, char):
    # 1000 units/em 的單色輪廓。紙本小字級不用彩色 emoji 字型。
    if char == "☑":
        polygon(pen, [(70, -65), (70, 795), (930, 795), (930, -65)])
        polygon(pen, [(150, 15), (850, 15), (850, 715), (150, 715)])
        polygon(pen, [(220, 365), (300, 435), (447, 268), (705, 593),
                      (785, 525), (450, 103)])
    elif char == "🛡":
        for inset, direction in [(0, 1), (94, -1)]:
            y = 820 - inset
            pen.moveTo((500, y))
            for sign in (direction, -direction):
                x = 500 + sign * (405 - inset)
                if sign == direction:
                    pen.lineTo((x, y - 143))
                    pen.curveTo((x, 193), (x, 107), (500, inset - 92))
                else:
                    pen.curveTo((x, 107), (x, 193), (x, y - 143))
                    pen.lineTo((500, y))
            pen.closePath()
    elif char == "⚔":
        sword = [(80, 792), (251, 719), (717, 253), (794, 330), (854, 270),
                 (770, 186), (880, 76), (913, 69), (935, -8), (880, -63),
                 (803, -41), (796, -8), (686, 102), (602, 18), (542, 78),
                 (619, 155), (153, 621)]
        polygon(pen, sword)
        polygon(pen, [(1000 - x, y) for x, y in reversed(sword)])
    else:
        # 沿用這套字自己的數字。斜線與分子、分母合成一個真正的分數字形。
        polygon(pen, [(180, -29), (709, 787), (804, 787), (275, -29)])


def append_glyph(font, char, draw):
    """只追加 CID，保留原有字碼、字形順序和表單編輯時用到的字型別名。"""
    cmap = font.getBestCmap()
    if ord(char) in cmap:
        return
    top = font["CFF "].cff.topDictIndex[0]
    order = list(font.getGlyphOrder())
    cid = int(order[-1][3:]) + 1
    name = f"cid{cid:05d}"
    if cid >= 65535 or name in top.CharStrings:
        raise ValueError("需要有可用 CID 的 PDF 子集字型")
    fd = top.FDSelect[font.getGlyphID(cmap[ord("□")])]
    private = top.FDArray[fd].Private
    pen = T2CharStringPen(1000 - private.nominalWidthX, None)
    draw(pen)
    cs = pen.getCharString(private=private, globalSubrs=top.GlobalSubrs)
    bounds = BoundsPen(None)
    cs.draw(bounds)
    left, _, _, ymax = bounds.bounds
    font["hmtx"][name] = (1000, round(left))
    font["vmtx"][name] = (1000, round(font["VORG"].defaultVertOriginY - ymax))
    top.CharStrings.charStrings[name] = len(order)
    top.CharStrings.charStringsIndex.append(cs)
    top.FDSelect.append(fd)
    top.charset = order + [name]
    top.CIDCount = max(top.CIDCount, cid + 1)
    font.setGlyphOrder(top.charset)
    font["maxp"].numGlyphs = len(top.charset)
    if ord(char) > 0xffff and not any(t.format == 12 for t in font["cmap"].tables):
        for platform, encoding in [(0, 4), (3, 10)]:
            table = CmapSubtable.newSubtable(12)
            table.platformID, table.platEncID, table.language = platform, encoding, 0
            table.cmap = dict(cmap)
            font["cmap"].tables.append(table)
    for table in font["cmap"].tables:
        if table.isUnicode() and (table.format == 12 or table.format == 4 and ord(char) <= 0xffff):
            table.cmap[ord(char)] = name
    # 字型有改動時，原始檔的數位簽章不再適用於輸出副本。
    if "DSIG" in font:
        del font["DSIG"]


def add_pdf_glyphs(font):
    if font["head"].unitsPerEm != 1000:
        raise ValueError("只適用於本站每 em 1000 單位的 CFF 字型")
    for char, digits in [("¼", "14"), ("½", "12"), ("¾", "34")]:
        if ord(char) in font.getBestCmap():
            continue
        glyphs = font.getGlyphSet()

        def draw(pen):
            draw_symbol(pen, char)
            for digit, offset in zip(digits, [(18, 373), (677, 0)]):
                glyphs[font.getBestCmap()[ord(digit)]].draw(
                    TransformPen(pen, (.55, 0, 0, .52, *offset)))

        append_glyph(font, char, draw)
    for char in "☑⚔🛡":
        append_glyph(font, char, lambda pen: draw_symbol(pen, char))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("source", type=Path)
    parser.add_argument("output", type=Path)
    args = parser.parse_args()
    if args.source.resolve() == args.output.resolve():
        parser.error("請另存新檔，勿覆寫來源字型")
    with TTFont(args.source, recalcTimestamp=False) as face:
        add_pdf_glyphs(face)
        face.save(args.output)
