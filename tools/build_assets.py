"""Build the static assets of the HistoSurg demo site.

Inputs (not in this repository):
  --movies  folder with the phantom recordings from the surgical microscope
            (Biopsie_simple_skull_brain.mov, Skull_with_brain.mov)
  --data    the `data/` folder of the team repository (pCLE frames of the tissue proxies)

Outputs: assets/*.jpg, assets/*.png and js/scenes.js (needs OpenCV, NumPy, Pillow, qrcode, ffmpeg)

Everything "clinical" produced here is scripted for the concept mock-up:
  * the lesion in the biopsy scene is an invented shape placed on the phantom,
  * the 5-ALA view is a colour transform of the red phantom structure,
  * the infiltration zone around that structure is smooth random noise.
"""
import argparse, base64, json, math, subprocess, tempfile
from pathlib import Path
import cv2, numpy as np
from PIL import Image, ImageDraw

ROOT = Path(__file__).resolve().parents[1]
W, H = 1280, 972
GW, GH = 160, 122                      # resolution of the hidden tissue maps (scene / 8)
RNG = np.random.default_rng(7)


def grab(movie, t):
    with tempfile.TemporaryDirectory() as d:
        p = Path(d) / "f.png"
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-ss", str(t), "-i", str(movie), "-frames:v", "1", str(p)], check=True)
        return cv2.imread(str(p))


def save_jpg(bgr, name, q=80):
    Image.fromarray(cv2.cvtColor(bgr, cv2.COLOR_BGR2RGB)).save(ROOT / "assets" / name, quality=q, optimize=True, progressive=True)


def b64grid(p):
    g = cv2.resize(p.astype(np.float32), (GW, GH), interpolation=cv2.INTER_AREA)
    return base64.b64encode(np.clip(g * 255, 0, 255).astype(np.uint8).tobytes()).decode()


def sigmoid(x):
    return 1 / (1 + np.exp(-np.clip(x, -40, 40)))


def smooth_noise(sigma, lo, hi):
    n = cv2.GaussianBlur(RNG.standard_normal((H, W)).astype(np.float32), (0, 0), sigma)
    n = (n - n.min()) / (n.max() - n.min())
    return lo + (hi - lo) * n


def polylines(mask, step=6, border=5):
    """Outline(s) of a binary mask as open polylines, cut where they touch the frame edge."""
    cs, _ = cv2.findContours(mask.astype(np.uint8), cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_NONE)
    out = []
    for c in cs:
        if cv2.contourArea(c) < 4000: continue
        pts = c[:, 0, :].astype(np.float32)
        # smooth the closed outline
        k = 15; pad = np.vstack([pts[-k:], pts, pts[:k]])
        ker = np.ones(2 * k + 1) / (2 * k + 1)
        sm = np.stack([np.convolve(pad[:, i], ker, mode="valid") for i in (0, 1)], 1)[::step]
        inside = (sm[:, 0] > border) & (sm[:, 0] < W - border) & (sm[:, 1] > border) & (sm[:, 1] < H - border)
        if inside.all():
            out.append(np.vstack([sm, sm[:1]]).round(1).tolist()); continue
        start = int(np.argmin(inside))                       # rotate so that we start outside
        sm = np.roll(sm, -start, axis=0); inside = np.roll(inside, -start)
        run = []
        for p, ok in zip(sm, inside):
            if ok: run.append(p.round(1).tolist())
            elif run:
                if len(run) > 4: out.append(run)
                run = []
        if len(run) > 4: out.append(run)
    return out


# ---------------------------------------------------------------- 5-ALA simulation (from the storyline build scripts)
def red_structure(f):
    hsv = cv2.cvtColor(f, cv2.COLOR_BGR2HSV).astype(np.float32); h, s_, v = hsv[..., 0], hsv[..., 1], hsv[..., 2]
    hue = np.clip(1 - np.minimum(h, 180 - h) / 14.0, 0, 1)
    red = hue * np.clip((s_ - 95) / 70.0, 0, 1) * np.clip((v - 28) / 30.0, 0, 1)
    hard = (red > 0.45).astype(np.uint8)
    hard = cv2.morphologyEx(hard, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9)))
    n, lab, st, _ = cv2.connectedComponentsWithStats(hard, 8)
    keep = np.zeros_like(hard)
    for j in range(1, n):
        if st[j][4] > 6000: keep[lab == j] = 1
    keep = cv2.morphologyEx(keep, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (31, 31)))
    keep = cv2.morphologyEx(keep, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (25, 25)))
    keep = (cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 4) > 0.5).astype(np.uint8)
    return keep, red


def blue_light(f, keep, red, infil):
    L = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0
    L = np.clip(L, 0, 1) ** 1.25
    out = np.dstack([np.clip(L * 235 + 14, 0, 255), L * 38 + 4, L * 78 + 8])          # B, G, R
    soft = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 6)
    core = np.clip(soft * (0.55 + 0.45 * red), 0, 1)
    halo = cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 30) * 0.5                 # vague fluorescence at the margin
    halo = halo + 0.16 * infil * (1 - soft)                                            # barely visible pink where tumour infiltrates
    speck = cv2.GaussianBlur(np.clip(red - keep, 0, 1), (0, 0), 2.0) * 0.35
    glow = np.clip(core + halo * (1 - core) + speck, 0, 1)[..., None]
    tex = (0.55 + 0.6 * cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(np.float32) / 255.0)[..., None]
    pink = np.array([150, 70, 255], np.float32) * np.clip(tex, 0, 1.25)
    return np.clip(out * (1 - glow) + pink * glow, 0, 255).astype(np.uint8)


# ---------------------------------------------------------------- scenes
def scene_margin(movies):
    f = grab(movies / "Skull_with_brain.mov", 41.3)
    keep, red = red_structure(f)
    outside = cv2.distanceTransform(1 - keep, cv2.DIST_L2, 5); inside = cv2.distanceTransform(keep, cv2.DIST_L2, 5)
    sd = outside - inside                                    # signed distance to the visible structure, + outside
    extent = smooth_noise(70, -4, 62)                         # how far tumour infiltrates beyond what glows (px)
    extent = np.clip(extent, 6, 58)
    sd_true = sd - extent
    p = sigmoid(-sd_true / 8.0)
    save_jpg(f, "margin_white.jpg")
    # what pCLE adds: the strip between the edge of the visible glow and the confirmed line (hatched, half resolution)
    filled = np.zeros_like(keep)                                # the glow without its inner holes
    cv2.drawContours(filled, cv2.findContours(keep, cv2.RETR_EXTERNAL, cv2.CHAIN_APPROX_SIMPLE)[0], -1, 1, -1)
    gain = ((sd_true < 12) & (filled == 0)).astype(np.float32)
    yy, xx = np.mgrid[0:H, 0:W]
    hatch = 0.45 + 0.55 * (((xx + yy) // 7) % 2)
    alpha = cv2.GaussianBlur(gain, (0, 0), 1.5) * hatch * 0.62
    rgba = np.dstack([np.full((H, W), 255), np.full((H, W), 61), np.full((H, W), 168), alpha * 255]).astype(np.uint8)
    Image.fromarray(rgba, "RGBA").resize((W // 2, H // 2), Image.LANCZOS).save(ROOT / "assets" / "margin_gain.png", optimize=True)
    gain_pct = int(round(100 * ((sd_true < 12).sum() / max(1, keep.sum()) - 1)))
    save_jpg(blue_light(f, keep, red, cv2.GaussianBlur(p.astype(np.float32), (0, 0), 10)), "margin_fl.jpg", 82)
    return dict(
        img="assets/margin_white.jpg", fl="assets/margin_fl.jpg", gain="assets/margin_gain.png", gain_pct=gain_pct,
        tumour=b64grid(p),
        visible=b64grid(cv2.GaussianBlur(keep.astype(np.float32), (0, 0), 5)),   # where the simulated fluorescence is solid
        line=polylines(sd_true < 12),                        # resection line: just on the clear side of the true edge
        band=polylines(sd < 34),                             # "where does it end?" zone drawn before anything is confirmed
        glow=polylines(sd < 0),
    ), (f, keep, p)


def blob_sd(cx, cy, R, harmonics):
    yy, xx = np.mgrid[0:H, 0:W].astype(np.float32)
    dx, dy = xx - cx, yy - cy
    th = np.arctan2(dy, dx); r = np.hypot(dx, dy)
    rr = np.ones_like(r)
    for k, a, ph in harmonics: rr += a * np.cos(k * th + ph)
    return r - R * rr


def scene_biopsy(movies):
    f = grab(movies / "Biopsie_simple_skull_brain.mov", 35.5)
    cx, cy = 470, 420                                         # centre of the invented lesion
    sd_t = blob_sd(cx, cy, 168, [(2, 0.16, 0.6), (3, 0.11, 2.1), (5, 0.06, 4.0)])
    sd_n = blob_sd(cx + 30, cy + 20, 66, [(2, 0.18, 1.9), (3, 0.10, 0.4)])
    p_n = sigmoid(-sd_n / 9.0)
    p_t = sigmoid(-sd_t / 12.0) * (1 - p_n)
    save_jpg(f, "biopsy.jpg")
    return dict(
        img="assets/biopsy.jpg", tumour=b64grid(p_t), necrosis=b64grid(p_n),
        target=dict(x=cx + 44, y=cy + 28, r=128),             # "planned target": its centre lies in the necrotic core
        demo=dict(healthy=[900, 590], tumour=[cx - 100, cy - 82]),
    ), (f, p_t, p_n)


# ---------------------------------------------------------------- pCLE sprites (real frames of the tissue proxies)
PROXY = dict(healthy=["t1v1", "t1v2_20261130_174306_671914"], tumour=["t4v1", "t4v2", "t4v3", "t4v4"], necrosis=["t3v1", "t3v2"])
N_FRAMES, CELL = 8, 320


def sprite(data, cls):
    frames = []
    dists = [0, 10, 20, 30, 40, 50, 60, 70]
    k = 0
    while len(frames) < N_FRAMES:
        sweep = PROXY[cls][k % len(PROXY[cls])]; d = dists[k // len(PROXY[cls])]
        p = data / sweep / "images" / f"round_001_distance_{d:03d}um" / f"round_001_distance_{d:03d}um.png"
        k += 1
        if not p.exists(): continue
        im = Image.open(p).convert("L")
        r = 148; c = im.width // 2
        frames.append(im.crop((c - r, c - r, c + r, c + r)).resize((CELL, CELL), Image.LANCZOS))
    sheet = Image.new("L", (CELL * N_FRAMES, CELL))
    for i, fr in enumerate(frames): sheet.paste(fr, (i * CELL, 0))
    sheet.save(ROOT / "assets" / f"pcle_{cls}.jpg", quality=82, optimize=True)


# ---------------------------------------------------------------- icons
def icons():
    S = 1024
    im = Image.new("RGB", (S, S), (9, 11, 34)); d = ImageDraw.Draw(im)
    c = S // 2
    d.ellipse((c - 300, c - 300, c + 300, c + 300), outline=(255, 61, 168), width=44)
    for ang in (0, 90, 180, 270):
        dx, dy = math.cos(math.radians(ang)), math.sin(math.radians(ang))
        d.line((c + dx * 350, c + dy * 350, c + dx * 440, c + dy * 440), fill=(255, 61, 168), width=44)
    d.ellipse((c - 92, c - 92, c + 92, c + 92), fill=(46, 214, 190))
    for s in (512, 192, 180):
        im.resize((s, s), Image.LANCZOS).save(ROOT / "assets" / f"icon-{s}.png", optimize=True)


def qr(url):
    import qrcode
    q = qrcode.QRCode(error_correction=qrcode.constants.ERROR_CORRECT_M, box_size=16, border=3)
    q.add_data(url); q.make(fit=True)
    q.make_image(fill_color=(9, 11, 34), back_color="white").save(ROOT / "assets" / "qr.png", optimize=True)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--movies", type=Path, required=True); ap.add_argument("--data", type=Path, required=True)
    ap.add_argument("--debug", type=Path)
    a = ap.parse_args()
    (ROOT / "assets").mkdir(exist_ok=True)
    margin, (mf, keep, mp) = scene_margin(a.movies)
    biopsy, (bf, pt, pn) = scene_biopsy(a.movies)
    for cls in PROXY: sprite(a.data, cls)
    icons()
    qr("https://glarki.github.io/HistoSurg/")
    scenes = dict(w=W, h=H, gw=GW, gh=GH, pcle=dict(frames=N_FRAMES, cell=CELL), biopsy=biopsy, margin=margin)
    (ROOT / "js" / "scenes.js").write_text(
        "// Generated by tools/build_assets.py. Hidden tissue maps of the mock-up scenes (scripted, not model output).\n"
        "window.HS_SCENES = " + json.dumps(scenes, separators=(",", ":")) + ";\n")
    if a.debug:
        a.debug.mkdir(exist_ok=True)
        dbg = mf.copy(); dbg[..., 2] = np.clip(dbg[..., 2] + 120 * mp, 0, 255)
        for pl, col in ((margin["line"], (190, 214, 46)), (margin["band"], (40, 176, 245)), (margin["glow"], (255, 255, 255))):
            for l in pl: cv2.polylines(dbg, [np.array(l, np.int32)], False, col, 3)
        cv2.imwrite(str(a.debug / "margin_dbg.jpg"), dbg)
        dbg = bf.copy().astype(np.float32)
        dbg[..., 0] = np.clip(dbg[..., 0] + 160 * pt, 0, 255); dbg[..., 1] = np.clip(dbg[..., 1] + 160 * pn, 0, 255)
        dbg = dbg.astype(np.uint8); t = biopsy["target"]
        cv2.circle(dbg, (t["x"], t["y"]), t["r"], (255, 255, 255), 3)
        cv2.imwrite(str(a.debug / "biopsy_dbg.jpg"), dbg)
    print("lines:", [len(l) for l in margin["line"]], "band:", [len(l) for l in margin["band"]])


if __name__ == "__main__":
    main()
