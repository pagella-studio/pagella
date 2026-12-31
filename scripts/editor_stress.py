"""Generate two deterministic desktop fixtures outside the repository (requires Pillow)."""
import math
from pathlib import Path
import sys
from PIL import Image, ImageDraw

def chart(path, seed):
    points = [(x, round(1080 + 780 * math.sin(x / (103 + seed % 80) + seed))) for x in range(0, 3840, 3)]
    if path.suffix == ".svg":
        coords = " ".join(f"{x},{y}" for x, y in points)
        path.write_text(f'<svg xmlns="http://www.w3.org/2000/svg" width="3840" height="2160"><rect width="100%" height="100%" fill="white"/><polyline stroke="#285681" stroke-width="12" fill="none" points="{coords}"/></svg>')
    else:
        with Image.new("RGB", (3840, 2160), "white") as image:
            draw = ImageDraw.Draw(image)
            draw.line(points, fill="#285681", width=12)
            draw.text((80, 80), str(seed), fill="black")
            image.save(path, quality=92)

def generate(root, n):
    root.mkdir(parents=True)
    paragraphs = []
    for i in range(100):
        paragraphs.append(f"## 第 {n + 1} 篇 第 {i+1} 节")
        for j in range(10):
            paragraphs.append(("井筒压力与温度变化随井深分段计算，记录各测点数据并校验压力恢复过程。" * 5)[:100])
            if j < 3:
                paragraphs.append(f"压力 $p_{{{i}}}={j+1} \\rho g h$。")
                name = f'plot{i}-{j}.' + ('svg' if j == 2 else 'jpg')
                chart(root / name, n*300 + i*3 + j)
                paragraphs.append(f"![压力曲线 {i}-{j}]({name})")
            if j in (4, 8):
                paragraphs.append(f"$$\nV_{{{i}}}=\\frac{{{j}\\pi}}{{4}}D^2 H\n$$")
                count = 80 if j == 4 and i % 5 == 0 else 8
                rows = ["|井号|深度|压力|温度|", "|---|---|---|---|"]
                rows.extend(f"|{i}-{j}|{k*10}|{k/5}|{20+k}|" for k in range(count))
                paragraphs.append("\n".join(rows))
    (root / "chapter.md").write_text("\n\n".join(paragraphs), encoding="utf8")

if __name__ == "__main__":
    for number in range(2):
        generate(Path(sys.argv[1]) / f"chapter-{number}", number)
