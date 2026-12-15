"""Build a probe that reports exact leader-line endpoints and label anchors.

Uses the browser's SVGGeometryElement.getPointAtLength() so we get true
absolute coordinates for every leader line, plus the raw x/y/style of every
text label (for rewriting them into clickable Chinese labels).
"""
import re
import sys

svg_path, out_html = sys.argv[1], sys.argv[2]

svg = open(svg_path, encoding="utf-8", errors="ignore").read()
svg = re.sub(r"<\?xml[^>]*\?>", "", svg)
svg = re.sub(r"<!DOCTYPE[^>]*>", "", svg)

html = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>probe2</title></head>
<body style="margin:0"><div id="out">pending</div>
""" + svg + """
<script>
(function(){
  const svg = document.querySelector('svg');
  const res = {viewBox: svg.getAttribute('viewBox'), lines: [], texts: [], art:null};
  for (const p of svg.querySelectorAll('#layer2 > path')) {
    const L = p.getTotalLength();
    const a = p.getPointAtLength(0);
    const b = p.getPointAtLength(L);
    res.lines.push({id: p.id, len: L,
      sx: a.x, sy: a.y, ex: b.x, ey: b.y,
      marker: p.getAttribute('marker-end') || (p.style.markerEnd||''),
      style: p.getAttribute('style') || ''});
  }
  for (const t of svg.querySelectorAll('#layer3 > text')) {
    res.texts.push({id: t.id, text: (t.textContent||'').trim(),
      x: parseFloat(t.getAttribute('x')), y: parseFloat(t.getAttribute('y')),
      style: t.getAttribute('style') || '',
      transform: t.getAttribute('transform') || '',
      fontsize: t.style.fontSize || null,
      family: t.style.fontFamily || null});
  }
  const img = svg.querySelector('#layer1 > image');
  if (img) {
    res.art = {x: parseFloat(img.getAttribute('x')), y: parseFloat(img.getAttribute('y')),
      w: parseFloat(img.getAttribute('width')), h: parseFloat(img.getAttribute('height')),
      href: (img.getAttribute('xlink:href')||'').slice(0,40)};
  }
  document.getElementById('out').textContent = JSON.stringify(res);
})();
</script></body></html>"""

open(out_html, "w", encoding="utf-8").write(html)
print(f"wrote {out_html}")
