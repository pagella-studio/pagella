// Development-only replay for two mounted test editors. Generate documents
// with editor_stress.py and open chapter-0 and chapter-1 side by side.
// In the local dev WebView console run:
// await (await import("/scripts/editor_replay.mjs")).replay()
// Measures animation callback intervals, NOT OS input-to-present latency.
// The focused pane must already own the Ctrl+wheel handler.
export async function replay(root = document) {
  const views = [...root.querySelectorAll(".cm-editor.pg-live")].filter(el => el.clientHeight);
  const target = views.find(el => el.contains(document.activeElement)) ?? views[0];
  if (views.length !== 2) throw new Error("Expected two visible live editors");
  const scrollers = views.map(el => el.querySelector(".cm-scroller"));
  const samples = [];
  const measure = async (count, step) => {
    const times = [];
    let last = performance.now();
    for (let i = 0; i < count; i++) {
      await new Promise(requestAnimationFrame);
      if (views.some(el => !el.isConnected)) throw new Error("Editor detached");
      const now = performance.now();
      times.push(now - last);
      last = now;
      step(i);
    }
    times.sort((a, b) => a - b);
    return [0.5, 0.95, 0.99, 1].map(p => times[Math.ceil(p * count) - 1]);
  };
  for (let round = 0; round < 10; round++) {
    samples.push(await measure(120, i => {
      for (let j = 0; j < 5; j++) {
        const wheel = new WheelEvent("wheel", {
          ctrlKey: true, deltaY: i % 24 < 12 ? -60 : 60, bubbles: true, cancelable: true,
        });
        if (target.dispatchEvent(wheel)) throw new Error("Missing Ctrl+wheel handler");
      }
    }));
    await new Promise(resolve => setTimeout(resolve, 320));
  }
  const scroll = await measure(180, i => {
    for (const el of scrollers) el.scrollTop += i % 60 < 30 ? 320 : -320;
  });
  return { intervalMs: ["median", "p95", "p99", "max"], zoom: samples, scroll };
}

// Constant velocity comparison. Start each run from the same scroll offset.
// Read the starting positions together. Never read layout between pane writes.
export async function timedScroll(scrollers, { speed = 6400, distance = 9600, reverse = true } = {}) {
  if (!scrollers.length || !(speed > 0 && distance > 0 && Number.isFinite(speed + distance)))
    throw new RangeError("Expected a scroller, positive speed and distance");
  const origins = scrollers.map(el => el.scrollTop);
  const duration = 1000 * distance / speed * (reverse ? 2 : 1);
  const times = [];
  const start = await new Promise(requestAnimationFrame);
  let last = start;
  do {
    const now = await new Promise(requestAnimationFrame);
    times.push(now - last);
    last = now;
    const travel = Math.min(duration, now - start) * speed / 1000;
    const dy = reverse ? Math.min(travel, 2 * distance - travel) : travel;
    for (let i = 0; i < scrollers.length; i++) {
      if (!scrollers[i].isConnected) throw new Error("Editor detached");
      scrollers[i].scrollTop = origins[i] + dy;
    }
  } while (last - start < duration);
  times.sort((a, b) => a - b);
  return {
    frames: times.length,
    ms: [0.5, 0.95, 0.99, 1].map(p => times[Math.ceil(p * times.length) - 1]),
    over50: times.filter(t => t > 50).length,
  };
}
