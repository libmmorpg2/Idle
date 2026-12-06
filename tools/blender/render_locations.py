"""Рендер параллакс-слоёв локаций в Blender (bpy).

Запуск (нужен пакет bpy из PyPI или Blender в фоне):
    python tools/blender/render_locations.py [out_dir] [theme_index ...]
    blender -b -P tools/blender/render_locations.py -- [out_dir] [theme_index ...]

Для каждой из 5 тем рендерятся три бесшовных по горизонтали слоя
(ширина 480 игровых единиц, картинка в 2x, 960 px):
    far.png    дальний план, 150 ед. в высоту, низ на линии земли GY+10
    mid.png    средний план, 140 ед., низ на GY+10
    ground.png земля, 160 ед., верх на GY-14 (дальний край земли = GY)
Вся геометрия строится кодом, внешних ассетов нет.
"""
import math, os, random, sys

import bpy
from mathutils import Vector

W = 480.0          # ширина тайла в игровых единицах
PX = 2             # пикселей на единицу
OUT = 'public/assets/img/loc'

# цвета тем из public/js/world/themes.js (+ свои акценты для 3D)
THEMES = [
    dict(id='forest', sky=['#08060f', '#1d1233', '#4a2a63'], moon='#efe2ff', far='#1a1029', far2='#2a1a3e',
         ground='#151021', lip='#3a2752', fog='#3c2560',
         rock='#3a3048', bark='#2a1c2a', leaf='#1f3a34', leaf2='#2c2450', grass='#2e4a3c', glow='#7af0c8', glow2='#c8ff6a'),
    dict(id='ash', sky=['#0d0b10', '#27212b', '#5c4b4c'], moon='#ece2d2', far='#221c24', far2='#302830',
         ground='#1b1819', lip='#3c3536', fog='#4a3c3c',
         rock='#3a3436', bark='#2a2424', leaf='#3a3030', leaf2='#3a3030', grass='#3e3834', glow='#ff7a2a', glow2='#ffcf6a'),
    dict(id='moon', sky=['#050816', '#12204a', '#3b4f92'], moon='#e1eaff', far='#111a38', far2='#1a2650',
         ground='#131726', lip='#2b3556', fog='#24346a',
         rock='#3a4466', bark='#22283e', leaf='#1c2c48', leaf2='#24345a', grass='#24365a', glow='#8fc1ff', glow2='#d8e8ff'),
    dict(id='shadow', sky=['#0b0513', '#2a0e3e', '#5d2a72'], moon='#f2cbff', far='#1e0a2c', far2='#2c1240',
         ground='#170c1d', lip='#3c1f49', fog='#3e1856',
         rock='#2e1a3c', bark='#24142e', leaf='#2a1240', leaf2='#3a1a58', grass='#3a1e52', glow='#c87aff', glow2='#43d6a8'),
    dict(id='blood', sky=['#0e0406', '#3a0a12', '#6e1a22'], moon='#ffc0b0', far='#260810', far2='#3a1018',
         ground='#1a0a0c', lip='#4a1a1c', fog='#4a1018',
         rock='#3a1c1e', bark='#2a1214', leaf='#3a2a1a', leaf2='#4a2a20', grass='#3e2a1c', glow='#ff4a3a', glow2='#ff9a6a'),
]


GK = {'forest': 1.0, 'ash': 0.7, 'moon': 0.95, 'shadow': 0.75, 'blood': 0.75}


def lin(h):
    h = h.lstrip('#')
    c = [int(h[i:i + 2], 16) / 255 for i in (0, 2, 4)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c) + (1.0,)


def mix(a, b, t):
    return tuple(a[i] * (1 - t) + b[i] * t for i in range(4))


def scale(a, s):
    return (a[0] * s, a[1] * s, a[2] * s, 1.0)


# ---------------------------------------------------------------- периодический шум
class PNoise:
    """Сумма синусов с целыми частотами по X: шум бесшовен с периодом W."""

    def __init__(self, rnd, base, octaves=5, ydep=0.0):
        self.t = []
        for o in range(octaves):
            n = base * (2 ** o) + rnd.randint(0, base)
            for _ in range(2):
                self.t.append((n, rnd.uniform(-1, 1) * ydep * (1 + o), rnd.uniform(0, 6.283), 0.55 ** o))
        self.norm = sum(a for *_, a in self.t)

    def __call__(self, x, y=0.0):
        s = 0.0
        for n, ky, ph, a in self.t:
            s += a * math.sin(6.2831853 * n * x / W + ky * y + ph)
        return s / self.norm  # ~[-1,1]


class VNoise:
    """Изотропный value-noise (fbm), бесшовный по X с периодом W."""

    def __init__(self, rnd, cells, octaves=4):
        self.oct = []
        for o in range(octaves):
            n = cells * 2 ** o
            self.oct.append((n, {}, rnd.randint(0, 1 << 30), 0.5 ** o))
        self.norm = sum(a for *_, a in self.oct)

    @staticmethod
    def _h(i, j, seed):
        h = (i * 374761393 + j * 668265263 + seed * 2246822519) & 0xffffffff
        h = ((h ^ (h >> 13)) * 1274126177) & 0xffffffff
        return (h & 0xffff) / 32767.5 - 1

    def __call__(self, x, y):
        s = 0.0
        for n, _, seed, a in self.oct:
            cs = W / n
            fx, fy = x / cs, y / cs
            i, j = math.floor(fx), math.floor(fy)
            tx, ty = fx - i, fy - j
            tx, ty = tx * tx * (3 - 2 * tx), ty * ty * (3 - 2 * ty)
            g = lambda a_, b_: self._h(a_ % n, b_, seed)
            v0 = g(i, j) * (1 - tx) + g(i + 1, j) * tx
            v1 = g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx
            s += a * (v0 * (1 - ty) + v1 * ty)
        return s / self.norm


# ---------------------------------------------------------------- сборка мешей
class MB:
    def __init__(self):
        self.v, self.f, self.c = [], [], []

    def add(self, verts, faces, col=None):
        """col: None (белый), (r,g,b) на весь кусок или функция (x,y,z)->(r,g,b)."""
        o = len(self.v)
        self.v += verts
        self.f += [tuple(i + o for i in fc) for fc in faces]
        if col is None:
            col = (1.0, 1.0, 1.0)
        self.c += [col(*v) if callable(col) else col for v in verts]

    def obj(self, name, mat, copies=True):
        if not self.f:
            return
        offs = (-W, 0.0, W) if copies else (0.0,)
        verts, faces, cols = [], [], []
        for dx in offs:
            o = len(verts)
            verts += [(x + dx, y, z) for x, y, z in self.v]
            faces += [tuple(i + o for i in fc) for fc in self.f]
            cols += self.c
        me = bpy.data.meshes.new(name)
        me.from_pydata(verts, [], faces)
        ca = me.color_attributes.new('col', 'FLOAT_COLOR', 'POINT')
        for i, c in enumerate(cols):
            ca.data[i].color = (c[0], c[1], c[2], 1.0)
        me.validate()
        ob = bpy.data.objects.new(name, me)
        ob.data.materials.append(mat)
        bpy.context.scene.collection.objects.link(ob)
        return ob


def frustum(cx, cy, z0, r0, z1, r1, segs=7, jit=0.0, rnd=None, rot=0.0, top=True):
    vs, fs = [], []
    for k, (z, r) in enumerate(((z0, r0), (z1, r1))):
        for i in range(segs):
            a = rot + 6.2831853 * i / segs
            j = 1 + (rnd.uniform(-jit, jit) if jit else 0)
            vs.append((cx + math.cos(a) * r * j, cy + math.sin(a) * r * j, z))
    for i in range(segs):
        n = (i + 1) % segs
        fs.append((i, n, segs + n, segs + i))
    if r1 < 1e-3:
        vs = vs[:segs] + [(cx, cy, z1)]
        fs = [(i, (i + 1) % segs, segs) for i in range(segs)]
    elif top:
        fs.append(tuple(range(2 * segs - 1, segs - 1, -1)))
    return vs, fs


def tube(p0, p1, r0, r1, segs=5):
    """Цилиндр между точками (для веток)."""
    dx, dy, dz = (p1[i] - p0[i] for i in range(3))
    L = math.sqrt(dx * dx + dy * dy + dz * dz) or 1e-6
    d = (dx / L, dy / L, dz / L)
    up = (0, 0, 1) if abs(d[2]) < 0.9 else (1, 0, 0)
    u = (d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0])
    ul = math.sqrt(sum(c * c for c in u))
    u = tuple(c / ul for c in u)
    v = (d[1] * u[2] - d[2] * u[1], d[2] * u[0] - d[0] * u[2], d[0] * u[1] - d[1] * u[0])
    vs, fs = [], []
    for p, r in ((p0, r0), (p1, r1)):
        for i in range(segs):
            a = 6.2831853 * i / segs
            c, s = math.cos(a) * r, math.sin(a) * r
            vs.append(tuple(p[k] + u[k] * c + v[k] * s for k in range(3)))
    for i in range(segs):
        n = (i + 1) % segs
        fs.append((i, n, segs + n, segs + i))
    fs.append(tuple(range(2 * segs - 1, segs - 1, -1)))
    return vs, fs


def blob(cx, cy, cz, rx, ry, rz, rnd, jit=0.25, rings=4, segs=7):
    """Камень/куст: низкополигональная сфера с шумом."""
    vs, fs = [(cx, cy, cz - rz)], []
    for r in range(1, rings):
        th = math.pi * r / rings
        for i in range(segs):
            ph = 6.2831853 * (i + 0.5 * (r % 2)) / segs
            j = 1 + rnd.uniform(-jit, jit)
            vs.append((cx + math.sin(th) * math.cos(ph) * rx * j, cy + math.sin(th) * math.sin(ph) * ry * j,
                       cz - math.cos(th) * rz * j))
    vs.append((cx, cy, cz + rz * (1 + rnd.uniform(-jit, jit) * 0.5)))
    top = len(vs) - 1
    for i in range(segs):
        fs.append((0, 1 + (i + 1) % segs, 1 + i))
    for r in range(rings - 2):
        a, b = 1 + r * segs, 1 + (r + 1) * segs
        for i in range(segs):
            n = (i + 1) % segs
            fs.append((a + i, a + n, b + n, b + i))
    a = 1 + (rings - 2) * segs
    for i in range(segs):
        fs.append((a + i, a + (i + 1) % segs, top))
    return vs, fs


def box(cx, cy, z0, w, d, h, rz=0.0):
    c, s = math.cos(rz), math.sin(rz)
    pts = [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
    vs = [(cx + x * c - y * s, cy + x * s + y * c, z) for z in (z0, z0 + h) for x, y in pts]
    fs = [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]
    return vs, fs


def heightfield(x0, x1, y0, y1, step, fn, ystep=None):
    ystep = ystep or step
    nx = int(round((x1 - x0) / step)) + 1
    ny = int(round((y1 - y0) / ystep)) + 1
    vs, fs = [], []
    for j in range(ny):
        y = y0 + j * ystep
        for i in range(nx):
            x = x0 + i * step
            vs.append((x, y, fn(x, y)))
    for j in range(ny - 1):
        for i in range(nx - 1):
            a = j * nx + i
            fs.append((a, a + 1, a + nx + 1, a + nx))
    return vs, fs


# ---------------------------------------------------------------- объекты
def mountain(mb, rnd, cx, cy, r, h, col, rings=7, segs=18, ridged=1.0, z0=-4.0):
    """Низкополигональная гора: полярная сетка, гребни по углу, грани плоские."""
    ph = [rnd.uniform(0, 6.283) for _ in range(4)]
    fr = [rnd.randint(2, 4), rnd.randint(4, 7)]
    vs, fs = [(cx, cy, z0 + h)], []
    for k in range(1, rings + 1):
        rho = k / rings
        for i in range(segs):
            a = 6.2831853 * (i + 0.5 * (k % 2)) / segs
            rid = 1 + ridged * 0.28 * (math.sin(a * fr[0] + ph[0]) + 0.5 * math.sin(a * fr[1] + ph[1]))
            hh = h * (1 - rho) ** 1.25 * max(0.25, rid) * (1 + rnd.uniform(-0.08, 0.08))
            rr = r * rho * (1 + rnd.uniform(-0.12, 0.12)) * (1 + 0.25 * math.sin(a * 2 + ph[2]))
            vs.append((cx + math.cos(a) * rr, cy + math.sin(a) * rr * 0.8, z0 + hh if k < rings else z0 - 6))
    for i in range(segs):
        fs.append((0, 1 + i, 1 + (i + 1) % segs))
    for k in range(rings - 1):
        a, b = 1 + k * segs, 1 + (k + 1) * segs
        for i in range(segs):
            n = (i + 1) % segs
            if k % 2 == 0:
                fs.append((a + i, b + i, b + n))
                fs.append((a + i, b + n, a + n))
            else:
                fs.append((a + i, b + i, a + n))
                fs.append((a + n, b + i, b + n))
    mb.add(vs, fs, col)


def pine(mb, rnd, x, y, z, h, trunk=None):
    w = h * rnd.uniform(0.26, 0.34)
    tiers = rnd.randint(3, 5)
    if trunk is not None:
        trunk.add(*frustum(x, y, z - 2, h * 0.035, z + h * 0.35, h * 0.02, 5))
    zz = z + h * 0.12
    for t in range(tiers):
        f = 1 - t / tiers
        r0 = w * (0.45 + 0.55 * f)
        th = h * 0.88 / tiers * 1.6
        mb.add(*frustum(x, y, zz, r0, zz + th, 0.0, 9, 0.22, rnd, rnd.uniform(0, 6)))
        mb.add(*frustum(x, y, zz - 0.5, r0 * 0.95, zz + 0.6, r0 * 0.6, 9, 0.18, rnd, rnd.uniform(0, 6)))
        zz += h * 0.88 / tiers * 0.85


def dead_tree(mb, rnd, x, y, z, h, depth=4, ang=0.0, r=None):
    r = r or h * 0.05

    def br(p, a, L, rad, d):
        q = (p[0] + math.sin(a) * L, p[1] + rnd.uniform(-0.15, 0.15) * L, p[2] + math.cos(a) * L)
        mb.add(*tube(p, q, rad, rad * 0.62, 5))
        if d <= 0:
            return
        n = 2 if rnd.random() < 0.7 else 3
        for i in range(n):
            na = a + rnd.uniform(0.35, 0.9) * (1 if i % 2 else -1) + rnd.uniform(-0.15, 0.15)
            br(q, na, L * rnd.uniform(0.55, 0.78), rad * 0.62, d - 1)

    br((x, y, z - 2), ang + rnd.uniform(-0.12, 0.12), h * 0.42, r, depth)


def mushroom(stem, cap, rnd, x, y, z, s):
    stem.add(*frustum(x, y, z, 0.35 * s, z + 1.8 * s, 0.25 * s, 6))
    cap.add(*frustum(x, y, z + 1.5 * s, 1.4 * s, z + 2.4 * s, 0.0, 8, 0.1, rnd))


def crystal(mb, rnd, x, y, z, h, tilt=0.0):
    r = h * rnd.uniform(0.12, 0.2)
    segs = rnd.choice((4, 5, 6))
    vs, fs = frustum(0, 0, 0, r, h * 0.8, r * 0.8, segs, 0.1, rnd, rnd.uniform(0, 6), top=False)
    vs = vs + [(0, 0, h)]
    tip = len(vs) - 1
    fs = [f for f in fs] + [(segs + i, segs + (i + 1) % segs, tip) for i in range(segs)]
    c, s = math.cos(tilt), math.sin(tilt)
    vs = [(x + vx * c + vz * s, y + vy, z + vz * c - vx * s) for vx, vy, vz in vs]
    mb.add(vs, fs)


def grass_blades(mb, rnd, x, y, z, n, h, spread=2.0):
    for _ in range(n):
        bx, by = x + rnd.uniform(-spread, spread), y + rnd.uniform(-spread * 0.6, spread * 0.6)
        hh = h * rnd.uniform(0.5, 1.1)
        lean = rnd.uniform(-0.4, 0.4) * hh
        w = 0.35
        mb.add([(bx - w, by, z), (bx + w, by, z), (bx + lean, by, z + hh)], [(0, 1, 2)])


# ---------------------------------------------------------------- материалы и сцена
def material(name, col, rough=0.9, emit=None, estr=0.0, fog=None, metal=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    nt = m.node_tree
    for n in list(nt.nodes):
        nt.nodes.remove(n)
    out = nt.nodes.new('ShaderNodeOutputMaterial')
    bs = nt.nodes.new('ShaderNodeBsdfPrincipled')
    bs.inputs['Base Color'].default_value = col
    at = nt.nodes.new('ShaderNodeAttribute')
    at.attribute_name = 'col'
    mul = nt.nodes.new('ShaderNodeMix')
    mul.data_type = 'RGBA'
    mul.blend_type = 'MULTIPLY'
    mul.inputs['Factor'].default_value = 1.0
    mul.inputs[6].default_value = col
    nt.links.new(at.outputs['Color'], mul.inputs[7])
    nt.links.new(mul.outputs[2], bs.inputs['Base Color'])
    bs.inputs['Roughness'].default_value = rough
    bs.inputs['Metallic'].default_value = metal
    if emit:
        bs.inputs['Emission Color'].default_value = emit
        bs.inputs['Emission Strength'].default_value = estr
    last = bs.outputs['BSDF']
    if fog:
        fcol, d0, d1, fmax = fog
        cam = nt.nodes.new('ShaderNodeCameraData')
        mr = nt.nodes.new('ShaderNodeMapRange')
        mr.inputs['From Min'].default_value = d0
        mr.inputs['From Max'].default_value = d1
        mr.inputs['To Min'].default_value = 0.0
        mr.inputs['To Max'].default_value = fmax
        nt.links.new(cam.outputs['View Z Depth'], mr.inputs['Value'])
        em = nt.nodes.new('ShaderNodeEmission')
        em.inputs['Color'].default_value = fcol
        em.inputs['Strength'].default_value = 1.0
        mx = nt.nodes.new('ShaderNodeMixShader')
        nt.links.new(mr.outputs['Result'], mx.inputs['Fac'])
        nt.links.new(last, mx.inputs[1])
        nt.links.new(em.outputs['Emission'], mx.inputs[2])
        last = mx.outputs['Shader']
    nt.links.new(last, out.inputs['Surface'])
    return m


def reset_scene(th):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    sc = bpy.context.scene
    sc.render.engine = 'CYCLES'
    sc.cycles.device = 'CPU'
    sc.cycles.samples = 64
    sc.cycles.use_denoising = True
    try:
        sc.cycles.denoiser = 'OPENIMAGEDENOISE'
    except Exception:
        pass
    sc.cycles.max_bounces = 4
    sc.render.film_transparent = True
    sc.render.image_settings.file_format = 'PNG'
    sc.render.image_settings.color_mode = 'RGBA'
    sc.render.image_settings.compression = 100
    sc.view_settings.view_transform = 'Standard'
    sc.view_settings.look = 'None'
    sc.render.resolution_percentage = 100
    sc.render.filter_size = 1.0
    world = bpy.data.worlds.new('w')
    sc.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get('Background')
    bg.inputs['Color'].default_value = mix(lin(th['sky'][2]), lin(th['sky'][1]), 0.4)
    bg.inputs['Strength'].default_value = 0.9
    return sc


def add_lights(th, rim=6.0, fill=0.5):
    # «луна» справа-сзади-сверху: контровой свет, как в игре луна в правой части неба
    sun = bpy.data.lights.new('moon', 'SUN')
    sun.energy = rim
    sun.color = lin(th['moon'])[:3]
    sun.angle = math.radians(3)
    o = bpy.data.objects.new('moon', sun)
    o.rotation_euler = Vector((-0.6, -0.5, -0.55)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o)
    f = bpy.data.lights.new('fill', 'SUN')
    f.energy = fill
    f.color = lin(th['far2'])[:3]
    o2 = bpy.data.objects.new('fill', f)
    o2.rotation_euler = Vector((0.4, 0.8, -0.45)).to_track_quat('-Z', 'Y').to_euler()
    bpy.context.scene.collection.objects.link(o2)


def camera(H, tilt_deg=0.0, vc=None, zb=0.0):
    sc = bpy.context.scene
    cam = bpy.data.cameras.new('cam')
    cam.type = 'ORTHO'
    cam.ortho_scale = W
    cam.clip_start = 1
    cam.clip_end = 5000
    ob = bpy.data.objects.new('cam', cam)
    th = math.radians(tilt_deg)
    look = (0, math.cos(th), -math.sin(th))
    up = (0, math.sin(th), math.cos(th))
    if vc is None:
        vc = zb + H / 2
    D = 1500
    ob.location = (W / 2, up[1] * vc - look[1] * D, up[2] * vc - look[2] * D)
    ob.rotation_euler = (math.radians(90 - tilt_deg), 0, 0)
    sc.collection.objects.link(ob)
    sc.camera = ob
    sc.render.resolution_x = int(W * PX)
    sc.render.resolution_y = int(H * PX)
    return D


def render(path):
    bpy.context.scene.render.filepath = os.path.abspath(path)
    bpy.ops.render.render(write_still=True)


# ---------------------------------------------------------------- слои
def layer_far(ti, th, out):
    rnd = random.Random(100 + ti)
    reset_scene(th)
    H = 170
    D = camera(H, tilt_deg=5, zb=0)
    add_lights(th, rim=5.0, fill=0.6)
    fogc = mix(lin(th['sky'][2]), lin(th['fog']), 0.5)
    base = mix(lin(th['far2']), lin(th['rock']), 0.35)
    m_mtn = material('mtn', scale(base, 1.6), fog=(fogc, D + 40, D + 420, 0.85))
    m_mtn2 = material('mtn2', scale(lin(th['far']), 1.8), fog=(fogc, D + 0, D + 420, 0.75))
    kind = th['id']
    # дальний хребет
    peak = {'forest': 80, 'ash': 78, 'moon': 88, 'shadow': 80, 'blood': 55}[kind]
    fk = {'forest': 1.0, 'ash': 0.62, 'moon': 1.0, 'shadow': 0.7, 'blood': 1.1}[kind]
    ridged = {'forest': 1.0, 'ash': 1.8, 'moon': 1.2, 'shadow': 2.2, 'blood': 0.6}[kind]
    lo, hi = scale(lin(th['far']), 1.1), scale(mix(lin(th['far2']), lin(th['moon']), 0.25), 1.3)
    if kind == 'moon':
        hi = scale(mix(lin(th['far2']), lin(th['moon']), 0.6), 1.5)

    def mcol(x, y, z):
        t = max(0.0, min(1.0, (z - 5) / peak))
        return tuple(c * fk for c in mix(lo, hi, t ** 1.4)[:3])

    m_mtn = material('mtn', (1, 1, 1, 1), fog=(scale(fogc, fk), D + 60, D + 560, 0.7))
    mb = MB()
    n = 9
    for i in range(n):  # дальний ряд
        x = (i + rnd.uniform(0.1, 0.9)) * W / n
        h = peak * rnd.uniform(0.7, 1.15)
        mountain(mb, rnd, x, rnd.uniform(380, 460), h * rnd.uniform(1.0, 1.5), h, mcol, ridged=ridged)
    for i in range(n + 3):  # ближний ряд пониже
        x = (i + rnd.uniform(0.1, 0.9)) * W / (n + 3)
        h = peak * rnd.uniform(0.35, 0.7)
        mountain(mb, rnd, x, rnd.uniform(220, 300), h * rnd.uniform(1.2, 1.7), h, mcol, ridged=ridged)

    def ridge(x, y):  # для лавы: примерная высота склона
        return 20
    mb.obj('ridge', m_mtn)
    # ближние холмы
    n3 = PNoise(rnd, 3, 4, ydep=0.01)
    hill = {'forest': 34, 'ash': 26, 'moon': 30, 'shadow': 30, 'blood': 18}[kind]

    def hills(x, y):
        return 6 + hill * (n3(x, y) + 1) / 2 * max(0.0, 1 - abs(y - 60) / 70) + 2

    mb = MB()
    mb.add(*heightfield(0, W, -10, 130, 4, hills, 6))
    mb.obj('hills', m_mtn2)
    # силуэты на холмах
    m_obj = material('fobj', scale(lin(th['far']), 1.4), fog=(fogc, D + 0, D + 300, 0.6))
    mb = MB()
    tr = MB()
    if kind == 'forest':
        for _ in range(170):
            x, y = rnd.uniform(0, W), rnd.uniform(10, 110)
            pine(mb, rnd, x, y, hills(x, y) - 1, rnd.uniform(12, 26))
    elif kind in ('ash', 'blood'):
        for _ in range(45 if kind == 'ash' else 70):
            x, y = rnd.uniform(0, W), rnd.uniform(10, 110)
            dead_tree(mb, rnd, x, y, hills(x, y), rnd.uniform(10, 22), depth=3)
    elif kind == 'moon':
        # далёкий храм и обломки колонн
        for cx in (rnd.uniform(60, 140), rnd.uniform(300, 380)):
            cy = 70
            z0 = hills(cx, cy) - 2
            mb.add(*box(cx, cy, z0, 34, 18, 6))
            for i in range(5):
                mb.add(*frustum(cx - 14 + i * 7, cy - 6, z0 + 6, 1.6, z0 + 28, 1.4, 6))
            mb.add(*box(cx, cy, z0 + 28, 36, 18, 4))
            mb.add([(cx - 19, cy - 9, z0 + 32), (cx + 19, cy - 9, z0 + 32), (cx, cy - 9, z0 + 42),
                    (cx - 19, cy + 9, z0 + 32), (cx + 19, cy + 9, z0 + 32), (cx, cy + 9, z0 + 42)],
                   [(0, 1, 2), (5, 4, 3), (0, 3, 4, 1), (1, 4, 5, 2), (2, 5, 3, 0)])
        for _ in range(40):
            x, y = rnd.uniform(0, W), rnd.uniform(20, 110)
            h = rnd.uniform(4, 16)
            mb.add(*frustum(x, y, hills(x, y) - 1, 1.3, hills(x, y) + h, 1.1, 6))
    elif kind == 'shadow':
        for _ in range(70):
            x, y = rnd.uniform(0, W), rnd.uniform(10, 110)
            crystal(mb, rnd, x, y, hills(x, y) - 2, rnd.uniform(8, 30), rnd.uniform(-0.4, 0.4))
        # парящие скалы
        for _ in range(7):
            x, y, z = rnd.uniform(0, W), rnd.uniform(150, 260), rnd.uniform(90, 125)
            s = rnd.uniform(6, 13)
            vs, fs = blob(x, y, z, s * 1.4, s, s * 0.5, rnd, 0.3)
            mb.add(vs, fs)
            mb.add(*frustum(x, y, z - s * 0.3, s * 1.0, z - s * 2.2, 0.0, 6, 0.3, rnd))
    mb.obj('fobj', m_obj)
    render(os.path.join(out, 'far.png'))


def layer_mid(ti, th, out):
    rnd = random.Random(200 + ti)
    reset_scene(th)
    H = 140
    D = camera(H, tilt_deg=6, zb=-10)
    add_lights(th, rim=7.0, fill=0.5)
    fogc = mix(lin(th['sky'][2]), lin(th['fog']), 0.6)
    fog = (fogc, D + 10, D + 160, 0.55)
    kind = th['id']
    m_gr = material('mgr', scale(mix(lin(th['ground']), lin(th['lip']), 0.5), 1.6 * GK[kind]), fog=fog)
    nh = PNoise(rnd, 3, 4, ydep=0.02)
    mb = MB()
    mb.add(*heightfield(0, W, -20, 120, 4, lambda x, y: -6 + 6 * (nh(x, y) + 1) / 2 + y * 0.04, 6))
    mb.obj('mground', m_gr)
    gz = lambda x, y: -6 + 6 * (nh(x, y) + 1) / 2 + y * 0.04
    if kind == 'forest':
        m_leaf = material('leaf', scale(mix(lin(th['leaf']), lin(th['leaf2']), 0.5), 1.8), fog=fog)
        m_bark = material('bark', scale(lin(th['bark']), 1.5), fog=fog)
        m_bush = material('bush', scale(lin(th['leaf']), 1.6), fog=fog)
        mb, tr, bu = MB(), MB(), MB()
        xs = []
        for i in range(16):
            x = (i + rnd.uniform(0.1, 0.9)) * W / 16
            y = rnd.uniform(15, 90)
            pine(mb, rnd, x, y, gz(x, y), rnd.uniform(55, 115) * (1.0 - y / 300), tr)
            xs.append(x)
        for _ in range(40):
            x, y = rnd.uniform(0, W), rnd.uniform(0, 60)
            s = rnd.uniform(3, 8)
            bu.add(*blob(x, y, gz(x, y) + s * 0.4, s * 1.5, s, s, rnd, 0.3))
        mb.obj('pines', m_leaf)
        tr.obj('trunks', m_bark)
        bu.obj('bush', m_bush)
    elif kind in ('ash', 'blood'):
        m_bark = material('bark', scale(lin(th['bark']), 1.8), fog=fog)
        m_rock = material('rock', scale(lin(th['rock']), 1.5), fog=fog)
        mb, rk = MB(), MB()
        for i in range(9 if kind == 'ash' else 11):
            x = (i + rnd.uniform(0.15, 0.85)) * W / (9 if kind == 'ash' else 11)
            y = rnd.uniform(15, 80)
            dead_tree(mb, rnd, x, y, gz(x, y), rnd.uniform(45, 95), depth=4,
                      ang=rnd.uniform(-0.25, 0.25))
        for _ in range(30):
            x, y = rnd.uniform(0, W), rnd.uniform(0, 70)
            s = rnd.uniform(2, 7)
            rk.add(*blob(x, y, gz(x, y) + s * 0.2, s * 1.4, s, s * 0.8, rnd, 0.35))
        if kind == 'ash':
            # покосившиеся надгробия
            for _ in range(10):
                x, y = rnd.uniform(0, W), rnd.uniform(5, 50)
                rk.add(*box(x, y, gz(x, y) - 1, rnd.uniform(4, 6), 2, rnd.uniform(7, 11), rnd.uniform(-0.3, 0.3)))
        else:
            # камыш
            m_reed = material('reed', scale(lin(th['grass']), 1.8), fog=fog)
            rd = MB()
            for _ in range(60):
                x, y = rnd.uniform(0, W), rnd.uniform(0, 40)
                grass_blades(rd, rnd, x, y, gz(x, y), 6, rnd.uniform(10, 20), 2.5)
            rd.obj('reed', m_reed)
        mb.obj('trees', m_bark)
        rk.obj('rocks', m_rock)
    elif kind == 'moon':
        m_st = material('stone', scale(lin(th['rock']), 1.5), fog=fog)
        m_gl = material('rune', lin('#0a1430'), emit=lin(th['glow']), estr=1.6)
        mb, gl = MB(), MB()
        for i in range(7):
            x = (i + rnd.uniform(0.2, 0.8)) * W / 7
            y = rnd.uniform(20, 70)
            z = gz(x, y)
            r = rnd.random()
            if r < 0.4:  # арка
                hh = rnd.uniform(45, 70)
                for dx in (-12, 12):
                    mb.add(*box(x + dx, y, z - 2, 9, 9, 4))
                    mb.add(*frustum(x + dx, y, z + 2, 3.3, z + hh, 3.0, 8))
                    mb.add(*box(x + dx, y, z + hh, 9, 9, 3))
                mb.add(*box(x, y, z + hh + 3, 34, 9, 6))
                gl.add(*box(x, y - 4.6, z + hh + 4.5, 6, 0.3, 2))
            elif r < 0.75:  # сломанная колонна
                hh = rnd.uniform(18, 55)
                mb.add(*box(x, y, z - 2, 9, 9, 4))
                mb.add(*frustum(x, y, z + 2, 3.4, z + hh, 3.1, 8, 0.05, rnd))
                mb.add(*frustum(x, y, z + hh, 3.1, z + hh + 4, 1.0, 5, 0.6, rnd))
                gl.add(*box(x, y - 3.4, z + hh * 0.45, 1.2, 0.3, 3))
            else:  # кусок стены
                ww = rnd.uniform(20, 40)
                for row in range(rnd.randint(3, 7)):
                    for c in range(int(ww / 6)):
                        if rnd.random() < 0.8:
                            mb.add(*box(x - ww / 2 + c * 6 + (row % 2) * 3, y, z + row * 4, 5.6, 6, 3.8))
            for _ in range(5):
                bx = x + rnd.uniform(-20, 20)
                mb.add(*box(bx, y + rnd.uniform(-10, 5), gz(bx, y) - 1, rnd.uniform(3, 6), rnd.uniform(3, 6),
                            rnd.uniform(2, 4), rnd.uniform(0, 3)))
        mb.obj('ruins', m_st)
        gl.obj('runes', m_gl)
    elif kind == 'shadow':
        m_cr = material('cry', scale(lin(th['leaf2']), 1.8), rough=0.25, fog=fog,
                        emit=lin(th['glow']), estr=0.15)
        m_core = material('core', lin('#100818'), emit=lin(th['glow']), estr=5.0)
        m_rock = material('rock', scale(lin(th['rock']), 1.5), fog=fog)
        mb, core, rk = MB(), MB(), MB()
        for i in range(12):
            x = (i + rnd.uniform(0.1, 0.9)) * W / 12
            y = rnd.uniform(15, 80)
            z = gz(x, y)
            big = rnd.uniform(30, 85)
            crystal(mb, rnd, x, y, z - 3, big, rnd.uniform(-0.2, 0.2))
            for _ in range(rnd.randint(2, 4)):
                crystal(mb, rnd, x + rnd.uniform(-9, 9), y + rnd.uniform(-4, 4), z - 2,
                        big * rnd.uniform(0.25, 0.55), rnd.uniform(-0.7, 0.7))
            if rnd.random() < 0.5:
                crystal(core, rnd, x + rnd.uniform(-5, 5), y - 6, z - 1, rnd.uniform(5, 10), rnd.uniform(-0.5, 0.5))
        for _ in range(25):
            x, y = rnd.uniform(0, W), rnd.uniform(0, 70)
            s = rnd.uniform(3, 8)
            rk.add(*blob(x, y, gz(x, y), s * 1.3, s, s * 0.9, rnd, 0.4))
        mb.obj('crystals', m_cr)
        core.obj('cores', m_core)
        rk.obj('rocks', m_rock)
    render(os.path.join(out, 'mid.png'))


def layer_ground(ti, th, out):
    rnd = random.Random(300 + ti)
    reset_scene(th)
    H = 160
    TILT = 30
    s30 = math.sin(math.radians(TILT))
    YF = 148 / s30  # дальний край земли: v = 148
    D = camera(H, tilt_deg=TILT, vc=162 - H / 2)
    add_lights(th, rim=4.0, fill=1.2)
    kind = th['id']
    m_g = material('ground', (1, 1, 1, 1))
    nz = VNoise(rnd, 16, 3)
    npat = VNoise(rnd, 12, 4)
    nfine = VNoise(rnd, 40, 2)
    c_dirt = scale(lin(th['ground']), 1.5)
    c_moss = scale(mix(lin(th['grass']), lin(th['ground']), 0.3), 1.3)
    c_path = scale(mix(lin(th['lip']), lin('#8a7a6a'), 0.35), 1.5)

    def gcolor(x, y, z):
        m = max(0.0, min(1.0, 0.5 + npat(x, y) * 2.2))
        c = mix(c_dirt, c_moss, m)
        # протоптанная тропа там, где стоят герои
        pw = max(0.0, 1 - abs(y - (YF - 30)) / 34) ** 1.2 * max(0.0, min(1.0, 0.8 + 1.5 * npat(x + 77, y)))
        c = mix(c, c_path, min(1.0, pw))
        sh = 0.8 + 0.3 * nfine(x, y) + z * 0.08
        dk = GK[kind] * 0.55 + GK[kind] * 0.45 * min(1.0, max(0.0, (y + 40) / (YF * 0.6)))  # ближний край темнее
        return tuple(c[i] * sh * dk for i in range(3))

    def gz(x, y):
        z = nz(x, y) * 3.0
        if kind == 'blood':
            z -= 0.0
        # дальний край чуть приподнят «губой», как в старой отрисовке
        if y > YF - 6:
            z += (y - (YF - 6)) * 0.35
        return z

    mb = MB()
    mb.add(*heightfield(0, W, -40, YF + 1, 4, gz, 4), gcolor)
    mb.obj('ground', m_g)
    m_lip = material('lip', scale(lin(th['lip']), 2.0))
    m_rock = material('rock', scale(lin(th['rock']), 1.9))
    m_grass = material('grass', scale(mix(lin(th['grass']), lin(th['lip']), 0.3), 2.2))
    lip, rk, gr = MB(), MB(), MB()
    # тропа: плоские плитки/камни вдоль линии, где стоят герои
    for _ in range(70):
        x = rnd.uniform(0, W)
        y = rnd.uniform(-30, YF - 4)
        s = rnd.uniform(1.5, 5.5) * (0.6 + 0.4 * (1 - y / YF))
        rk.add(*blob(x, y, gz(x, y), s * 1.5, s, s * 0.45, rnd, 0.35, 3, 6))
    # трава по дальнему краю и пучки по полю
    if kind != 'moon':
        for i in range(int(W / 2.2)):
            x = i * 2.2 + rnd.uniform(-1, 1)
            y = YF - rnd.uniform(0, 4)
            grass_blades(gr, rnd, x, y, gz(x, y), 3, rnd.uniform(3, 7), 1.0)
        for _ in range(140):
            x, y = rnd.uniform(0, W), rnd.uniform(-30, YF - 10)
            grass_blades(gr, rnd, x, y, gz(x, y), 9, rnd.uniform(4, 9), 2.2)
    else:
        # плиты древней дороги
        for i in range(int(W / 12)):
            for j in range(3):
                x = i * 12 + (j % 2) * 6 + rnd.uniform(-0.5, 0.5)
                y = YF - 10 - j * 12
                lip.add(*box(x, y, gz(x, y) - 0.6, 11.2, 11.2, 1.2, rnd.uniform(-0.04, 0.04)))
        for _ in range(60):
            x, y = rnd.uniform(0, W), rnd.uniform(-30, YF - 40)
            grass_blades(gr, rnd, x, y, gz(x, y), 5, rnd.uniform(2, 5), 1.5)
    if kind == 'forest':
        m_stem = material('stem', lin('#cfc4d8'))
        m_cap = material('cap', lin('#103028'), emit=lin(th['glow']), estr=3.0)
        st, cp = MB(), MB()
        for _ in range(26):
            x, y = rnd.uniform(0, W), rnd.uniform(-20, YF - 6)
            for _ in range(rnd.randint(1, 3)):
                mushroom(st, cp, rnd, x + rnd.uniform(-2, 2), y + rnd.uniform(-2, 2), gz(x, y) - 0.2,
                         rnd.uniform(0.8, 1.7))
        st.obj('stems', m_stem)
        cp.obj('caps', m_cap)
        # поваленные брёвна
        m_bark = material('bark', scale(lin(th['bark']), 2.2))
        lg = MB()
        for _ in range(3):
            x, y = rnd.uniform(0, W), rnd.uniform(20, YF - 60)
            L = rnd.uniform(18, 30)
            a = rnd.uniform(-0.3, 0.3)
            lg.add(*tube((x, y, gz(x, y) + 1.6), (x + math.cos(a) * L, y + math.sin(a) * L, gz(x, y) + 1.6), 2.2, 1.8, 7))
        lg.obj('logs', m_bark)
    elif kind == 'ash':
        m_cr = material('crack', lin('#200800'), emit=lin(th['glow']), estr=4.0)
        cr = MB()
        for _ in range(14):
            x, y = rnd.uniform(0, W), rnd.uniform(-20, YF - 20)
            pts = [(x, y)]
            for _ in range(rnd.randint(3, 6)):
                x += rnd.uniform(3, 9)
                y += rnd.uniform(-4, 4)
                pts.append((x, y))
            for (ax, ay), (bx, by) in zip(pts, pts[1:]):
                cr.add(*tube((ax, ay, gz(ax, ay) + 0.05), (bx, by, gz(bx, by) + 0.05), 0.35, 0.25, 4))
        cr.obj('cracks', m_cr)
        m_bone = material('bone', lin('#b8ab98'))
        bn = MB()
        for _ in range(9):
            x, y = rnd.uniform(0, W), rnd.uniform(-10, YF - 20)
            z = gz(x, y)
            bn.add(*blob(x, y, z + 1.2, 1.6, 1.5, 1.4, rnd, 0.08))  # череп
            for _ in range(2):
                a = rnd.uniform(0, 6.28)
                bn.add(*tube((x + 3, y, z + 0.4), (x + 3 + math.cos(a) * 5, y + math.sin(a) * 5, z + 0.4), 0.35, 0.35, 4))
        bn.obj('bones', m_bone)
    elif kind == 'moon':
        m_rn = material('rune', lin('#0a1430'), emit=lin(th['glow']), estr=4.0)
        rn = MB()
        for i in range(10):
            x = rnd.uniform(0, W)
            y = YF - 16 - rnd.choice((0, 12))
            z = gz(x, y) + 0.65
            for _ in range(3):
                a = rnd.uniform(0, 3.14)
                L = rnd.uniform(1.5, 3.2)
                rn.add(*tube((x - math.cos(a) * L, y - math.sin(a) * L, z), (x + math.cos(a) * L, y + math.sin(a) * L, z), 0.25, 0.25, 4))
        rn.obj('runes', m_rn)
    elif kind == 'shadow':
        m_cr = material('cry', scale(lin(th['leaf2']), 2.0), rough=0.25, emit=lin(th['glow']), estr=0.4)
        m_cr2 = material('cry2', lin('#062018'), emit=lin(th['glow2']), estr=3.0)
        c1, c2 = MB(), MB()
        for _ in range(22):
            x, y = rnd.uniform(0, W), rnd.uniform(-20, YF - 8)
            tgt = c2 if rnd.random() < 0.3 else c1
            for _ in range(rnd.randint(2, 5)):
                crystal(tgt, rnd, x + rnd.uniform(-2.5, 2.5), y + rnd.uniform(-2, 2), gz(x, y) - 0.5,
                        rnd.uniform(2.5, 8), rnd.uniform(-0.7, 0.7))
        c1.obj('cry', m_cr)
        c2.obj('cry2', m_cr2)
    elif kind == 'blood':
        m_w = material('water', lin('#3a0408'), rough=0.05, emit=lin('#5a0a10'), estr=0.4)
        wt = MB()
        for _ in range(9):
            x, y = rnd.uniform(0, W), rnd.uniform(-20, YF - 25)
            rx, ry = rnd.uniform(8, 22), rnd.uniform(4, 9)
            vs = [(x, y, gz(x, y) + 0.5)]
            for i in range(14):
                a = 6.283 * i / 14
                j = 1 + rnd.uniform(-0.15, 0.15)
                vs.append((x + math.cos(a) * rx * j, y + math.sin(a) * ry * j, gz(x, y) + 0.5))
            wt.add(vs, [(0, 1 + i, 1 + (i + 1) % 14) for i in range(14)])
        wt.obj('water', m_w)
        m_reed = material('reed', scale(lin(th['grass']), 2.4))
        rd = MB()
        for _ in range(40):
            x, y = rnd.uniform(0, W), rnd.uniform(-10, YF - 6)
            grass_blades(rd, rnd, x, y, gz(x, y), 6, rnd.uniform(6, 12), 1.5)
        rd.obj('reed', m_reed)
    lip.obj('lip', m_lip)
    rk.obj('rocks', m_rock)
    gr.obj('grass', m_grass)
    render(os.path.join(out, 'ground.png'))


def main():
    argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else sys.argv[1:]
    out = argv[0] if argv else OUT
    which = [int(a) for a in argv[1:]] or list(range(len(THEMES)))
    for ti in which:
        th = THEMES[ti]
        d = os.path.join(out, th['id'])
        os.makedirs(d, exist_ok=True)
        layer_far(ti, th, d)
        layer_mid(ti, th, d)
        layer_ground(ti, th, d)
        print('rendered', th['id'])


if __name__ == '__main__':
    main()
