# SPDX-License-Identifier: GPL-3.0-or-later
# Runs inside Blender and does what LocAI asks for, one step at a time. LocAI is a separate program: the two only talk over a connection on this computer.
# LocAI starts Blender with --disable-autoexec --python bridge.py, and puts the port and a one-time key in LOCAI_PORT and LOCAI_KEY.
import contextlib
import json
import math
import os
import queue
import socket
import sys
import threading
import traceback

import bpy
import bmesh
import numpy
from mathutils import Euler, Matrix, Vector


class Plain(Exception):
    """A problem that a person or a model can read and put right."""


# Finding and describing things

def plain(name):
    s = " ".join(str(name or "").lower().replace("_", " ").replace("-", " ").replace(".", " ").split())
    for a in ("the ", "a ", "an "):
        if s.startswith(a):
            s = s[len(a):]
    return s


def objects():
    return [o for o in bpy.context.scene.objects]


def named(name):
    n, everything = plain(name), objects()
    for o in everything:
        if plain(o.name) == n:
            return o
    near = [o for o in everything if n and (n in plain(o.name) or plain(o.name) in n)]
    if len(near) == 1:
        return near[0]
    names = ", ".join(o.name for o in (near or everything)[:40])
    raise Plain((f'Several objects fit "{name}".' if near else f'There is no object called "{name}".') + (f" Use one of these names: {names}." if names else " The project is empty."))


def three(v, what, usual=None):
    if v is None or v == "":
        return usual
    if isinstance(v, dict):
        v = [v.get("x", 0), v.get("y", 0), v.get("z", 0)]
    if isinstance(v, (int, float)):
        v = [v, v, v]
    if isinstance(v, str):
        v = v.replace("[", " ").replace("]", " ").replace(",", " ").split()
    try:
        out = [float(x) for x in v]
    except (TypeError, ValueError):
        out = []
    if len(out) != 3 or not all(math.isfinite(x) and abs(x) < 1e6 for x in out):
        raise Plain(f"{what} has to be three numbers, such as [0,0,1].")
    return out


def number(v, what, usual=None, low=None, high=None):
    if v is None or v == "":
        return usual
    try:
        n = float(v)
    except (TypeError, ValueError):
        n = math.nan
    if not math.isfinite(n):
        raise Plain(f"{what} has to be a number.")
    return max(low if low is not None else n, min(high if high is not None else n, n))


def box_of(o):
    if o.type not in {"MESH", "CURVE", "SURFACE", "FONT", "META"}:
        return None
    corners = [o.matrix_world @ Vector(c) for c in o.evaluated_get(bpy.context.evaluated_depsgraph_get()).bound_box]
    return [min(c[k] for c in corners) for k in range(3)], [max(c[k] for c in corners) for k in range(3)]


def short(v):
    return [round(x, 3) + 0.0 for x in v]


kinds = {"MESH": "shape", "FONT": "text", "LIGHT": "light", "CAMERA": "camera", "EMPTY": "group", "ARMATURE": "skeleton", "CURVE": "curve"}


def describe(o):
    bpy.context.view_layer.update()
    b, d = box_of(o), {"name": o.name, "kind": kinds.get(o.type, o.type.lower()), "at": short(o.matrix_world.translation)}
    if any(abs(x) > 1e-4 for x in o.rotation_euler):
        d["turn"] = short(math.degrees(x) for x in o.rotation_euler)
    if b:
        d["size"] = short(b[1][k] - b[0][k] for k in range(3))
        d["low"], d["high"] = short(b[0]), short(b[1])
    m = o.active_material
    if m:
        n = main_node(m) if m.node_tree else None
        if n:
            base = n.inputs["Base Color"]
            c = base.links[0].from_node.inputs[7].default_value if base.links and base.links[0].from_node.name == "LocAI color" else None if base.links else base.default_value
            d["color"] = code(c) if c else "from a picture"
        if m.get("pattern"):
            d["pattern"] = m["pattern"]
    if o.parent:
        d["in"] = o.parent.name
    if o.hide_render:
        d["hidden"] = True
    if o.modifiers:
        d["effects"] = [m.name for m in o.modifiers]
    if o.animation_data and o.animation_data.action:
        d["animated"] = True
    if o.type == "ARMATURE":
        d["bones"] = [b.name for b in o.data.bones]
    return d


def look(_a):
    s = bpy.context.scene
    return {"objects": [describe(o) for o in objects()[:150]], "more": max(0, len(objects()) - 150), "seconds": round((s.frame_end - s.frame_start + 1) / fps(), 2), "file": bpy.data.filepath}


def fps():
    r = bpy.context.scene.render
    return r.fps / r.fps_base


# Colors and materials

def linear(c):
    return [x / 12.92 if x <= 0.04045 else ((x + 0.055) / 1.055) ** 2.4 for x in (int(c[i:i + 2], 16) / 255 for i in (1, 3, 5))]


def code(c):
    return "#" + "".join(f"{round(max(0, min(1, x * 12.92 if x <= 0.0031308 else 1.055 * x ** (1 / 2.4) - 0.055)) * 255):02x}" for x in list(c)[:3])


def main_node(m):
    return next((n for n in m.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)


def set_look(o, look, faces=None):
    """Gives an object a color and finish of its own, or changes the one it has when nothing else wears it."""
    if o.type == "LIGHT":
        if look.get("color"):
            o.data.color = linear(look["color"])
        return
    if not hasattr(o.data, "materials"):
        raise Plain(f'"{o.name}" has no surface to color.')
    m = o.active_material
    if m is None or m.users > 1 or faces:
        m = m.copy() if m else bpy.data.materials.new(o.name)
        m.name = f"{o.name} {look.get('name') or 'look'}"
        if faces:
            if not o.data.materials:
                o.data.materials.append(bpy.data.materials.new(o.name))
            o.data.materials.append(m)
            for i in faces:
                o.data.polygons[i].material_index = len(o.data.materials) - 1
        elif o.data.materials:
            o.data.materials[o.active_material_index] = m
        else:
            o.data.materials.append(m)
    if not m.node_tree:
        m.use_nodes = True
    n = main_node(m)
    if n is None:
        raise Plain(f'The material of "{o.name}" was built by hand in Blender. Change it there.')
    base = n.inputs["Base Color"]
    if look.get("color"):
        c = (*linear(look["color"]), 1)
        base.default_value = c
        m.diffuse_color = c
        if base.links and base.links[0].from_node.name == "LocAI color":
            base.links[0].from_node.inputs[7].default_value = c
        if n.inputs["Emission Strength"].default_value > 0:
            n.inputs["Emission Color"].default_value = c
    for k, sock in (("rough", "Roughness"), ("metal", "Metallic"), ("clear", "Transmission Weight")):
        if look.get(k) is not None:
            n.inputs[sock].default_value = number(look[k], k, 0, 0, 1)
    if look.get("glow") is not None:
        n.inputs["Emission Strength"].default_value = number(look["glow"], "glow", 0, 0, 1000)
        n.inputs["Emission Color"].default_value = base.links[0].from_node.inputs[7].default_value if base.links and base.links[0].from_node.name == "LocAI color" else base.default_value
    if "pattern" in look:
        pattern(m, n, base, look["pattern"], number(look.get("tile"), "tile", 1, 1e-3))


def pattern(m, n, base, x, tile):
    """x is a gray picture that repeats. The color is mixed in, so that it can change by itself and goes along into other programs."""
    tree, c = m.node_tree, tuple(base.default_value)
    mix = base.links[0].from_node if base.links else None
    if mix and mix.name == "LocAI color":
        c = tuple(mix.inputs[7].default_value)
        for name in ("LocAI place", "LocAI size", "LocAI pattern", "LocAI color"):
            if name in tree.nodes:
                tree.nodes.remove(tree.nodes[name])
    else:
        for link in list(base.links):
            tree.links.remove(link)
    base.default_value = c
    m["pattern"] = x["kind"] if x else ""
    if not x:
        return
    picture = next((i for i in bpy.data.images if i.get("pattern") == x["kind"]), None)
    if picture is None:
        picture = bpy.data.images.load(x["path"])
        picture.name, picture["pattern"] = f"Pattern {x['kind']}", x["kind"]
        picture.pack()
    made = []
    for name, sort in (("place", "ShaderNodeTexCoord"), ("size", "ShaderNodeMapping"), ("pattern", "ShaderNodeTexImage"), ("color", "ShaderNodeMix")):
        t = tree.nodes.new(sort)
        t.name = t.label = f"LocAI {name}"
        t.location = (n.location.x - 900 + len(made) * 220, n.location.y)
        made.append(t)
    place, size, image, mix = made
    size.inputs["Scale"].default_value = (1 / tile,) * 3
    image.image = picture
    mix.data_type, mix.blend_type = "RGBA", "MULTIPLY"
    # A mixing node has inputs for every kind of value. These are the factor and the two colors.
    mix.inputs[0].default_value, mix.inputs[7].default_value = 1, c
    tree.links.new(place.outputs["UV"], size.inputs["Vector"])
    tree.links.new(size.outputs["Vector"], image.inputs["Vector"])
    tree.links.new(image.outputs["Color"], mix.inputs[6])
    tree.links.new(mix.outputs[2], base)


def wrap(o):
    """Lays pictures flat on every side of a shape in their true size, upright on walls."""
    d = o.data
    if o.type != "MESH" or any(u.name != "LocAI" for u in d.uv_layers):
        return
    u = d.uv_layers.get("LocAI") or d.uv_layers.new(name="LocAI")
    for p in d.polygons:
        k = max(range(3), key=lambda i: abs(p.normal[i]))
        across, up = [(1, 2), (0, 2), (0, 1)][k]
        for i in p.loop_indices:
            v = d.vertices[d.loops[i].vertex_index].co
            u.data[i].uv = (v[across], v[up])


# Making and changing objects

def link(o):
    bpy.context.scene.collection.objects.link(o)
    return o


def put_into(o, parent):
    if parent in [o, *o.children_recursive]:
        raise Plain("An object can't go inside itself.")
    bpy.context.view_layer.update()
    w = o.matrix_world.copy()
    o.parent = parent
    bpy.context.view_layer.update()
    o.matrix_world = w


def add(a):
    made = []
    for x in a["objects"]:
        name, kind = str(x.get("name") or "Object")[:60], x.get("kind")
        if kind == "light":
            sort = {"sun": "SUN", "spot": "SPOT", "area": "AREA"}.get(x.get("light"), "POINT")
            data = bpy.data.lights.new(name, sort)
            data.energy = number(x.get("strength"), "strength", 3 if sort == "SUN" else 300, 0, 1e6)
            o = bpy.data.objects.new(name, data)
        elif kind == "camera":
            o = bpy.data.objects.new(name, bpy.data.cameras.new(name))
            if x.get("lens"):
                o.data.lens = number(x["lens"], "lens", 50, 1, 500)
            bpy.context.scene.camera = o
        elif kind == "text":
            data = bpy.data.curves.new(name, "FONT")
            data.body, data.align_x = str(x.get("text") or name)[:2000], "CENTER"
            data.size, data.extrude = number(x.get("height"), "height", 0.5, 1e-3), number(x.get("depth"), "depth", 0.05, 0) / 2
            o = bpy.data.objects.new(name, data)
        elif kind == "group":
            o = bpy.data.objects.new(name, None)
        else:
            m = x["mesh"]
            data = bpy.data.meshes.new(name)
            data.from_pydata([m["p"][i:i + 3] for i in range(0, len(m["p"]), 3)], [], m["f"])
            if data.validate():
                data.update()
            o = bpy.data.objects.new(name, data)
            wrap(o)
            smooth(o, 30)
        link(o)
        o.location = three(x.get("at"), "at", [0, 0, 0])
        o.rotation_euler = [math.radians(v) for v in three(x.get("turn"), "turn", [90, 0, 0] if kind == "text" else [0, 0, 0])]
        if x.get("aim") is not None:
            aim(o, x["aim"])
        if x.get("look"):
            set_look(o, x["look"])
        made.append(o)
        if x.get("inside"):
            put_into(o, named(x["inside"]))
        if x.get("cut_from"):
            if x.get("through"):  # a hole without a depth goes all the way through; its shape is 1 high
                bpy.context.view_layer.update()
                b = box_of(named(x["cut_from"]))
                more = (b[1][2] - b[0][2]) * 0.05 or 0.01
                o.location.z, o.scale.z = b[0][2] - more, b[1][2] - b[0][2] + more * 2
                bpy.context.view_layer.update()
            boolean(named(x["cut_from"]), [o], "DIFFERENCE")
            made.remove(o)
            bpy.data.objects.remove(o)
    return {"made": [describe(o) for o in made]}


def aim(o, at):
    bpy.context.view_layer.update()
    if isinstance(at, str) and not at.strip().startswith("["):
        t = named(at)
        b = box_of(t)
        to = Vector([(b[0][k] + b[1][k]) / 2 for k in range(3)]) if b else t.matrix_world.translation
    else:
        to = Vector(three(at, "aim"))
    way = to - Vector(o.matrix_world.translation if o.parent else o.location)
    if way.length < 1e-6:
        raise Plain("It can't look at the place where it stands.")
    o.rotation_mode = "XYZ"
    o.rotation_euler = way.to_track_quat("-Z", "Y").to_euler()


def change(a):
    out = []
    for x in a["objects"]:
        o = named(x.get("name"))
        at, move, turn, size = three(x.get("at"), "at"), three(x.get("move"), "move"), three(x.get("turn"), "turn"), three(x.get("size"), "size")
        bpy.context.view_layer.update()
        if at or move:
            to = Vector(at) if at else o.matrix_world.translation.copy()
            to += Vector(move or [0, 0, 0])
            o.location = (o.parent.matrix_world @ o.matrix_parent_inverse).inverted() @ to if o.parent else to
        if turn:
            o.rotation_mode = "XYZ"
            o.rotation_euler = [math.radians(v) for v in turn]
        if x.get("times") is not None:
            o.scale = Vector(o.scale) * number(x["times"], "times", 1, 1e-4, 1e4)
        if size:
            bpy.context.view_layer.update()
            now = o.dimensions
            o.scale = [o.scale[k] * abs(size[k]) / now[k] if now[k] > 1e-9 and size[k] else o.scale[k] for k in range(3)]
        if x.get("look"):
            for t in [o] + ([c for c in o.children_recursive if hasattr(c.data, "materials")] if o.type == "EMPTY" else []):
                if t.type != "EMPTY":
                    set_look(t, x["look"])
        if x.get("strength") is not None and o.type == "LIGHT":
            o.data.energy = number(x["strength"], "strength", 0, 0, 1e6)
        if x.get("text") is not None and o.type == "FONT":
            o.data.body = str(x["text"])[:2000]
        if x.get("aim") is not None:
            aim(o, x["aim"])
        if isinstance(x.get("hide"), bool):
            for t in [o, *o.children_recursive]:
                t.hide_render = x["hide"]
                t.hide_viewport = x["hide"]
        if x.get("rename"):
            o.name = str(x["rename"])[:60]
        out.append(o)
    return {"changed": [describe(o) for o in out]}


def arrange(a):
    do, some = a["action"], [named(n) for n in a.get("names") or []]
    some = list(dict.fromkeys(some))
    if not some:
        raise Plain("Say which objects, in names.")
    if do == "delete":
        gone = {o for s in some for o in [s, *s.children_recursive]}
        names = [o.name for o in gone]
        for o in gone:
            bpy.data.objects.remove(o)
        return {"gone": names}
    if do == "copy":
        by, made = Vector(three(a.get("move"), "move", [0, 0, 0])), []
        if not by.length:
            raise Plain("Say in move how far each copy is from the one before, such as [1,0,0].")
        for i in range(1, int(number(a.get("count"), "count", 1, 1, 100)) + 1):
            for s in some:
                twins = {}
                for o in [s, *s.children_recursive]:
                    c = o.copy()
                    if o.data:
                        c.data = o.data.copy()
                    link(c)
                    twins[o] = c
                for o, c in twins.items():
                    if o.parent in twins:
                        c.parent = twins[o.parent]
                        c.matrix_parent_inverse = o.matrix_parent_inverse
                twins[s].location = Vector(s.location) + by * i
                made.append(twins[s])
        return {"made": [describe(o) for o in made]}
    if do == "group":
        g = link(bpy.data.objects.new(str(a.get("new_name") or "Group")[:60], None))
        boxes = [b for b in (box_of(o) for o in some) if b]
        if boxes:
            low, high = [min(b[0][k] for b in boxes) for k in range(3)], [max(b[1][k] for b in boxes) for k in range(3)]
            g.location = [(low[0] + high[0]) / 2, (low[1] + high[1]) / 2, low[2]]
        for o in some:
            put_into(o, g)
        return {"made": [describe(g)]}
    if do == "ungroup":
        out = []
        for g in some:
            for o in list(g.children):
                bpy.context.view_layer.update()
                w = o.matrix_world.copy()
                o.parent = None
                o.matrix_world = w
                out.append(o)
            if g.type == "EMPTY":
                bpy.data.objects.remove(g)
        return {"changed": [describe(o) for o in out]}
    if do in ("join", "cut", "overlap"):
        if len(some) < 2:
            raise Plain("Choose two or more shapes. The first one is the one that stays.")
        boolean(some[0], some[1:], {"join": "UNION", "cut": "DIFFERENCE", "overlap": "INTERSECT"}[do])
        for o in some[1:]:
            bpy.data.objects.remove(o)
        return {"changed": [describe(some[0])]}
    if do == "to_ground":
        for o in some:
            low = [b[0][2] for b in (box_of(t) for t in [o, *o.children_recursive]) if b]
            if low:
                o.location.z -= min(low)
        return {"changed": [describe(o) for o in some]}
    raise Plain("Use one of these actions: delete, copy, group, ungroup, join, cut, overlap, to_ground, undo.")


def solid(o):
    if o.type != "MESH":
        raise Plain(f'"{o.name}" isn\'t a shape.')
    return o


def settle(o, only=None):
    """Turns an effect into real points."""
    bpy.context.view_layer.update()
    keep = [m for m in o.modifiers if only and m != only]
    shown = {m: m.show_viewport for m in keep}
    for m in keep:
        m.show_viewport = False
    new = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get()), preserve_all_data_layers=True, depsgraph=bpy.context.evaluated_depsgraph_get())
    old, name = o.data, o.data.name
    o.data = new
    for m in list(o.modifiers):
        if m in keep:
            m.show_viewport = shown[m]
        else:
            o.modifiers.remove(m)
    if not old.users:
        bpy.data.meshes.remove(old)
    new.name = name


def boolean(o, others, how):
    solid(o)
    for t in others:
        solid(t)
        m = o.modifiers.new("Cut", "BOOLEAN")
        m.operation, m.object, m.solver = how, t, "EXACT"
        settle(o, m)
        if not o.data.polygons:
            raise Plain("Nothing would be left of the shape.")
    wrap(o)


def smooth(o, degrees):
    o.data.shade_smooth()
    if hasattr(o.data, "set_sharp_from_angle"):
        o.data.set_sharp_from_angle(angle=math.radians(degrees))


ways = {"top": (0, 0, 1), "bottom": (0, 0, -1), "front": (0, -1, 0), "back": (0, 1, 0), "left": (-1, 0, 0), "right": (1, 0, 0)}


def faces_on(o, side):
    """The faces that look toward one side in the world, and of those the outermost ones."""
    if side == "all":
        return [p.index for p in o.data.polygons]
    bpy.context.view_layer.update()
    way, turn = Vector(ways[side]), o.matrix_world.to_3x3().inverted().transposed()
    hits = [(p.index, (o.matrix_world @ p.center).dot(way)) for p in o.data.polygons if (turn @ p.normal).normalized().dot(way) > 0.7]
    if not hits:
        raise Plain(f'"{o.name}" has no {side} side.')
    far = max(d for _, d in hits)
    return [i for i, d in hits if d > far - max(o.dimensions) * 0.02 - 1e-5]


def bake_scale(o):
    if any(abs(s - 1) > 1e-6 for s in o.scale):
        o.data.transform(Matrix.Diagonal((*o.scale, 1)))
        for c in o.children:
            c.matrix_parent_inverse = Matrix.Diagonal((*o.scale, 1)) @ c.matrix_parent_inverse
        o.scale = (1, 1, 1)


def shape(a):
    o, do, side = solid(named(a.get("name"))), a["action"], a.get("side") or "top"
    amount, steps = number(a.get("amount"), "amount"), int(number(a.get("steps"), "steps", 1, 1, 100))
    if side not in ways and side != "all":
        raise Plain("side has to be top, bottom, front, back, left, right or all.")
    if o.data.users > 1:
        o.data = o.data.copy()
    small = min([d for d in o.dimensions if d > 1e-6] or [1])
    axis = {"x": 0, "y": 1, "z": 2}.get(str(a.get("axis") or "").lower())

    def effect(name, kind, **k):
        m = o.modifiers.new(name, kind)
        for key, v in k.items():
            setattr(m, key, v)
        return m
    if do == "color":
        set_look(o, a.get("look") or {}, None if side == "all" else faces_on(o, side))
    elif do in ("extrude", "inset", "open"):
        settle(o)
        bake_scale(o)
        pick = faces_on(o, side)
        bm = bmesh.new()
        bm.from_mesh(o.data)
        bm.faces.ensure_lookup_table()
        faces = [bm.faces[i] for i in pick]
        if do == "open":
            bmesh.ops.delete(bm, geom=faces, context="FACES")
        elif do == "inset":
            bmesh.ops.inset_region(bm, faces=faces, thickness=abs(amount or small * 0.15), use_even_offset=True, use_boundary=True)
        else:
            if not amount:
                bm.free()
                raise Plain("Say in amount how far.")
            way = sum((f.normal * f.calc_area() for f in faces), Vector()).normalized()
            new = bmesh.ops.extrude_face_region(bm, geom=faces)["geom"]
            bmesh.ops.delete(bm, geom=faces, context="FACES")
            bmesh.ops.translate(bm, vec=way * amount, verts=[v for v in new if isinstance(v, bmesh.types.BMVert)])
        bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
        bm.to_mesh(o.data)
        bm.free()
        wrap(o)
        smooth(o, 30)
    elif do == "bevel":
        effect("Rounded edges", "BEVEL", width=abs(amount or small * 0.08), segments=max(1, min(12, steps)), limit_method="ANGLE", harden_normals=False)
    elif do == "smooth":
        effect("Smooth", "SUBSURF", levels=min(3, max(1, steps)), render_levels=min(4, max(2, steps)))
        o.data.shade_smooth()
    elif do == "thicken":
        effect("Walls", "SOLIDIFY", thickness=abs(amount or small * 0.1), offset=-1)
    elif do == "mirror":
        effect("Mirror", "MIRROR", use_axis=[k == (axis or 0) for k in range(3)])
    elif do == "repeat":
        m = effect("Repeat", "ARRAY", count=max(2, steps), use_relative_offset=False, use_constant_offset=True)
        k = axis or 0
        m.constant_offset_displace = [amount if amount is not None and i == k else o.dimensions[k] * 1.1 / (o.scale[k] or 1) if i == k else 0 for i in range(3)]
    elif do in ("twist", "bend", "taper", "stretch"):
        if len(o.data.vertices) < 200:
            finer(o, 6)
        m = effect(do.capitalize(), "SIMPLE_DEFORM", deform_method=do.upper(), deform_axis="XYZ"[2 if axis is None else axis])
        if do in ("twist", "bend"):
            m.angle = math.radians(amount if amount is not None else 45)
        else:
            m.factor = amount if amount is not None else 0.5
    elif do == "bumps":
        finer(o, 8)
        t = bpy.data.textures.new(f"{o.name} bumps", "CLOUDS")
        t.noise_scale = max(1e-3, small * 0.4)
        effect("Bumps", "DISPLACE", texture=t, strength=amount if amount is not None else small * 0.15)
        o.data.shade_smooth()
    elif do == "simplify":
        effect("Fewer faces", "DECIMATE", ratio=number(amount, "amount", 0.5, 0.01, 1))
    elif do == "melt":
        effect("One skin", "REMESH", mode="VOXEL", voxel_size=max(small / 60, abs(amount or small * 0.06)), use_smooth_shade=True)
    elif do == "settle":
        settle(o)
    elif do == "clear_effects":
        o.modifiers.clear()
    else:
        raise Plain("LocAI doesn't know that action.")
    return {"changed": [describe(o)]}


def finer(o, cuts):
    bm = bmesh.new()
    bm.from_mesh(o.data)
    bmesh.ops.subdivide_edges(bm, edges=bm.edges, cuts=cuts, use_grid_fill=True)
    bm.to_mesh(o.data)
    bm.free()


# Moving pictures

def curves(o):
    d = o.animation_data
    if not d or not d.action:
        return []
    a = d.action
    if hasattr(a, "fcurves"):
        return list(a.fcurves)
    return [c for layer in a.layers for strip in layer.strips for bag in strip.channelbags if bag.slot == d.action_slot for c in bag.fcurves]


eases = {"smooth": "BEZIER", "even": "LINEAR", "jump": "CONSTANT", "bounce": "BOUNCE", "spring": "ELASTIC"}


def animate(a):
    s, o = bpy.context.scene, named(a.get("name"))
    bone = None
    if a.get("bone"):
        if o.type != "ARMATURE":
            raise Plain(f'"{o.name}" has no bones.')
        bone = next((b for b in o.pose.bones if plain(b.name) == plain(a["bone"])), None)
        if not bone:
            raise Plain(f"Use one of these bones: {', '.join(b.name for b in o.pose.bones)}.")
    if a.get("clear"):
        s.frame_set(s.frame_start)
        o.animation_data_clear()
    steps = a.get("steps") or []
    if not steps and not a.get("clear"):
        raise Plain('Give the steps, such as [{"second":0,"at":[0,0,0]},{"second":2,"at":[3,0,0]}].')
    t, last = bone or o, 0
    t.rotation_mode = "XYZ"
    begin = Vector(t.location)
    for x in steps:
        sec = number(x.get("second"), "second", 0, 0, 3600)
        f = s.frame_start + sec * fps()
        last = max(last, f)
        at, move, turn, scale = three(x.get("at"), "at"), three(x.get("move"), "move"), three(x.get("turn"), "turn"), x.get("times")
        if at or move:
            w = Vector(at) if at else begin + Vector(move)
            t.location = (o.parent.matrix_world @ o.matrix_parent_inverse).inverted() @ w if at and o.parent and not bone else w
            t.keyframe_insert("location", frame=f)
        if turn:
            t.rotation_euler = [math.radians(v) for v in turn]
            t.keyframe_insert("rotation_euler", frame=f)
        if scale is not None:
            t.scale = [number(scale, "times", 1, 0, 1e4)] * 3
            t.keyframe_insert("scale", frame=f)
        if isinstance(x.get("hide"), bool) and not bone:
            for k in ("hide_render", "hide_viewport"):
                setattr(o, k, x["hide"])
                o.keyframe_insert(k, frame=f)
    ease = eases.get(str(a.get("ease") or "smooth").lower(), "BEZIER")
    for c in curves(o):
        if bone and f'"{bone.name}"' not in c.data_path:
            continue
        for k in c.keyframe_points:
            if not c.data_path.startswith("hide"):
                k.interpolation = ease
        for m in [m for m in c.modifiers if m.type == "CYCLES"]:
            c.modifiers.remove(m)
        if a.get("repeat"):
            c.modifiers.new("CYCLES")
        c.update()
    if a.get("length"):
        s.frame_end = max(1, round(s.frame_start - 1 + number(a["length"], "length", 1, 0.04, 3600) * fps()))
    elif last > s.frame_end:
        s.frame_end = math.ceil(last)
    s.frame_set(s.frame_start)
    return {"changed": [describe(o)], "seconds": round((s.frame_end - s.frame_start + 1) / fps(), 2)}


def skeleton(a):
    """Bones as a list of joints from start to end. With shapes given, those bend with the bones."""
    bones = a.get("bones") or []
    if not bones:
        raise Plain('Give the bones, such as [{"name":"Arm","from":[0,0,1],"to":[0.5,0,1]}].')
    data = bpy.data.armatures.new(str(a.get("name") or "Skeleton")[:60])
    o = link(bpy.data.objects.new(data.name, data))
    pick(o)
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        for b in bones:
            e = data.edit_bones.new(str(b.get("name") or "Bone")[:60])
            e.head, e.tail = three(b.get("from"), "from", [0, 0, 0]), three(b.get("to"), "to", [0, 0, 1])
            if e.length < 1e-4:
                raise Plain(f'The bone "{e.name}" has no length. Its from and to must differ.')
            if b.get("on"):
                p = next((q for q in data.edit_bones if plain(q.name) == plain(b["on"]) and q != e), None)
                if not p:
                    raise Plain(f'"{e.name}" hangs on "{b["on"]}", which isn\'t in the list before it.')
                e.parent = p
                e.use_connect = (Vector(p.tail) - Vector(e.head)).length < 1e-4
    except Plain:
        bpy.ops.object.mode_set(mode="OBJECT")
        bpy.data.objects.remove(o)
        raise
    bpy.ops.object.mode_set(mode="OBJECT")
    for n in a.get("shapes") or []:
        s = solid(named(n))
        pick(s, o)
        try:
            bpy.ops.object.parent_set(type="ARMATURE_AUTO")
        except RuntimeError:
            raise Plain(f'The bones couldn\'t take hold of "{s.name}". It should be one closed shape around the bones.')
    return {"made": [describe(o)]}


def pick(*some):
    for o in bpy.context.view_layer.objects:
        o.select_set(o in some)
    bpy.context.view_layer.objects.active = some[-1] if some else None


# Pictures, files and steps

def surroundings(a):
    s = bpy.context.scene
    if not s.world:
        s.world = bpy.data.worlds.new("World")
    if not s.world.node_tree:
        s.world.use_nodes = True
    n = next((x for x in s.world.node_tree.nodes if x.type == "BACKGROUND"), None)
    if n and a.get("sky"):
        n.inputs[0].default_value = (*linear(a["sky"]), 1)
    if n and a.get("light") is not None:
        n.inputs[1].default_value = number(a["light"], "light", 1, 0, 100)
    return {}


def frame_all():
    """A camera and light for a picture when the project has none yet."""
    s = bpy.context.scene
    boxes = [b for b in (box_of(o) for o in objects() if not o.hide_render) if b]
    if not boxes:
        raise Plain("There is nothing to take a picture of yet.")
    low, high = Vector([min(b[0][k] for b in boxes) for k in range(3)]), Vector([max(b[1][k] for b in boxes) for k in range(3)])
    mid, r = (low + high) / 2, max((high - low).length / 2, 0.01)
    if not any(o.type == "LIGHT" for o in objects()):
        light = link(bpy.data.objects.new("Sun", bpy.data.lights.new("Sun", "SUN")))
        light.data.energy, light.data.angle, light.rotation_euler, light.location = 3, 0.1, (0.8, 0.15, -0.5), mid + Vector((0, 0, r * 3))
    if not s.camera:
        c = link(bpy.data.objects.new("Camera", bpy.data.cameras.new("Camera")))
        way = Vector((0.6, -1, 0.55)).normalized()
        c.location = mid + way * r / math.sin(c.data.angle / 2 * 0.62) * 0.9
        c.data.clip_end, c.data.clip_start = max(100, r * 50), max(1e-3, r / 100)
        c.rotation_euler = (-way).to_track_quat("-Z", "Y").to_euler()
        s.camera = c


def count(*_):
    s = bpy.context.scene
    note(f"Picture {s.frame_current - s.frame_start + 1} of {s.frame_end - s.frame_start + 1}")


def render(a):
    s, r = bpy.context.scene, bpy.context.scene.render
    frame_all()
    engines = [e.identifier for e in r.bl_rna.properties["engine"].enum_items] + (["CYCLES"] if hasattr(s, "cycles") else [])
    r.engine = "CYCLES" if a.get("quality") == "best" and "CYCLES" in engines else next(e for e in engines if "EEVEE" in e)
    if r.engine == "CYCLES":
        s.cycles.samples, s.cycles.use_denoising = 128, True
        try:
            prefs = bpy.context.preferences.addons["cycles"].preferences
            for kind in ("OPTIX", "CUDA", "HIP", "ONEAPI"):
                try:
                    prefs.compute_device_type = kind
                    prefs.get_devices()
                    cards = [d for d in prefs.devices if d.type == kind]
                    if cards:
                        for d in prefs.devices:
                            d.use = d.type == kind
                        s.cycles.device = "GPU"
                        break
                except TypeError:
                    continue
        except KeyError:
            pass
    r.resolution_x, r.resolution_y, r.resolution_percentage = int(number(a.get("width"), "width", 1280, 16, 7680)), int(number(a.get("height"), "height", 720, 16, 4320)), 100
    was = r.filepath, s.frame_current
    try:
        if a.get("video"):
            r.image_settings.media_type = "VIDEO"
            r.image_settings.file_format = "FFMPEG"
            r.ffmpeg.format, r.ffmpeg.codec, r.ffmpeg.constant_rate_factor = "MPEG4", "H264", "HIGH"
            r.resolution_x, r.resolution_y = r.resolution_x // 2 * 2, r.resolution_y // 2 * 2
            r.filepath, r.use_file_extension = a["path"], False
            bpy.app.handlers.render_write.append(count)
            bpy.ops.render.render(animation=True)
        else:
            if hasattr(r.image_settings, "media_type"):
                r.image_settings.media_type = "IMAGE"
            r.image_settings.file_format, r.image_settings.color_mode = "PNG", "RGBA" if r.film_transparent else "RGB"
            if a.get("second") is not None:
                s.frame_set(round(s.frame_start + number(a["second"], "second", 0, 0, 3600) * fps()))
            r.filepath = a["path"]
            bpy.ops.render.render(write_still=True)
    finally:
        r.filepath = was[0]
        s.frame_set(was[1])
    if not os.path.exists(a["path"]):
        raise Plain("Blender didn't make the file.")
    return {"path": a["path"]}


def empty(_a):
    bpy.ops.wm.read_factory_settings(use_empty=True)
    prepare()
    return {}


def prepare():
    p = bpy.context.preferences
    p.filepaths.use_scripts_auto_execute = False
    p.view.show_splash = False
    # Blender sits inside LocAI's page, so what it would open in windows of their own stays in that one window.
    for name, how in (("filebrowser_display_type", "SCREEN"), ("preferences_display_type", "SCREEN"), ("render_display_type", "AREA")):
        if hasattr(p.view, name):
            setattr(p.view, name, how)
    # Blender locks this switch in its off position when it is started with --offline-mode, as LocAI does.
    if hasattr(p.system, "use_online_access") and not p.system.is_property_readonly("use_online_access"):
        p.system.use_online_access = False
    p.filepaths.save_version = 0
    p.edit.undo_steps = 128
    s = bpy.context.scene
    if s and not s.world:
        s.world = bpy.data.worlds.new("World")
        surroundings({"sky": "#b9cbd8", "light": 0.6})


def open_file(a):
    bpy.ops.wm.open_mainfile(filepath=a["path"], use_scripts=False, load_ui=False)
    return look({})


def save(a):
    bpy.ops.wm.save_as_mainfile(filepath=a["path"], check_existing=False, compress=True, copy=bool(a.get("copy")))
    return {"path": a["path"]}


def where(_a):
    """The person may have opened a file of their own meanwhile."""
    return {"file": bpy.data.filepath, "changed": bpy.data.is_dirty}


def bring(a):
    before, p = set(objects()), a["path"]
    ext = os.path.splitext(p)[1].lower()
    w = bpy.ops.wm
    if ext in (".glb", ".gltf"):
        bpy.ops.import_scene.gltf(filepath=p)
    elif ext == ".fbx":
        w.fbx_import(filepath=p) if hasattr(w, "fbx_import") else bpy.ops.import_scene.fbx(filepath=p)
    elif ext == ".obj":
        w.obj_import(filepath=p)
    elif ext == ".stl":
        w.stl_import(filepath=p)
    elif ext == ".ply":
        w.ply_import(filepath=p)
    else:
        raise Plain("Use a GLB, glTF, FBX, OBJ, STL or PLY file.")
    return {"made": [describe(o) for o in objects() if o not in before][:60]}


def send(a):
    p = a["path"]
    ext = os.path.splitext(p)[1].lower()
    if ext == ".glb":
        bpy.ops.export_scene.gltf(filepath=p, export_format="GLB", export_apply=True)
    elif ext == ".fbx":
        bpy.ops.export_scene.fbx(filepath=p, add_leaf_bones=False, bake_anim_use_all_actions=False, bake_anim_use_nla_strips=False)
    elif ext == ".obj":
        bpy.ops.wm.obj_export(filepath=p)
    elif ext == ".stl":
        bpy.ops.wm.stl_export(filepath=p)
    else:
        raise Plain("Use .glb, .fbx, .obj or .stl.")
    return {"path": p}


def screen(a):
    """A small picture of Blender's own window, or nothing when it has none."""
    w = bpy.context.window_manager.windows
    if bpy.app.background or not w:
        return {}
    big, wide = a["path"] + ".png", int(number(a.get("width"), "width", 1600, 200, 4000))
    with bpy.context.temp_override(window=w[0], screen=w[0].screen):
        bpy.ops.wm.redraw_timer(type="DRAW_WIN_SWAP", iterations=1)
        bpy.ops.screen.screenshot(filepath=big)
    i = bpy.data.images.load(big)
    try:
        # Some graphics drivers don't hand out what a window shows. Then the picture has the 3D view alone.
        dots = numpy.empty(len(i.pixels), dtype=numpy.float32)
        i.pixels.foreach_get(dots)
        if not a.get("view") and dots.reshape(-1, 4)[::97, :3].max(initial=0) > 0.02:
            made, whole = i, True
        else:
            made, whole = view_picture(w[0]), False
        if made is None:
            return {}
        if made.size[0] > wide:
            made.scale(wide, max(1, round(made.size[1] * wide / made.size[0])))
        made.file_format = "JPEG"
        made.save(filepath=a["path"], quality=82)
        r = {"path": a["path"], "width": made.size[0], "height": made.size[1], "whole": whole}
        if made is not i:
            bpy.data.images.remove(made)
        return r
    finally:
        bpy.data.images.remove(i)
        os.remove(big)


def view_picture(w):
    import gpu
    area = max((x for x in w.screen.areas if x.type == "VIEW_3D"), key=lambda x: x.width * x.height, default=None)
    region = area and next((r for r in area.regions if r.type == "WINDOW"), None)
    if not region:
        return None
    space, wide, high = area.spaces.active, region.width, region.height
    with bpy.context.temp_override(window=w, area=area, region=region):
        off = gpu.types.GPUOffScreen(wide, high)
        try:
            off.draw_view3d(bpy.context.scene, bpy.context.view_layer, space, region, space.region_3d.view_matrix, space.region_3d.window_matrix, do_color_management=True)
            read = off.texture_color.read()
        finally:
            off.free()
    read.dimensions = wide * high * 4
    dots = numpy.array(read, dtype=numpy.float32)
    i = bpy.data.images.new("View", wide, high)
    i.pixels.foreach_set(dots / 255 if dots.max(initial=0) > 1.5 else dots)
    return i


first = []


def handle(_a):
    """The number that Windows knows this window by."""
    if sys.platform != "win32":
        return {}
    import ctypes
    from ctypes import wintypes
    found, user = [], ctypes.windll.user32
    # The person can open more windows. The first one stays the one that LocAI shows.
    if first and user.IsWindow(ctypes.c_void_p(first[0])):
        return {"window": first[0]}

    @ctypes.WINFUNCTYPE(wintypes.BOOL, wintypes.HWND, wintypes.LPARAM)
    def each(h, _):
        owner = wintypes.DWORD()
        user.GetWindowThreadProcessId(h, ctypes.byref(owner))
        name = ctypes.create_unicode_buffer(64)
        user.GetClassNameW(h, name, 64)
        if owner.value == os.getpid() and name.value == "GHOST_WindowClass":
            found.append(h)
        return True
    user.EnumWindows(each, 0)
    first[:] = found[:1]
    return {"window": found[0]} if found else {}


def stage(a):
    """Keeps the window out of the way while a model works, and brings it forward when the person takes over. It is never made small or hidden, because it stops drawing then."""
    if sys.platform != "win32" or bpy.app.background:
        return {}
    import ctypes
    user, h = ctypes.windll.user32, handle({}).get("window")
    if not h:
        return {}
    h, front = ctypes.c_void_p(h), bool(a.get("front"))
    if not front:
        for w in list(bpy.context.window_manager.windows)[1:]:
            with bpy.context.temp_override(window=w):
                bpy.ops.wm.window_close()
    if a.get("inside"):
        # LocAI puts the window on its page and away again, and the size of the page stays.
        return {"window": h.value}
    user.GetWindowLongPtrW.restype = ctypes.c_ssize_t
    user.GetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int]
    user.SetWindowLongPtrW.argtypes = [ctypes.c_void_p, ctypes.c_int, ctypes.c_ssize_t]
    user.SetWindowPos.argtypes = [ctypes.c_void_p, ctypes.c_void_p] + [ctypes.c_int] * 4 + [ctypes.c_uint]
    side, taskbar, tool = -20, 0x40000, 0x80
    style = user.GetWindowLongPtrW(h, side)
    user.ShowWindow(h, 0)
    user.SetWindowLongPtrW(h, side, (style & ~tool) | taskbar if front else (style & ~taskbar) | tool)
    wide, high = user.GetSystemMetrics(0), user.GetSystemMetrics(1)
    if front:
        w, t = min(1600, int(wide * 0.9)), min(1000, int(high * 0.85))
        user.SetWindowPos(h, None, (wide - w) // 2, max(0, (high - t) // 2 - 20), w, t, 0x40)
        user.ShowWindow(h, 9)
        user.SetForegroundWindow(h)
    else:
        # Beside every screen, at a size that makes a good picture.
        user.ShowWindow(h, 4)
        user.SetWindowPos(h, ctypes.c_void_p(1), user.GetSystemMetrics(76) + user.GetSystemMetrics(78) + 200, 0, 1600, 900, 0x10)
    return {"window": h.value}


def see(a):
    """Turns the view toward the work, so that a watching person sees it."""
    some = [o for o in (bpy.context.scene.objects.get(n) for n in a.get("names") or []) if o] or objects()
    for w in bpy.context.window_manager.windows:
        for area in w.screen.areas:
            if area.type != "VIEW_3D":
                continue
            space = area.spaces.active
            space.shading.type = "MATERIAL" if space.shading.type == "SOLID" else space.shading.type
            region = next((r for r in area.regions if r.type == "WINDOW"), None)
            if region and some:
                pick(*[o for o in some if o.visible_get()])
                with bpy.context.temp_override(window=w, area=area, region=region):
                    bpy.ops.view3d.view_all()
                if not a.get("names"):
                    pick()
    return {}


def script(a):
    """Free Python. LocAI only sends this when the person allowed the whole computer."""
    import io
    out = io.StringIO()
    with contextlib.redirect_stdout(out):
        exec(compile(a["code"], "script", "exec"), {"bpy": bpy, "math": math, "Vector": Vector, "Euler": Euler, "Matrix": Matrix, "__name__": "__main__"})
    return {"printed": out.getvalue()[-8000:]}


def undo(_a):
    if not bpy.ops.ed.undo.poll():
        raise Plain("There is nothing to undo.")
    bpy.ops.ed.undo()
    return look({})


does = {f.__name__: f for f in (look, add, change, arrange, shape, animate, skeleton, surroundings, render, screen, handle, stage, where, see, script, undo)}
does.update(new=empty, open=open_file, save=save, bring=bring, send=send)
steps = {"add", "change", "arrange", "shape", "animate", "skeleton", "surroundings", "bring", "script"}


def inside():
    """Work that starts from a timer has no window, and many of Blender's own steps want one. Opening a file makes a new one, so this looks each time."""
    w = bpy.context.window_manager.windows
    return bpy.context.temp_override(window=w[0]) if w else contextlib.nullcontext()


def do(job):
    name, a = job.get("do"), job.get("args") or {}
    if name not in does:
        raise Plain("Blender doesn't know that step.")
    try:
        with inside():
            if bpy.context.mode != "OBJECT" and name in steps:
                bpy.ops.object.mode_set(mode="OBJECT")
            r = does[name](a)
    except Exception:
        # Half a step is taken back, so a failed call leaves the project as it was.
        if name in steps:
            try:
                with inside():
                    bpy.ops.ed.undo_push(message="Half a step")
                    undo({})
            except Exception:
                pass
        raise
    if name in steps or name in ("new", "open"):
        with inside():
            bpy.context.view_layer.update()
            bpy.ops.ed.undo_push(message=str(job.get("label") or name)[:60])
    return r


# The connection to LocAI

jobs, line, now = queue.Queue(), None, None


def note(text):
    """Tells how far a long step is."""
    if line and now:
        line.sendall((json.dumps({"id": now, "note": text}) + "\n").encode())


def answer(job, **r):
    try:
        line.sendall((json.dumps({"id": job.get("id"), **r}) + "\n").encode())
    except OSError:
        pass


def work():
    """Blender only lets its own thread touch the project, so this looks for new jobs many times a second."""
    global now
    while True:
        try:
            job = jobs.get_nowait()
        except queue.Empty:
            return 0.05
        if job is None:
            return None if bpy.app.background else 1
        now = job.get("id")
        try:
            answer(job, ok=True, result=do(job))
        except Plain as e:
            answer(job, ok=False, error=str(e))
        except SystemExit:
            answer(job, ok=False, error="A script can't close Blender.")
        except Exception as e:
            traceback.print_exc()
            answer(job, ok=False, error=f"Blender couldn't do that: {str(e).strip().removeprefix('Error: ')[:600]}")


def listen():
    try:
        with line.makefile("r", encoding="utf-8") as f:
            for text in f:
                if text.strip():
                    jobs.put(json.loads(text))
    except (OSError, ValueError):
        pass
    jobs.put(None)
    if not bpy.app.background:
        # LocAI has closed, so nobody is left to use this window.
        os._exit(0)


def start(port, key):
    global line
    line = socket.create_connection(("127.0.0.1", port), timeout=20)
    line.settimeout(None)
    prepare()
    line.sendall((json.dumps({"key": key, "version": bpy.app.version_string, "pid": os.getpid(), "window": not bpy.app.background}) + "\n").encode())
    threading.Thread(target=listen, daemon=True).start()
    if not bpy.app.background:
        bpy.app.timers.register(work, persistent=True)
        return
    while True:
        jobs.put(jobs.get())
        if work() is None:
            return


if __name__ == "__main__":
    port, key = os.environ.pop("LOCAI_PORT", ""), os.environ.pop("LOCAI_KEY", "")
    if port and key:
        start(int(port), key)
