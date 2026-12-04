"""List a scene: objects, groups (pivots), camera, lights and render settings.

    Blender -b scene.blend --python py/blender/inspect_scene.py
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from _args import result  # noqa: E402


def r(v, n=4):
    return [round(x, n) for x in v]


scene = bpy.context.scene
objects = []
for o in bpy.data.objects:
    objects.append({
        "name": o.name,
        "type": o.type,
        "parent": o.parent.name if o.parent else None,
        "location": r(o.location),
        "rotation_deg": r([x * 57.29578 for x in o.rotation_euler], 2),
        "dimensions": r(o.dimensions),
        "materials": [s.material.name for s in getattr(o, "material_slots", []) if s.material],
        "hidden_render": o.hide_render,
    })

groups = {}
for o in objects:
    if o["parent"]:
        groups.setdefault(o["parent"], []).append(o["name"])

cam = scene.camera
camera = None
if cam:
    camera = {
        "name": cam.name,
        "location": r(cam.location),
        "rotation_deg": r([x * 57.29578 for x in cam.rotation_euler], 2),
        "lens_mm": round(cam.data.lens, 2),
        "sensor_mm": round(cam.data.sensor_width, 2),
    }

lights = [
    {"name": o.name, "kind": o.data.type, "energy": round(o.data.energy, 2), "location": r(o.location)}
    for o in bpy.data.objects if o.type == "LIGHT"
]

render = scene.render
result({
    "ok": True,
    "file": bpy.data.filepath,
    "engine": render.engine,
    "resolution": [render.resolution_x, render.resolution_y],
    "resolution_percentage": render.resolution_percentage,
    "samples": getattr(scene.cycles, "samples", None) if render.engine == "CYCLES" else None,
    "camera": camera,
    "lights": lights,
    "groups": groups,
    "objects": objects,
})
