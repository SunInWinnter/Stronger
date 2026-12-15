"""Build a self-contained probe HTML with the SVG inlined.

Edge's headless --dump-dom then reports exact getBBox() geometry, which we
need to fix the clipped viewBox and to place clickable hotspots exactly.
"""
import re
import sys

svg_path, out_html = sys.argv[1], sys.argv[2]

svg = open(svg_path, encoding="utf-8", errors="ignore").read()
# strip the XML prolog / doctype so it can be inlined in HTML
svg = re.sub(r"<\?xml[^>]*\?>", "", svg)
svg = re.sub(r"<!DOCTYPE[^>]*>", "", svg)

html = """<!DOCTYPE html>
<html><head><meta charset="utf-8"><title>probe</title></head>
<body style="margin:0">
<div id="out">pending</div>
""" + svg + """
<script>
(function(){
  const svg = document.querySelector('svg');
  const res = {viewBox: svg.getAttribute('viewBox'),
               width: svg.getAttribute('width'),
               height: svg.getAttribute('height'),
               layers: [], texts: [], lines: []};
  for (const g of svg.querySelectorAll('g[id^="layer"]')) {
    let b = null;
    try { b = g.getBBox(); } catch(e) {}
    res.layers.push({id: g.id, label: g.getAttribute('inkscape:label'),
      display: g.getAttribute('style') || '', transform: g.getAttribute('transform'),
      bbox: b ? {x:b.x,y:b.y,w:b.width,h:b.height} : null,
      nPaths: g.querySelectorAll(':scope > path').length,
      nTexts: g.querySelectorAll(':scope > text').length,
      nImages: g.querySelectorAll(':scope > image').length});
  }
  // absolute bboxes for texts (layer3) and leader lines (layer2)
  for (const t of svg.querySelectorAll('#layer3 > text')) {
    const b = t.getBBox();
    res.texts.push({id: t.id, text: (t.textContent||'').trim(),
      x: b.x, y: b.y, w: b.width, h: b.height,
      transform: t.getAttribute('transform') || ''});
  }
  for (const p of svg.querySelectorAll('#layer2 > path')) {
    const b = p.getBBox();
    const d = p.getAttribute('d') || '';
    // endpoint of the leader = last coordinate pair in the path data
    const nums = (d.match(/-?\\d*\\.?\\d+(?:[eE][-+]?\\d+)?/g) || []).map(Number);
    let ex = null, ey = null;
    if (nums.length >= 2) { ex = nums[nums.length-2]; ey = nums[nums.length-1]; }
    res.lines.push({id: p.id, d: d.slice(0,200),
      x: b.x, y: b.y, w: b.width, h: b.height, ex: ex, ey: ey,
      transform: p.getAttribute('transform') || ''});
  }
  document.getElementById('out').textContent = JSON.stringify(res);
})();
</script></body></html>"""

open(out_html, "w", encoding="utf-8").write(html)
print(f"wrote {out_html} ({len(html):,} chars)")
