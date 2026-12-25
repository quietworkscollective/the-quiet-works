"""Build the Codex Room source model and external review frames.

Usage: blender -b --factory-startup --python-exit-code 1 --python build.py -- <source.glb> [--render-dir DIR] [--print-json FILE]

Room coordinates use runtime vectors [x, h, -d] in metres. The Blender conversion is isolated at
the mesh boundary. All model scales stay positive and unit-valued; moving fittings retain their
own pivot nodes. Printed surfaces carry the typed atlas UVs but the source GLB contains no atlas.
"""
from __future__ import annotations

import argparse
import gc
import gzip
import json
import math
import os
import random
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Matrix, Quaternion, Vector
from mathutils.bvhtree import BVHTree


HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
RIG_PATH = ROOT / "apps/web/src/chambers/codex-room/rig.json"
ASSET_DIR = ROOT / "apps/web/src/chambers/codex-room/assets"
sys.path.insert(0, str(ROOT / "scripts/blender/props"))
from propkit import bake as prop_bake, mats  # noqa: E402


def v3(value):
    return Vector((float(value[0]), float(value[1]), float(value[2])))


def bvec(value):
    value = v3(value)
    return Vector((value.x, -value.z, value.y))


def rvec(value):
    return Vector((value.x, value.z, -value.y))


def axis_quat(axis, degrees):
    axis = bvec(axis)
    if axis.length < 1e-9:
        raise ValueError("A rig joint axis cannot be zero")
    return Quaternion(axis.normalized(), math.radians(float(degrees)))


def srgb(hex_value):
    raw = hex_value.lstrip("#")
    rgb = [int(raw[index:index + 2], 16) / 255.0 for index in (0, 2, 4)]
    return tuple(value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in rgb)


def simple_material(name, colour, roughness=0.7, metallic=0.0, emission=0.0):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*srgb(colour), 1.0)
    material.use_nodes = True
    nodes = material.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*srgb(colour), 1.0)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    if emission:
        socket = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
        if socket:
            socket.default_value = (*srgb(colour), 1.0)
            shader.inputs["Emission Strength"].default_value = emission
    return material


def print_carrier_material():
    material = simple_material("Codex | authenticated print carrier", "#D1C8B6", 0.94)
    material["codexPrintSurface"] = True
    return material


def make_materials():
    spots = ({"at": (-0.05, 0.76, -0.22), "radius": (0.85, 0.035, 0.05), "strength": 0.4},)
    def wood(label, light, dark, axis, roughness, age, seed):
        return mats.wood(f"Codex | {label}", light=light, dark=dark, axis=axis, ring_freq=30,
                         roughness=roughness, age=age, seed=seed, spots=spots, warp=7,
                         contrast=0.48, wander=0.08, life=0.75, dust=0.10)
    return {
        "plaster": mats.enamel("Codex | worn plaster", color="#77776B", age=0.22, life=0.55, chip_amount=0.12, roughness=0.86),
        "oak": wood("architectural oak", "#51483D", "#292621", "X", 0.73, 0.46, 37),
        "oak-height": wood("architectural oak vertical", "#51483D", "#292621", "Z", 0.73, 0.46, 37),
        "bench": wood("bench timber", "#6F665C", "#3B3732", "X", 0.70, 0.38, 59),
        "bench-height": wood("bench timber vertical", "#6F665C", "#3B3732", "Z", 0.70, 0.38, 59),
        "bench-depth": wood("bench timber depthwise", "#6F665C", "#3B3732", "Y", 0.70, 0.38, 59),
        "furniture": wood("worked furniture", "#554D43", "#302D28", "X", 0.73, 0.50, 81),
        "furniture-height": wood("worked furniture vertical", "#554D43", "#302D28", "Z", 0.73, 0.50, 81),
        "furniture-depth": wood("worked furniture depthwise", "#554D43", "#302D28", "Y", 0.73, 0.50, 81),
        "bookcloth": mats.fabric("Codex | oxblood bookcloth", color="#563C3D", age=0.34, seed=17, roughness=0.85, nap=0.35, weave=True, rub_edges=0.34, mottle=0.16, life=0.8, dust=0.05),
        "binding-old": mats.fabric("Codex | darkened old binding", color="#392F30", age=0.62, seed=41, roughness=0.96, nap=0.38, weave=True, rub_edges=0.32, mottle=0.24, life=0.72, dust=0.1),
        "linen": mats.fabric("Codex | repair linen", color="#B6AD97", age=0.25, seed=23, roughness=0.96, nap=0.2, weave=True, rub_edges=0.2, mottle=0.1, life=0.55, dust=0.06),
        "cover-lining": mats.fabric("Codex | pale book lining", color="#D5CDBD", age=0.22, seed=31, roughness=0.93, nap=0.12, weave=True, rub_edges=0.12, mottle=0.06, life=0.55, dust=0.02),
        "guard": mats.fabric("Codex | neutral guard cloth", color="#575349", age=0.42, seed=29, roughness=0.95, nap=0.3, weave=True, rub_edges=0.26, mottle=0.22, life=0.7, dust=0.08),
        "paper": mats.paper("Codex | principal paper", tone="#D1C8B6", age=0.18, seed=113, roughness=0.92, edge_radius=0.00025, life=0.65, dust=0.04),
        "older-paper": mats.paper("Codex | older paper", tone="#C8BEAA", age=0.24, seed=137, roughness=0.93, edge_radius=0.00025, life=0.65, dust=0.04),
        "duplicate-paper": simple_material("Codex | duplicate card", "#D6CEBE", 0.94),
        "print": print_carrier_material(),
        "enamel": mats.enamel("Codex | dark enamel", color="#242724", age=0.42, seed=43, life=0.65, roughness=0.52, chip_amount=0.18),
        "brass": mats.brass("Codex | handled brass", age=0.62, seed=67, life=0.75, spots=spots, edge_radius=0.0006, scratches=0.2),
        "steel": mats.worn_metal("Codex | dull steel", bright="#888A82", mid="#565954", dull="#373A36", deep="#242622", age=0.58, seed=73, life=0.6, rough_lo=0.48, rough_hi=0.7, metal_floor=0.65, edge_radius=0.0005, scratches=0.18),
        "lining": simple_material("Codex | lamp lining", "#D5CDBD", 0.86),
        "lamp-bulb": simple_material("Codex | frosted practical bulb", "#E6DCC7", 0.38, emission=0.24),
        "diffuser": simple_material("Codex | recessed diffuser", "#D8D7CA", 0.62, emission=0.09),
        "shelf-diffuser": simple_material("Codex | screened shelf diffuser", "#B7B5AA", 0.72),
        "glass": simple_material("Codex | dark window glass", "#080A0A", 0.36, 0.0),
        "floor": mats.painted("Codex | dark terrazzo", color="#535954", age=0.38, seed=97, roughness=0.89,
                               substrate="#343834", metal_substrate=False, chip_amount=0.025, variation=0.035,
                               rough_range=(0.82, 0.95), life=0.36, dust=0.12, prints=0.02),
        "plaque": simple_material("Codex | bone enamel plaque", "#D8D0BD", 0.76),
    }


def write_webp(source, target):
    executable = shutil.which("cwebp") or "/opt/homebrew/bin/cwebp"
    result = subprocess.run([executable, "-quiet", "-q", "78", "-m", "6", "-sharp_yuv", source, "-o", target])
    if result.returncode != 0 or not Path(target).is_file() or Path(target).stat().st_size == 0:
        raise RuntimeError(f"Could not write Codex Room atlas: {target}")


def unwrap_codex_atlas(parts, size, margin_px):
    settings = bpy.context.scene.tool_settings
    settings.use_uv_select_sync = True
    entries = []
    for obj in parts:
        layer = obj.data.uv_layers.get("UVMap") or obj.data.uv_layers.new(name="UVMap")
        obj.data.uv_layers.active = layer
        layer.active_render = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode="EDIT")
        bpy.ops.mesh.select_all(action="SELECT")
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.004, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
        bpy.ops.object.mode_set(mode="OBJECT")

        layer = obj.data.uv_layers["UVMap"]
        coords = [loop.uv.copy() for loop in layer.data]
        if not coords:
            raise RuntimeError(f"Codex Room atlas mesh has no UV loops: {obj.name}")
        lo_u = min(value.x for value in coords)
        hi_u = max(value.x for value in coords)
        lo_v = min(value.y for value in coords)
        hi_v = max(value.y for value in coords)
        if hi_u - lo_u < 1e-8 or hi_v - lo_v < 1e-8:
            raise RuntimeError(f"Codex Room smart UV projection collapsed on {obj.name}")
        area = sum(poly.area for poly in obj.data.polygons)
        entries.append((obj, layer, coords, lo_u, hi_u, lo_v, hi_v, max(area, 1e-8)))

    total_area = sum(entry[7] for entry in entries)
    minimum_cell = max(16 / size, margin_px / size * 2.0)
    gap = max(2 / size, margin_px / size)
    cells = [(
        max(minimum_cell, math.sqrt(entry[7] / total_area * 0.70))
        * (1.5 if entry[0].get("modelPart") == "CR_BinderCradle" else 1.0),
        entry,
    ) for entry in entries]
    cells.sort(key=lambda item: item[0], reverse=True)

    def arrange(scale):
        x = y = row_height = 0.0
        placements = []
        for base_side, entry in cells:
            side = max(minimum_cell, base_side * scale)
            if x + side > 1.0 + 1e-8:
                x = 0.0
                y += row_height + gap
                row_height = 0.0
            if y + side > 1.0 + 1e-8:
                return None
            placements.append((entry, x, y, side))
            x += side + gap
            row_height = max(row_height, side)
        return placements

    placements = next((layout for factor in (1.0, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82, 0.79, 0.76, 0.73, 0.70)
                       if (layout := arrange(factor)) is not None), None)
    if placements is None:
        raise RuntimeError("Could not fit Codex Room meshes into the shared atlas")
    inset = max(2 / size, min(margin_px, max(4, size // 128)) / size)
    for entry, x, y, side in placements:
        obj, _layer, coords, lo_u, hi_u, lo_v, hi_v, _area = entry
        layer = obj.data.uv_layers["UVMap"]
        span = side - 2 * inset
        if span <= 0:
            raise RuntimeError(f"Codex Room atlas cell is too small: {obj.name}")
        scale = span / max(hi_u - lo_u, hi_v - lo_v)
        for item, value in zip(layer.data, coords):
            item.uv = (x + inset + (value.x - lo_u) * scale,
                       y + inset + (value.y - lo_v) * scale)


def bake_material_atlases(scene, *, reuse=False):
    """Bake propkit grain, tarnish, cloth, paper and contact wear into two room maps."""
    baked_materials = {
        material for material in bpy.data.materials
        if material.name.startswith("Codex |") and material.name not in {
            "Codex | lamp lining", "Codex | recessed diffuser", "Codex | dark window glass",
            "Codex | bone enamel plaque", "Codex | authenticated print carrier",
            "Codex | frosted practical bulb",
        }
    }
    architecture = {"CR_Shell", "CR_Floor", "CR_DoorFrame", "CR_Window"}
    working = {"CR_BinderCradle", "CR_Lectern", "CR_Frame", "CR_Diffuser", "CR_ShelfStrip",
               "CR_StopLeft", "CR_StopRight", "CR_DuplicateStay", "CR_LampStem", "lampShade",
               "indexBoard"}
    textiles = {"CR_BindingSpine", "CR_RepairLinen", "CR_RepairThread", "registerCover",
                "clothGuard", "guardTab", "guardNote", "doorPlaque"}
    groups = {"architecture": [], "bench": [], "working": [], "textiles": [], "fittings": []}
    for obj in scene.objects:
        if obj.type != "MESH":
            continue
        part = obj.get("modelPart")
        group = ("architecture" if part in architecture else "bench" if part == "CR_Bench"
                 else "working" if part in working else "textiles" if part in textiles else "fittings")
        if any(slot.material in baked_materials for slot in obj.material_slots):
            groups[group].append(obj)
    work = Path(bpy.app.tempdir) / "codex-room-materials"
    work.mkdir(parents=True, exist_ok=True)
    output_files = []
    baked_groups = {}
    critical_uv_parts = {"CR_BinderCradle", "CR_RepairLinen", "CR_RepairThread", "doorLeaf"}
    for group, parts in groups.items():
        if not parts:
            raise RuntimeError(f"Codex Room {group} material atlas has no meshes")
        size = 2048
        print(f"CODEX_ROOM_ATLAS_START {group} meshes={len(parts)} size={size}", flush=True)
        unwrap_codex_atlas(parts, size=size, margin_px=34)
        for obj in parts:
            if obj.get("modelPart") not in critical_uv_parts:
                continue
            obj.data.calc_loop_triangles()
            uv_layer = obj.data.uv_layers.get("UVMap")
            if uv_layer is None:
                raise RuntimeError(f"Codex Room detailed UV mapping missing on {obj.name}")
            degenerate = 0
            for triangle in obj.data.loop_triangles:
                a, b, c = (uv_layer.data[index].uv for index in triangle.loops)
                uv_area = abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5
                degenerate += int(uv_area <= 1e-16)
            print(f"CODEX_ROOM_UV_SOURCE {obj.get('modelPart')} degenerate={degenerate} "
                  f"triangles={len(obj.data.loop_triangles)}", flush=True)
            if degenerate:
                raise RuntimeError(f"Codex Room source UV mapping has {degenerate} degenerate triangles on {obj.get('modelPart')}")
        base_path = ASSET_DIR / f"codex-room-{group}.webp"
        if reuse:
            if not base_path.is_file() or base_path.stat().st_size == 0:
                raise RuntimeError(f"Codex Room atlas reuse requires an existing map: {base_path}")
        else:
            setup_cycles = prop_bake.setup_cycles
            def setup_cpu_cycles(samples=64, device="GPU"):
                return setup_cycles(samples=samples, device="CPU")
            prop_bake.setup_cycles = setup_cpu_cycles
            try:
                maps = prop_bake.bake_atlas(parts, size, str(work), "codex-room-" + group,
                                            ao_distance=0.25, samples=16, ao_samples=32, floor=False)
            finally:
                prop_bake.setup_cycles = setup_cycles
            maps["base"] *= 1.0 - (1.0 - np.clip(maps["ao"], 0.0, 1.0))[..., None] * 0.18
            paths = prop_bake.save_textures(maps, str(work), "codex-room-" + group, ao_strength=0.5)
            write_webp(paths["basecolor"], base_path)
        output_files.append(base_path)

        shipping = bpy.data.materials.new("Codex Atlas " + group.capitalize())
        shipping.use_nodes = True
        shader = shipping.node_tree.nodes.get("Principled BSDF")
        shader.inputs["Base Color"].default_value = (0.09, 0.08, 0.07, 1.0)
        shader.inputs["Roughness"].default_value = 0.74
        atlas_image = bpy.data.images.load(str(base_path), check_existing=False)
        atlas_image.colorspace_settings.name = "sRGB"
        attribute = shipping.node_tree.nodes.new("ShaderNodeAttribute")
        attribute.attribute_name = "_ATLAS"
        texture = shipping.node_tree.nodes.new("ShaderNodeTexImage")
        texture.image = atlas_image
        texture.interpolation = "Linear"
        shipping.node_tree.links.new(attribute.outputs["Vector"], texture.inputs["Vector"])
        shipping.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
        baked_groups[group] = shipping
        for obj in parts:
            mesh = obj.data
            plain = []
            for slot in obj.material_slots:
                if slot.material not in baked_materials and slot.material not in plain:
                    plain.append(slot.material)
            kept = [shipping] + plain
            indices = [0 if slot.material in baked_materials else 1 + plain.index(slot.material)
                       for slot in obj.material_slots]
            moved = [indices[poly.material_index] for poly in mesh.polygons]
            mesh.materials.clear()
            for material in kept:
                mesh.materials.append(material)
            mesh.polygons.foreach_set("material_index", moved)
            mesh.update()
            layer = mesh.uv_layers.get("UVMap")
            if layer is None:
                raise RuntimeError(f"Codex Room material atlas UVs missing on {obj.name}")
            values = [0.0] * (2 * len(mesh.loops))
            layer.data.foreach_get("uv", values)
            mesh.uv_layers.remove(layer)
            previous = mesh.attributes.get("_ATLAS")
            if previous:
                mesh.attributes.remove(previous)
            mesh.attributes.new("_ATLAS", "FLOAT2", "CORNER").data.foreach_set("vector", values)
            auto_uv = mesh.attributes.get("uvauto")
            if auto_uv:
                mesh.attributes.remove(auto_uv)
            obj["atlasGroup"] = group
        area = sum(poly.area for obj in parts for poly in obj.data.polygons)
        density = size * math.sqrt(0.70 / max(area, 1e-8))
        print(f"CODEX_ROOM_ATLAS {group} meshes={len(parts)} size={size} density={density:.0f} texels/m", flush=True)
        for obj in parts:
            if obj.get("modelPart") not in critical_uv_parts:
                continue
            obj.data.calc_loop_triangles()
            atlas = obj.data.attributes.get("_ATLAS")
            if atlas is None or atlas.domain != "CORNER" or atlas.data_type != "FLOAT2":
                raise RuntimeError(f"Codex Room detailed UV mapping missing on {obj.name}")
            degenerate = 0
            for triangle in obj.data.loop_triangles:
                a, b, c = (atlas.data[index].vector for index in triangle.loops)
                uv_area = abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) * 0.5
                degenerate += int(uv_area <= 1e-16)
            print(f"CODEX_ROOM_UV {obj.get('modelPart')} degenerate={degenerate} triangles={len(obj.data.loop_triangles)}", flush=True)
            if degenerate:
                raise RuntimeError(f"Codex Room material UV mapping has {degenerate} degenerate triangles on {obj.get('modelPart')}")
        if not reuse:
            del maps
        gc.collect()

    for stale in ASSET_DIR.glob("codex-room-*-orm.webp"):
        stale.unlink(missing_ok=True)
    total = sum(file.stat().st_size for file in output_files)
    if total > 350_000:
        raise RuntimeError(f"Codex Room material atlases exceed budget: {total} > 350000")
    return baked_groups, output_files


def load_font():
    candidates = [
        Path("/System/Library/Fonts/Supplemental/Arial.ttf"),
        Path("/Library/Fonts/Arial.ttf"),
    ]
    for path in candidates:
        if path.exists():
            try:
                return bpy.data.fonts.load(str(path))
            except RuntimeError:
                pass
    return bpy.data.fonts.get("Bfont")


class Room:
    def __init__(self, rig, materials):
        self.rig = rig
        self.materials = materials
        self.nodes = {}
        self.buckets = {}
        self._create_nodes()

    def _joint_local(self, name):
        joint = self.rig["joints"].get(name)
        if not joint:
            return Vector((0, 0, 0)), Quaternion()
        return bvec(joint["pivot"]), axis_quat(joint["axis"], joint["rest"])

    def _create_nodes(self):
        root = bpy.data.objects.new(self.rig["modelNodes"]["root"], None)
        root.empty_display_type = "PLAIN_AXES"
        root["modelNode"] = True
        bpy.context.scene.collection.objects.link(root)
        self.nodes[root.name] = root
        for name in self.rig["modelNodes"]["required"]:
            if name == root.name:
                continue
            obj = bpy.data.objects.new(name, None)
            obj.empty_display_type = "PLAIN_AXES"
            obj["modelNode"] = True
            parent_name = self.rig["modelNodes"]["parentContracts"].get(name, root.name)
            obj.parent = self.nodes[parent_name]
            translation, rotation = self._joint_local(name)
            if name == "lampWeight":
                translation = Vector((0.0, 0.0, -0.09))
            if name == "coverSchedule":
                # Place the print carrier 0.1 mm proud of its authored 1.6 mm lining datum.
                translation = bvec((0.14, 0.0036, 0.0))
            if name == "guardNote":
                translation = bvec((0.0, -0.0014, 0.050))
            if name == "guardTab":
                translation = bvec((0.105, 0.0, 0.050))
            if name == "registerCoverTab":
                translation = bvec((0.057, 0.0045, -0.205))
            if name == "duplicateCorrection":
                translation = bvec((0, 0, -0.214))
            obj.location = translation
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = rotation
            if name in self.rig["joints"]:
                obj["bakeRole"] = "dynamic"
                obj["joint"] = name
            bpy.context.scene.collection.objects.link(obj)
            self.nodes[name] = obj

    def _world_transform(self, name, ignore_rest=frozenset()):
        obj = self.nodes[name]
        parent = obj.parent
        if not parent:
            return Vector((0, 0, 0)), Quaternion()
        parent_pos, parent_rot = self._world_transform(parent.name, ignore_rest)
        local_pos = obj.location.copy()
        local_rot = Quaternion() if name in ignore_rest else obj.rotation_quaternion.copy()
        return parent_pos + parent_rot @ local_pos, parent_rot @ local_rot

    def _to_local(self, name, point, *, neutral_duplicate=False):
        ignore = frozenset({"duplicateCard"}) if neutral_duplicate else frozenset()
        origin, rotation = self._world_transform(name, ignore)
        return rvec(rotation.inverted() @ (bvec(point) - origin))

    def _bucket(self, name):
        if name not in self.buckets:
            self.buckets[name] = {"vertices": [], "faces": [], "materials": [], "face_materials": [], "uv": [], "default_uv": (0.0, 0.0)}
        return self.buckets[name]

    def _material_slot(self, bucket, material):
        if material not in bucket["materials"]:
            bucket["materials"].append(material)
        return bucket["materials"].index(material)

    def _append(self, name, world_vertices, faces, material, *, uv_faces=None, neutral_duplicate=False):
        bucket = self._bucket(name)
        start = len(bucket["vertices"])
        bucket["vertices"].extend(tuple(bvec(self._to_local(name, p, neutral_duplicate=neutral_duplicate))) for p in world_vertices)
        slot = self._material_slot(bucket, material)
        for index, face in enumerate(faces):
            bucket["faces"].append(tuple(start + vertex for vertex in face))
            bucket["face_materials"].append(slot)
            if uv_faces and index < len(uv_faces):
                bucket["uv"].append(tuple(uv_faces[index]))
            else:
                bucket["uv"].append(None)

    def _append_local(self, name, local_vertices, faces, material, *, uv_faces=None):
        bucket = self._bucket(name)
        start = len(bucket["vertices"])
        bucket["vertices"].extend(tuple(bvec(point)) for point in local_vertices)
        slot = self._material_slot(bucket, material)
        for index, face in enumerate(faces):
            bucket["faces"].append(tuple(start + vertex for vertex in face))
            bucket["face_materials"].append(slot)
            bucket["uv"].append(tuple(uv_faces[index]) if uv_faces and index < len(uv_faces) else None)

    def box(self, name, centre, size, material, bevel=0.0, *, local=False, neutral_duplicate=False):
        if min(size) <= 0:
            raise ValueError(f"{name}: box dimensions must be positive")
        part = bmesh.new()
        bmesh.ops.create_cube(part, size=1.0)
        bmesh.ops.scale(part, vec=Vector((size[0], size[2], size[1])), verts=part.verts)
        if bevel > 0:
            bmesh.ops.bevel(part, geom=list(part.edges), offset=min(bevel, min(size) * 0.38),
                            offset_type="OFFSET", segments=1, profile=0.5,
                            affect="EDGES", clamp_overlap=True)
        centre = v3(centre)
        if not local:
            bmesh.ops.translate(part, vec=bvec(centre), verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [rvec(vert.co) if not local else centre + rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        if local:
            self._append_local(name, vertices, faces, material)
        else:
            self._append(name, vertices, faces, material, neutral_duplicate=neutral_duplicate)
        part.free()

    def rod(self, name, start, end, radius, material, segments=12, *, neutral_duplicate=False):
        first, second = bvec(start), bvec(end)
        delta = second - first
        if delta.length < 1e-7:
            raise ValueError(f"{name}: rod endpoints must differ")
        part = bmesh.new()
        bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments,
                              radius1=radius, radius2=radius, depth=delta.length)
        rotation = delta.to_track_quat("Z", "Y").to_matrix().to_4x4()
        bmesh.ops.transform(part, matrix=Matrix.Translation((first + second) / 2) @ rotation, verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        self._append(name, vertices, faces, material, neutral_duplicate=neutral_duplicate)
        part.free()

    def sphere(self, name, centre, radius, material, subdivisions=2, *, local=False):
        part = bmesh.new()
        bmesh.ops.create_icosphere(part, subdivisions=subdivisions, radius=radius)
        if not local:
            bmesh.ops.translate(part, vec=bvec(centre), verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [v3(centre) + rvec(vert.co) if local else rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        if local:
            self._append_local(name, vertices, faces, material)
        else:
            self._append(name, vertices, faces, material)
        part.free()

    def plane(self, name, corners, material, chart=None, *, local=False, top_first=False, reverse_winding=False,
              reverse_u=False, neutral_duplicate=False):
        vertices = [v3(point) for point in corners]
        order = (0, 3, 2, 1) if reverse_winding else (0, 1, 2, 3)
        faces = [order]
        uv_faces = None
        if chart:
            x, y, width, height = chart
            if top_first:
                chart_uv = [(x, y), (x + width, y), (x + width, y + height), (x, y + height)]
            else:
                chart_uv = [(x, y + height), (x + width, y + height), (x + width, y), (x, y)]
            if reverse_u:
                chart_uv = [chart_uv[1], chart_uv[0], chart_uv[3], chart_uv[2]]
            uv_faces = [[(chart_uv[index][0] / 4096, 1.0 - chart_uv[index][1] / 2048) for index in order]]
        if local:
            self._append_local(name, vertices, faces, material, uv_faces=uv_faces)
        else:
            self._append(name, vertices, faces, material, uv_faces=uv_faces, neutral_duplicate=neutral_duplicate)

    def cylinder_profile(self, name, centre, profile, material, *, segments=48, inner_material=None,
                         inner_material_start=None, local=False):
        centre = v3(centre)
        rings = []
        for radius, height in profile:
            if radius <= 1e-7:
                rings.append([centre + Vector((0, height, 0))])
            else:
                rings.append([centre + Vector((radius * math.cos(math.tau * step / segments), height,
                                               radius * math.sin(math.tau * step / segments)))
                              for step in range(segments)])
        vertices = [point for ring in rings for point in ring]
        offsets, offset = [], 0
        for ring in rings:
            offsets.append(offset)
            offset += len(ring)
        faces, materials = [], []
        for row in range(len(rings) - 1):
            for step in range(segments):
                if len(rings[row]) == 1:
                    face = (offsets[row], offsets[row + 1] + step, offsets[row + 1] + (step + 1) % segments)
                elif len(rings[row + 1]) == 1:
                    face = (offsets[row] + step, offsets[row + 1], offsets[row] + (step + 1) % segments)
                else:
                    face = (offsets[row] + step, offsets[row] + (step + 1) % segments,
                            offsets[row + 1] + (step + 1) % segments, offsets[row + 1] + step)
                faces.append(face)
                materials.append(inner_material if inner_material is not None and inner_material_start is not None
                                 and row >= inner_material_start else material)
        bucket = self._bucket(name)
        start = len(bucket["vertices"])
        bucket["vertices"].extend(tuple(bvec(point) if local else bvec(self._to_local(name, point))) for point in vertices)
        for face, face_material in zip(faces, materials):
            bucket["faces"].append(tuple(start + vertex for vertex in face))
            bucket["face_materials"].append(self._material_slot(bucket, face_material or material))
            bucket["uv"].append(None)

    def add_text_mesh(self, node_name, text, centre, material, size, *, side_return=False):
        if not text.strip():
            return
        curve = bpy.data.curves.new(f"{node_name} lettering", "FONT")
        curve.body = text
        curve.align_x = "CENTER"
        curve.align_y = "CENTER"
        curve.size = size
        curve.resolution_u = 2
        curve.render_resolution_u = 2
        curve.extrude = 0.00008
        curve.bevel_depth = 0.00005
        curve.bevel_resolution = 1
        curve.font = load_font()
        obj = bpy.data.objects.new(f"{node_name} lettering tmp", curve)
        bpy.context.scene.collection.objects.link(obj)
        obj.location = bvec(centre)
        if side_return:
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = (Matrix.Rotation(math.pi / 2, 4, "Z")
                                       @ Matrix.Rotation(math.pi / 2, 4, "X")).to_quaternion()
        else:
            obj.rotation_euler = (math.pi / 2, 0, 0)
        bpy.context.view_layer.objects.active = obj
        obj.select_set(True)
        bpy.ops.object.convert(target="MESH")
        obj = bpy.context.view_layer.objects.active
        obj.data.update()
        obj.data.calc_loop_triangles()
        vertices = [rvec(obj.matrix_world @ vertex.co) for vertex in obj.data.vertices]
        faces = [tuple(poly.vertices) for poly in obj.data.polygons]
        self._append(node_name, vertices, faces, material)
        bpy.data.objects.remove(obj, do_unlink=True)

    def finish(self):
        for name, bucket in self.buckets.items():
            mesh = bpy.data.meshes.new(f"{name} geometry")
            mesh.from_pydata(bucket["vertices"], [], bucket["faces"])
            mesh.materials.clear()
            for material in bucket["materials"]:
                mesh.materials.append(material)
            mesh.update()
            for polygon, index in zip(mesh.polygons, bucket["face_materials"]):
                polygon.material_index = index
            uv_layer = mesh.uv_layers.new(name="codex_print")
            default = (0.293, 0.129)
            for polygon, values in zip(mesh.polygons, bucket["uv"]):
                if values is None:
                    for loop_index in polygon.loop_indices:
                        uv_layer.data[loop_index].uv = default
                else:
                    for loop_index, uv in zip(polygon.loop_indices, values):
                        uv_layer.data[loop_index].uv = uv
            mesh.validate(clean_customdata=False)
            obj = bpy.data.objects.new(f"{name}__geometry", mesh)
            bpy.context.scene.collection.objects.link(obj)
            obj.parent = self.nodes[name]
            obj.location = (0, 0, 0)
            obj.rotation_mode = "QUATERNION"
            joint = self.rig["joints"].get(name, {})
            frame_offset = joint.get("geometryFrameOffsetDegrees", 0)
            obj.rotation_quaternion = axis_quat(joint.get("axis", [1, 0, 0]), frame_offset) if frame_offset else Quaternion()
            obj.scale = (1, 1, 1)
            obj["bakeRole"] = "dynamic" if name in self.rig["joints"] or self._ancestor_dynamic(name) else "static"
            obj["modelPart"] = name
            obj["printedSurface"] = any(material and material.get("codexPrintSurface") for material in obj.data.materials)
            self.nodes[name]["geometry"] = obj.name
        gc.collect()

    def _ancestor_dynamic(self, name):
        parent = self.rig["modelNodes"]["parentContracts"].get(name)
        while parent:
            if parent in self.rig["joints"]:
                return True
            parent = self.rig["modelNodes"]["parentContracts"].get(parent)
        return False


def add_anchors(room, rig):
    for name, anchor in rig["anchors"].items():
        obj = bpy.data.objects.new(name, None)
        obj.empty_display_type = "SPHERE"
        obj.empty_display_size = 0.008
        obj.parent = room.nodes[anchor["parent"]]
        obj.location = bvec(anchor["position"])
        obj["anchor"] = True
        if "normal" in anchor:
            obj["normal"] = json.dumps(anchor["normal"], separators=(",", ":"))
        if "corners" in anchor:
            obj["corners"] = json.dumps(anchor["corners"], separators=(",", ":"))
        if "detail" in anchor:
            obj["detail"] = json.dumps(anchor["detail"], separators=(",", ":"))
        bpy.context.scene.collection.objects.link(obj)


def _is_descendant(obj, root):
    current = obj
    while current:
        if current == root:
            return True
        current = current.parent
    return False


def _world_triangle_bvh(objects):
    vertices, triangles, labels = [], [], []
    for obj in objects:
        if obj.type != "MESH" or not obj.data.polygons:
            continue
        mesh = obj.data
        mesh.calc_loop_triangles()
        offset = len(vertices)
        vertices.extend(obj.matrix_world @ vertex.co for vertex in mesh.vertices)
        triangles.extend(tuple(offset + index for index in triangle.vertices) for triangle in mesh.loop_triangles)
        labels.extend([obj.get("modelPart", obj.name)] * len(mesh.loop_triangles))
    if not triangles:
        return None, [], []
    return BVHTree.FromPolygons(vertices, triangles, all_triangles=True, epsilon=0.0), [
        tuple(vertices[index] for index in triangle) for triangle in triangles
    ], labels


def _triangle_plane_slice(triangle, origin, normal, line_axis, tolerance):
    distances = [(point - origin).dot(normal) for point in triangle]
    points = []
    for index, first in enumerate(triangle):
        second = triangle[(index + 1) % 3]
        first_distance, second_distance = distances[index], distances[(index + 1) % 3]
        if abs(first_distance) <= tolerance:
            points.append(first)
        if first_distance * second_distance < -(tolerance * tolerance):
            amount = first_distance / (first_distance - second_distance)
            points.append(first.lerp(second, amount))
    unique = []
    for point in points:
        if not any((point - previous).length <= tolerance for previous in unique):
            unique.append(point)
    if not unique:
        return None
    projections = [point.dot(line_axis) for point in unique]
    return min(projections), max(projections)


def _coplanar_triangles_intersect(first, second, normal, tolerance):
    drop_axis = max(range(3), key=lambda index: abs(normal[index]))
    axes = []
    for triangle in (first, second):
        for index, point in enumerate(triangle):
            following = triangle[(index + 1) % 3]
            edge = following - point
            if drop_axis == 0:
                axis = Vector((-edge.z, edge.y))
            elif drop_axis == 1:
                axis = Vector((-edge.z, edge.x))
            else:
                axis = Vector((-edge.y, edge.x))
            if axis.length > 1e-12:
                axes.append(axis.normalized())
    for axis in axes:
        if drop_axis == 0:
            project = lambda point: Vector((point.y, point.z)).dot(axis)
        elif drop_axis == 1:
            project = lambda point: Vector((point.x, point.z)).dot(axis)
        else:
            project = lambda point: Vector((point.x, point.y)).dot(axis)
        first_projection = [project(point) for point in first]
        second_projection = [project(point) for point in second]
        if (max(first_projection) < min(second_projection) - tolerance
                or max(second_projection) < min(first_projection) - tolerance):
            return False
    return True


def _triangles_intersect(first, second, tolerance=1e-6):
    first_normal = (first[1] - first[0]).cross(first[2] - first[0])
    second_normal = (second[1] - second[0]).cross(second[2] - second[0])
    if first_normal.length < 1e-12 or second_normal.length < 1e-12:
        return False
    first_normal.normalize()
    second_normal.normalize()
    first_distances = [(point - first[0]).dot(first_normal) for point in second]
    second_distances = [(point - second[0]).dot(second_normal) for point in first]
    if (min(first_distances) > tolerance or max(first_distances) < -tolerance
            or min(second_distances) > tolerance or max(second_distances) < -tolerance):
        return False
    line_axis = first_normal.cross(second_normal)
    if line_axis.length < 1e-10:
        return abs(first_distances[0]) <= tolerance and _coplanar_triangles_intersect(
            first, second, first_normal, tolerance)
    line_axis.normalize()
    first_slice = _triangle_plane_slice(first, second[0], second_normal, line_axis, tolerance)
    second_slice = _triangle_plane_slice(second, first[0], first_normal, line_axis, tolerance)
    return bool(first_slice and second_slice
                and first_slice[0] <= second_slice[1] + tolerance
                and second_slice[0] <= first_slice[1] + tolerance)


def _sweep_angles(joint_name, opening):
    if joint_name == "registerCover":
        return range(0, -171, -1) if opening else range(-170, 1)
    return range(0, 166) if opening else range(165, -1, -1)


def validate_register_sweeps(room, *, strict=True):
    """Check actual evaluated solids at both endpoints and every degree of the binding sweeps."""
    scene = bpy.context.scene
    checks = (
        ("registerCover", {"registerCover": -170}, "opening"),
        ("leaf1974", {"registerCover": -170}, "opening"),
        ("leaf1972", {"registerCover": -170, "leaf1974": 165}, "opening"),
    )
    for joint_name, base_pose, _direction in checks:
        joint = room.rig["joints"][joint_name]
        root = room.nodes[joint_name]
        moving = [obj for obj in scene.objects if obj.type == "MESH" and _is_descendant(obj, root)]
        obstacles = [obj for obj in scene.objects if obj.type == "MESH" and obj not in moving]
        endpoints = (0, -170) if joint_name == "registerCover" else (0, 165)
        for opening in (True, False):
            angles = _sweep_angles(joint_name, opening)
            collisions = []
            set_pose(room, base_pose)
            bpy.context.view_layer.update()
            obstacle_tree, obstacle_triangles, obstacle_labels = _world_triangle_bvh(obstacles)
            for angle in angles:
                set_pose(room, {**base_pose, joint_name: angle})
                bpy.context.view_layer.update()
                moving_tree, moving_triangles, moving_labels = _world_triangle_bvh(moving)
                intersections = []
                if moving_tree and obstacle_tree:
                    for moving_index, obstacle_index in moving_tree.overlap(obstacle_tree):
                        first = moving_triangles[moving_index]
                        second = obstacle_triangles[obstacle_index]
                        if _triangles_intersect(first, second):
                            intersections.append((moving_labels[moving_index], obstacle_labels[obstacle_index],
                                                  first, second))
                if intersections:
                    collisions.append((angle, len(intersections)))
                    trace_angles = {0, 1, -1, 45, 90, 135, 164, 165, -45, -90, -112, -115,
                                    -117, -120, -135, -169, -170}
                    if angle in trace_angles:
                        pair_counts = {}
                        for moving_part, obstacle_part, _first, _second in intersections:
                            pair = (moving_part, obstacle_part)
                            pair_counts[pair] = pair_counts.get(pair, 0) + 1
                        print(f"CODEX_ROOM_SWEEP_PAIRS {joint_name} angle={angle} "
                              f"pairs={sorted(pair_counts.items())}", flush=True)
                        samples = []
                        for moving_part, obstacle_part, first, second in intersections[:3]:
                            moving_center = sum(first, Vector()) / 3
                            obstacle_center = sum(second, Vector()) / 3
                            samples.append((moving_part, obstacle_part,
                                            tuple(round(value * 1000, 2) for value in moving_center),
                                            tuple(round(value * 1000, 2) for value in obstacle_center)))
                        print(f"CODEX_ROOM_SWEEP_POINTS {joint_name} angle={angle} samples={samples}", flush=True)
            endpoint_collisions = [(angle, count) for angle, count in collisions if angle in endpoints]
            sweep_collisions = [(angle, count) for angle, count in collisions if angle not in endpoints]
            print(f"CODEX_ROOM_SWEEP {joint_name} direction={'opening' if opening else 'closing'} "
                  f"samples={len(angles)} endpoint-overlaps={endpoint_collisions} "
                  f"intermediate-overlaps={sweep_collisions[:12]}", flush=True)
            if sweep_collisions and strict:
                raise RuntimeError(f"Codex Room {joint_name} intersects another solid during its 1-degree sweep: "
                                   f"{sweep_collisions[:12]}")
    set_pose(room, {})


def validate_duplicate_sweep(room, *, strict=True):
    """Check the raised copy card and its outboard stay through the full 1-degree travel."""
    scene = bpy.context.scene
    joint_name = "duplicateCard"
    base_pose = {"registerCover": -170, "leaf1974": 165, "leaf1972": 165}
    root = room.nodes[joint_name]
    moving = [obj for obj in scene.objects if obj.type == "MESH" and _is_descendant(obj, root)]
    obstacles = [obj for obj in scene.objects if obj.type == "MESH" and obj not in moving]
    for opening in (True, False):
        angles = range(0, 111) if opening else range(110, -1, -1)
        collisions = []
        set_pose(room, base_pose)
        bpy.context.view_layer.update()
        obstacle_tree, obstacle_triangles, obstacle_labels = _world_triangle_bvh(obstacles)
        for angle in angles:
            set_pose(room, {**base_pose, joint_name: angle})
            bpy.context.view_layer.update()
            moving_tree, moving_triangles, moving_labels = _world_triangle_bvh(moving)
            intersections = []
            if moving_tree and obstacle_tree:
                for moving_index, obstacle_index in moving_tree.overlap(obstacle_tree):
                    first = moving_triangles[moving_index]
                    second = obstacle_triangles[obstacle_index]
                    if _triangles_intersect(first, second):
                        intersections.append((moving_labels[moving_index], obstacle_labels[obstacle_index], first, second))
            if intersections:
                pair_names = sorted({(moving_part, obstacle_part)
                                     for moving_part, obstacle_part, _first, _second in intersections})
                collisions.append((angle, len(intersections), pair_names))
        endpoint_collisions = [(angle, count, pairs) for angle, count, pairs in collisions if angle in (0, 110)]
        sweep_collisions = [(angle, count, pairs) for angle, count, pairs in collisions if angle not in (0, 110)]
        print(f"CODEX_ROOM_SWEEP duplicateCard direction={'opening' if opening else 'closing'} "
              f"samples={len(angles)} endpoint-overlaps={endpoint_collisions} "
              f"intermediate-overlaps={sweep_collisions[:12]}", flush=True)
        if strict and opening:
            lowered = next((pairs for angle, _count, pairs in endpoint_collisions if angle == 0), [])
            raised = next((pairs for angle, _count, pairs in endpoint_collisions if angle == 110), [])
            required_lowered = {("duplicateCard", "CR_StopLeft"), ("duplicateCard", "CR_StopRight")}
            if not required_lowered.issubset(set(lowered)):
                raise RuntimeError(f"Codex Room duplicate card misses its seated stop contacts at 0 degrees: {lowered}")
            if ("duplicateCard", "CR_DuplicateStay") not in set(raised):
                raise RuntimeError(f"Codex Room duplicate card misses its angled stay contact at 110 degrees: {raised}")
        if strict and sweep_collisions:
            raise RuntimeError("Codex Room duplicate card intersects a solid during its 1-degree sweep: "
                               f"{sweep_collisions[:12]}")
    set_pose(room, {})


def build_room(room, m):
    box = room.box
    rod = room.rod
    # Shell, with front opening built as real returns and header instead of a flat backdrop.
    box("CR_Floor", (0, -0.035, 0.645), (2.8, 0.07, 2.71), m["floor"], 0.006)
    box("CR_Shell", (0, 2.58, 0.505), (2.8, 0.14, 2.57), m["plaster"], 0.008)
    # Close the visitor-side end beyond the inspection views. The side returns, ceiling and
    # floor meet this wall at the approved 2.3 m depth.
    box("CR_Shell", (0, 1.325, 2.30), (2.8, 2.65, 0.14), m["plaster"], 0.008)
    for x in (-1.33, 1.33):
        box("CR_Shell", (x, 1.325, 2.045), (0.14, 2.65, 0.51), m["plaster"], 0.008)
    box("CR_Shell", (0, 2.58, 2.045), (2.8, 0.14, 0.51), m["plaster"], 0.008)
    box("CR_Floor", (0, -0.035, 2.15), (2.8, 0.07, 0.30), m["floor"], 0.006)
    box("CR_Shell", (0, 1.325, -0.78), (2.8, 2.65, 0.14), m["plaster"], 0.008)
    # Left-return door opening: d -870..-20, h 0..2150, with a 5 mm head margin.
    box("CR_Shell", (-1.33, 1.325, 1.33), (0.14, 2.65, 0.92), m["plaster"], 0.008)
    box("CR_Shell", (-1.33, 1.325, -0.38), (0.14, 2.65, 0.80), m["plaster"], 0.008)
    box("CR_Shell", (-1.33, 2.40, 0.445), (0.14, 0.50, 0.85), m["plaster"], 0.008)
    # Right-return window opening: 600 by 500 mm, with the 100 mm reveal built below.
    box("CR_Shell", (1.33, 0.46, 0.505), (0.14, 0.92, 2.57), m["plaster"], 0.008)
    box("CR_Shell", (1.33, 2.035, 0.505), (0.14, 1.23, 2.57), m["plaster"], 0.008)
    box("CR_Shell", (1.33, 1.17, 0.85), (0.14, 0.50, 1.88), m["plaster"], 0.008)
    box("CR_Shell", (1.33, 1.17, -0.735), (0.14, 0.50, 0.09), m["plaster"], 0.008)
    # Skirting and oak returns conceal wall/floor joints. The door-frame node owns the matching
    # oak returns so the shell keeps one plaster draw and the trim keeps one material draw.
    box("CR_DoorFrame", (-1.255, 0.075, 1.33), (0.035, 0.15, 0.92), m["oak"], 0.003)
    box("CR_DoorFrame", (-1.255, 0.075, -0.38), (0.035, 0.15, 0.80), m["oak"], 0.003)
    box("CR_DoorFrame", (1.255, 0.075, 0.505), (0.035, 0.15, 2.57), m["oak"], 0.003)
    box("CR_DoorFrame", (0, 0.075, -0.688), (2.50, 0.15, 0.035), m["oak"], 0.003)
    # Door casing follows the left return and leaves the full clear opening visible.
    for depth in (0.87, 0.02):
        box("CR_DoorFrame", (-1.24, 1.075, depth), (0.06, 2.15, 0.06), m["oak"], 0.003)
    box("CR_DoorFrame", (-1.24, 2.15, 0.445), (0.06, 0.07, 0.85), m["oak"], 0.003)
    # Three seated hinge barrels make the moving leaf's left-hand convention legible.
    for height in (0.30, 1.075, 1.85):
        rod("CR_DoorFrame", (-1.2775, height - 0.035, 0.865),
            (-1.2775, height + 0.035, 0.865), 0.004, m["brass"], 12)
    # The right-return frame spans the 140 mm wall thickness; glass sits 100 mm into its reveal.
    wx, wz, sill = 1.33, -0.39, 0.92
    for depth in (-0.09, -0.69):
        box("CR_Window", (wx, sill + 0.25, depth), (0.14, 0.50, 0.035), m["oak"], 0.002)
    for height in (sill, sill + 0.50):
        box("CR_Window", (wx, height, wz), (0.14, 0.035, 0.60), m["oak"], 0.002)
    # Seat the black glazing 2.5 mm into the window rebate on every edge.
    box("CR_Window", (1.36, sill + 0.25, wz), (0.005, 0.47, 0.57), m["glass"], 0.001)
    box("CR_Window", (1.21, sill - 0.025, wz), (0.22, 0.05, 0.68), m["oak"], 0.004)
    # Working bench: 30 mm plank, separate legs, apron and mortised stretchers.
    box("CR_Bench", (0, 0.745, -0.325), (1.80, 0.030, 0.650), m["bench"], 0.0015)
    for x in (-0.83, 0.83):
        for z in (-0.575, -0.075):
            # Split each leg around its stretcher mortise; the tenon seats in the 60 mm gap.
            box("CR_Bench", (x, 0.105, z), (0.055, 0.210, 0.055), m["bench-height"], 0.0015)
            box("CR_Bench", (x, 0.500, z), (0.055, 0.460, 0.055), m["bench-height"], 0.0015)
            outside = math.copysign(0.8425, x)
            box("CR_Bench", (outside, 0.240, z), (0.030, 0.060, 0.055), m["bench-height"], 0.001)
    for x in (-0.83, 0.83):
        box("CR_Bench", (x, 0.6775, -0.325), (0.055, 0.105, 0.445), m["bench-depth"], 0.0015)
    for depth in (-0.075, -0.575):
        box("CR_Bench", (0, 0.6775, depth), (1.66, 0.105, 0.055), m["bench"], 0.0015)
    for z in (-0.53, -0.12):
        box("CR_Bench", (0, 0.24, z), (1.655, 0.060, 0.045), m["bench"], 0.0015)
    # Lectern open timber foot, side cheeks, rear crosspiece, lower rest and true hinge barrel.
    for x in (-0.765, -0.495):
        box("CR_Lectern", (x, 0.795, -0.33), (0.035, 0.070, 0.43), m["furniture-depth"], 0.0015)
    for z in (-0.545, -0.115):
        box("CR_Lectern", (-0.63, 0.795, z), (0.275, 0.070, 0.035), m["furniture"], 0.0015)
    box("CR_Lectern", (-0.63, 0.837, -0.178), (0.240, 0.020, 0.035), m["furniture"], 0.001)
    for x in (-0.760, -0.500):
        box("CR_Lectern", (x, 0.936, -0.33), (0.024, 0.222, 0.39), m["furniture-height"], 0.0015)
    box("CR_Lectern", (-0.63, 0.875, -0.52), (0.26, 0.08, 0.025), m["furniture"], 0.0015)
    rod("CR_Lectern", (-0.765, 0.847, -0.178), (-0.495, 0.847, -0.178), 0.004, m["brass"], 16)
    # The board is authored upright locally and corrected to a 42 degree rest / 60 degree read.
    board = "indexBoard"
    room.box(board, (0.0, 0.195, 0.0), (0.230, 0.390, 0.003), m["paper"], 0.00022, local=True)
    room.plane(board, ((-0.115, 0.0, 0.00152), (0.115, 0.0, 0.00152),
                       (0.115, 0.390, 0.00152), (-0.115, 0.390, 0.00152)), m["print"], (8, 8, 920, 1560), local=True)
    # Four narrow brass clips meet the actual board edge outside its ink.
    for x in (-0.1125, 0.1125):
        for depth in (0.012, 0.378):
            room.box(board, (x, depth, 0.0021), (0.005, 0.024, 0.0012), m["brass"], 0.00025, local=True)
    # The fixed stop posts stand outside the board; their angled brass faces return 5 mm onto each margin.
    stop_height = 1.0036 - 0.945
    for x in (-0.751, -0.509):
        box("CR_Lectern", (x, (1.0036 + 0.945) * 0.5, -0.2667),
            (0.005, stop_height, 0.012), m["brass"], 0.00035)
    stop_tangent = (0.0, 0.8660254038, -0.5)
    stop_normal = (0.0, 0.5, 0.8660254038)
    stop_axes = ((1.0, 0.0, 0.0), stop_tangent, stop_normal)
    stop_faces = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5),
                  (2, 3, 7, 6), (3, 0, 4, 7))
    for x_min, x_max in ((-0.751, -0.740), (-0.520, -0.509)):
        centre = ((x_min + x_max) * 0.5, 1.0036 - stop_normal[1] * 0.0015,
                  -0.2667 - stop_normal[2] * 0.0015)
        half_extents = ((x_max - x_min) * 0.5, 0.006, 0.0015)
        signs = ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                 (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1))
        pad_vertices = []
        for signs_at_vertex in signs:
            point = list(centre)
            for axis, extent, sign in zip(stop_axes, half_extents, signs_at_vertex):
                for component in range(3):
                    point[component] += axis[component] * extent * sign
            pad_vertices.append(tuple(point))
        room._append("CR_Lectern", pad_vertices, stop_faces, m["brass"])
    # A padded cross-saddle meets the board at its 42 degree resting bearing.
    box("CR_Lectern", (-0.630, 1.0372, -0.402), (0.230, 0.018, 0.016), m["furniture"], 0.001)
    # Binder cradle base and supported left cover landing rail.
    box("CR_BinderCradle", (0.02, 0.766, -0.35), (0.60, 0.018, 0.42), m["furniture"], 0.0015)
    # Three narrow uprights rise from the base to the sloped, padded cover landing.
    for depth in (0.220, 0.395, 0.530):
        box("CR_BinderCradle", (-0.245, 0.8075, -depth), (0.012, 0.065, 0.012), m["furniture-height"], 0.0005)
    rail_vertices = [
        (-0.255, 0.84376, -0.200), (-0.235, 0.84024, -0.200),
        (-0.235, 0.83824, -0.200), (-0.255, 0.84176, -0.200),
        (-0.255, 0.84376, -0.590), (-0.235, 0.84024, -0.590),
        (-0.235, 0.83824, -0.590), (-0.255, 0.84176, -0.590),
    ]
    rail_faces = [(0, 1, 5, 4), (3, 7, 6, 2), (0, 4, 7, 3), (1, 2, 6, 5),
                  (0, 3, 2, 1), (4, 5, 6, 7)]
    room._append("CR_BinderCradle", rail_vertices, rail_faces, m["guard"])
    # Two recessed, independently placed 2 mm linen shoulders meet both turned leaves at 165°.
    # Their 5 mm clearances in the cover keep the landing and its full sweep unobstructed.
    room.sphere("CR_BinderCradle", (-0.212, 0.8643, -0.216), 0.0020, m["linen"], 2)
    room.sphere("CR_BinderCradle", (-0.212, 0.8643, -0.484), 0.0020, m["linen"], 2)
    # Register cover board and oxblood cloth. Dynamic mesh is authored in its closed neutral pose.
    # Paired 5 mm reliefs let the recessed page stops pass through the cover sweep.
    cover_segments = (
        (-0.195, -0.1815, ((0.0, 0.280),)),
        (-0.1815, -0.1765, ((0.0, 0.2255), (0.2305, 0.280))),
        (-0.1765, 0.0865, ((0.0, 0.280),)),
        (0.0865, 0.0915, ((0.0, 0.2255), (0.2305, 0.280))),
        (0.0915, 0.195, ((0.0, 0.280),)),
    )
    for depth_start, depth_end, widths in cover_segments:
        for width_start, width_end in widths:
            centre = ((width_start + width_end) * 0.5, 0.0035, -(depth_start + depth_end) * 0.5)
            size = (width_end - width_start, 0.003, depth_end - depth_start)
            room.box("registerCover", centre, size, m["bookcloth"], 0.0002, local=True)
            room.box("registerCover", (centre[0], 0.0018, centre[2]),
                     (size[0], 0.0004, size[2]), m["cover-lining"], 0.00015, local=True)
    # Outer title chart remains replaceable from typed fields in the app.
    room.plane("registerCover", ((0.038, 0.0051, -0.024), (0.258, 0.0051, -0.024),
                                   (0.258, 0.0051, 0.024), (0.038, 0.0051, 0.024)), m["print"],
               (1880, 1144, 920, 200), local=True, top_first=True, reverse_winding=True)
    # The cover rotates over the binding. Taper the fixed ridge below its passing edge.
    spine_vertices = []
    for depth in (-0.200, -0.590):
        spine_vertices.extend(((-0.020, 0.7975, depth), (0.002, 0.7965, depth),
                               (0.002, 0.7975, depth), (-0.020, 0.7995, depth)))
    spine_faces = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2),
                   (2, 6, 7, 3), (3, 7, 4, 0)]
    room._append("CR_BindingSpine", spine_vertices, spine_faces, m["bookcloth"])
    for z in (-0.565, -0.48, -0.395, -0.31, -0.225):
        rod("CR_BindingSpine", (-0.020, 0.799, z), (0.002, 0.797, z), 0.00075, m["bookcloth"], 8)
    # Three individually hinged rigid leaves with paper thickness and continuously attached linen.
    leaf_records = [("leaf1974", "leaf1974Tab", 0.8024, 0.0004, "leaf-1", (944, 8, 920, 1120), "older-paper"),
                    ("leaf1972", "leaf1972Tab", 0.8007, -0.0013, "leaf-2", (1880, 8, 920, 1120), "paper"),
                    ("leaf1976", "leaf1976Tab", 0.7990, 0.0, "leaf-3", (2816, 8, 920, 1120), "older-paper")]
    for index, (leaf, tab, height, local_height, _, chart, paper_mat) in enumerate(leaf_records):
        board_thickness = 0.0010 if leaf == "leaf1976" else 0.0006
        print_height = local_height + board_thickness * 0.5 + 0.00005
        room.box(leaf, (0.125, local_height, 0), (0.230, board_thickness, 0.280), m[paper_mat], 0.00015, local=True)
        # All dates share one upper-face orientation and expose plain stock on the reverse.
        room.plane(leaf, ((0.010, print_height, -0.140), (0.240, print_height, -0.140),
                          (0.240, print_height, 0.140), (0.010, print_height, 0.140)),
                   m["print"], chart, local=True, top_first=True, reverse_winding=True)
        # Recessed 8.5 mm fixed shoulders and 9.5 mm moving halves leave a 1.5 mm fold relief.
        box("CR_RepairLinen", (0.01425, height - 0.0015, -0.350), (0.0085, 0.0004, 0.280), m["linen"], 0.00012)
        room.box(leaf, (0.00475, local_height, 0), (0.0095, 0.0004, 0.280), m["linen"], 0.00012, local=True)
        # Flat numbered card projection with a bonded return under its own board.
        tab_z = (-0.458, -0.350, -0.242)[index] + 0.350
        room.box(tab, (0.250, local_height, tab_z), (0.020, 0.0008, 0.032), m["paper"], 0.0002, local=True)
        room.box(tab, (0.240, local_height - 0.0003, tab_z), (0.020, 0.0006, 0.032), m["paper"], 0.00015, local=True)
        room.plane(tab, ((0.240, local_height + 0.00045, tab_z - 0.016), (0.260, local_height + 0.00045, tab_z - 0.016),
                         (0.260, local_height + 0.00045, tab_z + 0.016), (0.240, local_height + 0.00045, tab_z + 0.016)),
                   m["print"], (1880 + index * 96, 1424, 80, 128), local=True, top_first=True, reverse_winding=True)
        room.plane(tab, ((0.240, local_height - 0.00045, tab_z - 0.016), (0.260, local_height - 0.00045, tab_z - 0.016),
                         (0.260, local_height - 0.00045, tab_z + 0.016), (0.240, local_height - 0.00045, tab_z + 0.016)),
                   m["print"], (1880 + index * 96, 1424, 80, 128), local=True, top_first=True, reverse_u=True)
    # The cover tab is card faced with the same stock family, no date or colour coding.
    room.box("registerCoverTab", (0, 0, 0), (0.050, 0.001, 0.020), m["paper"], 0.00025, local=True)
    room.box("registerCoverTab", (0, 0.010, -0.010), (0.050, 0.020, 0.001), m["paper"], 0.0002, local=True)
    room.plane("registerCoverTab", ((-0.025, 0.0005, -0.010), (0.025, 0.0005, -0.010),
                                     (0.025, 0.0005, 0.010), (-0.025, 0.0005, 0.010)), m["paper"],
               local=True, top_first=True, reverse_winding=True)
    # Inside cover schedule, physically on the lining and outside the leaf envelope.
    room.plane("coverSchedule", ((-0.115, -0.0021, -0.195), (0.115, -0.0021, -0.195),
                                  (0.115, -0.0021, -0.095), (-0.115, -0.0021, -0.095)), m["print"],
               (944, 1144, 920, 400), local=True, top_first=True, reverse_u=True)
    # The visible repair ends before the register footprint; a tapered lower strap continues
    # under the working binding to d=305 without entering the cover or leaf sweep.
    box("CR_BindingSpine", (-0.009, 0.785, -0.2425), (0.022, 0.018, 0.125), m["binding-old"], 0.0006)
    box("CR_RepairLinen", (-0.0055, 0.8052, -0.125), (0.007, 0.0016, 0.120), m["binding-old"], 0.00025)
    box("CR_RepairLinen", (-0.0055, 0.805, -0.125), (0.015, 0.002, 0.120), m["linen"], 0.00025)
    ramp_vertices = [
        (-0.013, 0.804, -0.185), (0.002, 0.804, -0.185),
        (0.002, 0.806, -0.185), (-0.013, 0.806, -0.185),
        (-0.013, 0.794, -0.198), (0.002, 0.794, -0.198),
        (0.002, 0.796, -0.198), (-0.013, 0.796, -0.198),
    ]
    ramp_faces = [(0, 1, 2, 3), (4, 7, 6, 5), (0, 4, 5, 1), (1, 5, 6, 2),
                  (2, 6, 7, 3), (3, 7, 4, 0)]
    room._append("CR_RepairLinen", ramp_vertices, ramp_faces, m["linen"])
    box("CR_RepairLinen", (-0.0055, 0.793, -0.2515), (0.015, 0.002, 0.107), m["linen"], 0.00025)
    # The torn old binding remains exposed as a narrow, uneven return beside the replacement linen.
    tear_vertices, tear_faces = [], []
    for index in range(20):
        z0 = -0.065 - index * 0.006
        z1 = z0 - 0.006
        jitter0 = 0.00035 if index % 2 else -0.00035
        jitter1 = -jitter0
        first = len(tear_vertices)
        tear_vertices.extend(((-0.0152, 0.80586, z0),
                              (-0.0134 + jitter0, 0.80614, z0 + 0.00035),
                              (-0.0134 + jitter1, 0.80608, z1 - 0.00035),
                              (-0.0152, 0.80582, z1)))
        tear_faces.extend(((first, first + 1, first + 2), (first, first + 2, first + 3)))
    room._append("CR_RepairLinen", tear_vertices, tear_faces, m["binding-old"])
    # Continuous 0.7 mm thread returns through paired holes at 6 mm intervals.
    stitch_top, stitch_under = 0.8063, 0.8038
    stitch_a, stitch_b = -0.005, 0.001
    stitch_count = 19
    rod("CR_RepairThread", (stitch_a, stitch_under, -0.068), (stitch_a, stitch_top, -0.068), 0.00035, m["binding-old"], 8)
    puncture_vertices, puncture_faces = [], []

    def add_puncture(x, surface_height, depth):
        radius = 0.0005
        first = len(puncture_vertices)
        puncture_vertices.append((x, surface_height + 0.00001, depth))
        for segment in range(8):
            angle = math.tau * segment / 8
            puncture_vertices.append((x + radius * math.cos(angle), surface_height + 0.00001,
                                      depth + radius * math.sin(angle)))
        for segment in range(8):
            current = first + 1 + segment
            following = first + 1 + (segment + 1) % 8
            puncture_faces.append((first, following, current))

    add_puncture(stitch_a, 0.8056, -0.068)
    for index in range(stitch_count):
        depth = 0.068 + index * 0.006
        z = -depth
        next_z = -(depth + 0.006)
        rod("CR_RepairThread", (stitch_a, stitch_top, z), (stitch_b, stitch_top, z), 0.00035, m["binding-old"], 8)
        rod("CR_RepairThread", (stitch_b, stitch_top, z), (stitch_b, stitch_under, z), 0.00035, m["binding-old"], 8)
        rod("CR_RepairThread", (stitch_b, stitch_under, z), (stitch_a, stitch_under, next_z), 0.00035, m["binding-old"], 8)
        rod("CR_RepairThread", (stitch_a, stitch_under, next_z), (stitch_a, stitch_top, next_z), 0.00035, m["binding-old"], 8)
        add_puncture(stitch_b, 0.8060, z)
        add_puncture(stitch_a, 0.8056, next_z)
    room._append("CR_RepairThread", puncture_vertices, puncture_faces, m["binding-old"])
    # The flap, note and sewn tag share Astra's hinge and rotate together.
    room.box("clothGuard", (0, 0, 0.050), (0.190, 0.0016, 0.100), m["guard"], 0.0005, local=True)
    room.plane("clothGuard", ((-0.095, 0.001, 0.000), (0.095, 0.001, 0.000),
                                (0.095, 0.001, 0.100), (-0.095, 0.001, 0.100)), m["guard"],
               local=True, top_first=True, reverse_winding=True)
    room.box("guardTab", (0, 0, 0), (0.020, 0.0016, 0.100), m["guard"], 0.0005, local=True)
    room.plane("guardTab", ((-0.010, -0.0009, 0.050), (-0.010, -0.0009, -0.050),
                              (0.010, -0.0009, -0.050), (0.010, -0.0009, 0.050)), m["print"],
               (2168, 1424, 400, 80), local=True, top_first=False)
    room.plane("guardTab", ((-0.010, 0.0009, 0.050), (-0.010, 0.0009, -0.050),
                              (0.010, 0.0009, -0.050), (0.010, 0.0009, 0.050)), m["print"],
               (2168, 1424, 400, 80), local=True, top_first=False, reverse_winding=True,
               reverse_u=True)
    room.box("guardNote", (0, 0, 0), (0.190, 0.0012, 0.100), m["paper"], 0.0002, local=True)
    room.plane("guardNote", ((-0.095, -0.0007, 0.050), (0.095, -0.0007, 0.050),
                              (0.095, -0.0007, -0.050), (-0.095, -0.0007, -0.050)), m["print"],
               (2816, 1144, 760, 400), local=True, top_first=True, reverse_winding=True)
    # Seated steel cheeks carry the brass pin at the clothGuard pivot.
    rod("CR_BinderCradle", (-0.185, 0.810, -0.165), (-0.007, 0.810, -0.165), 0.0022, m["brass"], 16)
    for x in (-0.181, -0.011):
        box("CR_BinderCradle", (x, 0.7925, -0.165), (0.012, 0.035, 0.012), m["steel"], 0.0006)
        contact = Vector((x, 0.81905, -0.16936))
        tangent = Vector((0.0, math.sin(math.radians(110)), math.cos(math.radians(110))))
        normal = Vector((0.0, math.cos(math.radians(110)), -math.sin(math.radians(110))))
        pad_centre = contact + normal * 0.001
        pad_vertices = []
        for sx, st, sn in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                           (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)):
            pad_vertices.append(tuple(pad_centre + Vector((sx * 0.006, 0.0, 0.0))
                                      + tangent * (st * 0.004) + normal * (sn * 0.001)))
        pad_faces = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5),
                     (2, 3, 7, 6), (3, 0, 4, 7))
        room._append("CR_BinderCradle", pad_vertices, pad_faces, m["guard"])
        rod("CR_BinderCradle", (x, 0.810, -0.165), tuple(pad_centre), 0.0015, m["steel"], 10)
        box("CR_BinderCradle", (x, 0.8086, -0.145), (0.012, 0.0012, 0.010), m["guard"], 0.00035)
    # Copying bed, rolled enamel frame, pale recessed diffuser, and padded fixed stops.
    # The left cheek meets the diffuser plane to clear the open register edge.
    box("CR_Frame", (0.005, 0.77825, -0.300), (0.010, 0.0365, 0.400), m["enamel"], 0.001)
    box("CR_Frame", (0.285, 0.779, -0.300), (0.010, 0.038, 0.400), m["enamel"], 0.001)
    box("CR_Frame", (0.151, 0.779, -0.495), (0.278, 0.038, 0.010), m["enamel"], 0.001)
    box("CR_Frame", (0.145, 0.779, -0.105), (0.290, 0.038, 0.010), m["enamel"], 0.001)
    # Recessed continuous ledges carry the diffuser just below the 10 mm folded rim.
    box("CR_Frame", (0.015, 0.792, -0.300), (0.010, 0.003, 0.380), m["enamel"], 0.0004)
    box("CR_Frame", (0.275, 0.792, -0.300), (0.010, 0.003, 0.380), m["enamel"], 0.0004)
    box("CR_Frame", (0.145, 0.792, -0.115), (0.270, 0.003, 0.010), m["enamel"], 0.0004)
    box("CR_Frame", (0.145, 0.792, -0.485), (0.270, 0.003, 0.010), m["enamel"], 0.0004)
    box("CR_Diffuser", (0.145, 0.795, -0.300), (0.270, 0.003, 0.380), m["diffuser"], 0.0005)
    # Two compressed bearings rise from the bed to the back leaf's h=798.5 mm underside.
    for x in (0.045, 0.245):
        box("CR_Frame", (x, 0.7975, -0.488), (0.020, 0.002, 0.010), m["guard"], 0.0005)
    for x, stop in ((0.045, "CR_StopLeft"), (0.245, "CR_StopRight")):
        box(stop, (x, 0.799, -0.165), (0.010, 0.005, 0.012), m["guard"], 0.0007)
    # Three shallow edge reliefs give the fixed hinge knuckles room through the complete card sweep.
    # The reliefs sit under the barrels and do not enter the printed filing area.
    duplicate_hinge_clearance = 0.006
    duplicate_bottom = -0.280
    duplicate_top = -duplicate_hinge_clearance
    room.box("duplicateCard", (0.0, 0.0, (duplicate_bottom + duplicate_top) * 0.5),
             (0.230, 0.00098, duplicate_top - duplicate_bottom), m["duplicate-paper"], 0.0002, local=True)
    room.plane("duplicateCard", ((-0.115, 0.0005, -0.280), (0.115, 0.0005, -0.280),
                                   (0.115, 0.0005, -0.220), (-0.115, 0.0005, -0.220)), m["print"],
               (2816, 8, 920, 240), local=True, top_first=True, reverse_winding=True)
    second_top = -0.208
    second_bottom = -duplicate_hinge_clearance
    second_chart_height = round((second_bottom - second_top) * 4000)
    second = ((-0.115, 0.0005, second_top), (0.115, 0.0005, second_top),
              (0.115, 0.0005, second_bottom), (-0.115, 0.0005, second_bottom))
    room.plane("duplicateCard", second, m["print"],
               (2816, 296, 920, second_chart_height),
               local=True, top_first=True, reverse_winding=True)
    room.plane("duplicateCorrection", ((-0.115, 0.0005, -0.006), (0.115, 0.0005, -0.006),
                                         (0.115, 0.0005, 0.006), (-0.115, 0.0005, 0.006)), m["print"],
               (1880, 1360, 920, 48), local=True, top_first=True, reverse_winding=True)

    def add_hinge_knuckle(node, start, end):
        # Hollow brass barrels clear the 3 mm pin by 0.3 mm and alternate across the axis.
        segments = 16
        outer_radius, inner_radius = 0.0025, 0.0018
        vertices = []
        for x, radius in ((start, outer_radius), (end, outer_radius),
                          (start, inner_radius), (end, inner_radius)):
            for segment in range(segments):
                angle = math.tau * segment / segments
                vertices.append((x, 0.8019 + radius * math.cos(angle),
                                 -0.128 - radius * math.sin(angle)))
        faces = []
        for segment in range(segments):
            following = (segment + 1) % segments
            faces.append((segment, following, segments + following, segments + segment))
            faces.append((2 * segments + segment, 3 * segments + segment,
                          3 * segments + following, 2 * segments + following))
            faces.append((segment, 2 * segments + segment, 2 * segments + following, following))
            faces.append((segments + segment, segments + following,
                          3 * segments + following, 3 * segments + segment))
        room._append(node, vertices, faces, m["brass"])

    # The three millimetre pin follows the actual card axis. Alternating hollow knuckles sit on the bed and card.
    rod("duplicateHinge", (0.005, 0.8019, -0.128), (0.285, 0.8019, -0.128), 0.0015, m["brass"], 16)
    for index, start in enumerate((0.045, 0.095, 0.145, 0.195, 0.245)):
        end = start + 0.030
        if index % 2 == 0:
            add_hinge_knuckle("duplicateHinge", start, end)
            # Fixed bosses return toward the visitor and finish flush on the diffuser at h=796.5.
            box("duplicateHinge", ((start + end) * 0.5, 0.79925, -0.117),
                (0.030, 0.0055, 0.022), m["brass"], 0.0004)
        else:
            add_hinge_knuckle("duplicateCard", start, end)
            # A narrow bonded bridge joins each moving barrel to the relieved card edge.
            room.box("duplicateCard", ((start + end) * 0.5 - 0.145, 0.0, -0.0040),
                     (0.030, 0.0008, 0.0040), m["brass"], 0.0002, local=True)
    # A fixed outboard bracket contacts the raised duplicate and clears its lowering arc.
    rod("CR_DuplicateStay", (0.271, 0.7965, -0.100), (0.271, 0.9051, -0.0899), 0.004, m["steel"], 12)

    def oriented_stay_block(x_centre, normal_offset, half_x, half_tangent, half_normal, material):
        # Tangent follows the 110-degree card plane; the thin axis remains normal to its face.
        tangent = Vector((0.0, math.sin(math.radians(110)), -math.cos(math.radians(110))))
        normal = Vector((0.0, math.cos(math.radians(110)), math.sin(math.radians(110))))
        target = Vector((x_centre, 0.9051, -0.0899))
        centre = target + normal * normal_offset
        vertices = []
        for sx, st, sn in ((-1, -1, -1), (1, -1, -1), (1, 1, -1), (-1, 1, -1),
                           (-1, -1, 1), (1, -1, 1), (1, 1, 1), (-1, 1, 1)):
            point = centre + Vector((sx * half_x, 0.0, 0.0))
            point += tangent * (st * half_tangent) + normal * (sn * half_normal)
            vertices.append(tuple(point))
        faces = ((0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5),
                 (2, 3, 7, 6), (3, 0, 4, 7))
        room._append("CR_DuplicateStay", vertices, faces, material)

    # The felt's contact face is tangent to the card at the exact 110-degree stay position.
    oriented_stay_block(0.257, 0.0008, 0.0061, 0.005, 0.001, m["guard"])
    oriented_stay_block(0.267, 0.0010, 0.0042, 0.005, 0.0012, m["steel"])
    box("CR_DuplicateStay", (0.271, 0.79925, -0.105), (0.038, 0.0055, 0.020), m["steel"], 0.001)
    # Shelf is supported at both ends; strip housing is folded metal with a recessed diffuser.
    box("CR_Shelf", (0.14, 1.18, -0.635), (0.80, 0.022, 0.15), m["furniture"], 0.0015)
    box("CR_Shelf", (-0.220, 1.09, -0.655), (0.018, 0.16, 0.110), m["furniture-height"], 0.001)
    box("CR_Shelf", (0.46, 1.09, -0.635), (0.018, 0.16, 0.12), m["furniture-height"], 0.001)
    box("CR_ShelfStrip", (0.12, 1.1565, -0.557), (0.50, 0.025, 0.028), m["enamel"], 0.0008)
    # A continuous 12 mm front lip screens the recessed diffuser. End returns join the folded
    # housing to the underside of the shelf and small caps close its open ends.
    box("CR_ShelfStrip", (0.12, 1.163, -0.543), (0.50, 0.012, 0.002), m["enamel"], 0.0005)
    box("CR_ShelfStrip", (0.12, 1.1455, -0.555), (0.45, 0.003, 0.004), m["shelf-diffuser"], 0.0008)
    for x in (-0.128, 0.368):
        box("CR_ShelfStrip", (x, 1.163, -0.557), (0.004, 0.012, 0.028), m["enamel"], 0.0004)
    for x in (-0.134, 0.374):
        box("CR_ShelfStrip", (x, 1.1565, -0.557), (0.012, 0.025, 0.028), m["enamel"], 0.0006)
    # A wall-seated steel arm supports the lamp suspension, shade and cord attachment.
    box("CR_LampStem", (-0.410, 1.320, -0.710), (0.026, 0.140, 0.026), m["steel"], 0.0025)
    box("CR_LampStem", (-0.410, 1.320, -0.405), (0.026, 0.026, 0.610), m["steel"], 0.002)
    rod("CR_LampStem", (-0.410, 1.250, -0.690), (-0.410, 1.320, -0.520), 0.007, m["steel"], 12)
    rod("CR_LampStem", (-0.630, 1.320, -0.100), (-0.410, 1.320, -0.100), 0.006, m["steel"], 12)
    rod("CR_LampStem", (-0.410, 1.320, -0.100), (-0.410, 1.305, -0.100), 0.004, m["brass"], 12)
    # A machined brass collar closes the steel arm around the shade's true suspension point.
    collar_segments = 16
    collar_vertices = []
    collar_rings = ((-0.575, 0.009), (-0.569, 0.009), (-0.575, 0.0058), (-0.569, 0.0058))
    for x, radius in collar_rings:
        for segment in range(collar_segments):
            angle = math.tau * segment / collar_segments
            collar_vertices.append((x, 1.320 + radius * math.cos(angle),
                                    -0.100 + radius * math.sin(angle)))
    collar_faces = []
    for segment in range(collar_segments):
        following = (segment + 1) % collar_segments
        collar_faces.append((segment, following, collar_segments + following, collar_segments + segment))
        collar_faces.append((2 * collar_segments + segment, 3 * collar_segments + segment,
                             3 * collar_segments + following, 2 * collar_segments + following))
        collar_faces.append((segment, 2 * collar_segments + segment,
                             2 * collar_segments + following, following))
        collar_faces.append((collar_segments + segment, collar_segments + following,
                             3 * collar_segments + following, 3 * collar_segments + segment))
    room._append("CR_LampStem", collar_vertices, collar_faces, m["brass"])
    # Separate brass socket and frosted bulb sit inside the shade above its mouth.
    room.cylinder_profile("CR_LampSocket", (-0.575, 1.320, -0.100), [(0.0, 0.0), (0.014, 0.0), (0.014, -0.018),
                                                                       (0.012, -0.020), (0.008, -0.080)], m["brass"], segments=24)
    room.sphere("CR_LampBulb", (-0.575, 1.230, -0.100), 0.010, m["lamp-bulb"], 2)
    shade_profile = [(0.026, 0.004), (0.035, -0.006), (0.047, -0.026), (0.068, -0.060),
                     (0.086, -0.092), (0.090, -0.108), (0.090, -0.110), (0.088, -0.110),
                     (0.0892, -0.108), (0.0852, -0.092), (0.0672, -0.060), (0.0462, -0.026),
                     (0.0342, -0.006), (0.0252, 0.004)]
    room.cylinder_profile("lampShade", (0, 0, 0), shade_profile, m["enamel"], segments=48,
                          inner_material=m["lining"], inner_material_start=7, local=True)
    # The 90 mm cord hangs locally below its suspension; its captive weight is at the child origin.
    rod("lampCord", (-0.452, 1.305, -0.100), (-0.452, 1.215, -0.100), 0.0025, m["linen"], 10)
    room.sphere("lampWeight", (0, 0, 0), 0.008, m["brass"], 2, local=True)
    # The panelled leaf is assembled around a true 90 x 430 mm aperture. Its dimensions retain
    # 5 mm side/head clearances and 12 mm foot clearance within the 850 x 2150 opening.
    for x in (0.0525, 0.7875):
        box("doorLeaf", (x, 0, 0), (0.105, 2.133, 0.045), m["oak-height"], 0.0025, local=True)
    for y, height in ((1.0165, 0.10), (-1.0165, 0.10), (0, 0.12)):
        box("doorLeaf", (0.420, y, 0), (0.735, height, 0.045), m["oak"], 0.0025, local=True)
    # Upper infill is split around the pane so no opaque timber sits behind the glazing.
    for y, height in ((0.15825, 0.1965), (0.8265, 0.28), (-0.51325, 0.9065)):
        box("doorLeaf", (0.420, y, 0), (0.63, height, 0.045), m["oak-height"], 0.0015, local=True)
    for x, width in ((0.1325, 0.055), (0.4925, 0.485)):
        box("doorLeaf", (x, 0.4715, 0), (width, 0.43, 0.045), m["oak-height"], 0.001, local=True)
    # One lower and one upper panel retain the corridor kit's inset timber construction.
    box("doorLeaf", (0.420, -0.51325, 0.0235), (0.50, 0.76, 0.006), m["oak-height"], 0.001, local=True)
    box("doorLeaf", (0.490, 0.810, 0.0235), (0.42, 0.24, 0.006), m["oak-height"], 0.001, local=True)
    # The 4 mm smoked pane sits 1 mm inside the aperture and is retained by 12 mm beads.
    box("doorGlazing", (0.205, 0.4715, 0), (0.088, 0.428, 0.004), m["glass"], 0.001, local=True)
    for face in (-0.0265, 0.0265):
        for x in (0.166, 0.244):
            box("doorLeaf", (x, 0.4715, face), (0.012, 0.454, 0.008), m["oak-height"], 0.001, local=True)
        for y in (0.2625, 0.6805):
            box("doorLeaf", (0.205, y, face), (0.102, 0.012, 0.008), m["oak"], 0.001, local=True)
    # A seated rose and spindle carry the 145 mm lever toward the hinge.
    box("doorLever", (0, 0, 0), (0.070, 0.070, 0.006), m["brass"], 0.001, local=True)
    rod("doorLever", (-1.255, 1.0, 0.170), (-1.180, 1.0, 0.170), 0.006, m["brass"], 12)
    rod("doorLever", (-1.180, 1.0, 0.170), (-1.180, 1.0, 0.315), 0.006, m["brass"], 12)
    # The 8 mm moving bolt retracts before the leaf turns. Three-sided metalwork leaves a
    # real pocket around the tongue path instead of placing a solid block across it.
    box("doorLatch", (-1.2615, 1.0, 0.041), (0.008, 0.012, 0.048), m["steel"], 0.0007)
    for x in (-1.267, -1.253):
        box("doorKeeper", (x, 1.0, 0.020), (0.004, 0.040, 0.025), m["brass"], 0.0005)
    for h in (0.982, 1.018):
        box("doorKeeper", (-1.26, h, 0.020), (0.012, 0.004, 0.025), m["brass"], 0.0005)
    box("doorKeeper", (-1.26, 1.0, 0.0145), (0.012, 0.032, 0.004), m["brass"], 0.0004)
    box("doorPlaque", (-1.25, 1.55, 0.445), (0.006, 0.090, 0.280), m["plaque"], 0.001)
    # Door copy comes from M's public copy module, never from a duplicated literal here.
    copy_source = (ROOT / "apps/web/src/chambers/codex-room/copy.ts").read_text(encoding="utf-8")
    title = re.search(r"plaque:\s*'([^']+)'", copy_source)
    subtitle = re.search(r"subtitle:\s*'([^']+)'", copy_source)
    if title and subtitle:
        room.add_text_mesh("doorPlaque", title.group(1), (-1.2465, 1.564, 0.445), m["enamel"], 0.014, side_return=True)
        room.add_text_mesh("doorPlaque", subtitle.group(1), (-1.2465, 1.536, 0.445), m["enamel"], 0.008, side_return=True)


def add_lights(rig):
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("Codex Room black world")
    scene.world.use_nodes = True
    scene.world.node_tree.nodes["Background"].inputs["Color"].default_value = (1, 1, 1, 1)
    scene.world.node_tree.nodes["Background"].inputs["Strength"].default_value = rig["lighting"]["environmentIntensity"]
    for record in rig["lighting"]["sources"]:
        if record["type"] == "spot":
            data = bpy.data.lights.new(record["id"], "SPOT")
            data.energy = record["power"]
            data.color = (1.0, 0.78, 0.56)
            data.spot_size = math.radians(record["angleDegrees"])
            data.spot_blend = record.get("softness", 0.9)
            data.shadow_soft_size = 0.12
        else:
            data = bpy.data.lights.new(record["id"], "AREA")
            data.energy = record["power"]
            data.color = (1.0, 0.86, 0.68)
            data.shape = "RECTANGLE"
            data.size = record.get("sizeMeters", [0.4, 0.02])[0]
            data.size_y = record.get("sizeMeters", [0.4, 0.02])[1]
        if record.get("distance", 0) > 0:
            data.use_custom_distance = True
            data.cutoff_distance = record["distance"]
        obj = bpy.data.objects.new(record["id"], data)
        scene.collection.objects.link(obj)
        obj["lightingRole"] = record.get("role", "")
        obj.location = bvec(record["position"])
        direction = bvec(v3(record["target"]) - v3(record["position"]))
        obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()


def add_print_image(print_json):
    if not print_json:
        return None, []
    output = Path("/tmp/codex-room-review-print.png")
    subprocess.run([os.environ.get("CODEX_PYTHON", "python3"), str(HERE / "lettering.py"), "--fields", str(print_json), "--output", str(output)], check=True)
    image = bpy.data.images.load(str(output), check_existing=False)
    image.name = "External review print atlas"
    image.pack()
    material = bpy.data.materials.new("Codex | review print overlay")
    material.use_nodes = True
    if hasattr(material, "surface_render_method"):
        material.surface_render_method = "DITHERED"
    if hasattr(material, "use_transparent_shadow"):
        material.use_transparent_shadow = True
    tree = material.node_tree
    shader = tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 0.94
    tex = tree.nodes.new("ShaderNodeTexImage")
    tex.image = image
    tex.interpolation = "Linear"
    tree.links.new(tex.outputs["Color"], shader.inputs["Base Color"])
    tree.links.new(tex.outputs["Alpha"], shader.inputs["Alpha"])
    material["reviewOnly"] = True
    previous = []
    for obj in bpy.context.scene.objects:
        if obj.type != "MESH":
            continue
        replaced = {}
        for index, slot in enumerate(obj.material_slots):
            if slot.material and slot.material.get("codexPrintSurface"):
                replaced[index] = slot.material
                obj.material_slots[index].material = material
        if replaced:
            previous.append((obj, replaced, obj.visible_shadow))
            if obj.name == "duplicateCorrection__geometry":
                obj.visible_shadow = False
    return image, previous


def make_camera(name, pose, width, height):
    data = bpy.data.cameras.new(name)
    obj = bpy.data.objects.new(name, data)
    bpy.context.scene.collection.objects.link(obj)
    obj.location = bvec(pose["position"])
    target = bvec(pose["target"])
    direction = target - obj.location
    forward = direction.normalized()
    camera_up = bvec(pose.get("up", [0, 1, 0])).normalized()
    right = forward.cross(camera_up).normalized()
    camera_up = right.cross(forward).normalized()
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = Matrix((right, camera_up, -forward)).transposed().to_quaternion()
    # Evidence cameras carry authored up vectors and zero roll.
    if pose.get("projection") == "orthographic":
        data.type = "ORTHO"
        data.sensor_fit = "HORIZONTAL"
        data.ortho_scale = pose["orthographicWidthMm"] / 1000
        data.lens = 50
    else:
        data.type = "PERSP"
        data.sensor_fit = "VERTICAL"
        data.angle_y = math.radians(pose.get("fieldOfViewDegrees", 40))
    data.clip_start = pose.get("nearClipMm", 10) / 1000
    principal = pose.get("principalPoint")
    if principal:
        px, py = principal
        span = width if data.type == "ORTHO" else height
        data.shift_x = (width * 0.5 - float(px)) / span
        data.shift_y = (float(py) - height * 0.5) / span
    return obj


def set_pose(room, overrides):
    for name, node in room.nodes.items():
        joint = room.rig["joints"].get(name)
        if not joint:
            continue
        if name == "indexBoard":
            value = joint["rest"] + overrides.get(name, 0)
        else:
            value = overrides.get(name, joint["rest"])
        node.rotation_mode = "QUATERNION"
        if joint.get("unit") == "mm":
            axis = bvec(joint["axis"]).normalized()
            node.location = bvec(joint["pivot"]) + axis * (value / 1000.0)
            node.rotation_quaternion = Quaternion()
        else:
            node.location = bvec(joint["pivot"])
            node.rotation_quaternion = axis_quat(joint["axis"], value)


def add_guard_reflection_lights(room):
    recipe = room.rig["lighting"]["movingAtlas"]
    note = room.nodes["guardNote"]
    bpy.context.view_layer.update()
    matrix = note.matrix_world
    centre = matrix @ Vector((0.0, 0.0, -0.0007))
    normal = (matrix.to_3x3() @ Vector((0.0, 0.0, -1.0))).normalized()
    world_up = Vector((0.0, 0.0, 1.0))
    energies = recipe["clothGuardReflectionEnergy"]
    contributors = (
        ("front", energies[0], centre + normal * 0.110),
        ("bench", energies[1], centre + normal * 0.140 - world_up * 0.040),
    )
    created = []
    for surface, energy, position in contributors:
        data = bpy.data.lights.new(f"CR_GuardReflection_{surface}", "AREA")
        data.shape = "RECTANGLE"
        data.energy = float(energy)
        data.color = (1.0, 0.88, 0.72)
        data.size = 0.090
        data.size_y = 0.024
        data.use_custom_distance = True
        data.cutoff_distance = 0.280
        obj = bpy.data.objects.new(data.name, data)
        bpy.context.scene.collection.objects.link(obj)
        obj.location = position
        obj.rotation_euler = (centre - position).to_track_quat("-Z", "Y").to_euler()
        created.append(obj)
    return created


def render_frames(room, render_dir, only_shots=()):
    output = Path(render_dir)
    output.mkdir(parents=True, exist_ok=True)
    rig = room.rig
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = 12
    scene.cycles.use_denoising = True
    scene.cycles.diffuse_bounces = 3
    scene.cycles.max_bounces = 5
    scene.cycles.seed = 17
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "Medium High Contrast"
    scene.view_settings.exposure = rig["lighting"]["exposure"]
    scene.view_settings.gamma = 1
    scene.render.film_transparent = False
    scene.render.image_settings.color_mode = "RGB"
    camera_nodes = room.rig["cameras"]
    turn_states = {
        "index": {},
        "binder": {"registerCover": -170, "leaf1974": 0, "leaf1972": 0, "leaf1976": 0},
        "frame": {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0,
                  "duplicateCard": 110},
    }
    binder_shut = {"registerCover": 0, "leaf1974": 0, "leaf1972": 0, "leaf1976": 0}
    shots = []
    shots.extend([
        ("arrival-desktop", "arrival", "desktop", {}),
        ("arrival-phone", "arrival", "phone", {}),
    ])
    for camera_name in ("index", "binder", "frame"):
        for device, width, height in (("desktop", 1040, 845), ("phone", 390, 506)):
            shots.append((f"{camera_name}-wide-{device}", f"turn-{camera_name}", device,
                          turn_states[camera_name]))
    shots.extend([
        ("arrival-index-evidence-desktop", "index-evidence", "desktop", {"indexBoard": 18}),
        ("arrival-index-evidence-phone", "index-evidence", "phone", {"indexBoard": 18}),
        ("index-memo-desktop", "index-memo", "desktop", {"indexBoard": 18}),
        ("index-memo-phone", "index-memo", "phone", {"indexBoard": 18}),
        ("cover-open-schedule-desktop", "schedule", "desktop", {"registerCover": -170}),
        ("cover-open-schedule-phone", "schedule", "phone", {"registerCover": -170}),
        ("leaf-1-front-desktop", "leaf-1-evidence", "desktop", {"registerCover": -170, "leaf1974": 0, "leaf1972": 0, "leaf1976": 0}),
        ("leaf-1-front-phone", "leaf-1-evidence", "phone", {"registerCover": -170, "leaf1974": 0, "leaf1972": 0, "leaf1976": 0}),
        ("leaf-2-front-desktop", "leaf-2-evidence", "desktop", {"registerCover": -170, "leaf1974": 165, "leaf1972": 0}),
        ("leaf-2-front-phone", "leaf-2-evidence", "phone", {"registerCover": -170, "leaf1974": 165, "leaf1972": 0}),
        ("leaf-3-front-desktop", "leaf-3-evidence", "desktop", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0}),
        ("leaf-3-front-phone", "leaf-3-evidence", "phone", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0}),
        ("comparison-down-desktop", "comparison", "desktop", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0, "duplicateCard": 0}),
        ("comparison-down-phone", "comparison", "phone", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0, "duplicateCard": 0}),
        ("correction-close-desktop", "correction", "desktop", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0, "duplicateCard": 0}),
        ("correction-close-phone", "correction", "phone", {"registerCover": -170, "leaf1974": 165, "leaf1972": 165, "leaf1976": 0, "duplicateCard": 0}),
        ("repair-guard-up-desktop", "repair", "desktop", {"registerCover": -170, "clothGuard": 110}),
        ("repair-guard-up-phone", "repair", "phone", {"registerCover": -170, "clothGuard": 110}),
        ("cover-inspection-desktop", "cover-inspection", "desktop", {"registerCover": 0}),
        ("cover-inspection-phone", "cover-inspection", "phone", {"registerCover": 0}),
    ])
    # Authored turn limits from each physical station, rendered independently on both devices.
    for camera_name in ("index", "binder", "frame"):
        for direction, angle in (("left", 90), ("right", -90)):
            for device, width, height in (("desktop", 1040, 845), ("phone", 390, 600)):
                shots.append((f"turn-{camera_name}-{direction}-{device}", f"turn-{camera_name}", device,
                              {**turn_states[camera_name], "_yaw": angle}))
    supplemental_shots = [
        (f"binder-shut-{device}", "turn-binder", device, binder_shut)
        for device in ("desktop", "phone")
    ] + [
        ("binder-handling-desktop", "binder", "desktop", turn_states["binder"]),
        ("binder-handling-phone", "binder", "phone", turn_states["binder"]),
        ("binder-detail-phone", "binder-detail", "phone", turn_states["binder"]),
        ("frame-handling-desktop", "frame", "desktop", turn_states["frame"]),
        ("frame-handling-phone", "frame", "phone", turn_states["frame"]),
        ("frame-detail-phone", "frame-detail", "phone", turn_states["frame"]),
    ]
    if only_shots:
        requested = set(only_shots)
        available = {shot[0] for shot in shots + supplemental_shots}
        unknown = requested - available
        if unknown:
            raise RuntimeError(f"Unknown Codex Room review shots: {sorted(unknown)}")
        shots = [shot for shot in shots + supplemental_shots if shot[0] in requested]
    # Phone frames use the approved y=0..600 scene band in the 390x844 viewport.
    for name, camera_name, device, poses in shots:
        set_pose(room, {key: value for key, value in poses.items() if key != "_yaw"})
        turn_limit_view = name.startswith("turn-") and ("-left-" in name or "-right-" in name)
        for light in scene.objects:
            if light.type == "LIGHT" and light.get("lightingRole") == "turn-limit-grazing":
                light.hide_render = not turn_limit_view
        reflection_lights = add_guard_reflection_lights(room) if poses.get("clothGuard", 0) > 0 else []
        if name == "correction-close-phone":
            with tempfile.TemporaryDirectory(prefix="codex-room-correction-") as temporary:
                context_path = Path(temporary) / "context.png"
                detail_path = Path(temporary) / "detail.png"
                output_path = output / f"{name}.png"
                context_pose = camera_nodes["correction-context"]["phone"]
                detail_pose = camera_nodes["correction"]["phone"]
                scene.render.resolution_x, scene.render.resolution_y = 390, 270
                scene.camera = make_camera(name + "-context", context_pose, 390, 270)
                scene.render.resolution_percentage = 100
                scene.render.filepath = str(context_path)
                bpy.ops.render.render(write_still=True)
                bpy.data.objects.remove(scene.camera, do_unlink=True)
                scene.render.resolution_x, scene.render.resolution_y = 358, 270
                scene.camera = make_camera(name + "-detail", detail_pose, 358, 270)
                scene.render.filepath = str(detail_path)
                bpy.ops.render.render(write_still=True)
                bpy.data.objects.remove(scene.camera, do_unlink=True)
                compositor = shutil.which("python3") or "/opt/homebrew/bin/python3"
                subprocess.run([compositor, str(HERE / "compose-review.py"), str(context_path),
                                str(detail_path), str(output_path)], check=True)
            continue

        pose = camera_nodes[camera_name][device]
        scene.render.resolution_x = 1040 if device == "desktop" else 390
        scene.render.resolution_y = 845 if device == "desktop" else 600
        scene.camera = make_camera(name, pose, scene.render.resolution_x, scene.render.resolution_y)
        scene.render.resolution_percentage = 100
        if "_yaw" in poses:
            yaw = Quaternion((0, 0, 1), math.radians(poses["_yaw"]))
            scene.camera.rotation_quaternion = yaw @ scene.camera.rotation_quaternion
        scene.render.filepath = str(output / f"{name}.png")
        bpy.ops.render.render(write_still=True)
        bpy.data.objects.remove(scene.camera, do_unlink=True)
        for light in reflection_lights:
            data = light.data
            bpy.data.objects.remove(light, do_unlink=True)
            bpy.data.lights.remove(data)
    scene.camera = None


def add_anchors_as_contract_nodes(room, rig):
    add_anchors(room, rig)
    missing = set(rig["modelNodes"]["required"]) - set(room.nodes)
    if missing:
        raise RuntimeError(f"Rig required nodes absent: {sorted(missing)}")
    for child, parent in rig["modelNodes"]["parentContracts"].items():
        if child not in room.nodes or room.nodes[child].parent != room.nodes[parent]:
            raise RuntimeError(f"Rig parent contract differs for {child}")


def export_glb(path):
    Path(path).parent.mkdir(parents=True, exist_ok=True)
    # Runtime charts use the _ATLAS corner attribute and are bound by the room material owner.
    # Disconnect review image nodes so the source model remains self-contained and texture-free.
    for material in bpy.data.materials:
        if not material.name.startswith("Codex Atlas ") or not material.use_nodes:
            continue
        tree = material.node_tree
        shader = tree.nodes.get("Principled BSDF")
        output = tree.nodes.get("Material Output")
        if not shader or not output:
            continue
        tree.links.clear()
        for node in list(tree.nodes):
            if node.type in {"TEX_IMAGE", "ATTRIBUTE"}:
                tree.nodes.remove(node)
        shader.inputs["Base Color"].default_value = (0.09, 0.08, 0.07, 1.0)
        shader.inputs["Roughness"].default_value = 0.74
        tree.links.new(shader.outputs["BSDF"], output.inputs["Surface"])
    for image in list(bpy.data.images):
        if image.users == 0:
            bpy.data.images.remove(image)
    for obj in bpy.context.scene.objects:
        if any(value <= 0 for value in obj.scale):
            raise RuntimeError(f"Non-positive scale: {obj.name}")
    bpy.ops.object.select_all(action="DESELECT")
    bpy.ops.export_scene.gltf(filepath=str(path), export_format="GLB", export_yup=True,
                              export_apply=True, export_extras=True, export_texcoords=True,
                              export_attributes=True, export_normals=True, export_materials="EXPORT", export_lights=False,
                              export_cameras=False, export_copyright="")


def cleanup_review_image(image, previous):
    if image:
        material = bpy.data.materials.get("Codex | review print overlay")
        for obj, replaced, visible_shadow in previous:
            if obj.name in bpy.context.scene.objects:
                for index, original in replaced.items():
                    if index < len(obj.material_slots):
                        obj.material_slots[index].material = original
                obj.visible_shadow = visible_shadow
        if material:
            bpy.data.materials.remove(material, do_unlink=True)
        if image.name in bpy.data.images:
            bpy.data.images.remove(image, do_unlink=True)


def main():
    if bpy.app.version[:3] != (5, 2, 2):
        raise RuntimeError(f"Codex Room source requires Blender 5.2.2, found {bpy.app.version_string}")
    parser = argparse.ArgumentParser()
    parser.add_argument("output", type=Path)
    parser.add_argument("--render-dir", type=Path)
    parser.add_argument("--print-json", type=Path)
    parser.add_argument("--review-only", action="store_true")
    parser.add_argument("--review-shot", action="append", default=[])
    parser.add_argument("--reuse-atlases", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    rig = json.loads(RIG_PATH.read_text(encoding="utf-8"))
    if rig["model"] != "codex-room" or rig["modelNodes"]["root"] != "CR_Room":
        raise RuntimeError("Codex Room rig identity mismatch")
    bpy.ops.wm.read_factory_settings(use_empty=True)
    ASSET_DIR.mkdir(parents=True, exist_ok=True)
    scene = bpy.context.scene
    scene.unit_settings.system = "METRIC"
    scene.unit_settings.scale_length = 1.0
    scene.render.engine = "CYCLES"
    scene.render.resolution_x, scene.render.resolution_y = 1040, 845
    scene.render.resolution_percentage = 100
    materials = make_materials()
    room = Room(rig, materials)
    build_room(room, materials)
    room.finish()
    validate_register_sweeps(room, strict=True)
    validate_duplicate_sweep(room, strict=True)
    if args.review_only:
        add_anchors_as_contract_nodes(room, rig)
        add_lights(rig)
        print_image, print_materials = add_print_image(args.print_json)
        if print_image and args.render_dir:
            render_dir = Path(args.render_dir)
            render_dir.mkdir(parents=True, exist_ok=True)
            shutil.copy2("/tmp/codex-room-review-print.png", render_dir / "print-atlas.png")
        if args.render_dir:
            render_frames(room, args.render_dir, args.review_shot)
        cleanup_review_image(print_image, print_materials)
        print("CODEX_ROOM_REVIEW_ONLY procedural-material preview; no model or atlas exported", flush=True)
        return
    _atlas_materials, atlas_files = bake_material_atlases(scene, reuse=args.reuse_atlases)
    add_anchors_as_contract_nodes(room, rig)
    add_lights(rig)
    print_image, print_materials = add_print_image(args.print_json)
    if print_image and args.render_dir:
        render_dir = Path(args.render_dir)
        render_dir.mkdir(parents=True, exist_ok=True)
        shutil.copy2("/tmp/codex-room-review-print.png", render_dir / "print-atlas.png")
    if args.render_dir:
        render_frames(room, args.render_dir)
    cleanup_review_image(print_image, print_materials)
    for obj in list(scene.objects):
        if obj.type in {"LIGHT", "CAMERA"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    draw_calls = sum(max(1, len(obj.data.materials)) for obj in scene.objects if obj.type == "MESH" and obj.data.polygons)
    triangles = sum(sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons) for obj in scene.objects if obj.type == "MESH")
    print("CODEX_ROOM_DRAWS " + json.dumps({obj.name: len(obj.data.materials) for obj in scene.objects if obj.type == "MESH" and obj.data.polygons}, sort_keys=True), flush=True)
    print("CODEX_ROOM_TRIS " + json.dumps({obj.name: sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons) for obj in scene.objects if obj.type == "MESH"}, sort_keys=True), flush=True)
    if draw_calls > rig["budgets"]["maxDrawCalls"]:
        raise RuntimeError(f"Codex Room draw-call budget exceeded: {draw_calls}")
    if triangles > rig["budgets"]["maxTriangles"]:
        raise RuntimeError(f"Codex Room triangle budget exceeded: {triangles}")
    anchors = sum(bool(obj.get("anchor")) for obj in scene.objects)
    print(f"CODEX_ROOM_MODEL nodes={len(scene.objects)} anchors={anchors} drawCalls={draw_calls} triangles={triangles}", flush=True)
    export_glb(args.output)
    print("CODEX_ROOM_ATLAS_FILES " + json.dumps({file.name: file.stat().st_size for file in atlas_files}, sort_keys=True), flush=True)


if __name__ == "__main__":
    main()
