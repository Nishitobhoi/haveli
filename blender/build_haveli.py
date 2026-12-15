"""
Builds the Paneli Haveli 3D model in Blender and exports it as a GLB for the website.

Run:
  blender --background --python blender/build_haveli.py -- public/models/haveli.glb blender/fonts/Anton-Regular.ttf

Units are metres. Blender is Z-up; the front of the haveli faces -Y
(the glTF exporter turns this into +Z, which is where the website camera sits).
"""
import bpy
import bmesh
import math
import sys

argv = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
OUT = argv[0] if argv else "haveli.glb"
FONT = argv[1] if len(argv) > 1 else None

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


# ---------------------------------------------------------------- materials
def srgb_to_linear(c):
    return ((c + 0.055) / 1.055) ** 2.4 if c > 0.04045 else c / 12.92


def material(name, hexcol, rough=0.85, metal=0.0, emit=0.0, double=False):
    m = bpy.data.materials.new(name)
    if m.node_tree is None:  # older Blender versions need nodes switched on
        m.use_nodes = True
    nt = m.node_tree
    bsdf = nt.nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        out = nt.nodes.get("Material Output") or nt.nodes.new("ShaderNodeOutputMaterial")
        nt.links.new(bsdf.outputs[0], out.inputs[0])
    rgb = [srgb_to_linear(int(hexcol[i:i + 2], 16) / 255) for i in (1, 3, 5)]
    bsdf.inputs["Base Color"].default_value = (*rgb, 1)
    bsdf.inputs["Roughness"].default_value = rough
    bsdf.inputs["Metallic"].default_value = metal
    if emit:
        for key in ("Emission Color", "Emission"):
            if key in bsdf.inputs:
                bsdf.inputs[key].default_value = (*rgb, 1)
                break
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = emit
    m.use_backface_culling = not double
    return m


M = {
    "stone": material("Sandstone", "#e8d8bb"),
    "trim": material("Trim", "#c7ac80"),
    "white": material("Dome", "#f4eee2", rough=0.6),
    "dark": material("Window", "#231d19", rough=0.9),
    "red": material("Vermilion", "#c8341b", rough=0.55),
    "gold": material("Gold", "#d9a441", rough=0.35, metal=0.6),
    "board": material("Board", "#1a1816", rough=0.7),
    "letter": material("Lettering", "#f0c869", rough=0.4, metal=0.3, emit=0.35),
    "kesar": material("Kesar", "#e3a13a", rough=0.6, double=True),
    "flag": material("Flag", "#d83a1d", rough=0.7, double=True),
}

parts = []


def finish(obj, mat, smooth=False):
    obj.data.materials.clear()
    obj.data.materials.append(mat)
    if smooth:
        for p in obj.data.polygons:
            p.use_smooth = True
    parts.append(obj)
    return obj


def box(size, loc, mat, rot=(0, 0, 0)):
    bpy.ops.mesh.primitive_cube_add(size=1, location=loc, rotation=rot)
    o = bpy.context.active_object
    o.scale = size
    return finish(o, mat)


def cyl(r, depth, loc, mat, rot=(0, 0, 0), verts=32, smooth=True):
    bpy.ops.mesh.primitive_cylinder_add(radius=r, depth=depth, location=loc, rotation=rot, vertices=verts)
    return finish(bpy.context.active_object, mat, smooth)


def cone(r1, r2, depth, loc, mat, verts=24):
    bpy.ops.mesh.primitive_cone_add(radius1=r1, radius2=r2, depth=depth, location=loc, vertices=verts)
    return finish(bpy.context.active_object, mat, True)


def sphere(r, loc, mat, scale=(1, 1, 1), half=False, seg=32, rings=16):
    bpy.ops.mesh.primitive_uv_sphere_add(radius=r, location=loc, segments=seg, ring_count=rings)
    o = bpy.context.active_object
    if half:  # keep only the upper half -> dome
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bmesh.ops.delete(bm, geom=[v for v in bm.verts if v.co.z < -1e-4], context="VERTS")
        bm.to_mesh(o.data)
        bm.free()
    o.scale = scale
    return finish(o, mat, True)


def tri(points, mat):
    me = bpy.data.meshes.new("tri")
    me.from_pydata(points, [], [list(range(len(points)))])
    o = bpy.data.objects.new("tri", me)
    scene.collection.objects.link(o)
    return finish(o, mat)


# ---------------------------------------------------------------- dimensions
W, D, PL, H = 8.0, 6.0, 0.4, 4.0          # body width, depth, plinth height, wall height
TOP = PL + H                                # roof level
FY = -D / 2                                 # front wall plane (y)

# plinth and front steps
box((W + 1.0, D + 1.0, PL), (0, 0, PL / 2), M["trim"])
for i in range(3):
    h = PL * (i + 1) / 3
    box((3.6, 0.32, h), (0, FY - 0.5 - 0.32 * (2 - i) - 0.16, h / 2), M["trim"])

# main body
box((W, D, H), (0, 0, PL + H / 2), M["stone"])

# corner pilasters
for sx in (-1, 1):
    for sy in (-1, 1):
        box((0.38, 0.38, H), (sx * W / 2, sy * D / 2, PL + H / 2), M["trim"])

# floor band (front band is split around the gate)
BZ = PL + 1.85
box((W + 0.16, 0.16, 0.14), (0, D / 2, BZ), M["trim"])
for sx in (-1, 1):
    box((0.16, D + 0.16, 0.14), (sx * W / 2, 0, BZ), M["trim"])
    box((W / 2 - 1.55, 0.16, 0.14), (sx * (1.55 + (W / 2 - 1.55) / 2), FY, BZ), M["trim"])

# cornice + parapet merlons
box((W + 0.45, D + 0.45, 0.24), (0, 0, TOP + 0.08), M["trim"])
box((W + 0.2, D + 0.2, 0.18), (0, 0, TOP + 0.29), M["stone"])
x = -W / 2
while x <= W / 2 + 1e-6:
    for sy in (-1, 1):
        box((0.26, 0.22, 0.32), (x, sy * (D / 2 + 0.05), TOP + 0.54), M["stone"])
    x += 0.5
y = -D / 2 + 0.5
while y < D / 2 - 0.1:
    for sx in (-1, 1):
        box((0.22, 0.26, 0.32), (sx * (W / 2 + 0.05), y, TOP + 0.54), M["stone"])
    y += 0.5


# ---------------------------------------------------------------- chhatris (domed pavilions)
def chhatri(cx, cy, base, r, flag=False):
    box((2.3 * r, 2.3 * r, 0.16), (cx, cy, base + 0.08), M["trim"])
    ph = 1.1 * r
    for sx in (-1, 1):
        for sy in (-1, 1):
            cyl(0.075 * max(r, 0.6), ph, (cx + sx * 0.85 * r, cy + sy * 0.85 * r, base + 0.16 + ph / 2), M["white"], verts=16)
    top = base + 0.16 + ph
    box((2.2 * r, 2.2 * r, 0.12), (cx, cy, top + 0.06), M["trim"])
    box((2.45 * r, 2.45 * r, 0.06), (cx, cy, top + 0.15), M["white"])   # chhajja edge
    sphere(1.0 * r, (cx, cy, top + 0.18), M["white"], scale=(1, 1, 1.18), half=True)
    apex = top + 0.18 + 1.18 * r
    sphere(0.16 * r, (cx, cy, apex + 0.08 * r), M["gold"], seg=16, rings=8)        # kalash
    cone(0.1 * r, 0.0, 0.42 * r, (cx, cy, apex + 0.42 * r), M["gold"])
    if flag:
        pole_h = 1.6
        cyl(0.03, pole_h, (cx, cy, apex + 0.2 + pole_h / 2), M["gold"], verts=10)
        z0 = apex + 0.2 + pole_h - 0.05
        tri([(cx, cy, z0), (cx + 1.05, cy, z0 - 0.28), (cx, cy, z0 - 0.62)], M["flag"])


chhatri(0, 0, TOP + 0.38, 1.05, flag=True)
for sx in (-1, 1):
    for sy in (-1, 1):
        chhatri(sx * 3.15, sy * 2.15, TOP + 0.38, 0.52)


# ---------------------------------------------------------------- windows and jharokhas
def arched(cx, cy, cz, w, h, face, mat_in=M["dark"], frame=True):
    """Arched window/door on a wall. face: '-y', '+y', '-x', '+x'. (cx, cy) sits on the wall plane."""
    n = {"-y": (0, -1), "+y": (0, 1), "-x": (-1, 0), "+x": (1, 0)}[face]
    along_x = face in ("-y", "+y")
    rot = (math.pi / 2, 0, 0) if along_x else (0, math.pi / 2, 0)
    rh = h - w / 2

    def put(depth_off, scale_w, scale_h, mat, t):
        ww, hh = w * scale_w, rh * scale_h
        px, py = cx + n[0] * depth_off, cy + n[1] * depth_off
        size = (ww, t, hh) if along_x else (t, ww, hh)
        box(size, (px, py, cz + hh / 2), mat)
        cyl(ww / 2, t, (px, py, cz + hh), mat, rot=rot, verts=32, smooth=False)

    if frame:
        put(0.03, 1.0 + 0.24 / w, 1.0, M["trim"], 0.06)
    put(0.06, 1.0, 1.0, mat_in, 0.06)


# front gate: cusped (multifoil) arch in vermilion with a gold frame
GW, GT = 2.3, PL + 1.72                      # gate width, top of the straight part
def gate_layer(off, grow, mat, t):
    y = FY - off
    box((GW + grow, t, GT - PL + grow / 2), (0, y, PL + (GT - PL + grow / 2) / 2), mat)
    for gx, gz, r in ((0, GT + 0.18, 0.62), (-0.66, GT + 0.02, 0.46), (0.66, GT + 0.02, 0.46)):
        cyl(r + grow / 2, t, (gx, y, gz), mat, rot=(math.pi / 2, 0, 0), verts=40, smooth=False)

gate_layer(0.04, 0.34, M["gold"], 0.08)
gate_layer(0.09, 0.0, M["red"], 0.1)
box((0.035, 0.03, GT - PL + 0.75), (0, FY - 0.155, PL + (GT - PL + 0.75) / 2), M["board"])   # door seam
for sx in (-1, 1):
    for row in range(5):
        for col in range(2):
            sphere(0.045, (sx * (0.32 + col * 0.42), FY - 0.15, PL + 0.35 + row * 0.42), M["gold"], seg=10, rings=6)
    sphere(0.07, (sx * 0.14, FY - 0.17, PL + 1.15), M["gold"], seg=12, rings=8)   # door rings

# toran (hanging leaves) above the gate
y_t = FY - 0.17
box((3.1, 0.04, 0.05), (0, y_t, TOP - 1.1), M["gold"])
for i in range(13):
    tx = -1.5 + i * 0.25
    l = 0.22 if i % 2 == 0 else 0.15
    cone(0.06, 0.0, l, (tx, y_t, TOP - 1.1 - l / 2), M["kesar"] if i % 2 == 0 else M["red"])
    bpy.context.active_object.rotation_euler = (math.pi, 0, 0)

# signboard with lettering: PUSHTIMARGIYA HAVELI / PANELI
BZC = TOP - 0.55
box((4.3, 0.1, 0.78), (0, FY - 0.06, BZC), M["board"])
box((4.5, 0.08, 0.92), (0, FY - 0.02, BZC), M["gold"])


def text(body, size, z, spacing=0.0):
    curve = bpy.data.curves.new("txt", "FONT")
    curve.body = body
    if FONT:
        curve.font = bpy.data.fonts.load(FONT)
    curve.size = size
    curve.align_x = "CENTER"
    curve.align_y = "CENTER"
    curve.extrude = 0.012
    curve.space_character = 1.0 + spacing
    o = bpy.data.objects.new("txt", curve)
    scene.collection.objects.link(o)
    o.location = (0, FY - 0.125, z)
    o.rotation_euler = (math.pi / 2, 0, 0)
    bpy.context.view_layer.objects.active = o
    for ob in bpy.context.selected_objects:
        ob.select_set(False)
    o.select_set(True)
    bpy.ops.object.convert(target="MESH")
    return finish(bpy.context.active_object, M["letter"])


text("PUSHTIMARGIYA HAVELI", 0.36, BZC + 0.13, spacing=0.06)
text("P A N E L I", 0.2, BZC - 0.22, spacing=0.1)

# front jharokhas (upper floor) with balconies, pillars and chhajja
for sx in (-1, 1):
    jx = sx * 2.75
    arched(jx, FY, PL + 2.25, 1.05, 1.5, "-y")
    box((1.6, 0.55, 0.1), (jx, FY - 0.3, PL + 2.2), M["trim"])               # balcony
    for b in (-0.55, 0.55):
        box((0.12, 0.35, 0.28), (jx + b, FY - 0.18, PL + 2.02), M["trim"])    # brackets
    box((1.5, 0.05, 0.32), (jx, FY - 0.55, PL + 2.4), M["stone"])            # railing
    for p in (-0.68, 0.68):
        cyl(0.05, 1.45, (jx + p, FY - 0.52, PL + 2.25 + 0.72), M["white"], verts=12)
    box((1.8, 0.75, 0.08), (jx, FY - 0.35, PL + 3.72), M["trim"], rot=(math.radians(-12), 0, 0))   # chhajja
    sphere(0.55, (jx, FY - 0.3, PL + 3.78), M["white"], scale=(1.2, 0.7, 0.75), half=True)
    # lower floor window
    arched(jx, FY, PL + 0.55, 0.85, 1.15, "-y")

# side and back windows
for sx, face in ((-1, "-x"), (1, "+x")):
    for wy in (-1.5, 1.5):
        arched(sx * W / 2, wy, PL + 0.55, 0.8, 1.1, face)
        arched(sx * W / 2, wy, PL + 2.3, 0.9, 1.3, face)
for wx in (-2.6, 0, 2.6):
    arched(wx, D / 2, PL + 2.3, 0.9, 1.3, "+y")
for wx in (-2.6, 2.6):
    arched(wx, D / 2, PL + 0.55, 0.8, 1.1, "+y")
arched(0, D / 2, PL, 1.2, 1.9, "+y", mat_in=M["red"])                      # rear door


# ---------------------------------------------------------------- join + export
for ob in bpy.context.selected_objects:
    ob.select_set(False)
for o in parts:
    o.select_set(True)
bpy.context.view_layer.objects.active = parts[0]
bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)
bpy.ops.object.join()
haveli = bpy.context.active_object
haveli.name = "PaneliHaveli"
bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

bpy.ops.export_scene.gltf(filepath=OUT, export_format="GLB", export_apply=True, export_yup=True,
                          use_selection=True)
tris = sum(len(p.vertices) - 2 for p in haveli.data.polygons)
print(f"Exported {OUT} — ~{tris} triangles, {len(haveli.data.materials)} materials")
