"""Genera los dibujos de los juegos con Blender (bpy): coches, balones, canasta, portería, mazos y disco.

    pip install bpy pillow            # bpy 5.x necesita su propia versión de Python
    python tools/blender/render.py /tmp/png [nombre…]
    python tools/blender/finish.py /tmp/png     # contorno, recorte y WebP en src/games/*/assets/

Todo se ve desde arriba con cámara ortográfica. 1 unidad de Blender = 10 unidades de juego y la
«y» del juego (hacia abajo) es «-y» aquí. El sol viene siempre de arriba a la izquierda.
"""
import math
import sys

import bpy
from mathutils import Vector

OUT = sys.argv[1]
ONLY = set(sys.argv[2:])
K = 0.1  # unidades de juego -> Blender
PX = 8  # píxeles por unidad de juego

YELLOW, RED = "#facc15", "#ef4444"
YELLOW_D, RED_D = "#a16207", "#991b1b"


def lin(h):
    c = [int(h[i : i + 2], 16) / 255 for i in (1, 3, 5)]
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in c] + [1]


def mat(color, rough=0.45, metal=0.0, coat=0.0, emit=0.0, alpha=1.0):
    m = bpy.data.materials.new("m")
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = lin(color)
    b.inputs["Roughness"].default_value = rough
    b.inputs["Metallic"].default_value = metal
    b.inputs["Coat Weight"].default_value = coat
    b.inputs["Emission Color"].default_value = lin(color)
    b.inputs["Emission Strength"].default_value = emit
    b.inputs["Alpha"].default_value = alpha
    return m


def scene(w, h, sun=2.7, fill=0.62):
    """Escena vacía con una cámara cenital que ve w × h unidades de juego."""
    bpy.ops.wm.read_factory_settings(use_empty=True)
    s = bpy.context.scene
    s.render.engine = "CYCLES"
    s.cycles.samples = 64
    s.cycles.use_denoising = True
    s.render.film_transparent = True
    s.view_settings.view_transform = "Standard"
    s.render.resolution_x, s.render.resolution_y = round(w * PX), round(h * PX)
    s.render.image_settings.color_mode = "RGBA"
    cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = max(w, h) * K
    cam.location = (0, 0, 50)
    s.collection.objects.link(cam)
    s.camera = cam
    light = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
    light.data.energy = sun
    light.data.angle = 0.35
    light.rotation_euler = (math.radians(-32), math.radians(-32), 0)
    s.collection.objects.link(light)
    s.world = bpy.data.worlds.new("w")
    s.world.use_nodes = True
    s.world.node_tree.nodes["Background"].inputs[0].default_value = (1, 1, 1, 1)
    s.world.node_tree.nodes["Background"].inputs[1].default_value = fill
    return s


def save(name):
    s = bpy.context.scene
    s.render.filepath = f"{OUT}/{name}.png"
    bpy.ops.render.render(write_still=True)


def finish(o, m, bevel=0.0, smooth=True):
    o.data.materials.clear()
    o.data.materials.append(m)
    if bevel:
        b = o.modifiers.new("b", "BEVEL")
        b.width, b.segments, b.limit_method = bevel * K, 4, "ANGLE"
    if smooth:
        for p in o.data.polygons:
            p.use_smooth = True
        o.modifiers.new("wn", "WEIGHTED_NORMAL").keep_sharp = True
    return o


def box(m, x, y, z, w, d, h, bevel=0.6):
    """Caja centrada en (x, y) con la base en z. Medidas en unidades de juego."""
    bpy.ops.mesh.primitive_cube_add(size=1, location=(x * K, -y * K, (z + h / 2) * K))
    o = bpy.context.object
    o.scale = (w * K, d * K, h * K)
    bpy.ops.object.transform_apply(location=False, scale=True)
    return finish(o, m, bevel)


def cyl(m, x, y, z, r, h, axis="z", bevel=0.4, r2=None):
    rot = {"z": (0, 0, 0), "y": (math.pi / 2, 0, 0), "x": (0, math.pi / 2, 0)}[axis]
    bpy.ops.mesh.primitive_cone_add(
        vertices=64, radius1=r * K, radius2=(r if r2 is None else r2) * K, depth=h * K, location=(x * K, -y * K, z * K), rotation=rot
    )
    return finish(bpy.context.object, m, bevel)


def ball(m, x, y, z, r, scale=(1, 1, 1)):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=64, ring_count=32, radius=r * K, location=(x * K, -y * K, z * K))
    o = bpy.context.object
    o.scale = scale
    return finish(o, m)


def loft(m, rings, bevel=0.5, sub=2):
    """Carrocería: cada anillo es (x, semiancho, z de abajo, z de arriba, semiancho de arriba)."""
    v, f = [], []
    for x, hw, z0, z1, tw in rings:
        v += [(x * K, -hw * K, z0 * K), (x * K, hw * K, z0 * K), (x * K, tw * K, z1 * K), (x * K, -tw * K, z1 * K)]
    n = len(rings)
    for i in range(n - 1):
        a, b = i * 4, i * 4 + 4
        for k in range(4):
            f.append((a + k, b + k, b + (k + 1) % 4, a + (k + 1) % 4))
    f += [(3, 2, 1, 0), tuple(n * 4 - 4 + k for k in range(4))]
    me = bpy.data.meshes.new("loft")
    me.from_pydata(v, [], f)
    me.validate()
    o = bpy.data.objects.new("loft", me)
    bpy.context.scene.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    bpy.ops.object.select_all(action="DESELECT")
    o.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.mesh.normals_make_consistent(inside=False)
    bpy.ops.object.mode_set(mode="OBJECT")
    return finish(o, m, bevel)


def tube(m, pts, r, cyclic=False):
    cu = bpy.data.curves.new("c", "CURVE")
    cu.dimensions = "3D"
    cu.bevel_depth = r * K
    cu.bevel_resolution = 4
    sp = cu.splines.new("POLY")
    sp.points.add(len(pts) - 1)
    for p, (x, y, z) in zip(sp.points, pts):
        p.co = (x * K, -y * K, z * K, 1)
    sp.use_cyclic_u = cyclic
    o = bpy.data.objects.new("c", cu)
    o.data.materials.append(m)
    bpy.context.scene.collection.objects.link(o)
    return o


# ---- Coches (miran a +x; caja de choque 36 × 20, lienzo 48 × 28) ----

TYRE = "#1b1e24"


def wheel(x, y, r=4.2, w=5.0, studs=False):
    cyl(mat(TYRE, 0.8), x, y, r, r, w, "y", 1.0)
    cyl(mat("#9ca3af", 0.3, 0.6), x, y, r, r * 0.5, w + 0.5, "y", 0.2)
    if studs:
        for a in range(-2, 3):
            for s in (-1, 1):
                ang = a * 0.45
                ball(mat("#f8fafc", 0.4), x + math.sin(ang) * r, y + s * w * 0.25, r + math.cos(ang) * r, 0.42)


def f1(color, dark):
    c, d = mat(color, 0.28, 0, 0.8), mat(dark, 0.35, 0, 0.5)
    black, white = mat("#23272f", 0.5), mat("#f8fafc", 0.35)
    for s in (-1, 1):
        wheel(-12.5, s * 9.6, 4.4, 5.4)
        wheel(12, s * 9.6, 3.8, 4.6)
        for x in (-12.5, 12):  # suspensión
            tube(black, [(x - 1.5, s * 2, 4), (x, s * 8, 4.2)], 0.4)
            tube(black, [(x + 2, s * 2, 4), (x, s * 8, 4.2)], 0.4)
    box(black, -2, 0, 0.6, 30, 11, 1.2, 0.5)  # suelo
    loft(c, [(-20, 1.6, 2, 6, 1.0), (-12, 3.2, 1.5, 8.5, 2.0), (-2, 4.0, 1.5, 8, 3.0), (6, 3.4, 1.5, 6.5, 2.4), (16, 1.9, 1.5, 4.2, 1.2), (22.5, 1.1, 1.5, 2.8, 0.7)], 0.7)
    for s in (-1, 1):  # pontones
        loft(c, [(-11, 1.2, 1.5, 5, 0.8), (-5, 2.2, 1.5, 6.5, 1.6), (3.5, 2.2, 1.5, 6.2, 1.5)], 0.7).location.y = -s * 4.6 * K
        box(black, 3.8, s * 4.6, 2.2, 0.8, 2.8, 3, 0.2)
    ball(black, 0.5, 0, 7.6, 3.2, (1.25, 0.95, 0.5))
    box(white, -14.5, 0, 8.4, 7, 0.9, 0.5, 0.2)
    # Alerones
    box(c, 20.6, 0, 1.2, 4.2, 26, 1, 0.4)
    box(d, 18.4, 0, 2.2, 1.4, 22, 0.7, 0.3)
    box(c, -21, 0, 9.6, 4.6, 21, 0.9, 0.4)
    box(white, -21.6, 0, 10.5, 1.2, 19, 0.3, 0.1)
    for s in (-1, 1):
        box(black, 20.4, s * 13, 0.8, 5.4, 0.9, 3, 0.3)
        box(black, -21, s * 10.8, 4, 5.4, 0.9, 7, 0.3)


def rally(color, dark, snow):
    c, d = mat(color, 0.28, 0, 0.8), mat(dark, 0.35, 0, 0.5)
    glass, white, black = mat("#243447", 0.12, 0, 1), mat("#f8fafc", 0.35), mat("#23272f", 0.5)
    for s in (-1, 1):
        for x in (-10.5, 11):
            wheel(x, s * 9.9, 4, 4.4, snow)
    loft(d, [(-17.6, 9.6, 1.5, 4, 9.6), (17.6, 9.2, 1.5, 4, 9.2)], 1)
    loft(c, [(-17.8, 8.6, 3, 8.4, 8.0), (-14, 9.4, 3, 9.4, 8.4), (-2, 9.5, 3, 9.6, 8.4), (8, 9.4, 3, 9.0, 8.2), (15.5, 8.8, 3, 7.2, 7.6), (18, 7.4, 3, 5.4, 6.6)], 1.2)
    loft(glass, [(-14.5, 7.6, 9, 9.5, 7.4), (-10, 7.7, 9, 13.4, 6.4), (3, 7.7, 9, 13.4, 6.2), (9, 7.4, 8.4, 8.9, 7.0)], 0.8)
    box(white if snow else c, -3.6, 0, 13.0, 12, 12, 1.0, 0.7)
    for s in (-1, 1):  # montantes, retrovisores y pilotos
        tube(c, [(9, s * 7.2, 8.9), (2.4, s * 6.2, 13.4)], 0.5)
        tube(c, [(-14.3, s * 7.4, 9.4), (-9.6, s * 6.2, 13.4)], 0.5)
        box(d, 5.6, s * 9.6, 8.6, 1.6, 2.4, 1.6, 0.4)
        box(mat("#fff7cc", 0.2, 0, 1, 0.8), 16.4, s * 6.2, 5.4, 2.4, 3, 1.8, 0.5)
        box(mat("#dc2626", 0.3, 0, 1, 0.3), -17.4, s * 6.6, 6.4, 1.2, 3, 1.6, 0.4)
        box(d, -19, s * 6, 7, 2, 1.2, 5, 0.3)
    box(c, -20.6, 0, 12, 4.6, 20, 0.9, 0.4)
    for s in (-1, 1):
        box(black, -20.6, s * 10.2, 9, 5, 0.9, 5, 0.3)
    if snow:
        box(d, 13, 0, 8, 6, 2, 0.6, 0.2)
        box(black, 15.2, 0, 6.6, 2.4, 14.5, 1.6, 0.5)
        for y in (-5.4, -1.8, 1.8, 5.4):
            cyl(mat("#fde68a", 0.2, 0, 1, 1.2), 15.2, y, 8.6, 1.5, 0.9, "z", 0.2)
    else:
        for y in (-2.2, 2.2):
            box(white, 12.6, y, 7.6, 8, 1.6, 0.9, 0.2).rotation_euler.y = math.radians(8)
        cyl(black, -6.5, 3.8, 14.4, 1.2, 1, "z", 0.3)


# ---- Balones ----


def spin(objs, ang):
    """Gira los objetos `ang` rad alrededor del eje y (rodar hacia +x)."""
    e = bpy.data.objects.new("e", None)
    bpy.context.scene.collection.objects.link(e)
    for o in objs:
        o.parent = e
    e.rotation_euler = (0, ang, 0)


def circle3(r, u, v, off=(0, 0, 0), n=72):
    u, v = Vector(u).normalized(), Vector(v).normalized()
    return [tuple(Vector(off) + (u * math.cos(2 * math.pi * i / n) + v * math.sin(2 * math.pi * i / n)) * r) for i in range(n)]


def basketball():
    r = 12
    ball(mat("#f97316", 0.55), 0, 0, 0, r)
    line = mat("#5b210b", 0.7)
    t = 0.42
    tilt = Vector((0.28, 0.12, 1)).normalized()
    a = Vector((1, 0.15, -0.3)).normalized()
    b = tilt.cross(a).normalized()
    a = b.cross(tilt).normalized()
    tube(line, circle3(r - 0.22, a, tilt), t, True)
    tube(line, circle3(r - 0.22, b, tilt), t, True)
    for s in (-1, 1):  # las dos costuras curvas
        pts = []
        for i in range(72):
            q = 2 * math.pi * i / 72
            p = a * (0.62 * s + 0.0) + b * math.cos(q) * 0.9 + tilt * math.sin(q) * 0.9
            p += a * s * 0.32 * (math.cos(q) ** 2 - 0.5)
            pts.append(tuple(p.normalized() * (r - 0.22)))
        tube(line, pts, t, True)


def football(ang):
    """Balón clásico: parches en los 12 vértices del icosaedro. `ang`: cuánto ha rodado."""
    r = 10
    objs = [ball(mat("#fbfbf7", 0.45), 0, 0, 0, r)]
    g = (1 + 5**0.5) / 2
    verts = [Vector(p).normalized() for a in (-1, 1) for b in (-g, g) for p in ((0, a, b), (a, b, 0), (b, 0, a))]
    dark, seam = mat("#1f2937", 0.5), mat("#9aa3af", 0.7)
    for v in verts:
        near = sorted((w for w in verts if w is not v), key=lambda w: (w - v).length)[:5]
        n = v
        u = (near[0] - n * near[0].dot(n)).normalized()
        w2 = n.cross(u)
        pts, faces = [tuple(n * (r + 0.12) * K)], []
        rings = 5
        for k in range(1, rings + 1):
            for i in range(5):
                a0, a1 = 2 * math.pi * i / 5, 2 * math.pi * (i + 1) / 5
                p0, p1 = (u * math.cos(a) + w2 * math.sin(a) for a in (a0, a1))
                for j in range(4):
                    d = (p0 * (1 - j / 4) + p1 * (j / 4)) * 0.40 * k / rings
                    pts.append(tuple((n + d).normalized() * (r + 0.12) * K))
        m = 20
        for i in range(m):
            faces.append((0, 1 + i, 1 + (i + 1) % m))
            for k in range(rings - 1):
                a, b = 1 + k * m, 1 + (k + 1) * m
                faces.append((a + i, b + i, b + (i + 1) % m, a + (i + 1) % m))
        me = bpy.data.meshes.new("patch")
        me.from_pydata(pts, [], faces)
        o = bpy.data.objects.new("patch", me)
        bpy.context.scene.collection.objects.link(o)
        objs.append(finish(o, dark, 0, False))
        for q in near:  # costura entre parches
            if (q - v).length < 1.1:
                line = [tuple((n * (1 - t) + q * t).normalized() * (r + 0.02)) for t in (0.3, 0.4, 0.5, 0.6, 0.7)]
                objs.append(tube(seam, [(x, -y, z) for x, y, z in line], 0.22))
    spin(objs, ang)


# ---- Canasta y portería ----


def hoop():
    """Lienzo 64 × 148 centrado en (900, 350): aro en (888, 350) con radio 16, tablero en x = 914."""
    ox = -12
    white, orange, net = mat("#f8fafc", 0.3, 0, 0.6), mat("#ea580c", 0.35, 0, 0.6), mat("#f3f4f6", 0.8)
    box(white, 14, 0, 20, 5, 128, 26, 0.8)
    box(mat("#dc2626", 0.4), 13.6, 0, 46, 3.6, 36, 0.4, 0.2)
    for s in (-1, 1):
        box(mat("#1e3a8a", 0.4), 14, s * 62.5, 19.8, 5.6, 4, 26.6, 0.8)
        tube(orange, [(11, s * 6, 22), (ox + 16 * math.cos(0.5), s * 16 * math.sin(0.5), 24)], 0.9)
    box(orange, 9.6, 0, 20, 5, 15, 4, 0.8)
    box(mat("#475569", 0.4), 22, 0, 24, 12, 12, 7, 1.5)
    tube(orange, [(ox + 16 * math.cos(a), 16 * math.sin(a), 25) for a in (2 * math.pi * i / 64 for i in range(64))], 1.7, True)
    # Red: hilos cruzados que se cierran hacia abajo.
    n = 12
    for s in (-1, 1):
        for i in range(n):
            pts = []
            for k in range(9):
                t = k / 8
                a = 2 * math.pi * (i + s * t * 2.2) / n
                rr = 15.4 * (1 - 0.5 * t**0.8)
                pts.append((ox + rr * math.cos(a), rr * math.sin(a), 24 - 20 * t))
            tube(net, pts, 0.42)
    tube(net, [(ox + 7.7 * math.cos(a), 7.7 * math.sin(a), 4) for a in (2 * math.pi * i / 48 for i in range(48))], 0.42, True)


def goal():
    """Portería izquierda: fondo hacia -x. Lienzo 40 × 200; la línea de gol en x = +13, 26 de fondo y 180 de ancho."""
    white, net = mat("#f8fafc", 0.25, 0, 0.8), mat("#e5e7eb", 0.8)
    x0, x1, h = -13, 13, 30
    box(mat("#0b1b2b", 0.9, alpha=0.62), 0, 0, 0, 26, 180, 0.3, 0)
    for s in (-1, 1):
        cyl(white, x1, s * 90, h / 2, 2.6, h, "z", 0.6)
        tube(white, [(x1, s * 90, h), (x0 + 6, s * 90, h), (x0, s * 90, 6), (x0, s * 90, 1)], 1.3)
    tube(white, [(x1, -90, h), (x1, 90, h)], 2.6)
    tube(white, [(x0, -90, 2), (x0, 90, 2)], 1.3)
    prof = [(x1, h), (x0 + 6, h - 1), (x0 + 2, h * 0.55), (x0, 2)]
    for i in range(-8, 9):
        y = i * 10
        tube(net, [(x, y + math.sin(k * 1.7 + i) * 0.5, z) for k, (x, z) in enumerate(prof)], 0.4)
    for x, z in ((8.5, h - 0.4), (4, h - 0.6), (-0.5, h - 0.8), (-5, h - 1), (-9, h * 0.65), (-11.6, h * 0.3)):
        tube(net, [(x + math.sin(i * 0.9) * 0.4, i * 10, z - (0.6 if i % 2 else 0)) for i in range(-9, 10)], 0.4)


# ---- Air hockey ----


def lathe(m, prof, n=96):
    v, f = [], []
    for i in range(n):
        a = 2 * math.pi * i / n
        v += [(r * K * math.cos(a), r * K * math.sin(a), z * K) for r, z in prof]
    p = len(prof)
    for i in range(n):
        for k in range(p - 1):
            a, b = i * p, ((i + 1) % n) * p
            f.append((a + k, b + k, b + k + 1, a + k + 1))
    me = bpy.data.meshes.new("l")
    me.from_pydata(v, [], f)
    o = bpy.data.objects.new("l", me)
    bpy.context.scene.collection.objects.link(o)
    s = o.modifiers.new("s", "SUBSURF")
    s.levels = s.render_levels = 2
    return finish(o, m)


def mallet(color, dark):
    c, d = mat(color, 0.22, 0, 1), mat(dark, 0.3, 0, 1)
    lathe(d, [(30, 0), (33.4, 1), (33.6, 4), (33, 7), (30.5, 8), (29, 8)])
    lathe(c, [(29.5, 7.6), (28.6, 8.6), (25, 9), (20, 7.5), (16.5, 7.5), (14.5, 10), (13.8, 18)])
    lathe(c, [(13.8, 18), (13.8, 22), (12, 26.5), (7, 28.6), (0.01, 29)])


def puck():
    k = mat("#1f2430", 0.35, 0, 0.6)
    lathe(k, [(15, 0), (17.6, 1), (17.8, 4), (17, 7), (15, 8), (13, 8), (12, 6.6), (0.01, 6.4)])
    lathe(mat("#64748b", 0.3, 0, 1), [(11.2, 6.6), (10.8, 7.4), (9.6, 7.4), (9.2, 6.6)])


JOBS = {}
for team, (c, d) in {"mine": (YELLOW, YELLOW_D), "rival": (RED, RED_D)}.items():
    JOBS[f"car-f1-{team}"] = (48, 28, lambda c=c, d=d: f1(c, d))
    JOBS[f"car-rally-{team}"] = (48, 28, lambda c=c, d=d: rally(c, d, False))
    JOBS[f"car-rally-snow-{team}"] = (48, 28, lambda c=c, d=d: rally(c, d, True))
    JOBS[f"mallet-{team}"] = (72, 72, lambda c=c, d=d: mallet(c, "#c2570c" if d == YELLOW_D else d))
JOBS["puck"] = (40, 40, puck)
JOBS["basketball"] = (26, 26, basketball)
for i in range(12):
    JOBS[f"football-{i:02d}"] = (22, 22, lambda i=i: football(2 * math.pi * i / 12))
JOBS["hoop"] = (64, 148, hoop)
JOBS["goal"] = (40, 200, goal)

for name, (w, h, build) in JOBS.items():
    if ONLY and name not in ONLY and not any(name.startswith(o) for o in ONLY):
        continue
    PX = {"basketball": 12, "goal": 5, "hoop": 6, "puck": 7, "mallet-mine": 6, "mallet-rival": 6}.get(name, 12 if name.startswith("football") else 8)
    scene(w, h)
    build()
    save(name)
    print("ok", name, flush=True)
