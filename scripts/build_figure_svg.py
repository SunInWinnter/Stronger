"""Generate the segmented muscle-plate figure SVGs for the Stronger app.

Body built from separate outlined muscle plates over a continuous body
silhouette (like the user's reference drawing). Bald neutral head, no hair.

Outputs (assets/figures/):
  figure-ant.svg         front view (labels + leader lines)
  figure-post.svg        back view
  figure-silhouette.svg  body-only silhouette
  figure-side.svg        side profile, cropped to the body (prism face)
"""
import os
import re
import sys

sys.stdout.reconfigure(encoding="utf-8")
HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
OUT = os.path.join(ROOT, "assets", "figures")
os.makedirs(OUT, exist_ok=True)

LINE = "#474c54"
FILL = "#fcfdfe"
LABEL_FILL = "#ffffff"
LABEL_TEXT = "#2f3339"

VB_W, VB_H = 1180, 1660
CX = 590
LABEL_H = 54
LABEL_RX = 14
FONT_SIZE = 30


def text_w(s):
    w = 0
    for ch in s:
        w += FONT_SIZE if ord(ch) > 0x2E80 else FONT_SIZE * 0.52
    return int(w) + 40


def mirror_path(d):
    tokens = re.findall(r"[MLCQZmlcqz]|-?\d+(?:\.\d+)?", d)
    out = []
    i = 0
    while i < len(tokens):
        t = tokens[i]
        if t in "MLCQZmlcqz":
            out.append(t)
            i += 1
            continue
        x = float(tokens[i]); y = float(tokens[i + 1])
        out.append(f"{2 * CX - x:.1f}"); out.append(f"{y:.1f}")
        i += 2
    return " ".join(out)


def head_neck():
    return (f'<ellipse cx="{CX}" cy="128" rx="68" ry="84" fill="{FILL}" '
            f'stroke="{LINE}" stroke-width="4"/>'
            f'<path d="M556 206 L624 206 L628 272 L552 272 Z" fill="{FILL}" '
            f'stroke="{LINE}" stroke-width="4"/>')


def body_outline():
    """Continuous body shape behind the muscle plates (torso/arms/legs)."""
    s = []
    a = s.append
    a(f'<path d="M452 302 C 474 280 520 268 590 268 C 660 268 706 280 728 302 '
      f'L 704 470 L 690 700 L 686 838 C 662 866 640 878 590 878 '
      f'C 540 878 518 866 494 838 L 490 700 L 476 470 Z" '
      f'fill="{FILL}" stroke="{LINE}" stroke-width="4" stroke-linejoin="round"/>')

    def capsule(x1, y1, x2, y2, w):
        a(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{LINE}" '
          f'stroke-width="{w + 8}" stroke-linecap="round"/>')
        a(f'<line x1="{x1}" y1="{y1}" x2="{x2}" y2="{y2}" stroke="{FILL}" '
          f'stroke-width="{w}" stroke-linecap="round"/>')

    for sx in (1, -1):
        capsule(CX + sx * 178, 322, CX + sx * 196, 600, 66)
        capsule(CX + sx * 196, 600, CX + sx * 212, 880, 54)
        capsule(CX + sx * 64, 860, CX + sx * 64, 1215, 132)
        capsule(CX + sx * 64, 1215, CX + sx * 58, 1450, 96)
    return "\n  ".join(s)


FRONT = [
    ("sternocleidomastoid", "胸锁乳突肌", (562, 240), (190, 150),
     ['M566 210 L550 262 L572 266 L580 224 Z',
      'M614 210 L630 262 L608 266 L600 224 Z'], False),
    ("traps", "斜方肌", (590, 292), (190, 212),
     ['M556 262 L624 262 L700 300 L660 320 L590 300 L520 320 L480 300 Z'], False),
    ("deltoids", "三角肌", (404, 330), (190, 300),
     ['M452 276 C 420 282 392 306 386 344 C 380 384 396 420 424 430 '
      'C 446 424 458 400 460 368 C 462 330 458 296 452 276 Z'], True),
    ("pectorals", "胸大肌", (500, 360), (190, 400),
     ['M584 288 C 552 280 508 284 480 296 C 458 306 446 330 448 362 '
      'C 452 402 486 440 530 452 C 560 458 582 450 584 432 Z'], True),
    ("serratus", "前锯肌", (676, 470), (990, 452),
     ['M470 424 L500 436 L496 458 L466 446 Z',
      'M464 462 L494 474 L490 496 L460 484 Z',
      'M458 500 L488 512 L484 534 L454 522 Z'], True),
    ("biceps", "肱二头肌", (430, 480), (190, 500),
     ['M442 352 C 418 396 408 470 410 540 C 412 590 420 626 428 648 '
      'L 456 638 C 462 592 462 512 456 452 C 452 408 448 372 442 352 Z'], True),
    ("obliques", "腹斜肌", (496, 640), (190, 612),
     ['M468 500 C 456 552 454 620 458 682 C 462 738 474 772 486 794 '
      'L 528 782 L 524 620 L 526 500 Z'], True),
    ("abs", "腹直肌", (590, 640), (990, 640),
     ['M528 458 L652 458 L648 640 L640 790 C 590 806 540 790 532 640 Z'], False),
    ("forearms", "前臂肌群", (428, 760), (190, 730),
     ['M428 654 C 410 704 402 772 404 832 C 406 868 412 890 420 902 '
      'L 446 892 C 452 858 456 802 454 742 C 452 694 444 668 428 654 Z'], True),
    ("hip_flexors", "髋屈肌", (532, 812), (190, 850),
     ['M520 800 C 548 804 558 826 556 852 C 554 874 536 882 520 874 '
      'C 508 848 510 818 520 800 Z'], True),
    ("adductors", "内收肌", (566, 960), (990, 930),
     ['M548 884 L586 884 L584 1030 L556 1022 Z'], True),
    ("quads", "股四头肌", (524, 1040), (990, 1050),
     ['M480 840 C 462 900 456 985 458 1060 C 460 1130 470 1185 480 1215 '
      'L 572 1215 C 586 1160 592 1085 592 1000 C 592 915 582 858 570 832 Z'], True),
]

BACK = [
    ("upper_back", "上背部", (546, 596), (190, 560),
     ['M520 556 L660 556 L652 648 L528 648 Z'], False),
    ("traps", "斜方肌", (590, 340), (990, 258),
     ['M590 258 C 550 330 512 404 492 462 L 590 566 L 688 462 '
      'C 668 404 630 330 590 258 Z'], False),
    ("rhomboids", "菱形肌", (626, 404), (990, 378),
     ['M538 360 L574 360 L574 452 L538 452 Z',
      'M606 360 L642 360 L642 452 L606 452 Z'], False),
    ("rotator_cuff", "肩袖", (676, 366), (990, 500),
     ['M512 288 C 542 288 554 308 552 332 C 548 356 528 364 512 358 '
      'C 502 334 504 302 512 288 Z'], True),
    ("deltoids", "三角肌", (404, 330), (190, 296),
     ['M452 276 C 420 282 392 306 386 344 C 380 384 396 420 424 430 '
      'C 446 424 458 400 460 368 C 462 330 458 296 452 276 Z'], True),
    ("triceps", "肱三头肌", (430, 480), (190, 420),
     ['M442 352 C 418 396 408 470 410 540 C 412 590 420 626 428 648 '
      'L 456 638 C 462 592 462 512 456 452 C 452 408 448 372 442 352 Z'], True),
    ("forearms", "前臂肌群", (428, 760), (190, 712),
     ['M428 654 C 410 704 402 772 404 832 C 406 868 412 890 420 902 '
      'L 446 892 C 452 858 456 802 454 742 C 452 694 444 668 428 654 Z'], True),
    ("lats", "背阔肌", (668, 600), (990, 660),
     ['M496 470 C 530 496 550 546 554 610 L 558 690 L 512 668 '
      'C 488 620 484 536 496 470 Z'], True),
    ("abductors", "外展肌", (486, 930), (190, 900),
     ['M492 856 L534 872 L530 1010 L488 992 Z'], True),
    ("glutes", "臀大肌", (630, 860), (990, 850),
     ['M586 762 C 542 758 506 788 502 844 C 498 898 526 930 566 936 '
      'C 586 938 586 916 586 892 Z'], True),
    ("hamstrings", "腘绳肌", (636, 1060), (990, 1060),
     ['M510 912 C 488 956 484 1030 490 1100 L 504 1212 L 560 1212 '
      'C 572 1130 572 1040 560 962 Z'], True),
]


def extras():
    """Shared parts: knees, calves, feet, hands."""
    s = []
    a = s.append
    for sx in (1, -1):
        a(f'<ellipse cx="{CX + sx * 63}" cy="1230" rx="42" ry="17" '
          f'fill="#eef0f4" stroke="{LINE}" stroke-width="4"/>')
        a(f'<path d="M{CX + sx * 98} 1244 C {CX + sx * 72} 1292 {CX + sx * 72} 1342 '
          f'{CX + sx * 76} 1388 C {CX + sx * 78} 1416 {CX + sx * 84} 1436 '
          f'{CX + sx * 92} 1450 L {CX + sx * 160} 1450 '
          f'C {CX + sx * 170} 1424 {CX + sx * 174} 1368 {CX + sx * 172} 1308 '
          f'C {CX + sx * 170} 1254 {CX + sx * 162} 1238 {CX + sx * 152} 1240 Z" '
          f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
        a(f'<path d="M{CX + sx * 92} 1466 L{CX + sx * 172} 1466 '
          f'L{CX + sx * 180} 1500 Q {CX + sx * 182} 1516 {CX + sx * 162} 1516 '
          f'L{CX + sx * 88} 1516 Q {CX + sx * 74} 1512 {CX + sx * 76} 1496 Z" '
          f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
        a(f'<ellipse cx="{CX + sx * 213}" cy="922" rx="25" ry="42" '
          f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    return "\n  ".join(s)


def render_muscle(m):
    key, zh, dot, label, paths, mirror = m
    body = "".join(f'<path d="{p}"/>' for p in paths)
    if mirror:
        body += "".join(f'<path d="{mirror_path(p)}"/>' for p in paths)
    lx, ly = label
    w = text_w(zh)
    rx = lx - w / 2
    ry = ly - LABEL_H / 2
    edge_x = rx if dot[0] > lx else rx + w
    return f'''  <g class="ms" data-key="{key}">
    <g class="patch" fill="{FILL}" stroke="{LINE}" stroke-width="4"
       stroke-linejoin="round" stroke-linecap="round">{body}</g>
    <line class="lead" x1="{dot[0]}" y1="{dot[1]}" x2="{edge_x:.0f}" y2="{ly:.0f}"/>
    <circle class="dot" cx="{dot[0]}" cy="{dot[1]}" r="9"/>
    <g class="lab">
      <rect x="{rx:.0f}" y="{ry:.0f}" width="{w}" height="{LABEL_H}" rx="{LABEL_RX}"
            fill="{LABEL_FILL}" stroke="#d6dae1" stroke-width="1.5"/>
      <text x="{lx:.0f}" y="{ly + 10:.0f}" text-anchor="middle" fill="{LABEL_TEXT}"
            font-size="{FONT_SIZE}" font-weight="600">{zh}</text>
    </g>
  </g>'''


def render_svg(muscles):
    parts = [head_neck(), body_outline()] + [render_muscle(m) for m in muscles] + [extras()]
    body = "\n  ".join("  " + p for p in parts)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {VB_W} {VB_H}" class="fig-svg">
  <g class="figure">
{body}
  </g>
</svg>'''


def render_silhouette():
    s = []
    a = s.append
    a(f'<ellipse cx="{CX}" cy="128" rx="70" ry="86" fill="#e6eaf2"/>')
    a(f'<path d="M554 206 L626 206 L630 274 L550 274 Z" fill="#e6eaf2"/>')
    a(f'<path d="M452 282 C 510 262 670 262 728 282 L 716 470 L 690 720 '
      f'L 686 840 C 650 862 530 862 494 840 L 490 720 L 464 470 Z" fill="#e6eaf2"/>')
    for sx in (1, -1):
        a(f'<path d="M{CX + sx * 140} 300 C {CX + sx * 96} 330 {CX + sx * 74} 430 '
          f'{CX + sx * 72} 540 L {CX + sx * 58} 900 L {CX + sx * 96} 930 '
          f'L {CX + sx * 128} 800 L {CX + sx * 150} 560 L {CX + sx * 162} 400 Z" '
          f'fill="#e6eaf2"/>')
        a(f'<path d="M{CX + sx * 90} 840 L {CX + sx * 176} 840 L {CX + sx * 170} 1220 '
          f'L {CX + sx * 166} 1460 L {CX + sx * 80} 1460 L {CX + sx * 74} 1220 Z" '
          f'fill="#e6eaf2"/>')
        a(f'<path d="M{CX + sx * 72} 1460 L {CX + sx * 178} 1460 L {CX + sx * 186} 1508 '
          f'L {CX + sx * 64} 1508 Z" fill="#e6eaf2"/>')
    body = "\n  ".join("  " + p for p in s)
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {VB_W} {VB_H}" class="fig-svg">
  <g class="figure">
{body}
  </g>
</svg>'''


def render_side():
    """Side profile (facing right), decorative — used as a prism face."""
    s = []
    a = s.append
    a(f'<path d="M596 58 C 648 56 678 96 678 148 C 678 188 656 214 632 224 '
      f'L 604 224 C 582 210 570 180 570 148 C 570 100 582 68 596 58 Z" '
      f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    a(f'<circle cx="608" cy="152" r="13" fill="#eef0f4" stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M588 220 L642 220 L648 282 L596 282 Z" fill="{FILL}" '
      f'stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M596 280 C 644 286 664 322 668 384 L 672 500 '
      f'C 674 580 670 660 662 740 L 654 818 '
      f'C 672 846 668 892 640 906 C 616 916 588 906 574 886 '
      f'L 556 800 C 538 722 532 642 534 560 L 536 468 C 538 378 548 318 570 292 Z" '
      f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M662 356 C 682 386 682 430 668 462 L 640 462 L 636 356 Z" '
      f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M652 470 C 664 520 664 600 654 672 L 618 672 L 620 470 Z" '
      f'fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    a(f'<line x1="600" y1="300" x2="596" y2="640" stroke="{LINE}" stroke-width="70" stroke-linecap="round"/>')
    a(f'<line x1="600" y1="300" x2="596" y2="640" stroke="{FILL}" stroke-width="62" stroke-linecap="round"/>')
    a(f'<line x1="596" y1="640" x2="604" y2="880" stroke="{LINE}" stroke-width="58" stroke-linecap="round"/>')
    a(f'<line x1="596" y1="640" x2="604" y2="880" stroke="{FILL}" stroke-width="50" stroke-linecap="round"/>')
    a(f'<path d="M556 872 C 540 916 534 1000 538 1080 L 546 1190 '
      f'C 550 1222 572 1236 594 1230 L 614 1188 '
      f'C 624 1104 624 1002 616 930 Z" fill="{FILL}" stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M562 1244 C 548 1290 546 1350 552 1404 L 562 1452 '
      f'L 604 1452 C 616 1408 618 1338 610 1276 Z" fill="{FILL}" '
      f'stroke="{LINE}" stroke-width="4"/>')
    a(f'<path d="M550 1462 L 612 1462 L 646 1508 L 546 1508 Z" fill="{FILL}" '
      f'stroke="{LINE}" stroke-width="4"/>')
    body = "\n  ".join("  " + p for p in s)
    # 裁掉两侧空白：侧面只保留人体范围，使其在窄面片上铺满
    return f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="505 40 190 1485" class="fig-svg">
  <g class="figure">
{body}
  </g>
</svg>'''


def main():
    p1 = os.path.join(OUT, "figure-ant.svg")
    p2 = os.path.join(OUT, "figure-post.svg")
    p3 = os.path.join(OUT, "figure-silhouette.svg")
    p4 = os.path.join(OUT, "figure-side.svg")
    open(p1, "w", encoding="utf-8").write(render_svg(FRONT))
    open(p2, "w", encoding="utf-8").write(render_svg(BACK))
    open(p3, "w", encoding="utf-8").write(render_silhouette())
    open(p4, "w", encoding="utf-8").write(render_side())
    for p in (p1, p2, p3, p4):
        print("wrote", os.path.basename(p), os.path.getsize(p), "bytes")
    print("front:", len(FRONT), "back:", len(BACK))


if __name__ == "__main__":
    main()
