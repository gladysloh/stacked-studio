"""Render a scene, optionally after moving objects, groups, the camera or lights.

    Blender -b scene.blend --python py/blender/render.py -- '{
      "out": "/abs/path/layout.png",
      "aspect": "4:5",            # from the deliverable
      "long_edge": 1340,          # px of the longer side at full size
      "preview": true,            # half size, fewer samples
      "samples": 64,              # optional override
      "moves": {"Rack_pivot": {"location": [x, y, z], "rotation_deg": [x, y, z]},
                "Camera": {"location": [...], "lens_mm": 55}},
      "hide": ["Product_backup"],
      "save_blend": "/abs/path/scene-v2.blend"   # optional: keep the moved scene
    }'

The input .blend is never overwritten. When moves are given and save_blend is
not, a copy is saved next to the output as <out>.blend so the layout can be
reproduced.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _args import args, fail, resolution, result  # noqa: E402

a = args()
out = a.get("out")
if not out:
    fail("out is required")
src = bpy.data.filepath

scene = bpy.context.scene
moved = []
for name, change in (a.get("moves") or {}).items():
    o = bpy.data.objects.get(name)
    if o is None:
        fail(f"no object named {name}")
    if "location" in change:
        o.location = change["location"]
    if "rotation_deg" in change:
        o.rotation_euler = [math.radians(v) for v in change["rotation_deg"]]
    if "scale" in change:
        s = change["scale"]
        o.scale = [s, s, s] if isinstance(s, (int, float)) else s
    if "lens_mm" in change and o.type == "CAMERA":
        o.data.lens = change["lens_mm"]
    if "energy" in change and o.type == "LIGHT":
        o.data.energy = change["energy"]
    moved.append(name)

for name in a.get("hide") or []:
    o = bpy.data.objects.get(name)
    if o:
        o.hide_render = True

rx, ry = resolution(a.get("aspect", "4:5"), int(a.get("long_edge", 1340)))
render = scene.render
render.resolution_x, render.resolution_y = rx, ry
preview = bool(a.get("preview"))
render.resolution_percentage = 50 if preview else 100
if render.engine == "CYCLES":
    scene.cycles.samples = int(a.get("samples") or (48 if preview else 192))
    scene.cycles.use_denoising = True
render.image_settings.file_format = "PNG"
render.filepath = out
os.makedirs(os.path.dirname(out), exist_ok=True)
bpy.ops.render.render(write_still=True)

saved = None
if a.get("save_blend") or moved:
    saved = a.get("save_blend") or os.path.splitext(out)[0] + ".blend"
    if os.path.abspath(saved) == os.path.abspath(src):
        fail("refusing to overwrite the input .blend")
    bpy.ops.wm.save_as_mainfile(filepath=saved, copy=True)

result({
    "ok": True,
    "out": out,
    "size": [rx * render.resolution_percentage // 100, ry * render.resolution_percentage // 100],
    "engine": render.engine,
    "samples": getattr(scene.cycles, "samples", None),
    "moved": moved,
    "blend": saved,
})
