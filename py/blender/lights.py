"""A lookdev light rig: key, fill and rim, with the key direction as a setting.

    Blender -b scene.blend --python py/blender/lights.py -- '{
      "key": "upper-left",        # upper-left | upper-right | left | right | front | back | top
      "target": "Product",            # object the rig is aimed at (default: world origin)
      "distance": 1.0,            # metres from the target
      "strength": 1.0,            # overall multiplier
      "replace": true,            # remove existing lights first
      "hdri": "/abs/path/studio.exr",       # optional world lighting
      "save_blend": "/abs/path/scene-lit.blend"
    }'

Import it from other scripts: `from lights import rig`.
"""
import math
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402
from mathutils import Vector  # noqa: E402

# Direction the key light comes FROM, as (azimuth°, elevation°); camera looks along +Y.
DIRECTIONS = {
    "upper-left": (-45, 50), "upper-right": (45, 50), "left": (-90, 20), "right": (90, 20),
    "front": (0, 30), "back": (180, 35), "top": (0, 85),
}


def _place(name, kind, target, az, el, dist, energy, size=0.5):
    data = bpy.data.lights.new(name, kind)
    data.energy = energy
    if kind == "AREA":
        data.size = size
    o = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(o)
    a, e = math.radians(az), math.radians(el)
    o.location = target + Vector((math.sin(a) * math.cos(e), -math.cos(a) * math.cos(e), math.sin(e))) * dist
    o.rotation_euler = (target - o.location).to_track_quat("-Z", "Y").to_euler()
    return o


def rig(key="upper-left", target_name=None, distance=1.0, strength=1.0, replace=True, hdri=None):
    if key not in DIRECTIONS:
        raise ValueError(f"key must be one of {sorted(DIRECTIONS)}")
    if replace:
        for o in [o for o in bpy.data.objects if o.type == "LIGHT"]:
            bpy.data.objects.remove(o, do_unlink=True)
    t = bpy.data.objects.get(target_name) if target_name else None
    target = t.matrix_world.translation.copy() if t else Vector((0, 0, 0))
    az, el = DIRECTIONS[key]
    made = [
        _place("Key", "AREA", target, az, el, distance, 60 * strength, 0.6),
        _place("Fill", "AREA", target, -az * 0.5, 15, distance * 1.2, 15 * strength, 1.0),
        _place("Rim", "AREA", target, 180 - az * 0.6, 35, distance, 40 * strength, 0.4),
    ]
    if hdri:
        world = bpy.context.scene.world or bpy.data.worlds.new("World")
        bpy.context.scene.world = world
        world.use_nodes = True
        nodes = world.node_tree.nodes
        env = nodes.new("ShaderNodeTexEnvironment")
        env.image = bpy.data.images.load(hdri)
        world.node_tree.links.new(env.outputs["Color"], nodes["Background"].inputs["Color"])
    return [o.name for o in made]


if __name__ == "__main__":
    from _args import args, fail, result
    a = args()
    try:
        made = rig(a.get("key", "upper-left"), a.get("target"), float(a.get("distance", 1.0)),
                   float(a.get("strength", 1.0)), bool(a.get("replace", True)), a.get("hdri"))
    except ValueError as e:
        fail(str(e))
    saved = a.get("save_blend")
    if saved:
        if os.path.abspath(saved) == os.path.abspath(bpy.data.filepath):
            fail("refusing to overwrite the input .blend")
        bpy.ops.wm.save_as_mainfile(filepath=saved, copy=True)
    result({"ok": True, "lights": made, "blend": saved})
