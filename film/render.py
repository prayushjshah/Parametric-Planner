"""Record the film stage frame by frame.

    python -P film/render.py --stills 5,15,30      review PNGs in film/build/stills/
    python -P film/render.py                       full video -> film/build/video.mp4

Needs the planner served at http://localhost:8767/ (python -m http.server 8767
--directory parametric_planner). Uses the installed Microsoft Edge.
"""
import argparse
import json
import os
import subprocess
import time

import imageio_ffmpeg
from playwright.sync_api import sync_playwright

HERE = os.path.dirname(os.path.abspath(__file__))
BUILD = os.path.join(HERE, "build")
URL = "http://localhost:8767/film/stage.html"
FPS = 30


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--stills", default="")
    ap.add_argument("--until", type=float, default=None)
    ap.add_argument("--scale", type=float, default=2.0, help="device scale (supersampling)")
    a = ap.parse_args()
    stills = sorted(float(x) for x in a.stills.split(",") if x.strip())
    os.makedirs(os.path.join(BUILD, "stills"), exist_ok=True)
    with sync_playwright() as p:
        b = p.chromium.launch(channel="msedge", args=["--disable-gpu-vsync", "--force-color-profile=srgb"])
        ctx = b.new_context(viewport={"width": 1920, "height": 1080}, device_scale_factor=a.scale)
        ctx.add_init_script(path=os.path.join(HERE, "vclock.js"))
        pg = ctx.new_page()
        errors = []
        pg.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
        pg.on("pageerror", lambda e: errors.append(str(e)))
        pg.goto(URL)
        pg.wait_for_function("window.__ready === true", timeout=60000)
        dur = pg.evaluate("window.__duration")
        end = min(dur, a.until or dur, (max(stills) + 0.05) if stills else dur)
        n = int(round(end * FPS))
        ff = None
        if not stills:
            out = os.path.join(BUILD, "video.mp4")
            ff = subprocess.Popen([imageio_ffmpeg.get_ffmpeg_exe(), "-y", "-loglevel", "error",
                                   "-f", "image2pipe", "-framerate", str(FPS), "-c:v", "mjpeg", "-i", "-",
                                   "-vf", "scale=in_range=pc:out_range=tv:out_color_matrix=bt709,format=yuv420p", "-c:v", "libx264", "-preset", "slow", "-crf", "15",
                                   "-colorspace", "bt709", "-color_primaries", "bt709", "-color_trc", "bt709", "-color_range", "tv",
                                   "-movflags", "+faststart", out], stdin=subprocess.PIPE)
        t0 = time.time()
        want = list(stills)
        for f in range(n):
            t = f / FPS
            pg.evaluate("t => window.__frame(t)", t)
            if ff:
                ff.stdin.write(pg.screenshot(type="jpeg", quality=95, scale="css"))
            elif want and t + 1e-6 >= want[0]:
                path = os.path.join(BUILD, "stills", "t%06.2f.png" % want[0])
                pg.screenshot(path=path, scale="css")
                print("still", path)
                want.pop(0)
            if f % 150 == 0:
                el = time.time() - t0
                print("frame %d/%d  t=%.1fs  %.1f fps" % (f, n, t, (f + 1) / max(el, 1e-6)), flush=True)
        if ff:
            ff.stdin.close()
            ff.wait()
        json.dump(pg.evaluate("window.__clicks()"), open(os.path.join(BUILD, "clicks.json"), "w"))
        if errors:
            print("page errors:", *errors[:12], sep="\n  ")
        b.close()
    print("done in %.0fs" % (time.time() - t0))


if __name__ == "__main__":
    main()
