"""Check views of a product model, for approval before it's used in scenes.

    Blender -b --python py/blender/product_views.py -- '{
      "model": "/abs/path/product.glb",     # .glb/.gltf, or a .blend (all its mesh objects)
      "out_dir": "/abs/path/views",
      "views": ["front", "three_quarter", "side", "top"],
      "size": 800
    }'

Renders each view on neutral grey with soft even light, so shape, proportions
and label placement can be compared with the packshot. Writes <view>.png.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402
from _args import args, fail, result  # noqa: E402

# (azimuth°, elevation°) of the camera around the product; front faces -Y.
VIEWS = {"front": (0, 5), "three_quarter": (35, 20), "side": (90, 5), "top": (0, 80), "back": (180, 5)}

a = args()
model = a.get("model")
out_dir = a.get("out_dir")
if not model or not out_dir:
    fail("model and out_dir are required")
os.makedirs(out_dir, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene
ext = os.path.splitext(model)[1].lower()
if ext in (".glb", ".gltf"):
    bpy.ops.import_scene.gltf(filepath=model)
elif ext == ".blend":
    with bpy.data.libraries.load(model) as (src, dst):
        dst.objects = list(src.objects)
    for o in dst.objects:
        if o and o.type == "MESH":
            scene.collection.objects.link(o)
else:
    fail(f"unsupported model type {ext}")

meshes = [o for o in scene.objects if o.type == "MESH"]
if not meshes:
    fail("no mesh found in the model")
bpy.context.view_layer.update()
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
centre, extent = (lo + hi) / 2, hi - lo
radius = max(extent) or 1.0

# Normal studio packshot lighting (the default for every check view): a bright, even light-grey
# surround that fills every side, plus very large, low-energy softboxes for gentle shape.
# No hard highlights or deep shadows, so the model reads like the product's packshot.
world = bpy.data.worlds.new("studio")
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (0.75, 0.75, 0.75, 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.75
scene.world = world
for az, el, energy, strip in ((-22, 8, 9, True), (40, 15, 2.5, False), (180, 30, 1.2, False), (0, 75, 2, False)):
    # front-left: a tall soft strip, so the body gets the packshot's soft vertical sheen; the rest: very large boxes
    d = bpy.data.lights.new("L", "AREA")
    d.energy, d.size = energy * radius * radius * 6, radius * 5
    if strip:
        d.shape, d.size, d.size_y = "RECTANGLE", radius * 0.8, radius * 4
    lo_ = bpy.data.objects.new("L", d)
    scene.collection.objects.link(lo_)
    ar, er = math.radians(az), math.radians(el)
    lo_.location = centre + Vector((math.sin(ar) * math.cos(er), -math.cos(ar) * math.cos(er), math.sin(er))) * radius * 3
    lo_.rotation_euler = (centre - lo_.location).to_track_quat("-Z", "Y").to_euler()

cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 85
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
scene.render.engine = "CYCLES"
scene.cycles.samples = 64
scene.cycles.use_denoising = True
scene.view_settings.view_transform = "Standard"  # keep label colours as photographed (AgX greys them)
size = int(a.get("size", 800))
scene.render.resolution_x = scene.render.resolution_y = size
scene.render.image_settings.file_format = "PNG"

written = {}
for view in a.get("views") or ["front", "three_quarter", "side", "top"]:
    if isinstance(view, dict):  # custom angle, e.g. to match a packshot: {"name": "packshot", "az": 0, "el": 12}
        az, el, view = float(view.get("az", 0)), float(view.get("el", 0)), view.get("name", "custom")
    elif view in VIEWS:
        az, el = VIEWS[view]
    else:
        fail(f"unknown view {view}; use {sorted(VIEWS)} or {{name, az, el}}")
    ar, er = math.radians(az), math.radians(el)
    dist = radius / (2 * math.tan(cam_data.angle / 2)) * 1.5
    cam.location = centre + Vector((math.sin(ar) * math.cos(er), -math.cos(ar) * math.cos(er), math.sin(er))) * dist
    cam.rotation_euler = (centre - cam.location).to_track_quat("-Z", "Y").to_euler()
    path = os.path.join(out_dir, f"{view}.png")
    scene.render.filepath = path
    bpy.ops.render.render(write_still=True)
    written[view] = path

result({"ok": True, "views": written, "size_m": [round(v, 4) for v in extent], "meshes": [o.name for o in meshes]})
