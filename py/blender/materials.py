"""Lookdev material presets, applied to objects by name.

    Blender -b scene.blend --python py/blender/materials.py -- '{
      "assign": {"Tube_clear": "clear_glass", "Table": "glossy_table",
                 "Tube_yellow_liquid": {"preset": "tinted_liquid", "color": [0.8, 0.9, 0.4]}},
      "save_blend": "/abs/path/scene-lookdev.blend"
    }'

Can also be imported by other scripts: `from materials import apply, PRESETS`.
Presets aim for "recognisable material type and base colour" (a lookdev render),
not final polish.
"""
import os
import sys

sys.path.insert(0, os.path.dirname(__file__))
import bpy  # noqa: E402

# Principled BSDF settings per preset. Colours are linear RGB.
PRESETS = {
    "clear_glass": {"Base Color": (1, 1, 1, 1), "Roughness": 0.02, "IOR": 1.45, "Transmission Weight": 1.0},
    "tinted_liquid": {"Base Color": (0.6, 0.8, 1, 1), "Roughness": 0.05, "IOR": 1.34, "Transmission Weight": 1.0},
    "milk": {"Base Color": (0.95, 0.93, 0.88, 1), "Roughness": 0.25, "Subsurface Weight": 0.6, "Subsurface Radius": (0.4, 0.3, 0.2)},
    "champagne_gold_pearl": {"Base Color": (0.78, 0.66, 0.45, 1), "Metallic": 0.85, "Roughness": 0.28, "Coat Weight": 0.4, "Coat Roughness": 0.15},
    "glossy_turquoise_plastic": {"Base Color": (0.05, 0.55, 0.75, 1), "Roughness": 0.12, "Coat Weight": 0.6, "Coat Roughness": 0.05},
    "frosted_plastic": {"Base Color": (0.9, 0.9, 0.9, 1), "Roughness": 0.5, "Transmission Weight": 0.6, "IOR": 1.49},
    "matte_table": {"Base Color": (0.92, 0.92, 0.92, 1), "Roughness": 0.7},
    "glossy_table": {"Base Color": (0.95, 0.95, 0.96, 1), "Roughness": 0.08, "Coat Weight": 0.5},
    "fine_sand": {"Base Color": (0.72, 0.56, 0.34, 1), "Roughness": 0.95},
    "wet_sand": {"Base Color": (0.45, 0.33, 0.2, 1), "Roughness": 0.35},
    "shallow_water": {"Base Color": (0.75, 0.9, 0.9, 1), "Roughness": 0.03, "IOR": 1.33, "Transmission Weight": 1.0},
    "painted_backdrop": {"Base Color": (0.35, 0.6, 0.9, 1), "Roughness": 0.9},
    "leaf": {"Base Color": (0.15, 0.4, 0.12, 1), "Roughness": 0.45, "Subsurface Weight": 0.3},
    "rock": {"Base Color": (0.45, 0.33, 0.22, 1), "Roughness": 0.85},
}


def make(name, color=None, **overrides):
    spec = dict(PRESETS[name])
    if color is not None:
        spec["Base Color"] = tuple(color) + ((1,) if len(color) == 3 else ())
    spec.update(overrides)
    mat = bpy.data.materials.new(f"lookdev_{name}")
    mat.use_nodes = True
    bsdf = mat.node_tree.nodes.get("Principled BSDF")
    for key, value in spec.items():
        if key in bsdf.inputs:
            bsdf.inputs[key].default_value = value
    return mat


def apply(assign):
    done = []
    for obj_name, spec in assign.items():
        o = bpy.data.objects.get(obj_name)
        if o is None or not hasattr(o.data, "materials"):
            raise ValueError(f"no mesh object named {obj_name}")
        if isinstance(spec, str):
            spec = {"preset": spec}
        mat = make(spec["preset"], spec.get("color"))
        o.data.materials.clear()
        o.data.materials.append(mat)
        done.append(obj_name)
    return done


if __name__ == "__main__":
    from _args import args, fail, result
    a = args()
    try:
        done = apply(a.get("assign") or {})
    except (ValueError, KeyError) as e:
        fail(str(e))
    saved = a.get("save_blend")
    if saved:
        if os.path.abspath(saved) == os.path.abspath(bpy.data.filepath):
            fail("refusing to overwrite the input .blend")
        bpy.ops.wm.save_as_mainfile(filepath=saved, copy=True)
    result({"ok": True, "assigned": done, "presets": sorted(PRESETS), "blend": saved})
