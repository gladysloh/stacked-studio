"""Export a scene for Stage (the browser layout view): a .glb plus a small JSON.

    Blender -b scene.blend --python py/blender/export_stage.py -- '{
      "glb": "/abs/path/stage.glb",
      "json": "/abs/path/stage.json"
    }'

The JSON lists the objects that can be moved (top-level objects and *_pivot
groups), each with its Blender world matrix, plus the shot camera (matrix,
lens, sensor) and the render size. Stage sends moves back in Blender's own
terms, so render.py can apply them directly.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _args import args, fail, result  # noqa: E402


def rows(m):
    return [round(m[i][j], 6) for i in range(4) for j in range(4)]  # row-major


a = args()
glb, out_json = a.get("glb"), a.get("json")
if not glb or not out_json:
    fail("glb and json are required")

scene = bpy.context.scene
cam = scene.camera
if cam is None:
    fail("the scene has no camera")

kw = dict(filepath=glb, export_format="GLB", export_cameras=False, export_lights=False, export_yup=True, export_apply=False)
try:
    bpy.ops.export_scene.gltf(use_renderable=True, **kw)
except TypeError:
    bpy.ops.export_scene.gltf(**kw)

objects = []
for o in scene.objects:
    if o.type in ("CAMERA", "LIGHT") or o.parent is not None:
        continue
    objects.append({
        "name": o.name,
        "type": o.type,
        "children": [c.name for c in o.children],
        "hidden": bool(o.hide_render),
        "matrix": rows(o.matrix_world),
        "dimensions": [round(v, 4) for v in o.dimensions],
    })

render = scene.render
import json  # noqa: E402
data = {
    "objects": objects,
    "camera": {
        "name": cam.name,
        "matrix": rows(cam.matrix_world),
        "lens_mm": cam.data.lens,
        "sensor_mm": cam.data.sensor_width,
        "sensor_fit": cam.data.sensor_fit,
    },
    "resolution": [render.resolution_x, render.resolution_y],
    "file": bpy.data.filepath,
}
with open(out_json, "w") as f:
    json.dump(data, f)
result({"ok": True, "glb": glb, "json": out_json, "objects": [o["name"] for o in objects]})
