"""Shared helpers for the Blender scripts (run inside Blender's own Python).

Every script is called as:
    Blender -b [file.blend] --python py/blender/<script>.py -- '<json args>'
and prints one line starting with RESULT: followed by JSON, so callers can
pick it out of Blender's own log output.
"""
import json
import sys


def args():
    argv = sys.argv
    if "--" not in argv:
        return {}
    rest = argv[argv.index("--") + 1:]
    if not rest:
        return {}
    return json.loads(rest[0])


def result(data):
    print("RESULT:" + json.dumps(data, default=str))
    sys.stdout.flush()


def fail(message):
    result({"ok": False, "error": message})
    sys.exit(1)


def parse_aspect(aspect):
    """'4:5' -> (4, 5)."""
    w, h = str(aspect).split(":")
    return float(w), float(h)


def resolution(aspect="4:5", long_edge=1340):
    """Pixel size for an aspect ratio, with the longer side = long_edge (even numbers)."""
    w, h = parse_aspect(aspect)
    if w >= h:
        rx, ry = long_edge, long_edge * h / w
    else:
        rx, ry = long_edge * w / h, long_edge
    return int(round(rx / 2) * 2), int(round(ry / 2) * 2)
