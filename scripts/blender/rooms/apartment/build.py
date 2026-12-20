"""Deterministically fabricate the Apartment source model and visual review stills.

Usage: blender -b --factory-startup --python-exit-code 1 --python build.py -- <source.glb>

Fabrication points are runtime vectors [x, h, -d]. Every mesh is authored in its own bind frame,
all exported object scales are positive unit scale, and the glTF exporter performs one Blender
Z-up to glTF Y-up conversion. Atlas maps remain external and are carried by the _ATLAS attribute.
"""
import json
import math
import os
import shutil
import subprocess
import sys

import bmesh
import bpy
import gc
import numpy as np
from mathutils import Matrix, Quaternion, Vector

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(os.path.join(HERE, "../../../.."))
RIG_PATH = os.path.join(ROOT, "apps/web/src/chambers/apartment/rig.json")
ASSET_DIR = os.path.join(ROOT, "apps/web/src/chambers/apartment/assets")
sys.path.insert(0, os.path.join(ROOT, "scripts/blender/props"))
from propkit import bake as prop_bake, mats


def rv(value):
    return Vector((float(value[0]), float(value[1]), float(value[2])))


def bvec(runtime_value):
    """Runtime [x,y,z] to Blender [x,y,z], with runtime up on Blender Z."""
    return Vector((runtime_value[0], -runtime_value[2], runtime_value[1]))


def rvec(blender_value):
    """Blender [x,y,z] to runtime [x,y,z]."""
    return Vector((blender_value[0], blender_value[2], -blender_value[1]))


RUNTIME_TO_BLENDER = Matrix.Rotation(math.pi / 2, 4, "X")
BLENDER_TO_RUNTIME = RUNTIME_TO_BLENDER.inverted()


def quat_from_xyzw(values):
    return Quaternion((values[3], values[0], values[1], values[2]))


def runtime_quat_to_blender(quaternion):
    matrix = RUNTIME_TO_BLENDER @ quaternion.to_matrix().to_4x4() @ BLENDER_TO_RUNTIME
    return matrix.to_quaternion()


def axis_quat(axis, degrees):
    direction = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}[axis]
    return Quaternion(direction, math.radians(degrees))


def rgb(hex_value):
    raw = hex_value.strip("#")
    values = [int(raw[index:index + 2], 16) / 255 for index in (0, 2, 4)]
    return tuple(value / 12.92 if value <= 0.04045 else ((value + 0.055) / 1.055) ** 2.4 for value in values)


def flat_material(name, colour, roughness=0.75, metallic=0.0, emission=None, emission_strength=0.0):
    material = bpy.data.materials.new(name)
    material.diffuse_color = (*rgb(colour), 1.0)
    material.use_nodes = True
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (*rgb(colour), 1.0)
    shader.inputs["Roughness"].default_value = roughness
    shader.inputs["Metallic"].default_value = metallic
    if emission:
        socket = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
        if socket:
            socket.default_value = (*rgb(emission), 1.0)
        shader.inputs["Emission Strength"].default_value = emission_strength
    return material


class MeshBuilder:
    """Collect world-space parts and bake them into each node's parent-local bind frame."""

    def __init__(self, name, parent, group="fittings", origin=(0, 0, 0), orientation=None,
                 parent_origin=(0, 0, 0), parent_orientation=None):
        self.name = name
        self.parent = parent
        self.group = group
        self.origin = rv(origin)
        self.orientation = orientation.copy() if orientation else Quaternion()
        self.parent_origin = rv(parent_origin)
        self.parent_orientation = parent_orientation.copy() if parent_orientation else Quaternion()
        self.vertices = []
        self.faces = []
        self.materials = []
        self.smooth_faces = set()
        self.fabrication_transform = None

    def _material_index(self, material):
        if material not in self.materials:
            self.materials.append(material)
        return self.materials.index(material)

    def _local(self, point):
        point = rv(point)
        if self.name in {"AP_Cup", "AP_Handle", "AP_CupCradle", "AP_Saucer", "AP_SaucerTilt",
                           "AP_SaucerCarrier", "AP_PrintSaucerMark"}:
            point.x -= 0.120
            point.y += 0.002
            point.z += 0.313
        elif self.name == "AP_PhoneSleeve":
            # The sleeve's leaf and its print are authored directly in the hinge's local frame.
            return point
        elif self.name in {"AP_PhoneRest", "AP_PhoneSleeveFrame", "AP_Phone",
                           "AP_PhoneScreen", "AP_PhoneButton", "AP_PhonePip", "AP_PrintPhone"}:
            point.x -= 0.076
            point.z += 0.154
        elif self.name in {"AP_Fridge", "AP_ListLeaf", "AP_ListCarbon", "AP_Magnet",
                           "AP_PrintShoppingList", "AP_PrintCarbon", "AP_FridgeIndicator"}:
            old_x, old_z = point.x, point.z
            point.x = -1.009 - (old_z + 2.220)
            point.z = -0.280 + (old_x + 1.700)
            if self.name == "AP_FridgeIndicator":
                point.x += 0.541
                point.z -= 0.676
        elif self.name in {"AP_Rail", "AP_RailDiffuser"}:
            point.x += 0.330 if self.name == "AP_Rail" else 0.545
            point.z += 2.085 if self.name == "AP_Rail" else 2.070
        elif self.name == "AP_Sofa":
            old_x, old_z = point.x, point.z
            point.x = 1.500 - (old_z + 2.400)
            point.z = -0.255 + (old_x - 1.180)
            point.y -= 0.060
        elif self.name in {"AP_Cushion", "AP_SeamFlap", "AP_Patch"}:
            old_x, old_z = point.x, point.z
            point.x = 1.450 - (old_z + 2.530)
            point.z = 0.115 + (old_x - 1.180)
            point.y -= 0.040
        elif self.name in {"AP_DoorJamb", "AP_DoorLeaf", "AP_DoorLatch"}:
            old_x, old_z = point.x, point.z
            point.x = 1.880 - (old_z + 3.950)
            point.z = 0.550 + (old_x + 1.515)
        elif self.name in {"AP_ServicePapers", "AP_RepairOrder", "AP_ServiceCard"}:
            # The opened lid exposes the negative H face. Set the paper's edge
            # 0.5 mm past the plate face and carry the clip along with it.
            point.y -= 0.0011
        parent_local = self.parent_orientation.inverted() @ (point - self.parent_origin)
        return self.orientation.inverted() @ (parent_local - self.origin)

    def _append(self, vertices, faces, material, smooth=False):
        face_materials = material if isinstance(material, (list, tuple)) else [material] * len(faces)
        if len(face_materials) != len(faces):
            raise ValueError(f"{self.name}: one material is required per face")
        start = len(self.vertices)
        for point in vertices:
            point = rv(point)
            if self.fabrication_transform:
                pivot, rotation = self.fabrication_transform
                point = pivot + rotation @ (point - pivot)
            local = self._local(point)
            self.vertices.append(tuple(bvec(local)))
        for face, face_material in zip(faces, face_materials):
            indices = tuple(start + index for index in face)
            self.faces.append((indices, self._material_index(face_material), smooth))

    def box(self, centre, size, material, bevel=0.0, smooth=False):
        if min(size) <= 0:
            raise ValueError(f"{self.name}: dimensions must be positive, got {size}")
        part = bmesh.new()
        bmesh.ops.create_cube(part, size=1.0)
        bmesh.ops.scale(part, vec=Vector((size[0], size[2], size[1])), verts=part.verts)
        if bevel > 0:
            width = min(bevel, min(size) * 0.40)
            bmesh.ops.bevel(part, geom=list(part.edges), offset=width, offset_type="OFFSET", segments=1,
                            profile=0.5, affect="EDGES", clamp_overlap=True)
        bmesh.ops.translate(part, vec=bvec(rv(centre)), verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        self._append(vertices, faces, material, smooth=smooth)
        part.free()

    def mesh(self, vertices, faces, material, smooth=False):
        self._append(vertices, faces, material, smooth=smooth)

    def cylinder(self, centre, radius, depth, material, axis="Y", segments=24, top_radius=None, bevel=0.0):
        part = bmesh.new()
        bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments,
                              radius1=radius, radius2=radius if top_radius is None else top_radius, depth=depth)
        turn = {"X": Matrix.Rotation(math.pi / 2, 4, "Y"),
                "Y": Matrix.Identity(4),
                "Z": Matrix.Rotation(math.pi / 2, 4, "X")}[axis]
        if bevel > 0:
            bmesh.ops.bevel(part, geom=list(part.edges), offset=min(bevel, depth * 0.24, radius * 0.4),
                            offset_type="OFFSET", segments=1, affect="EDGES", clamp_overlap=True)
        bmesh.ops.transform(part, matrix=turn @ Matrix.Translation(Vector((0, 0, 0))), verts=part.verts)
        bmesh.ops.translate(part, vec=bvec(rv(centre)), verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        self._append(vertices, faces, material, smooth=True)
        part.free()

    def rod(self, start, end, radius, material, segments=10, top_radius=None):
        first, second = bvec(rv(start)), bvec(rv(end))
        delta = second - first
        if delta.length < 1e-7:
            raise ValueError(f"{self.name}: rod endpoints must differ")
        part = bmesh.new()
        bmesh.ops.create_cone(part, cap_ends=True, cap_tris=False, segments=segments,
                              radius1=radius, radius2=radius if top_radius is None else top_radius, depth=delta.length)
        turn = delta.to_track_quat("Z", "Y").to_matrix().to_4x4()
        bmesh.ops.transform(part, matrix=Matrix.Translation((first + second) / 2) @ turn, verts=part.verts)
        part.verts.ensure_lookup_table()
        part.verts.index_update()
        vertices = [rvec(vert.co) for vert in part.verts]
        faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        self._append(vertices, faces, material, smooth=True)
        part.free()

    def torus(self, centre, major, minor, material, axis="Y", major_segments=32, minor_segments=8):
        centre = rv(centre)
        if axis == "Y":
            u, v = Vector((1, 0, 0)), Vector((0, 0, 1))
        elif axis == "Z":
            u, v = Vector((1, 0, 0)), Vector((0, 1, 0))
        else:
            u, v = Vector((0, 1, 0)), Vector((0, 0, 1))
        axis_vector = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}[axis]
        vertices = []
        for i in range(major_segments):
            theta = math.tau * i / major_segments
            radial = u * math.cos(theta) + v * math.sin(theta)
            for j in range(minor_segments):
                phi = math.tau * j / minor_segments
                vertices.append(centre + radial * (major + minor * math.cos(phi)) + axis_vector * (minor * math.sin(phi)))
        faces = []
        for i in range(major_segments):
            for j in range(minor_segments):
                a = i * minor_segments + j
                b = ((i + 1) % major_segments) * minor_segments + j
                c = ((i + 1) % major_segments) * minor_segments + (j + 1) % minor_segments
                d = i * minor_segments + (j + 1) % minor_segments
                faces.append((a, d, c, b))
        self._append(vertices, faces, material, smooth=True)

    def lathe_y(self, centre, profile, material, segments=48):
        per_row = isinstance(material, (list, tuple))
        if per_row and len(material) != len(profile) - 1:
            raise ValueError(f"{self.name}: lathe needs one gradient material per profile row")
        centre = rv(centre)
        rings = []
        for radius, height in profile:
            if radius <= 1e-8:
                rings.append([centre + Vector((0, height, 0))])
            else:
                rings.append([centre + Vector((radius * math.cos(math.tau * step / segments), height,
                                               radius * math.sin(math.tau * step / segments)))
                              for step in range(segments)])
        vertices = [point for ring in rings for point in ring]
        offsets = []
        current = 0
        for ring in rings:
            offsets.append(current)
            current += len(ring)
        faces = []
        face_materials = []
        for row in range(len(rings) - 1):
            low, high = rings[row], rings[row + 1]
            for step in range(segments):
                after = (step + 1) % segments
                face_material = material[row] if per_row else material
                if len(low) == 1:
                    faces.append((offsets[row], offsets[row + 1] + step, offsets[row + 1] + after))
                elif len(high) == 1:
                    faces.append((offsets[row] + step, offsets[row] + after, offsets[row + 1]))
                else:
                    faces.append((offsets[row] + step, offsets[row] + after,
                                  offsets[row + 1] + after, offsets[row + 1] + step))
                face_materials.append(face_material)
        part = bmesh.new()
        try:
            built_vertices = [part.verts.new(point) for point in vertices]
            for face in faces:
                part.faces.new(tuple(built_vertices[index] for index in face))
            bmesh.ops.recalc_face_normals(part, faces=list(part.faces))
            part.verts.ensure_lookup_table()
            part.faces.ensure_lookup_table()
            vertices = [vert.co.copy() for vert in part.verts]
            faces = [tuple(vert.index for vert in face.verts) for face in part.faces]
        finally:
            part.free()
        self._append(vertices, faces, face_materials if per_row else material, smooth=True)

    def build(self, objects, rig):
        if not self.faces:
            raise RuntimeError(f"Required Apartment node has no geometry: {self.name}")
        mesh = bpy.data.meshes.new(self.name + "_Mesh")
        mesh.from_pydata(self.vertices, [], [face for face, _slot, _smooth in self.faces])
        mesh.materials.clear()
        for material in self.materials:
            mesh.materials.append(material)
        for polygon, (_face, slot, smooth) in zip(mesh.polygons, self.faces):
            polygon.material_index = slot
            polygon.use_smooth = smooth
        mesh.update()
        obj = objects[self.name]
        if obj.type != "MESH":
            prior = obj
            # Keep the replacement under a temporary name until the prior
            # placeholder has been removed; Blender otherwise suffixes it.
            obj = bpy.data.objects.new(self.name + "_Fabricated", mesh)
            bpy.context.scene.collection.objects.link(obj)
            obj.parent = prior.parent
            obj.matrix_parent_inverse = prior.matrix_parent_inverse.copy()
            obj.location = prior.location.copy()
            obj.rotation_mode = prior.rotation_mode
            if prior.rotation_mode == "QUATERNION":
                obj.rotation_quaternion = prior.rotation_quaternion.copy()
            else:
                obj.rotation_euler = prior.rotation_euler.copy()
            obj.scale = prior.scale.copy()
            for child in list(prior.children):
                basis, inverse = child.matrix_basis.copy(), child.matrix_parent_inverse.copy()
                child.parent = obj
                child.matrix_basis = basis
                child.matrix_parent_inverse = inverse
            bpy.data.objects.remove(prior, do_unlink=True)
            obj.name = self.name
            objects[self.name] = obj
        else:
            obj.data = mesh
        obj.parent = objects[self.parent]
        node_info = node_transforms(rig)[self.name]
        obj.location = bvec(node_info["localTranslation"])
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = runtime_quat_to_blender(node_info["localRotation"])
        obj.scale = (1, 1, 1)
        obj["atlasGroup"] = self.group or "plain"
        obj["bakeRole"] = "dynamic" if is_dynamic(self.name, rig) else "static"
        if is_dynamic(self.name, rig):
            obj["bake"] = "dynamic"
        target = action_target(self.name)
        if target:
            obj["actionTarget"] = target
        return obj


def node_transforms(rig):
    contracts = rig["modelNodes"]["parentContracts"]
    joints = rig["pivots"]
    fixed = rig["modelNodes"].get("nodeTransforms", {})
    cache = {"AP_Root": {"translation": Vector((0, 0, 0)), "rotation": Quaternion()}}

    def get(name):
        if name in cache:
            return cache[name]
        parent = contracts.get(name, "AP_Root")
        parent_data = get(parent)
        if name in joints:
            joint = joints[name]
            local_translation = rv(joint["pivot"])
            axis = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}[joint["axis"]]
            frame_rotation = quat_from_xyzw(joint.get("frameRotation", (0, 0, 0, 1)))
            motion_rotation = Quaternion(axis, math.radians(joint["rest"])) if joint["kind"] == "rotate" else Quaternion()
            local_rotation = frame_rotation @ motion_rotation
        else:
            item = fixed.get(name, {})
            local_translation = rv(item.get("translation", (0, 0, 0)))
            local_rotation = quat_from_xyzw(item.get("rotation", (0, 0, 0, 1)))
        result = {
            "translation": parent_data["translation"] + parent_data["rotation"] @ local_translation,
            "rotation": parent_data["rotation"] @ local_rotation,
            "localTranslation": local_translation,
            "localRotation": local_rotation,
        }
        cache[name] = result
        return result

    for name in rig["modelNodes"]["required"] + rig["modelNodes"]["auxiliary"]:
        get(name)
    return cache


def is_dynamic(name, rig):
    contracts = rig["modelNodes"]["parentContracts"]
    dynamic = set(rig["pivots"])
    current = name
    while current:
        if current in dynamic:
            return True
        current = contracts.get(current)
    return False


def action_target(name):
    mapping = {
        "AP_Flap": "transmitter", "AP_Housing": "transmitter", "AP_Button": "transmitter",
        "AP_Finger": "transmitter", "AP_Rod": "transmitter", "AP_Pawl": "transmitter",
        "AP_Wheel": "transmitter", "AP_RecordShutter": "transmitter", "AP_Key": "bent-key",
        "AP_RepairCover": "repair-cover", "AP_ServicePapers": "service-papers",
        "AP_PhoneRest": "phone", "AP_Phone": "phone", "AP_BillLeaf": "bill",
        "AP_Cup": "cup-saucer", "AP_CupParallelLink": "cup-saucer",
        "AP_Saucer": "cup-saucer", "AP_SaucerCarrier": "cup-saucer",
        "AP_TablePlate": "table-plate", "AP_ServiceTag": "service-tag", "AP_Magnet": "shopping-list",
        "AP_ListLeaf": "shopping-list", "AP_Cushion": "cushion", "AP_DoorLeaf": "door",
    }
    return mapping.get(name)


def make_materials():
    phone_screen = flat_material("Apartment inactive phone screen", "#101312", roughness=0.78,
                                 emission="#101312", emission_strength=1.0)
    phone_screen_shader = phone_screen.node_tree.nodes.get("Principled BSDF")
    if phone_screen_shader:
        specular = phone_screen_shader.inputs.get("Specular IOR Level")
        if specular:
            specular.default_value = 0.06
    materials = {
        "oak": mats.wood("Apartment oak top", light="#6F665C", dark="#3B3732", axis="X", ring_freq=92,
                         roughness=0.72, age=0.30, seed=141, polish=0.06, pore=0.42, relief=0.018,
                         edge_radius=0.002, edge_lift=0.09, rough_range=(0.68, 0.76), dust=0.12,
                         spots=[{"at": (0.03, 0.76, -0.48), "radius": (0.14, 0.025, 0.14), "strength": 0.55}]),
        "oak_dark": mats.wood("Apartment dark oak frame", light="#514A42", dark="#2C2925", axis="Y", ring_freq=88,
                              roughness=0.72, age=0.48, seed=142, polish=0.06, pore=0.4, relief=0.018,
                              edge_radius=0.002, edge_lift=0.14, rough_range=(0.62, 0.84), dust=0.18),
        "floor": mats.wood("Apartment blackened floorboards", light="#342E28", dark="#1B1917", axis="Z", ring_freq=110,
                           roughness=0.82, age=0.48, seed=143, polish=0.01, pore=0.3, relief=0.008,
                           edge_radius=0.001, edge_lift=0.04, rough_range=(0.72, 0.88), life=0.35, prints=0.1),
        "plaster": mats.painted("Apartment worn plaster", color="#77776B", age=0.5, seed=148, roughness=0.92,
                                substrate="#625F57", metal_substrate=False, chip_amount=0.05, variation=0.05,
                                rough_range=(0.86, 0.97), dust=0.1, life=0.26, prints=0.0, edge_radius=0.001),
        "enamel": mats.enamel("Apartment transmitter enamel", color="#292B28", chip_metal="#6D706D", age=0.20, seed=149,
                              roughness=0.53, chip_amount=0.20, variation=0.05, scuffs=0.24, smudge=0.25,
                              rough_range=(0.46, 0.60), rust=0.0, dust=0.05, edge_radius=0.0007),
        "shade_outer": flat_material("Apartment pendant outer enamel", "#292A26", roughness=0.50,
                                      metallic=0.04, emission="#292A26", emission_strength=0.15),
        "iron": mats.lacquer("Apartment blackened steel", color="#242624", age=0.42, seed=150, roughness=0.56,
                             under="#66645D", rub=0.2, edge_radius=0.0006, life=0.45, dust=0.05, prints=0.16),
        "brass": mats.brass("Apartment aged brass", bright="#B9A06A", mid="#897044", dull="#665332", deep="#342B1D",
                            age=0.40, seed=151, rough_lo=0.36, rough_hi=0.54,
                            spots=[{"at": (-0.12, 0.80, -0.015), "radius": (0.018, 0.018, 0.018), "strength": 0.7}]),
        "tin": mats.silver_plate("Apartment dull tinned steel", bright="#B9B5AA", mid="#918D82", dull="#66645E",
                                 deep="#393935", age=0.42, seed=152, rough_lo=0.48, rough_hi=0.60,
                                 rough_range=(0.48, 0.60), waviness=0.12),
        "recess": flat_material("Apartment brushed continuous recess back", "#7E7A70", roughness=0.38, metallic=0.02),
        "flap_inner": mats.enamel("Apartment dark enamel lid interior", color="#292B28", chip_metal="#6D706D",
                                   age=0.28, seed=165, roughness=0.56, chip_amount=0.12, variation=0.045,
                                   scuffs=0.28, smudge=0.18, rough_range=(0.50, 0.64), rust=0.0,
                                   dust=0.05, edge_radius=0.0007),
        "instruction_plate": flat_material("Apartment cream instruction plate", "#CFC3B0", roughness=0.68),
        "steel": mats.worn_metal("Apartment rubbed steel", bright="#C9CCCB", mid="#9EA2A1", dull="#6C706F", deep="#2E3030",
                                 age=0.44, seed=153, rough_lo=0.32, rough_hi=0.55, rough_range=(0.32, 0.55),
                                 edge_radius=0.0005, scratches=0.3, life=0.55, dust=0.03),
        "paper": mats.paper("Apartment handled paper", tone="#CFC3B0", age=0.24, seed=154, roughness=0.91,
                            edge_radius=0.0003, life=0.28, dust=0.03),
        "fabric": mats.fabric("Apartment worn upholstery", color="#45453E", age=0.38, seed=155, roughness=0.96,
                              weave=True, weave_scale=950, fray=(0.62, 0.60, 0.53), rub_edges=0.45,
                              mottle=0.24, relief=0.16, life=0.42, dust=0.03, edge_radius=0.002),
        "patch": mats.fabric("Apartment replacement patch cloth", color="#575349", age=0.24, seed=156, roughness=0.96,
                             weave=True, weave_scale=1030, fray=(0.70, 0.66, 0.55), rub_edges=0.38,
                             mottle=0.18, relief=0.15, life=0.3, dust=0.02),
        "cabinet": mats.painted("Apartment cabinet rail paint", color="#514E46", age=0.42, seed=157,
                                roughness=0.68, substrate="#373632", metal_substrate=False, chip_amount=0.10,
                                variation=0.06, scuffs=0.35, smudge=0.32, rough_range=(0.58, 0.78),
                                life=0.4, prints=0.28, edge_radius=0.0015),
        "door": mats.painted("Apartment brown grey door paint", color="#514C45", age=0.40, seed=158,
                             roughness=0.70, substrate="#373632", metal_substrate=False, chip_amount=0.12,
                             variation=0.045, scuffs=0.25, smudge=0.34, rough_range=(0.62, 0.80),
                             life=0.35, prints=0.15, edge_radius=0.002),
        "fridge": mats.painted("Apartment refrigerator enamel", color="#B8B3A7", age=0.30, seed=163,
                               roughness=0.46, substrate="#4D4A43", metal_substrate=False,
                               chip_amount=0.025, variation=0.035, rough_range=(0.38, 0.55),
                               scuffs=0.10, smudge=0.10, life=0.22, prints=0.12, edge_radius=0.001),
        "blue_glaze": mats.painted("Apartment blue ceramic glaze", color="#596F86", age=0.10, seed=159,
                                    roughness=0.23, substrate="#596F86", metal_substrate=False,
                                    chip_amount=0.018, variation=0.035, rough_range=(0.18, 0.30),
                                    dust=0.0, life=0.22, prints=0.0, edge_radius=0.0006),
        "ivory_glaze": mats.painted("Apartment replacement handle glaze", color="#C7BFAF", age=0.09, seed=160,
                                     roughness=0.22, substrate="#C7BFAF", metal_substrate=False,
                                     chip_amount=0.012, variation=0.025, rough_range=(0.19, 0.30),
                                     dust=0.0, life=0.16, prints=0.0, edge_radius=0.0005),
        "dark_case": mats.lacquer("Apartment phone case", color="#252623", age=0.2, seed=161, roughness=0.48,
                                  under="#4A4942", rub=0.18, edge_radius=0.0005, life=0.22, dust=0.0, prints=0.08),
        "sleeve_outer": flat_material("Apartment dark sleeve exterior", "#252623", roughness=0.65),
        "carbon": flat_material("Apartment charcoal carbon copy", "#716A60", roughness=0.92),
        "glass": flat_material("Apartment cool dark glazing", "#44515A", roughness=0.9,
                                emission="#283842", emission_strength=0.12),
        "screen": phone_screen,
        "indicator": flat_material("Apartment refrigerator indicator", "#C7BFAF", roughness=0.3,
                                   emission="#C7BFAF", emission_strength=0.28),
        "pip": flat_material("Apartment phone standby pip", "#C7BFAF", roughness=0.3,
                             emission="#C7BFAF", emission_strength=0.12),
        "bulb": flat_material("Apartment opal bulb", "#D9C9AB", roughness=0.35,
                              emission="#FFE2BD", emission_strength=0.50),
        "lining": flat_material("Apartment warm ivory shade lining", "#CFC6B2", roughness=0.52),
        "shade_lining_outer": flat_material("Apartment pendant lining outer wash", "#817965", roughness=0.68,
                                             emission="#756A53", emission_strength=0.22),
        "shade_lining_inner": flat_material("Apartment pendant lining inner wash", "#9B9079", roughness=0.61,
                                             emission="#95886A", emission_strength=0.34),
        "flex": flat_material("Apartment pendant braided flex", "#514E46", roughness=0.82,
                              emission="#514E46", emission_strength=0.05),
        "dark": flat_material("Apartment shadow black", "#0B0908", roughness=0.95),
        "stitch": flat_material("Apartment visible repair thread", "#9A8D79", roughness=0.92),
        "edge_glint": flat_material("Apartment quiet edge reflection", "#171512", roughness=0.55,
                                     emission="#28241D", emission_strength=0.35),
    }
    base_start, base_end = (0x81, 0x79, 0x65), (0x9B, 0x90, 0x79)
    emission_start, emission_end = (0x75, 0x6A, 0x53), (0x95, 0x88, 0x6A)
    for index in range(24):
        t = index / 23
        base = "#" + "".join(f"{round(a + (b - a) * t):02X}" for a, b in zip(base_start, base_end))
        emission = "#" + "".join(f"{round(a + (b - a) * t):02X}" for a, b in zip(emission_start, emission_end))
        materials[f"shade_lining_gradient_{index:02d}"] = flat_material(
            f"Apartment pendant lining gradient band {index:02d}", base, roughness=0.525,
            emission=emission, emission_strength=0.48 + 0.20 * t)
    recess_shader = materials["recess"].node_tree.nodes.get("Principled BSDF")
    if recess_shader:
        anisotropy = recess_shader.inputs.get("Anisotropic IOR Level") or recess_shader.inputs.get("Anisotropic")
        if anisotropy:
            anisotropy.default_value = 0.55
        specular = recess_shader.inputs.get("Specular IOR Level")
        if specular:
            specular.default_value = 0.03
        nodes = materials["recess"].node_tree.nodes
        links = materials["recess"].node_tree.links
        coordinates = nodes.new("ShaderNodeTexCoord")
        mapping = nodes.new("ShaderNodeMapping")
        mapping.inputs["Scale"].default_value = (0.45, 34.0, 34.0)
        noise = nodes.new("ShaderNodeTexNoise")
        noise.inputs["Scale"].default_value = 1.0
        noise.inputs["Detail"].default_value = 2.0
        ramp = nodes.new("ShaderNodeValToRGB")
        ramp.color_ramp.elements[0].color = (*rgb("#79756B"), 1)
        ramp.color_ramp.elements[1].color = (*rgb("#837F75"), 1)
        roughness = nodes.new("ShaderNodeMapRange")
        roughness.inputs["From Min"].default_value = 0.0
        roughness.inputs["From Max"].default_value = 1.0
        roughness.inputs["To Min"].default_value = 0.36
        roughness.inputs["To Max"].default_value = 0.40
        bump = nodes.new("ShaderNodeBump")
        bump.inputs["Strength"].default_value = 0.09
        bump.inputs["Distance"].default_value = 0.00008
        links.new(coordinates.outputs["Generated"], mapping.inputs["Vector"])
        links.new(mapping.outputs["Vector"], noise.inputs["Vector"])
        links.new(noise.outputs["Fac"], ramp.inputs["Fac"])
        links.new(ramp.outputs["Color"], recess_shader.inputs["Base Color"])
        links.new(noise.outputs["Fac"], roughness.inputs["Value"])
        links.new(roughness.outputs["Result"], recess_shader.inputs["Roughness"])
        links.new(noise.outputs["Fac"], bump.inputs["Height"])
        links.new(bump.outputs["Normal"], recess_shader.inputs["Normal"])
    return materials


def make_world_transforms(objects, rig):
    """Create empty parent nodes with the bind-pose translations recorded in rig.json."""
    transforms = node_transforms(rig)
    names = rig["modelNodes"]["required"] + rig["modelNodes"]["auxiliary"]
    for name in names:
        if name == "AP_Root":
            continue
        if name not in objects:
            obj = bpy.data.objects.new(name, None)
            bpy.context.scene.collection.objects.link(obj)
            obj.empty_display_type = "PLAIN_AXES"
            obj.empty_display_size = 0.01
            objects[name] = obj
    root = bpy.data.objects.new("AP_Root", None)
    bpy.context.scene.collection.objects.link(root)
    root.empty_display_type = "PLAIN_AXES"
    root.empty_display_size = 0.025
    root["roomSpace"] = "apartment"
    root["coordinateUnits"] = "metres"
    root["runtimeConversion"] = "[x, h, -d]"
    objects["AP_Root"] = root
    for name in names:
        if name == "AP_Root":
            continue
        obj = objects[name]
        parent = rig["modelNodes"]["parentContracts"].get(name, "AP_Root")
        obj.parent = objects[parent]
        obj.location = bvec(transforms[name]["localTranslation"])
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = runtime_quat_to_blender(transforms[name]["localRotation"])
        obj.scale = (1, 1, 1)
        obj["bakeRole"] = "dynamic" if is_dynamic(name, rig) else "static"
        if is_dynamic(name, rig):
            obj["bake"] = "dynamic"
        target = action_target(name)
        if target:
            obj["actionTarget"] = target


def make_builders(rig):
    objects = {}
    make_world_transforms(objects, rig)
    transforms = node_transforms(rig)
    groups = {
        "AP_Floor": "room", "AP_Table": "room", "AP_Apron": "room", "AP_Fridge": "room",
        "AP_Rail": "room", "AP_Sofa": "room", "AP_Window": "room", "AP_Sill": "room", "AP_DoorJamb": "room",
    }
    builders = {}
    for name in rig["modelNodes"]["required"]:
        if name == "AP_Root":
            continue
        data = transforms[name]
        parent = rig["modelNodes"]["parentContracts"].get(name, "AP_Root")
        parent_data = transforms[parent]
        builders[name] = MeshBuilder(name, rig["modelNodes"]["parentContracts"].get(name, "AP_Root"),
                                     group=groups.get(name, "fittings"),
                                     origin=data["localTranslation"], orientation=data["localRotation"],
                                     parent_origin=parent_data["translation"],
                                     parent_orientation=parent_data["rotation"])
    return objects, builders


def create_anchor_nodes(objects, rig):
    for name, anchor in rig["anchors"].items():
        obj = bpy.data.objects.new(name, None)
        bpy.context.scene.collection.objects.link(obj)
        obj.parent = objects[anchor["parent"]]
        obj.location = bvec(rv(anchor["position"]))
        obj.rotation_mode = "QUATERNION"
        obj.rotation_quaternion = (1, 0, 0, 0)
        obj.scale = (1, 1, 1)
        obj.empty_display_type = "SPHERE"
        obj.empty_display_size = 0.004
        obj["rigAnchor"] = True
        objects[name] = obj


def fastener(builder, centre, material, axis="Z", radius=0.0032, depth=0.0015, slot=0.0035):
    """Small countersunk slotted screw with a dark cut and a slight head crown."""
    point = rv(centre)
    builder.cylinder(point, radius, depth, material, axis=axis, segments=12, top_radius=radius * 0.82,
                     bevel=0.00025)
    if axis == "Z":
        builder.box(point + Vector((0, 0, depth * 0.54)), (slot, 0.00055, 0.00035), M["dark"], bevel=0.0001)
    elif axis == "Y":
        builder.box(point + Vector((0, depth * 0.54, 0)), (slot, 0.00035, 0.00055), M["dark"], bevel=0.0001)
    else:
        builder.box(point + Vector((depth * 0.54, 0, 0)), (0.00035, slot, 0.00055), M["dark"], bevel=0.0001)


def rounded_loop(builder, centre, outer_x, outer_y, inner_x, inner_y, depth, material, axis="Z", segments=36):
    """A thin continuous oval bow with a machined opening."""
    centre = rv(centre)
    vertices = []
    count = max(16, segments)
    for half_x, half_y in ((outer_x / 2, outer_y / 2), (inner_x / 2, inner_y / 2)):
        for index in range(count):
            angle = math.tau * index / count
            offset = (half_x * math.cos(angle), half_y * math.sin(angle))
            vertices.append(centre + (Vector((offset[0], offset[1], 0)) if axis == "Z"
                                      else Vector((offset[0], 0, offset[1]))))
    base_count = count * 2
    extrusion = Vector((0, 0, depth)) if axis == "Z" else Vector((0, depth, 0))
    vertices += [v + extrusion for v in vertices]
    faces = []
    for index in range(count):
        after = (index + 1) % count
        outer, inner = index, count + index
        outer_after, inner_after = after, count + after
        faces.extend(((outer, outer_after, inner_after, inner),
                      (base_count + inner, base_count + inner_after,
                       base_count + outer_after, base_count + outer),
                      (outer, base_count + outer, base_count + outer_after, outer_after),
                      (inner, inner_after, base_count + inner_after, base_count + inner)))
    builder.mesh(vertices, faces, material, smooth=False)


def build_room_shell(B, M):
    floor = B["AP_Floor"]
    board_width = 0.136
    count = math.ceil(4.2 / board_width)
    for index in range(count):
        x = -2.1 + board_width * (index + 0.5)
        material = M["floor"] if index % 4 else M["oak_dark"]
        floor.box((x, -0.012, 0.700), (board_width - 0.002, 0.024, 3.98), material, bevel=0.00045)
        for row in range(1, 5):
            z = -0.55 + row * 0.78 + ((index % 3) - 1) * 0.07
            floor.box((x, 0.0003, z), (board_width - 0.004, 0.0005, 0.0012), M["dark"])

    wall = B["AP_Window"]
    plaster = M["plaster"]
    darkwood = M["oak_dark"]
    # Rear and side returns carry through the full station yaw envelope.
    wall.box((0, 1.32, 2.686), (4.16, 2.64, 0.028), plaster, bevel=0.002)
    wall.box((-2.086, 1.32, 0.700), (0.028, 2.64, 3.94), plaster, bevel=0.002)
    window_lo, window_hi = -0.995, 0.005
    # Window aperture and 900 mm door swing each have real wall returns around them.
    for lo, hi in ((-1.270, 0.100), (1.000, 2.670)):
        wall.box((2.086, 0.54, (lo + hi) / 2), (0.028, 1.08, hi - lo), plaster, bevel=0.002)
        wall.box((2.086, 2.325, (lo + hi) / 2), (0.028, 0.65, hi - lo), plaster, bevel=0.002)
    wall.box((2.086, 2.365, 0.550), (0.028, 0.57, 0.900), plaster, bevel=0.002)
    wall.box((2.086, 1.55, (-1.270 + window_lo) / 2), (0.028, 2.02, window_lo + 1.270), plaster, bevel=0.002)
    wall.box((2.086, 1.55, (window_hi + 0.100) / 2), (0.028, 2.02, 0.100 - window_hi), plaster, bevel=0.002)
    wall.box((2.086, 1.55, (1.000 + 2.670) / 2), (0.028, 2.02, 1.670), plaster, bevel=0.002)
    # Low house skirting follows the wall and has a narrow eased cap.
    wall.box((-2.03, 0.075, 0.700), (0.09, 0.15, 3.92), darkwood, bevel=0.0014)
    wall.box((-1.98, 0.158, 0.700), (0.012, 0.018, 3.92), M["cabinet"], bevel=0.001)
    for lo, hi in ((-1.270, 0.100), (1.000, 2.670)):
        wall.box((2.03, 0.075, (lo + hi) / 2), (0.09, 0.15, hi - lo), darkwood, bevel=0.0014)
        wall.box((1.98, 0.158, (lo + hi) / 2), (0.012, 0.018, hi - lo), M["cabinet"], bevel=0.001)
    wall.box((0, 0.075, 2.652), (4.16, 0.15, 0.055), darkwood, bevel=0.0014)
    wall.box((0, 0.158, 2.625), (4.16, 0.018, 0.012), M["cabinet"], bevel=0.001)
    # A very dark ceiling return blocks an artificial infinite void on a full head turn.
    wall.box((0, 2.635, 0.700), (4.16, 0.03, 3.93), M["dark"], bevel=0.001)

    # Right-wall window: opaque glazing sits inside a real 100 mm reveal and timber rebate.
    cx, cy, cz = 2.035, 1.55, -0.495
    frame = M["oak_dark"]
    wall.box((2.012, 1.55, cz - 0.48), (0.108, 0.90, 0.045), frame, bevel=0.002)
    wall.box((2.012, 1.55, cz + 0.48), (0.108, 0.90, 0.045), frame, bevel=0.002)
    wall.box((2.012, 1.105, cz), (0.108, 0.055, 0.92), frame, bevel=0.002)
    wall.box((2.012, 1.995, cz), (0.108, 0.055, 0.92), frame, bevel=0.002)
    wall.box((2.007, 1.55, cz), (0.012, 0.84, 0.88), M["glass"], bevel=0.0005)
    # Two narrow mullions are timber, not luminous bars.
    wall.box((1.998, 1.55, cz - 0.18), (0.026, 0.86, 0.018), frame, bevel=0.001)
    wall.box((1.998, 1.55, cz + 0.18), (0.026, 0.86, 0.018), frame, bevel=0.001)
    B["AP_Sill"].box((1.965, 1.095, cz), (0.22, 0.026, 1.10), M["oak"], bevel=0.0025)
    B["AP_Sill"].box((1.965, 1.080, cz), (0.22, 0.012, 1.07), darkwood, bevel=0.001)
    for z in (cz - 0.43, cz + 0.43):
        for y in (1.14, 1.92):
            fastener(B["AP_Window"], (1.988, y, z), M["steel"], axis="X", radius=0.0026, depth=0.001)

    # House-scale interior door portal. The opening returns are distinct from the leaf.
    jamb = B["AP_DoorJamb"]
    jamb.box((-2.015, 1.05, -3.942), (0.12, 2.12, 0.16), darkwood, bevel=0.002)
    jamb.box((-1.015, 1.05, -3.942), (0.10, 2.12, 0.16), darkwood, bevel=0.002)
    jamb.box((-1.515, 2.14, -3.942), (1.10, 0.12, 0.16), darkwood, bevel=0.002)
    for x in (-1.965, -1.065):
        jamb.box((x, 1.05, -3.846), (0.018, 2.02, 0.018), M["door"], bevel=0.001)
    jamb.box((-1.515, 2.09, -3.846), (0.92, 0.018, 0.018), M["door"], bevel=0.001)
    # Strike plate, keeper throat, and screws remain visible at the latch edge.
    jamb.box((-1.053, 1.01, -3.923), (0.012, 0.085, 0.046), M["brass"], bevel=0.0007)
    jamb.box((-1.046, 1.01, -3.923), (0.002, 0.019, 0.012), M["dark"])
    for y in (0.986, 1.034):
        fastener(jamb, (-1.044, y, -3.923), M["brass"], axis="X", radius=0.0025, depth=0.0008)


def build_table(B, M):
    table = B["AP_Table"]
    oak, frame = M["oak"], M["oak_dark"]
    # Four 55 mm legs seat against a 30 mm top. Foot ends are square with only a 2 mm easing.
    for x in (-0.6725, 0.6725):
        for z in (-0.735, -0.065):
            table.box((x, 0.3675, z), (0.055, 0.735, 0.055), frame, bevel=0.0018)
            table.box((x, 0.025, z), (0.058, 0.05, 0.058), M["cabinet"], bevel=0.001)
            fastener(table, (x, 0.738, z), M["steel"], axis="Y", radius=0.0025, depth=0.001)
    table.box((0, 0.745, -0.4), (1.4, 0.03, 0.8), oak, bevel=0.0025)
    # Board joins, a restrained cup ring and a few forearm-polished grain breaks.
    for x in (-0.46, 0.0, 0.46):
        table.box((x, 0.76025, -0.4), (0.0008, 0.00035, 0.72), frame)
    # A broken cup ring lives in the grain rather than reading as a perfect stamped circle.
    for index in range(7):
        angle = math.radians(18 + index * 42)
        first = Vector((-0.055, 0.7605, -0.525)) + Vector((math.cos(angle), 0, math.sin(angle))) * 0.047
        second = Vector((-0.055, 0.7605, -0.525)) + Vector((math.cos(angle + math.radians(24)), 0,
                                                            math.sin(angle + math.radians(24)))) * 0.047
        table.rod(first, second, 0.00045, frame, segments=5)
    table.rod((-0.47, 0.7604, -0.16), (-0.34, 0.7604, -0.158), 0.00028, frame, segments=5)
    table.rod((0.28, 0.7604, -0.62), (0.38, 0.7604, -0.625), 0.00025, frame, segments=5)
    # Separate 195 mm apron members keep the table's four-sided structure continuous.
    apron = B["AP_Apron"]
    for x in (-0.66, 0.66):
        apron.box((x, 0.6375, -0.4), (0.08, 0.195, 0.70), frame, bevel=0.0016)
    apron.box((0, 0.6375, -0.796), (1.30, 0.195, 0.045), frame, bevel=0.0016)
    apron.box((0, 0.6375, 0.010), (1.30, 0.195, 0.035), frame, bevel=0.0016)
    # The tabletop now carries a compact plate beside the desk transmitter.
    for x in (-0.575, -0.305, 0.305, 0.575):
        for y in (0.566, 0.728):
            fastener(apron, (x, y, 0.028), M["steel"], axis="Z", radius=0.0027, depth=0.001)
    # The plate rests on a 15 degree reading wedge and keeps its real pin and two fixings.
    plate = B["AP_TablePlate"]
    origin = (-0.42, 0.7662, -0.14)
    right, up, normal = (1, 0, 0), (0, math.sin(math.radians(15)), -math.cos(math.radians(15))), \
                        (0, math.cos(math.radians(15)), math.sin(math.radians(15)))
    plane_prism(plate, origin, right, up, normal, 0.260, 0.042, 0.0012, M["brass"])
    plane_prism(plate, Vector(origin) + Vector(normal) * 0.0008, right, up, normal,
                0.244, 0.0010, 0.0003, M["dark"])
    hinge_first = Vector(origin) - Vector(right) * 0.130 + Vector(up) * 0.021
    hinge_last = Vector(origin) + Vector(right) * 0.130 + Vector(up) * 0.021
    plate.rod(hinge_first, hinge_last, 0.0014, M["steel"], segments=12)
    for offset in (-0.112, 0.112):
        fastener(plate, Vector(origin) + Vector(right) * offset + Vector(up) * 0.016 + Vector(normal) * 0.001,
                 M["brass"], axis="Y", radius=0.0022, depth=0.0008)
    apron.rod((-0.65, 0.735, 0.0275), (0.65, 0.735, 0.0275), 0.0004, M["edge_glint"], segments=8)


PANEL_ANGLE = math.radians(35)
PANEL_CENTRE = Vector((-0.12, 0.800, -0.16))
PANEL_RIGHT = Vector((1, 0, 0))
PANEL_UP = Vector((0, math.sin(PANEL_ANGLE), -math.cos(PANEL_ANGLE)))
PANEL_NORMAL = Vector((0, math.cos(PANEL_ANGLE), math.sin(PANEL_ANGLE)))
TIN_MARK_RIGHT = Vector((1, 0, 0))
TIN_MARK_UP = Vector((0, 1, 0))
TIN_MARK_NORMAL = TIN_MARK_RIGHT.cross(TIN_MARK_UP)


def panel_point(u, v, depth=0.0):
    return PANEL_CENTRE + PANEL_RIGHT * u + PANEL_UP * v + PANEL_NORMAL * depth


def plane_prism(builder, centre, right, up, normal, width, height, depth, material):
    """Build a small closed rectangular plate in an authored orthogonal plane."""
    centre, right, up, normal = map(Vector, (centre, right, up, normal))
    corners = [(-width / 2, -height / 2), (width / 2, -height / 2),
               (width / 2, height / 2), (-width / 2, height / 2)]
    front = [centre + right * x + up * y + normal * (depth / 2) for x, y in corners]
    back = [centre + right * x + up * y - normal * (depth / 2) for x, y in corners]
    vertices = front + back
    faces = [(0, 1, 2, 3), (7, 6, 5, 4)]
    faces.extend((index, (index + 1) % 4, (index + 1) % 4 + 4, index + 4) for index in range(4))
    builder.mesh(vertices, faces, material)


def plane_polygon(builder, points, normal, depth, material, offset=0.0):
    """Extrude a 2D polygon along an arbitrary face normal."""
    if len(points) < 3 or depth <= 0:
        raise ValueError("A plane polygon needs three points and positive thickness")
    normal = Vector(normal)
    front = [panel_point(u, v, offset + depth) for u, v in points]
    back = [panel_point(u, v, offset) for u, v in points]
    count = len(points)
    faces = [tuple(range(count)), tuple(reversed(range(count, count * 2)))]
    faces.extend((index, (index + 1) % count, (index + 1) % count + count, index + count)
                 for index in range(count))
    builder.mesh(front + back, faces, material)


def panel_cylinder(builder, u, v, radius, depth, material, segments=32, offset=0.0):
    """Build a cylinder whose axis is perpendicular to the transmitter's reading panel."""
    centre = panel_point(u, v, offset)
    lower, upper = [], []
    for index in range(segments):
        angle = math.tau * index / segments
        point = centre + PANEL_RIGHT * (radius * math.cos(angle)) + PANEL_UP * (radius * math.sin(angle))
        lower.append(point - PANEL_NORMAL * (depth / 2))
        upper.append(point + PANEL_NORMAL * (depth / 2))
    faces = [tuple(reversed(range(segments))), tuple(range(segments, segments * 2))]
    faces.extend((index, (index + 1) % segments, (index + 1) % segments + segments,
                  index + segments) for index in range(segments))
    builder.mesh(lower + upper, faces, material, smooth=True)


def panel_line(builder, first, second, radius, material, offset=0.0, segments=8):
    builder.rod(panel_point(first[0], first[1], offset), panel_point(second[0], second[1], offset),
                radius, material, segments=segments)


def build_kitchen(B, M):
    fridge = B["AP_Fridge"]
    enamel = M["cabinet"]
    dark = M["iron"]
    # 550 x 600 x 1550 mm cabinet, with skin, rolled door edges, gasket and service-side return.
    fridge.box((-1.70, 0.785, -2.22), (0.60, 1.55, 0.55), M["cabinet"], bevel=0.003)
    fridge.box((-1.386, 0.79, -2.22), (0.018, 1.49, 0.535), M["fridge"], bevel=0.002)
    fridge.box((-1.373, 0.79, -2.22), (0.004, 1.43, 0.49), dark, bevel=0.001)
    fridge.box((-1.366, 0.79, -2.22), (0.006, 1.40, 0.47), M["fridge"], bevel=0.0015)
    # Door gasket is a compressible dark line seated behind the skin.
    for z in (-2.475, -1.965):
        fridge.box((-1.358, 0.79, z), (0.006, 1.43, 0.008), M["dark"], bevel=0.001)
    for y in (0.075, 1.505):
        fridge.box((-1.358, y, -2.22), (0.006, 0.008, 0.50), M["dark"], bevel=0.001)
    # Handle has a standoff and thumb-polished grasp zone, not a badge or molded block.
    for y in (0.92, 1.36):
        fridge.cylinder((-1.343, y, -2.004), 0.006, 0.022, M["steel"], axis="X", segments=12)
        fastener(fridge, (-1.329, y, -2.004), M["steel"], axis="X", radius=0.003, depth=0.001)
    fridge.rod((-1.324, 0.94, -2.004), (-1.324, 1.34, -2.004), 0.004, M["steel"], segments=12)
    fridge.box((-1.32, 0.026, -2.22), (0.60, 0.052, 0.55), dark, bevel=0.002)
    fridge.box((-1.31, 1.55, -2.22), (0.62, 0.018, 0.56), M["tin"], bevel=0.001)
    fridge.rod((-1.377, 0.10, -2.486), (-1.377, 1.48, -2.486), 0.0004,
               M["edge_glint"], segments=8)

    # The carbon lies on the enamel, the original lies on the carbon, and the keeper overlaps both.
    magnet = B["AP_Magnet"]
    magnet.cylinder((-1.354, 1.335, -2.19), 0.0025, 0.005, M["iron"], axis="X", segments=12)
    magnet.box((-1.354, 1.335, -2.205), (0.005, 0.018, 0.030), M["iron"], bevel=0.0006)
    for y in (1.329, 1.341):
        fastener(magnet, (-1.3513, y, -2.205), M["steel"], axis="X", radius=0.0012, depth=0.0004)
    carbon = B["AP_ListCarbon"]
    carbon.box((-1.362875, 1.285, -2.22), (0.00025, 0.110, 0.100), M["carbon"], bevel=0.0003)
    original = B["AP_ListLeaf"]
    original.box((-1.3625, 1.265, -2.22), (0.00022, 0.150, 0.100), M["paper"], bevel=0.00025)
    # A full-height folded edge carries alternating knuckles on a real vertical pin.
    fridge.box((-1.3625, 1.265, -2.17), (0.005, 0.150, 0.006), M["steel"], bevel=0.0005)
    for y in (1.21, 1.32):
        fridge.cylinder((-1.3625, y, -2.17), 0.002, 0.024, M["steel"], axis="Y", segments=16)
    fridge.rod((-1.3625, 1.19, -2.17), (-1.3625, 1.34, -2.17), 0.0008, M["steel"], segments=12)
    original.box((-1.3625, 1.265, -2.17), (0.001, 0.150, 0.004), M["steel"], bevel=0.0003)
    original.cylinder((-1.3625, 1.265, -2.17), 0.002, 0.060, M["steel"], axis="Y", segments=16)
    # Indicator lens: an 8 mm warm neutral emitter on the near upper return.
    indicator = B["AP_FridgeIndicator"]
    indicator.cylinder((-1.324, 1.468, -1.954), 0.004, 0.002, M["indicator"], axis="X", segments=24)
    indicator.cylinder((-1.327, 1.468, -1.954), 0.0045, 0.001, M["dark"], axis="X", segments=24)

    rail = B["AP_Rail"]
    rail.box((-1.48, 1.445, -1.72), (0.70, 0.075, 0.030), M["oak_dark"], bevel=0.0018)
    for x in (-1.80, -1.16):
        rail.box((x, 1.405, -1.72), (0.018, 0.075, 0.040), M["cabinet"], bevel=0.001)
        fastener(rail, (x, 1.447, -1.699), M["steel"], axis="Z", radius=0.0025, depth=0.0007)
    # Recessed 220 x 20 x 18 mm practical, screened on the visitor-facing side.
    rail.box((-1.48, 1.403, -1.72), (0.22, 0.018, 0.020), M["iron"], bevel=0.001)
    rail.box((-1.48, 1.397, -1.72), (0.19, 0.003, 0.010), M["lining"], bevel=0.0008)
    B["AP_RailDiffuser"].box((-1.48, 1.397, -1.72), (0.19, 0.002, 0.009), M["lining"], bevel=0.0004)


def build_soft_furnishings(B, M):
    sofa = B["AP_Sofa"]
    wood, fabric, patch = M["oak_dark"], M["fabric"], M["patch"]
    # Sofa is a supported frame with a compressed seat, separate back, welt and worn arms.
    for x in (0.52, 1.84):
        for z in (-2.72, -2.08):
            sofa.box((x, 0.19, z), (0.055, 0.38, 0.055), wood, bevel=0.0016)
    sofa.box((1.18, 0.34, -2.40), (1.40, 0.10, 0.67), wood, bevel=0.002)
    sofa.box((1.18, 0.435, -2.40), (1.36, 0.11, 0.64), fabric, bevel=0.007)
    sofa.box((1.18, 0.605, -2.77), (1.38, 0.35, 0.15), fabric, bevel=0.009)
    sofa.box((1.18, 0.45, -2.79), (1.38, 0.10, 0.15), wood, bevel=0.002)
    for x in (0.49, 1.87):
        sofa.box((x, 0.56, -2.40), (0.16, 0.28, 0.72), wood, bevel=0.003)
        sofa.box((x, 0.701, -2.40), (0.155, 0.045, 0.68), fabric, bevel=0.004)
        sofa.box((x, 0.719, -2.40), (0.112, 0.005, 0.61), M["stitch"], bevel=0.001)
    # Seat channels and an understated piping line interrupt the inflated-box silhouette.
    for x in (0.82, 1.18, 1.54):
        sofa.rod((x, 0.489, -2.69), (x, 0.489, -2.15), 0.0011, M["stitch"], segments=6)
    for x in (0.55, 1.81):
        for y in (0.46, 0.82, 1.02):
            sofa.box((x, y, -2.689), (0.03, 0.035, 0.003), wood, bevel=0.001)
    sofa.rod((1.87, 0.7235, -2.72), (1.87, 0.7235, -2.08), 0.0004,
             M["edge_glint"], segments=8)
    # Cushion top is a shallow crown pressed down at the four support corners.
    cushion = B["AP_Cushion"]
    cx, back_z = 1.18, -2.386
    width, depth = 0.42, 0.42
    divisions = 24
    radius = 0.015
    seam_z = -2.491
    pocket_left, pocket_right = cx - 0.035, cx + 0.035
    pocket_back, pocket_front = seam_z - 0.0225, seam_z + 0.0225
    x_coords = sorted(set([-width / 2 + width * index / divisions for index in range(divisions + 1)]
                          + [pocket_left - cx, pocket_right - cx]))
    z_coords = sorted(set([-depth + depth * index / divisions for index in range(divisions + 1)]
                          + [pocket_back - back_z, pocket_front - back_z]))
    x_divisions, z_divisions = len(x_coords) - 1, len(z_coords) - 1

    def rounded_plan(xoff, zoff):
        zcentre = zoff + depth / 2
        corner_x = abs(xoff) - (width / 2 - radius)
        corner_z = abs(zcentre) - (depth / 2 - radius)
        if corner_x > 0 and corner_z > 0:
            length = math.hypot(corner_x, corner_z)
            factor = min(1.0, radius / length)
            xoff = math.copysign(width / 2 - radius + corner_x * factor, xoff)
            zcentre = math.copysign(depth / 2 - radius + corner_z * factor, zcentre)
            zoff = zcentre - depth / 2
        return xoff, zoff

    plan = [[rounded_plan(xoff, zoff) for xoff in x_coords] for zoff in z_coords]
    vertices = []
    for zi, zoff in enumerate(z_coords):
        for xi, xoff in enumerate(x_coords):
            u, v = xi / x_divisions, zi / z_divisions
            edge = min(u, 1 - u, v, 1 - v)
            crown = 0.012 * math.sin(math.pi * u) ** 0.65 * math.sin(math.pi * v) ** 0.65
            crown *= min(1.0, edge / 0.10)
            seam_sag = 0.002 * math.sin((xi + 1) * 1.7 + zi * 0.8) * min(1.0, edge / 0.08)
            px, pz = plan[zi][xi]
            vertices.append((cx + px, 0.548 + crown + seam_sag, back_z + pz))
    faces = []
    stride = len(x_coords)
    for zi in range(z_divisions):
        for xi in range(x_divisions):
            a = zi * stride + xi
            faces.append((a, a + 1, a + stride + 1, a + stride))
    bottom_offset = len(vertices)
    for zi, zoff in enumerate(z_coords):
        for xi, xoff in enumerate(x_coords):
            px, pz = plan[zi][xi]
            vertices.append((cx + px, 0.470, back_z + pz))
    pocket_floor_y = 0.47175
    for zi in range(z_divisions):
        for xi in range(x_divisions):
            cell_x = (x_coords[xi] + x_coords[xi + 1]) / 2
            cell_z = (z_coords[zi] + z_coords[zi + 1]) / 2 + back_z
            if pocket_left < cx + cell_x < pocket_right and pocket_back < cell_z < pocket_front:
                continue
            a = bottom_offset + zi * stride + xi
            faces.append((a, a + stride, a + stride + 1, a + 1))
    # The four cloth pocket walls descend to the recessed patch face.
    for z_index in range(next(i for i, z in enumerate(z_coords) if abs(z - (pocket_back - back_z)) < 1e-9),
                         next(i for i, z in enumerate(z_coords) if abs(z - (pocket_front - back_z)) < 1e-9)):
        for x_index in (next(i for i, x in enumerate(x_coords) if abs(x - (pocket_left - cx)) < 1e-9),
                         next(i for i, x in enumerate(x_coords) if abs(x - (pocket_right - cx)) < 1e-9)):
            bottom = bottom_offset + z_index * stride + x_index
            top = len(vertices)
            px = cx + x_coords[x_index]
            pz0, pz1 = back_z + z_coords[z_index], back_z + z_coords[z_index + 1]
            vertices.extend(((px, pocket_floor_y, pz0), (px, pocket_floor_y, pz1)))
            faces.append((bottom, bottom + stride, top + 1, top))
    for x_index in range(next(i for i, x in enumerate(x_coords) if abs(x - (pocket_left - cx)) < 1e-9),
                         next(i for i, x in enumerate(x_coords) if abs(x - (pocket_right - cx)) < 1e-9)):
        for z_index in (next(i for i, z in enumerate(z_coords) if abs(z - (pocket_back - back_z)) < 1e-9),
                         next(i for i, z in enumerate(z_coords) if abs(z - (pocket_front - back_z)) < 1e-9)):
            bottom = bottom_offset + z_index * stride + x_index
            top = len(vertices)
            px0, px1 = cx + x_coords[x_index], cx + x_coords[x_index + 1]
            pz = back_z + z_coords[z_index]
            vertices.extend(((px0, pocket_floor_y, pz), (px1, pocket_floor_y, pz)))
            faces.append((bottom, bottom + 1, top + 1, top))
    for xi in range(x_divisions):
        faces.append((xi, xi + 1, bottom_offset + xi + 1, bottom_offset + xi))
        a = z_divisions * stride + xi
        faces.append((a, bottom_offset + a, bottom_offset + a + 1, a + 1))
    for zi in range(z_divisions):
        a = zi * stride
        faces.append((a, bottom_offset + a, bottom_offset + a + stride, a + stride))
        a = zi * stride + x_divisions
        faces.append((a, a + stride, bottom_offset + a + stride, bottom_offset + a))
    cushion.mesh(vertices, faces, fabric, smooth=True)
    # Welt is slightly inset; seams and individual stitches establish actual sewing.
    for sign in (-1, 1):
        x = cx + sign * 0.205
        cushion.rod((x, 0.478, back_z - 0.39), (x, 0.478, back_z - 0.025), 0.0016, M["stitch"], segments=6)
    for z in [back_z - 0.39 + index * 0.0036 for index in range(33)]:
        cushion.rod((cx - 0.208, 0.483, z), (cx - 0.200, 0.485, z + 0.001), 0.00038, M["stitch"], segments=5)
        cushion.rod((cx + 0.200, 0.485, z + 0.001), (cx + 0.208, 0.483, z), 0.00038, M["stitch"], segments=5)
    # The underside carries an 8 mm turned cloth allowance over a recessed 70 by 45 mm patch.
    seam = B["AP_SeamFlap"]
    seam_z = -2.491
    outer = [(1.137, seam_z - 0.0305), (1.223, seam_z - 0.0305),
             (1.223, seam_z + 0.0305), (1.137, seam_z + 0.0305)]
    inner = [(1.145, seam_z - 0.0225), (1.215, seam_z - 0.0225),
             (1.215, seam_z + 0.0225), (1.145, seam_z + 0.0225)]
    seam_vertices = [(x, 0.4706, z) for x, z in outer + inner]
    seam_vertices += [(x, 0.4698, z) for x, z in outer + inner]
    seam_faces = []
    for index in range(4):
        after = (index + 1) % 4
        seam_faces.extend(((index, after, 4 + after, 4 + index),
                           (8 + index, 12 + index, 12 + after, 8 + after),
                           (index, 8 + index, 8 + after, after),
                           (4 + index, 4 + after, 12 + after, 12 + index)))
    seam.mesh(seam_vertices, seam_faces, fabric)
    # This continuous cloth bridge carries the opened centre stitch run across the inspection opening.
    seam.box((1.180, 0.4698, seam_z), (0.120, 0.0008, 0.008), fabric)
    for index in range(35):
        x = 1.12 + index * (0.120 / 34)
        seam.rod((x - 0.0014, 0.4693, seam_z),
                 (x + 0.0014, 0.4693, seam_z), 0.0001, M["stitch"], segments=5)
    patch_centre = (1.18, 0.47195, seam_z)
    repair_patch = B["AP_Patch"]
    repair_patch.box(patch_centre, (0.070, 0.0004, 0.045), patch, bevel=0.00015)
    patch_surface_y = 0.47165
    for index in range(19):
        x = 1.148 + index * (0.064 / 18)
        for z in (seam_z - 0.0225, seam_z + 0.0225):
            repair_patch.rod((x - 0.0018, patch_surface_y, z),
                             (x + 0.0018, patch_surface_y, z), 0.0001, M["stitch"], segments=5)
    for index in range(12):
        z = seam_z - 0.020 + index * (0.040 / 11)
        for x in (1.145, 1.215):
            repair_patch.rod((x, patch_surface_y, z - 0.0018),
                             (x, patch_surface_y, z + 0.0018), 0.0001, M["stitch"], segments=5)
    # Local welt knots compress against the seat; these are support points, not decorative studs.
    for x in (cx - 0.16, cx + 0.16):
        for z in (-2.63, -2.43):
            sofa.cylinder((x, 0.493, z), 0.004, 0.001, M["dark"], axis="Y", segments=8)


def build_phone_bill_and_plate(B, M):
    table = B["AP_Table"]
    rest = B["AP_PhoneRest"]
    # Rest is a thin stamped carrier with two pads, a hinge pin, hard stop and a bottom retaining lip.
    rest.box((0.176, 0.7615, -0.319), (0.084, 0.003, 0.158), M["iron"], bevel=0.0012)
    rest.box((0.176, 0.7645, -0.245), (0.084, 0.006, 0.008), M["steel"], bevel=0.001)
    for x in (0.141, 0.211):
        rest.box((x, 0.764, -0.318), (0.006, 0.003, 0.145), M["dark"], bevel=0.001)
        rest.box((x, 0.761, -0.244), (0.007, 0.007, 0.014), M["steel"], bevel=0.001)
    rest.rod((0.134, 0.762, -0.245), (0.218, 0.762, -0.245), 0.002, M["steel"], segments=12)
    for x in (0.138, 0.214):
        rest.box((x, 0.770, -0.235), (0.012, 0.020, 0.004), M["iron"], bevel=0.001)
    # Two fixed 1.5 mm cheeks carry the sleeve barrel from the rest's outboard edge.
    for z in (-0.37375, -0.27025):
        rest.box((0.221, 0.76725, z), (0.006, 0.0115, 0.0015), M["steel"], bevel=0.00035)
    # The handset is 76 x 152 x 9 mm, with a hard case, glass face and restrained rolled rim.
    phone = B["AP_Phone"]
    phone.box((0.176, 0.767, -0.319), (0.076, 0.009, 0.152), M["dark_case"], bevel=0.0025)
    # Side switch is an independent spring-return node.
    B["AP_PhoneButton"].box((0.2125, 0.772, -0.307), (0.0012, 0.004, 0.013), M["steel"], bevel=0.0005)
    B["AP_PhonePip"].cylinder((0.201, 0.773, -0.382), 0.0022, 0.0006, M["pip"], axis="Y", segments=16)
    # The dark coated-paper outer leaf is hinged at its barrel; the lighter printed inside is inset.
    sleeve = B["AP_PhoneSleeve"]
    # Rebased to the actual barrel axis while preserving the 75 x 105 mm seated footprint.
    sleeve.box((-0.0375, 0.0, 0.0), (0.075, 0.105, 0.0003), M["sleeve_outer"], bevel=0.0004)
    sleeve.box((-0.0375, 0.0, 0.00012), (0.073, 0.103, 0.00006), M["paper"], bevel=0.0001)
    sleeve.cylinder((0.0, 0.0, 0.0), 0.0015, 0.105, M["steel"], axis="Y", segments=20)
    for y in (-0.047, 0.047):
        sleeve.box((-0.0015, y, 0.0), (0.003, 0.006, 0.003), M["steel"], bevel=0.0005)
    # Bill sheet has a shallow real fold, two field boxes and a spring clip with separated jaws.
    bill = B["AP_BillLeaf"]
    bill.box((-0.620, 0.7605, -0.205), (0.148, 0.00035, 0.105), M["paper"], bevel=0.0003)
    bill.box((-0.620, 0.7605, -0.095), (0.148, 0.00035, 0.105), M["paper"], bevel=0.0003)
    bill.box((-0.620, 0.7608, -0.150), (0.148, 0.0003, 0.001), M["steel"], bevel=0.0002)
    bill.box((-0.670, 0.7608, -0.207), (0.050, 0.0003, 0.020), M["paper"], bevel=0.0004)
    bill.box((-0.570, 0.7608, -0.096), (0.050, 0.0003, 0.020), M["paper"], bevel=0.0004)
    clip = B["AP_BillClip"]
    clip.box((-0.620, 0.763, -0.150), (0.026, 0.004, 0.010), M["steel"], bevel=0.001)
    for x in (-0.629, -0.611):
        clip.rod((x, 0.763, -0.147), (x, 0.7605, -0.147), 0.0012, M["steel"], segments=8)
        fastener(clip, (x, 0.766, -0.151), M["steel"], axis="Y", radius=0.0014, depth=0.0005)
    # A fixed saucer instruction is clipped at its own fold, not printed on the tabletop.
    note = B["AP_SaucerNote"]
    note.box((0.415, 0.761, -0.786), (0.135, 0.00035, 0.085), M["paper"], bevel=0.0003)
    note.box((0.415, 0.762, -0.744), (0.030, 0.002, 0.012), M["steel"], bevel=0.0007)
    note.rod((0.400, 0.762, -0.744), (0.430, 0.762, -0.744), 0.001, M["steel"], segments=8)
    for x in (0.402, 0.428):
        fastener(note, (x, 0.763, -0.744), M["steel"], axis="Y", radius=0.0012, depth=0.00045)


def build_cup_set(B, M):
    table = B["AP_Table"]
    table.box((0.140, 0.765, -0.300), (0.020, 0.010, 0.026), M["iron"], bevel=0.001)
    table.cylinder((0.140, 0.770, -0.300), 0.003, 0.034, M["steel"], axis="Z", segments=20)
    table.box((0.180, 0.780, -0.330), (0.018, 0.040, 0.022), M["iron"], bevel=0.001)
    table.cylinder((0.180, 0.800, -0.330), 0.003, 0.034, M["steel"], axis="Z", segments=20)
    table.box((0.400, 0.761, -0.340), (0.130, 0.002, 0.100), M["iron"], bevel=0.001)
    for x in (0.348, 0.452):
        table.box((x, 0.764, -0.381), (0.006, 0.008, 0.016), M["iron"], bevel=0.0007)
    table.cylinder((0.400, 0.766, -0.381), 0.002, 0.120, M["steel"], axis="X", segments=24)

    def ceramic_point(point):
        return (point[0] + 0.120, point[1] - 0.002, point[2] - 0.313)

    cup = B["AP_Cup"]
    centre = Vector((0.520, 0.764, -0.613))
    # A hollow 3.5 mm wall with a real rim and foot ring.
    cup.lathe_y(centre, [
        (0.031, 0.002), (0.037, 0.004), (0.041, 0.008), (0.043, 0.014),
        (0.044, 0.065), (0.045, 0.079), (0.044, 0.082),
        (0.041, 0.081), (0.0405, 0.076), (0.0375, 0.019),
        (0.034, 0.009), (0.027, 0.005), (0.0, 0.005), (0.031, 0.002)
    ], M["blue_glaze"], segments=48)
    cup.torus((0.520, 0.769, -0.613), 0.032, 0.002, M["ivory_glaze"], axis="Y", major_segments=48, minor_segments=8)
    # Separate pale replacement handle, two glazed pads, and the visible repair seam.
    handle = B["AP_Handle"]
    points = [
        (0.479, 0.822, -0.598), (0.454, 0.821, -0.590), (0.439, 0.809, -0.582),
        (0.437, 0.791, -0.582), (0.447, 0.773, -0.590), (0.467, 0.770, -0.598),
        (0.479, 0.781, -0.598)
    ]
    for first, second in zip(points, points[1:]):
        handle.rod(first, second, 0.0038, M["ivory_glaze"], segments=10)
    handle.cylinder((0.479, 0.822, -0.598), 0.006, 0.002, M["ivory_glaze"], axis="X", segments=20)
    handle.cylinder((0.479, 0.781, -0.598), 0.006, 0.002, M["ivory_glaze"], axis="X", segments=20)
    handle.rod((0.478, 0.819, -0.598), (0.481, 0.817, -0.598), 0.00055, M["steel"], segments=5)
    # The parallel link follows the cradle arm while its cup-side lug stays upright.
    cup.box((0.553, 0.794, -0.643), (0.022, 0.010, 0.008), M["steel"], bevel=0.001)
    parallel = B["AP_CupParallelLink"]
    parallel.rod(ceramic_point((0.180, 0.800, -0.330)), ceramic_point((0.180, 0.800, -0.420)),
                 0.003, M["steel"], segments=12)
    parallel.rod(ceramic_point((0.180, 0.800, -0.420)), ceramic_point((0.440, 0.796, -0.420)),
                 0.003, M["steel"], segments=12)
    parallel.rod(ceramic_point((0.440, 0.796, -0.420)), ceramic_point((0.440, 0.796, -0.330)),
                 0.003, M["steel"], segments=12)
    parallel.rod(ceramic_point((0.440, 0.796, -0.330)), ceramic_point((0.433, 0.796, -0.330)),
                 0.0025, M["steel"], segments=10)
    parallel.cylinder(ceramic_point((0.180, 0.800, -0.330)), 0.003, 0.014, M["steel"], axis="Z", segments=16)

    tilt = B["AP_SaucerTilt"]
    # The moving ears return from their short ceramic lugs to the table-side tilt axis.
    for x in (0.468, 0.572):
        tilt.box((x, 0.766, -0.665), (0.014, 0.012, 0.024), M["iron"], bevel=0.001)
        tilt.rod((x, 0.766, -0.665), (x, 0.764, -0.694), 0.0025, M["steel"], segments=12)
        fastener(tilt, (x, 0.769, -0.665), M["steel"], axis="Y", radius=0.0025, depth=0.0007)
    tilt.rod(ceramic_point((0.400, 0.766, -0.381)), ceramic_point((0.400, 0.766, -0.300)),
             0.0025, M["iron"], segments=12)
    carrier = B["AP_SaucerCarrier"]
    for end in ((0.447, 0.762, -0.300), (0.3765, 0.762, -0.2593), (0.3765, 0.762, -0.3407)):
        carrier.rod(ceramic_point((0.400, 0.762, -0.300)), ceramic_point(end),
                    0.002, M["steel"], segments=10)
    carrier.torus((0.520, 0.764, -0.613), 0.047, 0.004, M["iron"], axis="Y", major_segments=40, minor_segments=10)
    for theta in range(0, 360, 120):
        a = math.radians(theta)
        x, z = 0.520 + math.cos(a) * 0.036, -0.613 + math.sin(a) * 0.036
        carrier.cylinder((x, 0.7625, z), 0.0035, 0.003, M["fabric"], axis="Y", segments=16)

    saucer = B["AP_Saucer"]
    saucer.lathe_y((0.520, 0.764, -0.613), [
        (0.0, 0.000), (0.034, 0.000), (0.043, 0.003), (0.070, 0.009),
        (0.076, 0.014), (0.0775, 0.018), (0.075, 0.018), (0.070, 0.013),
        (0.041, 0.007), (0.034, 0.004), (0.0, 0.004)
    ], M["ivory_glaze"], segments=64)
    saucer.torus((0.520, 0.780, -0.613), 0.075, 0.0013, M["blue_glaze"], axis="Y", major_segments=64, minor_segments=8)
    saucer.torus((0.520, 0.766, -0.613), 0.038, 0.002, M["ivory_glaze"], axis="Y", major_segments=48, minor_segments=8)
    # Three-point cradle leaves the saucer clear while retaining the cup by its foot and lower wall.
    cradle = B["AP_CupCradle"]
    cradle.rod(ceramic_point((0.140, 0.770, -0.300)), ceramic_point((0.140, 0.770, -0.420)),
               0.004, M["steel"], segments=12)
    cradle.rod(ceramic_point((0.140, 0.770, -0.420)), ceramic_point((0.400, 0.770, -0.420)),
               0.004, M["steel"], segments=12)
    for x in (0.350, 0.450):
        cradle.rod(ceramic_point((0.400, 0.770, -0.420)), ceramic_point((x, 0.770, -0.420)),
                   0.003, M["steel"], segments=10)
        cradle.rod(ceramic_point((x, 0.770, -0.420)), ceramic_point((x, 0.770, -0.350)),
                   0.003, M["steel"], segments=10)
    cradle.rod(ceramic_point((0.350, 0.770, -0.350)), ceramic_point((0.450, 0.770, -0.350)),
               0.003, M["steel"], segments=10)
    cradle.rod(ceramic_point((0.350, 0.770, -0.350)), ceramic_point((0.374, 0.767, -0.315)),
               0.0025, M["steel"], segments=10)
    cradle.rod(ceramic_point((0.450, 0.770, -0.350)), ceramic_point((0.426, 0.767, -0.315)),
               0.0025, M["steel"], segments=10)
    for theta in (210, 330, 90):
        angle = math.radians(theta)
        x, z = 0.520 + math.cos(angle) * 0.043, -0.613 + math.sin(angle) * 0.043
        foot_x = 0.520 + math.cos(angle) * 0.030
        foot_z = -0.613 + math.sin(angle) * 0.030
        cradle.rod((foot_x, 0.765, foot_z), (x, 0.798, z), 0.0018, M["iron"], segments=8)
        cradle.cylinder((x, 0.797, z), 0.004, 0.005, M["fabric"], axis="Y", segments=12)
        cradle.cylinder((foot_x, 0.765, foot_z), 0.004, 0.004, M["fabric"], axis="Y", segments=12)


def prism_xy(builder, points, z0, z1, material):
    """Extrude one non-self-intersecting polygon along the visitor axis."""
    if len(points) < 3 or z1 <= z0:
        raise ValueError("A prism needs three points and positive thickness")
    count = len(points)
    vertices = [(x, y, z0) for x, y in points] + [(x, y, z1) for x, y in points]
    faces = [tuple(reversed(range(count))), tuple(range(count, count * 2))]
    faces.extend((index, (index + 1) % count, (index + 1) % count + count, index + count)
                 for index in range(count))
    builder.mesh(vertices, faces, material)


def build_transmitter(B, M):
    housing = B["AP_Housing"]
    # Four brass feet stand the 300 x 200 x 85 mm desk unit directly on the tabletop.
    for x in (-0.235, -0.005):
        for z in (-0.235, -0.085):
            housing.cylinder((x, 0.7625, z), 0.006, 0.005, M["brass"], axis="Y", segments=20, bevel=0.0005)
            housing.cylinder((x, 0.7655, z), 0.0035, 0.002, M["steel"], axis="Y", segments=16)
    # Folded enamel shell: base, two sides and front and rear walls leave the lid opening clear.
    housing.box((-0.12, 0.768, -0.16), (0.300, 0.006, 0.200), M["iron"], bevel=0.001)
    for x in (-0.267, 0.027):
        housing.box((x, 0.792, -0.16), (0.006, 0.060, 0.200), M["enamel"], bevel=0.001)
    # The front wall clears TEST and leaves 12 mm viewing slots over the stay
    # pins. The slots keep both bearing strips visible at their 105 degree pose.
    housing.box((-0.261, 0.792, -0.063), (0.012, 0.060, 0.006), M["enamel"], bevel=0.001)
    housing.box((-0.1325, 0.792, -0.063), (0.185, 0.060, 0.006), M["enamel"], bevel=0.001)
    housing.box((-0.233, 0.7755, -0.063), (0.016, 0.027, 0.006), M["enamel"], bevel=0.001)
    housing.box((-0.0225, 0.7755, -0.063), (0.035, 0.027, 0.006), M["enamel"], bevel=0.001)
    housing.box((0.024, 0.7755, -0.063), (0.006, 0.027, 0.006), M["enamel"], bevel=0.001)
    housing.box((-0.12, 0.792, -0.257), (0.300, 0.060, 0.006), M["enamel"], bevel=0.001)
    # The 35 degree reading panel faces up and toward the visitor inside the open top.
    # Four folded panel fields leave the 145 x 24 mm recess open through the deck.
    recess_left, recess_right = -0.0375, 0.1075
    recess_bottom, recess_top = -0.007, 0.017
    panel_left, panel_right = -0.143, 0.143
    panel_bottom, panel_top = -0.047, 0.055
    for left, right in ((panel_left, recess_left), (recess_right, panel_right)):
        plane_prism(housing, panel_point((left + right) / 2, 0), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    right - left, panel_top - panel_bottom, 0.003, M["iron"])
    for bottom, top in ((panel_bottom, recess_bottom), (recess_top, panel_top)):
        plane_prism(housing, panel_point(0, (bottom + top) / 2), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    panel_right - panel_left, top - bottom, 0.003, M["iron"])
    for u in (-0.142, 0.142):
        plane_prism(housing, panel_point(u, 0, 0.002), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    0.004, panel_top - panel_bottom, 0.002, M["enamel"])
    for v in (panel_bottom + 0.002, panel_top - 0.002):
        plane_prism(housing, panel_point(0, v, 0.002), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    0.286, 0.004, 0.002, M["enamel"])

    # A boxed 22 mm pressed-steel lid keeps the same dark enamel on both faces.
    flap = B["AP_Flap"]
    flap.box((-0.12, 0.8454, -0.16), (0.300, 0.0012, 0.200), M["enamel"], bevel=0.0007)
    # Recess the inner skin within the 22 mm box, leaving the sloped panel and
    # its working parts clear when the lid closes.
    flap.box((-0.12, 0.8360, -0.16), (0.294, 0.0012, 0.194), M["flap_inner"], bevel=0.0005)
    for x in (-0.2685, 0.0285):
        flap.box((x, 0.835, -0.16), (0.003, 0.0196, 0.200), M["enamel"], bevel=0.0006)
    for z in (-0.2585, -0.0615):
        flap.box((-0.12, 0.835, z), (0.294, 0.0196, 0.003), M["enamel"], bevel=0.0006)
    flap.rod((-0.270, 0.845, -0.260), (0.030, 0.845, -0.260), 0.0025, M["steel"], segments=24)
    for x in (-0.240, -0.180, -0.120, -0.060, 0.000):
        flap.cylinder((x, 0.845, -0.260), 0.0038, 0.038, M["steel"], axis="X", segments=16)
    # Fixed hinge cheeks return the lid axle into the rear wall at both ends.
    for x in (-0.240, 0.000):
        housing.box((x, 0.8225, -0.259), (0.0015, 0.045, 0.006), M["steel"], bevel=0.0004)
        housing.cylinder((x, 0.845, -0.260), 0.0025, 0.006, M["steel"], axis="X", segments=16)

    # A small riveted plate and clipped paper leaves sit on the dark inner shell.
    flap.box((-0.12, 0.8235, -0.235), (0.090, 0.0010, 0.050), M["instruction_plate"], bevel=0.001)
    for x in (-0.158, -0.082):
        for z in (-0.254, -0.216):
            fastener(flap, (x, 0.8228, z), M["steel"], axis="Y", radius=0.0022, depth=0.0005)
    for z, width in ((-0.230, 0.050), (-0.239, 0.061), (-0.247, 0.042)):
        flap.box((-0.12, 0.82315, z), (width, 0.00025, 0.0007), M["iron"])

    # Each stay is two folding 34 mm links with 5 mm pins at its elbow and ends.
    for sign, name in ((-1, "AP_StayL"), (1, "AP_StayR")):
        stay = B[name]
        x = -0.248 if sign < 0 else 0.008
        lower = Vector((x, 0.800, -0.252))
        upper_closed = Vector((x, 0.8315, -0.240))
        hinge = Vector((-0.12, 0.845, -0.260))
        def rotate_hz(point, angle):
            cosine, sine = math.cos(angle), math.sin(angle)
            return Vector((point.x, cosine * point.y - sine * point.z,
                           sine * point.y + cosine * point.z))

        open_angle = math.radians(-105)
        upper_open = hinge + rotate_hz(upper_closed - hinge, open_angle)
        span = (upper_open - lower).length
        fold = math.sqrt(max(0.0, 0.034 ** 2 - (span / 2) ** 2))
        elbow_open = (lower + upper_open) / 2 + rotate_hz(Vector((0, 0, fold)), open_angle)
        upper_bind = lower + rotate_hz(upper_open - lower, math.radians(105))
        elbow_bind = lower + rotate_hz(elbow_open - lower, math.radians(105))

        def link_piece(first, second):
            direction = second - first
            length = math.hypot(direction.y, direction.z)
            normal = Vector((0, -direction.z / length, direction.y / length)) * 0.00075
            half_width = 0.006
            corners = [first + Vector((-half_width, 0, 0)) - normal,
                       second + Vector((-half_width, 0, 0)) - normal,
                       second + Vector((-half_width, 0, 0)) + normal,
                       first + Vector((-half_width, 0, 0)) + normal]
            other = [point + Vector((0.012, 0, 0)) for point in corners]
            stay.mesh(corners + other,
                      [(3, 2, 1, 0), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5),
                       (2, 3, 7, 6), (3, 0, 4, 7)], M["steel"])

        link_piece(lower, elbow_bind)
        link_piece(elbow_bind, upper_bind)
        for point in (lower, elbow_bind, upper_bind):
            stay.cylinder(point, 0.0025, 0.014, M["steel"], axis="X", segments=16)

        # The lower pin is fixed directly to the inner face of each side return.
        wall_x = -0.256 if sign < 0 else 0.016
        housing.box((wall_x, lower.y, lower.z), (0.016, 0.010, 0.012), M["iron"], bevel=0.0006)
        housing.cylinder(lower, 0.0025, 0.022, M["steel"], axis="X", segments=16)

        # Each lid clevis captures the upper eyelet with a 5 mm pin at full opening.
        flap.box((x - 0.009, upper_closed.y - 0.002, upper_closed.z),
                 (0.003, 0.012, 0.014), M["iron"], bevel=0.0005)
        flap.box((x + 0.009, upper_closed.y - 0.002, upper_closed.z),
                 (0.003, 0.012, 0.014), M["iron"], bevel=0.0005)
        flap.cylinder(upper_closed, 0.0025, 0.023, M["steel"], axis="X", segments=16)

    # Panel order: wheel, brass finger and pawl, RECORD shutter over a solid tin back, TEST at front right.
    recess_u, recess_v = 0.035, 0.005
    recess = B["AP_RecessBack"]
    # Recess the continuous back behind a formed bezel so its upper wall shades
    # the tin without covering the horizontal engraving.
    plane_prism(recess, panel_point(recess_u, recess_v, -0.0045), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                0.145, 0.024, 0.003, M["recess"])
    # Deeper dark returns shade the edges while the short visor leaves most of the back exposed.
    for u in (recess_u - 0.0735, recess_u + 0.0735):
        plane_prism(housing, panel_point(u, recess_v, -0.0015), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    0.003, 0.024, 0.003, M["iron"])
    for v in (recess_v - 0.0125, recess_v + 0.0125):
        plane_prism(housing, panel_point(recess_u, v, -0.0015), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                    0.145, 0.0015, 0.003, M["iron"])
    plane_prism(housing, panel_point(recess_u, recess_v + 0.019, 0.001), PANEL_RIGHT, PANEL_UP,
                PANEL_NORMAL, 0.145, 0.004, 0.006, M["iron"])
    # The 0.8 mm line has a 0.3 mm dark cut and one rubbed bevel that catches the bulb.
    hairline = B["AP_Hairline"]
    plane_prism(hairline, panel_point(recess_u, recess_v, -0.00315), PANEL_RIGHT, PANEL_UP,
                PANEL_NORMAL, 0.110, 0.00080, 0.00030, M["dark"])
    plane_prism(hairline, panel_point(recess_u, recess_v + 0.00050, -0.00293), PANEL_RIGHT, PANEL_UP,
                PANEL_NORMAL, 0.110, 0.00020, 0.00008, M["steel"])

    # Narrow runners retain the shutter and remain visible at its 32 mm raised stop.
    for name, u in (("AP_RunnerL", recess_u - 0.080), ("AP_RunnerR", recess_u + 0.080)):
        runner = B[name]
        panel_line(runner, (u, -0.042), (u, 0.052), 0.0015, M["steel"], offset=0.006)
        panel_line(runner, (u + (0.003 if u < recess_u else -0.003), -0.042),
                   (u + (0.003 if u < recess_u else -0.003), 0.052), 0.0010, M["iron"], offset=0.007)
        for v in (-0.038, 0.048):
            panel_cylinder(runner, u, v, 0.0018, 0.0010, M["tin"], segments=12, offset=0.008)

    shutter = B["AP_RecordShutter"]
    plane_prism(shutter, panel_point(recess_u, recess_v, 0.009), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                0.155, 0.031, 0.0008, M["iron"])
    for u in (recess_u - 0.078, recess_u + 0.078):
        panel_line(shutter, (u, recess_v - 0.011), (u, recess_v + 0.011),
                   0.0011, M["steel"], offset=0.010)
    for u in (-0.105, 0.125):
        fastener(shutter, panel_point(u, recess_v, 0.010), M["steel"], axis="Z", radius=0.0013, depth=0.0004)

    wheel_u, wheel_v = -0.105, 0.004
    wheel = B["AP_Wheel"]
    panel_cylinder(wheel, wheel_u, wheel_v, 0.0295, 0.005, M["iron"], segments=64, offset=0.006)
    for index in range(24):
        angle = math.radians(index * 15)
        half_root, half_tip = math.radians(6.5), math.radians(4.1)
        points = []
        for radius, offset in ((0.0285, -half_root), (0.035, -half_tip),
                               (0.035, half_tip), (0.0285, half_root)):
            theta = angle + offset
            points.append((wheel_u + radius * math.cos(theta), wheel_v + radius * math.sin(theta)))
        tooth = M["steel"] if index == 8 else (M["steel"] if index % 2 else M["tin"])
        plane_polygon(wheel, points, PANEL_NORMAL, 0.004, tooth, offset=0.004)
    panel_cylinder(wheel, wheel_u, wheel_v, 0.0105, 0.007, M["brass"], segments=32, offset=0.010)
    panel_cylinder(wheel, wheel_u, wheel_v, 0.0080, 0.0015, M["steel"], segments=32, offset=0.014)
    panel_cylinder(wheel, wheel_u, wheel_v, 0.0030, 0.0010, M["steel"], segments=20, offset=0.015)

    finger = B["AP_Finger"]
    plane_polygon(finger, [(-0.084, -0.004), (-0.055, -0.004), (-0.048, 0.000),
                           (-0.055, 0.004), (-0.084, 0.004)], PANEL_NORMAL, 0.002, M["brass"], offset=0.014)
    panel_cylinder(finger, -0.055, 0.0, 0.0035, 0.002, M["steel"], segments=12, offset=0.016)
    # Captive slider travels 12 mm toward the wheel; its foot clears at rest and meets a tooth at stroke.
    finger.rod(panel_point(-0.058, 0.004, 0.014), panel_point(-0.058, 0.004, 0.008),
               0.0015, M["steel"], segments=12)
    panel_line(finger, (-0.058, 0.004), (-0.054, 0.004), 0.002, M["brass"], offset=0.008, segments=10)
    plane_prism(housing, panel_point(-0.064, 0.004, 0.0055), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                0.018, 0.007, 0.001, M["dark"])
    for v in (0.0005, 0.0075):
        panel_line(housing, (-0.073, v), (-0.055, v), 0.0007, M["steel"], offset=0.0065, segments=8)

    rod = B["AP_Rod"]
    panel_line(rod, (-0.010, -0.035), (0.040, -0.035), 0.0015, M["steel"], offset=0.007)
    for u in (-0.010, 0.040):
        panel_cylinder(housing, u, -0.035, 0.004, 0.008, M["iron"], segments=16, offset=0.005)
    pawl = B["AP_Pawl"]
    panel_cylinder(pawl, wheel_u, 0.041, 0.0032, 0.005, M["steel"], segments=16, offset=0.009)
    panel_line(pawl, (wheel_u, 0.041), (wheel_u + 0.010, 0.030), 0.0022, M["steel"], offset=0.012)
    plane_prism(pawl, panel_point(wheel_u + 0.010, 0.030, 0.013), PANEL_RIGHT, PANEL_UP, PANEL_NORMAL,
                0.008, 0.003, 0.002, M["iron"])

    spring = B["AP_ReturnSpring"]
    spring_points = []
    for step in range(49):
        t = step / 48
        angle = math.tau * 4 * t
        spring_points.append(panel_point(0.045 + 0.018 * t, -0.040 + 0.003 * math.cos(angle),
                                         0.005 + 0.003 * math.sin(angle)))
    for first, second in zip(spring_points, spring_points[1:]):
        spring.rod(first, second, 0.00045, M["steel"], segments=5)
    for point in (spring_points[0], spring_points[-1]):
        spring.cylinder(point, 0.0012, 0.0015, M["steel"], axis="X", segments=8)

    button_u, button_v = 0.110, -0.031
    housing = B["AP_Housing"]
    panel_cylinder(housing, button_u, button_v, 0.0155, 0.002, M["steel"], segments=32, offset=0.006)
    panel_cylinder(housing, button_u, button_v, 0.012, 0.001, M["dark"], segments=32, offset=0.0075)
    button = B["AP_Button"]
    panel_cylinder(button, button_u, button_v, 0.011, 0.004, M["dark_case"], segments=32, offset=0.009)
    panel_cylinder(button, button_u, button_v, 0.0085, 0.001, M["dark_case"], segments=32, offset=0.0115)

    # Front service hardware is independent of the lid: key, repaired bolt, tag, cover and folded tin packing.
    latch = B["AP_Latch"]
    latch.box((-0.120, 0.800, -0.066), (0.066, 0.010, 0.012), M["tin"], bevel=0.0005)
    latch.box((-0.140, 0.806, -0.0582), (0.026, 0.008, 0.004), M["steel"], bevel=0.0004)
    # The fixing plate and its screws stay seated against the cover return while the bolt retracts.
    housing.box((-0.176, 0.811, -0.05585), (0.112, 0.004, 0.002), M["tin"], bevel=0.0003)
    for x in (-0.229, -0.201, -0.122):
        fastener(housing, (x, 0.811, -0.05535), M["steel"], axis="Z", radius=0.0014, depth=0.0010,
                 slot=0.0018)
    latch.box((-0.094, 0.800, -0.071), (0.010, 0.018, 0.018), M["steel"], bevel=0.0005)
    latch.cylinder((-0.120, 0.800, -0.063), 0.007, 0.005, M["iron"], axis="Z", segments=24, bevel=0.00035)
    latch.rod((-0.105, 0.800, -0.064), (-0.035, 0.800, -0.064), 0.0022, M["steel"], segments=10)
    fastener(latch, (-0.148, 0.800, -0.063), M["steel"], axis="Z", radius=0.0022, depth=0.0006)

    key = B["AP_Key"]
    key_pivot = Vector((-0.120, 0.800, -0.060))
    # A single 25 mm, Ø2.8 mm blade runs from the lock collar toward +Z.
    # The 3.5 mm lateral set gives the specified 8° bend and enters the bow's
    # rear loop directly; the longitudinal bow's foremost point is Z=-15 mm.
    blade_back = Vector((-0.120, 0.800, -0.0625))
    blade_tip = Vector((-0.1165, 0.800, -0.0375))
    key.cylinder(key_pivot, 0.0042, 0.0030, M["brass"], axis="Z", segments=24, bevel=0.0004)
    key.rod(blade_back, blade_tip, 0.0014, M["brass"], segments=12)
    bow_centre = Vector((-0.1165, 0.7987, -0.0270))
    rounded_loop(key, bow_centre, 0.014, 0.024, 0.008, 0.018, 0.0026,
                 M["brass"], axis="X", segments=40)
    cam = B["AP_KeyCam"]
    cam.box((-0.120, 0.800, -0.068), (0.020, 0.006, 0.002), M["brass"], bevel=0.0005)
    cam.rod((-0.120, 0.800, -0.069), (-0.137, 0.800, -0.069), 0.0018, M["brass"], segments=8)

    tag = B["AP_ServiceTag"]
    tag.box((-0.060, 0.780, -0.058), (0.155, 0.020, 0.0008), M["tin"], bevel=0.0012)
    tag.rod((-0.135, 0.7715, -0.05745), (0.015, 0.7715, -0.05745),
            0.00022, M["dark"], segments=5)
    fastener(tag, (-0.060, 0.789, -0.05745), M["steel"], axis="Z", radius=0.0010, depth=0.0006)

    cover = B["AP_RepairCover"]
    cover.box((-0.215, 0.800, -0.0535), (0.050, 0.040, 0.001), M["tin"], bevel=0.00045)
    # Six millimetre returns close the shell against the housing wall around the stationary plate.
    for x in (-0.2395, -0.1905):
        cover.box((x, 0.800, -0.057), (0.001, 0.040, 0.006), M["iron"], bevel=0.00035)
    for y in (0.7805, 0.8195):
        cover.box((-0.215, y, -0.057), (0.050, 0.001, 0.006), M["iron"], bevel=0.00035)
    cover.rod((-0.240, 0.781, -0.057), (-0.240, 0.819, -0.057), 0.0011, M["steel"], segments=8)
    cover.box((-0.194, 0.800, -0.054), (0.010, 0.008, 0.008), M["steel"], bevel=0.0005)
    for y in (0.786, 0.814):
        fastener(cover, (-0.221, y, -0.0529), M["brass"], axis="Z", radius=0.0018, depth=0.00055)
    tin = B["AP_TinPacking"]
    tin.box((-0.215, 0.800, -0.05985), (0.034, 0.024, 0.0003), M["tin"], bevel=0.00015)
    tin.box((-0.215, 0.7875, -0.05835), (0.034, 0.003, 0.003), M["tin"], bevel=0.0002)
    tin.box((-0.215, 0.8125, -0.05835), (0.034, 0.003, 0.003), M["tin"], bevel=0.0002)
    for x in (-0.232, -0.198):
        fastener(housing, (x, 0.800, -0.056), M["steel"], axis="Z", radius=0.0018, depth=0.0005)

    papers = B["AP_ServicePapers"]
    papers.box((-0.120, 0.8239, -0.235), (0.070, 0.0006, 0.003), M["steel"], bevel=0.0007)
    for x in (-0.140, -0.100):
        for side in (-1, 1):
            papers.box((x + side * 0.015, 0.8238, -0.235), (0.004, 0.0010, 0.006), M["iron"], bevel=0.0005)
    papers.rod((-0.120, 0.8237, -0.233), (-0.120, 0.8237, -0.222), 0.0009, M["steel"], segments=8)
    order = B["AP_RepairOrder"]
    order.box((-0.140, 0.82375, -0.235), (0.034, 0.0003, 0.020), M["paper"], bevel=0.0002)
    order.box((-0.140, 0.82395, -0.226), (0.034, 0.00015, 0.0007), M["steel"])
    for x, z, width in ((-0.149, -0.231, 0.020), (-0.150, -0.235, 0.019),
                        (-0.148, -0.239, 0.018), (-0.146, -0.243, 0.022)):
        order.box((x, 0.82395, z), (width, 0.00012, 0.0003), M["dark"])
    card = B["AP_ServiceCard"]
    card.box((-0.100, 0.82375, -0.235), (0.034, 0.0003, 0.020), M["paper"], bevel=0.0002)
    card.box((-0.100, 0.82395, -0.226), (0.034, 0.00015, 0.0007), M["steel"])
    for x, z, width in ((-0.109, -0.231, 0.021), (-0.108, -0.235, 0.019),
                        (-0.110, -0.239, 0.018), (-0.107, -0.243, 0.022)):
        card.box((x, 0.82395, z), (width, 0.00012, 0.0003), M["dark"])


def build_door_and_pendant(B, M):
    leaf = B["AP_DoorLeaf"]
    # Recessed joinery is built from rails, stiles and two actual inset fields.
    leaf.box((-1.515, 1.050, -3.951), (0.770, 2.060, 0.034), M["door"], bevel=0.0018)
    for x in (-1.920, -1.110):
        leaf.box((x, 1.050, -3.948), (0.090, 2.100, 0.042), M["door"], bevel=0.002)
    for y in (0.045, 0.505, 1.065, 1.665, 2.055):
        widths = (0.900, 0.900, 0.900, 0.900, 0.900)
        heights = (0.090, 0.070, 0.080, 0.070, 0.090)
        leaf.box((-1.515, y, -3.948), (widths[0], heights[0], 0.042), M["door"], bevel=0.0018)
    for centre_y, height in ((0.785, 0.480), (1.365, 0.520)):
        leaf.box((-1.515, centre_y, -3.936), (0.708, height, 0.008), M["oak_dark"], bevel=0.002)
        leaf.box((-1.515, centre_y, -3.941), (0.672, height - 0.036, 0.004), M["door"], bevel=0.001)
        for x in (-1.871, -1.159):
            leaf.rod((x, centre_y - height / 2 + 0.030, -3.930),
                     (x, centre_y + height / 2 - 0.030, -3.930), 0.00055, M["oak_dark"], segments=5)
    # Three supported hinges, not floating plates. Their barrels seat at the leaf edge.
    for y in (0.22, 1.05, 1.88):
        leaf.box((-1.949, y, -3.932), (0.020, 0.092, 0.006), M["brass"], bevel=0.0007)
        leaf.cylinder((-1.958, y, -3.943), 0.006, 0.096, M["steel"], axis="Y", segments=16)
        for offset in (-0.027, 0.027):
            fastener(leaf, (-1.950, y + offset, -3.927), M["brass"], axis="Z", radius=0.0022, depth=0.0007)
    # A restrained pair of lever handles shares the corridor-door family on both faces.
    for z in (-3.916, -3.982):
        leaf.cylinder((-1.145, 1.010, z), 0.026, 0.005, M["brass"], axis="Z", segments=32, bevel=0.0006)
        leaf.cylinder((-1.145, 1.010, z + (0.004 if z > -3.95 else -0.004)), 0.010, 0.012,
                      M["steel"], axis="Z", segments=24, bevel=0.0005)
        leaf.rod((-1.145, 1.010, z + (0.010 if z > -3.95 else -0.010)),
                 (-1.090, 1.010, z + (0.010 if z > -3.95 else -0.010)), 0.004, M["brass"], segments=12)
        fastener(leaf, (-1.145, 1.010, z + (0.013 if z > -3.95 else -0.013)), M["steel"],
                 axis="Z", radius=0.0022, depth=0.0006)
    latch = B["AP_DoorLatch"]
    latch.box((-1.060, 1.010, -3.948), (0.014, 0.012, 0.010), M["steel"], bevel=0.0005)
    latch.box((-1.103, 1.010, -3.948), (0.070, 0.008, 0.006), M["iron"], bevel=0.0004)
    latch.cylinder((-1.145, 1.010, -3.925), 0.003, 0.010, M["steel"], axis="X", segments=12)

    pendant = B["AP_Pendant"]
    # One 5 mm flex runs from the ceiling canopy to the neck; no visible cone or fake beam.
    pendant.rod((-0.020, 2.650, -0.220), (-0.020, 1.500, -0.220), 0.0027, M["flex"], segments=12)
    pendant.cylinder((-0.020, 2.640, -0.220), 0.025, 0.018, M["iron"], axis="Y", segments=32, bevel=0.001)
    fitting_centre = Vector((-0.020, 1.420, -0.220))
    fitting_tilt = Quaternion(Vector((1, 0, 0)), math.radians(-35))
    pendant.rod((-0.020, 1.500, -0.220), (-0.020, 1.493, -0.252), 0.0027,
                M["flex"], segments=10)
    pendant.fabrication_transform = (fitting_centre, fitting_tilt)
    pendant.cylinder((-0.020, 1.494, -0.220), 0.0125, 0.022, M["steel"], axis="Y", segments=32, bevel=0.0006)
    pendant.cylinder((-0.020, 1.474, -0.220), 0.0125, 0.020, M["brass"], axis="Y", segments=32, bevel=0.0004)
    pendant.fabrication_transform = None

    shade = B["AP_Shade"]
    shade.fabrication_transform = (fitting_centre, fitting_tilt)
    rim = (-0.020, 1.340, -0.220)
    # Pressed shell, 1 mm sheet, open at the mouth; the last section turns into the rolled rim.
    shade.lathe_y(rim, [
        (0.032, 0.160), (0.046, 0.154), (0.078, 0.139), (0.120, 0.106),
        (0.146, 0.038), (0.150, 0.006), (0.149, 0.004),
        (0.145, 0.038), (0.119, 0.105), (0.077, 0.137), (0.045, 0.152), (0.031, 0.158)
    ], M["shade_outer"], segments=64)
    shade.torus(rim, 0.148, 0.002, M["steel"], axis="Y", major_segments=64, minor_segments=10)
    shade.cylinder((-0.020, 1.495, -0.220), 0.031, 0.006, M["iron"], axis="Y", segments=32)
    for angle in range(0, 360, 90):
        theta = math.radians(angle)
        x, z = -0.020 + 0.033 * math.cos(theta), -0.220 + 0.033 * math.sin(theta)
        fastener(shade, (x, 1.491, z), M["steel"], axis="Y", radius=0.0017, depth=0.0005)
    # A small rubbed arc interrupts the otherwise dark rolled edge.
    shade.rod((-0.165, 1.340, -0.220), (-0.142, 1.340, -0.220), 0.00065, M["brass"], segments=6)
    shade.fabrication_transform = None

    lining = B["AP_ShadeLining"]
    lining.fabrication_transform = (fitting_centre, fitting_tilt)
    control = [(0.146, 0.006), (0.142, 0.038), (0.116, 0.104),
               (0.074, 0.136), (0.043, 0.151), (0.030, 0.157)]
    profile = []
    for index in range(25):
        height = 0.006 + (0.157 - 0.006) * index / 24
        for (radius_a, height_a), (radius_b, height_b) in zip(control, control[1:]):
            if height <= height_b + 1e-9:
                radius = radius_a + (radius_b - radius_a) * (height - height_a) / (height_b - height_a)
                profile.append((radius, height))
                break
    lining.lathe_y(rim, profile,
                   [M[f"shade_lining_gradient_{index:02d}"] for index in range(24)], segments=64)
    lining.fabrication_transform = None
    bulb = B["AP_Bulb"]
    bulb.fabrication_transform = (fitting_centre, fitting_tilt)
    bulb.lathe_y((-0.020, 1.420, -0.220), [
        (0.006, -0.021), (0.012, -0.018), (0.017, -0.010), (0.018, 0.000),
        (0.016, 0.012), (0.011, 0.019), (0.004, 0.022), (0.0, 0.022)
    ], M["bulb"], segments=40)
    bulb.fabrication_transform = None


def build_fixed_fittings(B, M):
    # The raised door hardware stays separate from its retracting latch node.
    # The ListCarbon transform and original sheet each meet the refrigerator face under the magnet.
    screen = B["AP_PhoneScreen"]
    screen.box((0.176, 0.772, -0.319), (0.067, 0.0006, 0.138), M["screen"], bevel=0.0005)
    # Table bearing and note clips share the tabletop plane, with no stand-off above the surface.
    B["AP_Table"].box((0.450, 0.762, -0.320), (0.105, 0.004, 0.105), M["iron"], bevel=0.001)
    B["AP_Table"].cylinder((0.450, 0.762, -0.320), 0.024, 0.004, M["steel"], axis="Y", segments=32)


def create_print_material(image_path=None, phone=False):
    material = bpy.data.materials.new("Apartment Phone Lettering" if phone else "Apartment Lettering")
    material.use_nodes = True
    nodes = material.node_tree.nodes
    shader = nodes.get("Principled BSDF")
    shader.inputs["Base Color"].default_value = (1, 1, 1, 1)
    shader.inputs["Roughness"].default_value = 0.88
    if image_path and os.path.isfile(image_path):
        image = bpy.data.images.load(image_path, check_existing=True)
        image.colorspace_settings.name = "sRGB"
        texture = nodes.new("ShaderNodeTexImage")
        texture.name = "External lettering preview"
        texture.image = image
        material.node_tree.links.new(texture.outputs["Color"], shader.inputs["Base Color"])
        material.node_tree.links.new(texture.outputs["Alpha"], shader.inputs["Alpha"])
        if phone:
            emission = shader.inputs.get("Emission Color") or shader.inputs.get("Emission")
            if emission:
                material.node_tree.links.new(texture.outputs["Color"], emission)
            shader.inputs["Emission Strength"].default_value = 0.35
        if hasattr(material, "surface_render_method"):
            material.surface_render_method = "DITHERED"
    return material


def create_list_ink_material(image_path=None):
    material = create_print_material(image_path)
    material.name = "Apartment List Ink"
    shader = material.node_tree.nodes.get("Principled BSDF")
    shader.inputs["Roughness"].default_value = 1.0
    specular = shader.inputs.get("Specular IOR Level")
    if specular:
        specular.default_value = 0.0
    return material


def print_mesh(objects, record, material, cell=None):
    """Create correctly oriented printed faces with Blender lower-left UVs."""
    right, up = rv(record["right"]), rv(record["up"])
    normal = rv(record["normal"])
    if abs(right.length - 1) > 1e-4 or abs(up.length - 1) > 1e-4 or abs(normal.length - 1) > 1e-4:
        raise ValueError(f"Lettering directions must be unit vectors: {record['node']}")
    if (right.cross(up) - normal).length > 1e-4:
        raise ValueError(f"Lettering basis is not right-handed: {record['node']}")
    centre = rv(record["centre"])
    width, height = record["size"]
    if width <= 0 or height <= 0:
        raise ValueError(f"Lettering dimensions must be positive: {record['node']}")
    x, y, cell_width, cell_height = cell or record["cell"]
    atlas_width, atlas_height = 2048.0, 1024.0
    u0, u1 = x / atlas_width, (x + cell_width) / atlas_width
    v_top, v_bottom = 1.0 - y / atlas_height, 1.0 - (y + cell_height) / atlas_height
    points = [centre - right * (width / 2) - up * (height / 2),
              centre + right * (width / 2) - up * (height / 2),
              centre + right * (width / 2) + up * (height / 2),
              centre - right * (width / 2) + up * (height / 2)]
    faces = [(0, 1, 2, 3)]
    if record.get("doubleSided", False):
        back_centre = centre - normal * 0.00036
        back_right = -right
        back_points = [back_centre - back_right * (width / 2) - up * (height / 2),
                       back_centre + back_right * (width / 2) - up * (height / 2),
                       back_centre + back_right * (width / 2) + up * (height / 2),
                       back_centre - back_right * (width / 2) + up * (height / 2)]
        points.extend(back_points)
        faces.append((4, 5, 6, 7))
    mesh = bpy.data.meshes.new(record["node"] + "_Mesh")
    mesh.from_pydata([tuple(bvec(point)) for point in points], [], faces)
    mesh.materials.append(material)
    mesh.update()
    uv = mesh.uv_layers.new(name="UVMap")
    uv_values = [(u0, v_bottom), (u1, v_bottom), (u1, v_top), (u0, v_top)]
    loop_uv_values = uv_values * len(faces)
    for loop, value in zip(mesh.loops, loop_uv_values):
        uv.data[loop.index].uv = value
    mesh.attributes.new("_ATLAS", "FLOAT2", "CORNER").data.foreach_set(
        "vector", [component for value in loop_uv_values for component in value])
    prior = objects.get(record["node"])
    if prior is not None:
        bpy.data.objects.remove(prior, do_unlink=True)
    obj = bpy.data.objects.new(record["node"], mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = objects[record["parent"]]
    obj.location = (0, 0, 0)
    obj.rotation_mode = "QUATERNION"
    obj.rotation_quaternion = (1, 0, 0, 0)
    obj.scale = (1, 1, 1)
    obj["lettering"] = record["text"]
    obj["atlasCell"] = list(cell or record["cell"])
    obj["atlasGroup"] = "lettering"
    obj["bakeRole"] = "dynamic"
    obj["bake"] = "dynamic"
    objects[record["node"]] = obj
    return obj


def add_print_meshes(objects, rig, image_path):
    material = create_print_material(image_path)
    phone_material = create_print_material(image_path, phone=True)
    list_material = create_list_ink_material(image_path)
    for record in rig["lettering"]:
        selected = phone_material if record["node"] == "AP_PrintPhone" else material
        if record["node"] in {"AP_PrintShoppingList", "AP_PrintCarbon"}:
            selected = list_material
        print_mesh(objects, record, selected)
    tin_mark = {
        "node": "AP_PrintTinMark", "parent": "AP_TinPacking",
        "text": "Biscuit tin lithograph",
        "centre": [0, 0, 0.00025],
        "right": list(TIN_MARK_RIGHT), "up": list(TIN_MARK_UP),
        "normal": list(TIN_MARK_NORMAL),
        "size": [0.022, 0.018], "cell": [1680, 430, 300, 300],
    }
    print_mesh(objects, tin_mark, material)


def atlas_unwrap(parts, baked, size, margin_px):
    """Pack one area-weighted chart cell per model node into an external material atlas."""
    settings = bpy.context.scene.tool_settings
    settings.use_uv_select_sync = True
    wanted_of = {obj: {index for index, slot in enumerate(obj.material_slots) if slot.material in baked} for obj in parts}
    areas = {obj: max(sum(poly.area for poly in obj.data.polygons if poly.material_index in wanted_of[obj]), 1e-8) ** 0.62
             for obj in parts}
    total = sum(areas.values())
    minimum = max(16 / size, margin_px / size * 2.0)
    gap = max(2 / size, margin_px / size)
    order = sorted(parts, key=lambda obj: areas[obj], reverse=True)

    def arrange(factor):
        x = y = row = 0.0
        placed = []
        for obj in order:
            side = max(minimum, math.sqrt(areas[obj] / total * 0.7) * factor)
            if x + side > 1.0 + 1e-8:
                x, y, row = 0.0, y + row + gap, 0.0
            if y + side > 1.0 + 1e-8:
                return None
            placed.append((obj, x, y, side))
            x += side + gap
            row = max(row, side)
        return placed

    placed = next((layout for factor in (1.12, 1.08, 1.04, 1.0, 0.97, 0.94, 0.91, 0.88, 0.85, 0.82,
                                         0.79, 0.76, 0.73, 0.70, 0.66, 0.62, 0.58, 0.54, 0.50)
                   if (layout := arrange(factor)) is not None), None)
    if placed is None:
        raise RuntimeError("Could not fit Apartment nodes into a material atlas")
    inset = max(2 / size, min(margin_px, max(4, size // 128)) / size)
    for obj, x, y, side in placed:
        mesh = obj.data
        wanted = wanted_of[obj]
        layer = mesh.uv_layers.get("UVMap") or mesh.uv_layers.new(name="UVMap")
        mesh.uv_layers.active = layer
        layer.active_render = True
        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        bpy.ops.object.mode_set(mode="EDIT")
        work = bmesh.from_edit_mesh(mesh)
        for face in work.faces:
            face.select_set(face.material_index in wanted)
        work.select_flush_mode()
        bmesh.update_edit_mesh(mesh)
        bpy.ops.uv.smart_project(angle_limit=1.15, island_margin=0.0, area_weight=0.0,
                                 correct_aspect=True, scale_to_bounds=False)
        bpy.ops.uv.pack_islands(rotate=True, margin_method="ADD",
                                margin=min(0.02, 3.0 / max(8.0, side * size)), shape_method="AABB")
        bpy.ops.object.mode_set(mode="OBJECT")
        layer = mesh.uv_layers["UVMap"]
        for polygon in mesh.polygons:
            if polygon.material_index not in wanted:
                for loop in polygon.loop_indices:
                    layer.data[loop].uv = (0.0, 0.0)
        loops = [loop for polygon in mesh.polygons if polygon.material_index in wanted for loop in polygon.loop_indices]
        coords = {loop: layer.data[loop].uv.copy() for loop in loops}
        lo_u, hi_u = min(value.x for value in coords.values()), max(value.x for value in coords.values())
        lo_v, hi_v = min(value.y for value in coords.values()), max(value.y for value in coords.values())
        if hi_u - lo_u < 1e-8 or hi_v - lo_v < 1e-8:
            raise RuntimeError(f"UV pack produced a degenerate chart on {obj.name}")
        scale = (side - 2 * inset) / max(hi_u - lo_u, hi_v - lo_v)
        for loop, value in coords.items():
            layer.data[loop].uv = (x + inset + (value.x - lo_u) * scale,
                                   y + inset + (value.y - lo_v) * scale)


def write_webp(source, target):
    cwebp = os.environ.get("CWEBP") or shutil.which("cwebp") or "/opt/homebrew/bin/cwebp"
    result = subprocess.run([cwebp, "-quiet", "-q", "88", "-m", "6", "-sharp_yuv", source, "-o", target])
    if result.returncode or not os.path.isfile(target) or not os.path.getsize(target):
        raise RuntimeError(f"Could not write Apartment atlas: {target}")


def bake_material_atlases(objects, materials):
    """Bake worn propkit materials and ambient occlusion into separate room and fitting atlases."""
    recipe = {material.name: material for material in materials.values()
              if material.name not in {"Apartment opaque glazing", "Apartment inactive phone screen",
                                       "Apartment cool dark glazing", "Apartment pendant braided flex",
                                       "Apartment refrigerator indicator", "Apartment phone standby pip",
                                       "Apartment opal bulb", "Apartment warm ivory shade lining",
                                       "Apartment pendant lining glow", "Apartment pendant lining outer wash",
                                       "Apartment pendant lining inner wash",
                                       "Apartment quiet edge reflection",
                                       "Apartment pendant outer enamel",
                                       "Apartment shadow black", "Apartment visible repair thread"}
              and not material.name.startswith("Apartment pendant lining gradient band ")}
    baked = set(recipe.values())
    groups = {"fittings": [], "room": []}
    for obj in objects:
        if obj.type != "MESH" or obj.name.startswith("AP_Print"):
            continue
        changed = False
        for slot in obj.material_slots:
            if slot.material and slot.material.name in recipe:
                slot.material = recipe[slot.material.name]
                changed = True
        if changed:
            groups["room" if obj.get("atlasGroup") == "room" else "fittings"].append(obj)
    work = os.path.join(bpy.app.tempdir, "apartment-material-atlases")
    os.makedirs(work, exist_ok=True)
    original_setup_cycles = prop_bake.setup_cycles

    def setup_apartment_cycles(samples=64, device="GPU"):
        return original_setup_cycles(samples=samples, device="CPU")

    prop_bake.setup_cycles = setup_apartment_cycles
    try:
        for name, parts in groups.items():
            if not parts:
                raise RuntimeError(f"Apartment {name} atlas has no authored meshes")
            # Keep the two CPU material bakes below the managed endpoint's memory ceiling.
            size = 1024
            print(f"APARTMENT_ATLAS_START {name} nodes={len(parts)} size={size}", flush=True)
            atlas_unwrap(parts, baked, size, margin_px=2 * max(4, size // 128) + 2)
            maps = prop_bake.bake_atlas(parts, size, work, "apartment-" + name,
                                        ao_distance=0.25, samples=24, ao_samples=64, floor=False)
            maps["base"] = maps["base"] * (1.0 - (1.0 - np.clip(maps["ao"], 0.0, 1.0))[..., None] * 0.18)
            paths = prop_bake.save_textures(maps, work, "apartment-" + name, ao_strength=0.5)
            write_webp(paths["basecolor"], os.path.join(ASSET_DIR, f"atlas-apartment-{name}-base.webp"))
            write_webp(paths["orm"], os.path.join(ASSET_DIR, f"atlas-apartment-{name}-orm.webp"))
            del maps
            gc.collect()
            shipping = bpy.data.materials.new("Apartment Atlas " + name.capitalize())
            shipping.use_nodes = True
            shader = shipping.node_tree.nodes.get("Principled BSDF")
            shader.inputs["Base Color"].default_value = (0.10, 0.09, 0.08, 1)
            shader.inputs["Roughness"].default_value = 0.74
            for obj in parts:
                mesh = obj.data
                plain = []
                for slot in obj.material_slots:
                    if slot.material not in baked and slot.material not in plain:
                        plain.append(slot.material)
                mesh_shipping = shipping
                if obj.name == "AP_RecessBack":
                    mesh_shipping = shipping.copy()
                    mesh_shipping.name = "Apartment Atlas Recess Back"
                    recess_shader = mesh_shipping.node_tree.nodes.get("Principled BSDF")
                    if recess_shader:
                        specular = recess_shader.inputs.get("Specular IOR Level")
                        if specular:
                            specular.default_value = 0.03
                kept = [mesh_shipping] + plain
                indices = [0 if slot.material in baked else 1 + plain.index(slot.material) for slot in obj.material_slots]
                moved = [indices[polygon.material_index] for polygon in mesh.polygons]
                mesh.materials.clear()
                for material in kept:
                    mesh.materials.append(material)
                mesh.polygons.foreach_set("material_index", moved)
                mesh.update()
                layer = mesh.uv_layers.get("UVMap")
                if layer is None:
                    raise RuntimeError(f"Missing atlas UVs for {obj.name}")
                values = [0.0] * (2 * len(mesh.loops))
                layer.data.foreach_get("uv", values)
                if mesh.attributes.get("_ATLAS"):
                    mesh.attributes.remove(mesh.attributes["_ATLAS"])
                mesh.attributes.new("_ATLAS", "FLOAT2", "CORNER").data.foreach_set("vector", values)
                obj["atlasGroup"] = name
            print(f"APARTMENT_ATLAS {name} nodes={len(parts)} size={size}", flush=True)
    finally:
        prop_bake.setup_cycles = original_setup_cycles


def set_black_world():
    scene = bpy.context.scene
    if scene.world is None:
        scene.world = bpy.data.worlds.new("Apartment black world")
    scene.world.use_nodes = True
    scene.world.color = (0, 0, 0)
    world = scene.world.node_tree.nodes.get("Background")
    if world is None:
        raise RuntimeError("Apartment black world is missing its Background shader")
    world.inputs["Color"].default_value = (0, 0, 0, 1)
    world.inputs["Strength"].default_value = 0


def setup_lighting(rig):
    scene = bpy.context.scene
    set_black_world()
    lights = list(rig["runtimeLights"]) + list(rig["bakeLights"])
    if len(lights) != len(rig["runtimeLights"]) + len(rig["bakeLights"]) or not lights:
        raise RuntimeError("Apartment review stills require the complete authored light plot")
    for record in lights:
        kind = "SPOT" if record["type"] == "SpotLight" else "POINT"
        data = bpy.data.lights.new(record["name"], kind)
        data.color = tuple(record["colour"])
        data.energy = record["power"]
        data.use_shadow = bool(record["castShadow"])
        data.use_custom_distance = True
        data.cutoff_distance = record["distance"]
        data.shadow_soft_size = 0.035 if record["name"] == "AP_PendantLight" else (0.055 if kind == "SPOT" else 0.09)
        if kind == "SPOT":
            data.spot_size = math.radians(record["angle"])
            data.spot_blend = record.get("penumbra", 1.0)
        obj = bpy.data.objects.new(record["name"], data)
        scene.collection.objects.link(obj)
        obj.location = bvec(record["position"])
        if record.get("target"):
            direction = bvec(rv(record["target"]) - rv(record["position"]))
            obj.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    return lights


def preview_materials(objects):
    """Bind the external atlases for review renders. They are detached again before GLB export."""
    atlases = {}
    for group in ("room", "fittings"):
        base_path = os.path.join(ASSET_DIR, f"atlas-apartment-{group}-base.webp")
        orm_path = os.path.join(ASSET_DIR, f"atlas-apartment-{group}-orm.webp")
        image = bpy.data.images.load(base_path, check_existing=True)
        image.colorspace_settings.name = "sRGB"
        orm = bpy.data.images.load(orm_path, check_existing=True)
        orm.colorspace_settings.name = "Non-Color"
        atlases[group] = (image, orm)
    for obj in objects:
        for material in obj.data.materials if obj.type == "MESH" else ():
            if not material or not material.name.startswith("Apartment Atlas "):
                continue
            group = "room" if material.name.endswith("Room") else "fittings"
            image, orm = atlases[group]
            shader = material.node_tree.nodes.get("Principled BSDF")
            base = material.node_tree.nodes.new("ShaderNodeTexImage")
            base.image = image
            material.node_tree.links.new(base.outputs["Color"], shader.inputs["Base Color"])
            pbr = material.node_tree.nodes.new("ShaderNodeTexImage")
            pbr.image = orm
            separate = material.node_tree.nodes.new("ShaderNodeSeparateColor")
            material.node_tree.links.new(pbr.outputs["Color"], separate.inputs["Color"])
            material.node_tree.links.new(separate.outputs["Green"], shader.inputs["Roughness"])
            material.node_tree.links.new(separate.outputs["Blue"], shader.inputs["Metallic"])


def detach_preview_images():
    print_materials = {"Apartment Lettering", "Apartment Phone Lettering", "Apartment List Ink"}
    for material in bpy.data.materials:
        if not material.use_nodes or not (material.name.startswith("Apartment Atlas ") or material.name in print_materials):
            continue
        tree = material.node_tree
        shader = tree.nodes.get("Principled BSDF")
        for node in list(tree.nodes):
            if node.type in {"TEX_IMAGE", "SEPARATE_COLOR"}:
                tree.nodes.remove(node)
        for link in list(tree.links):
            if link.to_node == shader and link.to_socket.name in {"Base Color", "Roughness", "Metallic"}:
                tree.links.remove(link)
        shader.inputs["Base Color"].default_value = (0.1, 0.09, 0.08, 1)
        shader.inputs["Roughness"].default_value = 0.74
        shader.inputs["Metallic"].default_value = 0.0
    for material in (bpy.data.materials.get("Apartment Lettering"),
                     bpy.data.materials.get("Apartment Phone Lettering")):
        if not material or not material.use_nodes:
            continue
        tree = material.node_tree
        shader = tree.nodes.get("Principled BSDF")
        for node in list(tree.nodes):
            if node.type == "TEX_IMAGE":
                tree.nodes.remove(node)
        for link in list(tree.links):
            if link.to_node == shader and link.to_socket.name in {"Base Color", "Alpha"}:
                tree.links.remove(link)
        shader.inputs["Base Color"].default_value = (1, 1, 1, 1)
        shader.inputs["Alpha"].default_value = 1


def apply_pose(rig, poses):
    for name, value in poses.items():
        obj = bpy.data.objects.get(name)
        joint = rig["pivots"].get(name)
        if not obj or not joint:
            raise RuntimeError(f"Review pose names a node without a physical pivot: {name}")
        if joint["kind"] == "rotate":
            vector = {"X": (1, 0, 0), "Y": (0, 1, 0), "Z": (0, 0, 1)}[joint["axis"]]
            frame_rotation = quat_from_xyzw(joint.get("frameRotation", (0, 0, 0, 1)))
            obj.rotation_mode = "QUATERNION"
            obj.rotation_quaternion = runtime_quat_to_blender(
                frame_rotation @ Quaternion(rv(vector), math.radians(value)))
        else:
            vector = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}[joint["axis"]]
            frame_rotation = quat_from_xyzw(joint.get("frameRotation", (0, 0, 0, 1)))
            obj.location += bvec(frame_rotation @ vector * (value / 1000.0))


def apply_rest_pose(rig):
    transforms = node_transforms(rig)
    names = rig["modelNodes"]["required"] + rig["modelNodes"]["auxiliary"]
    for name in names:
        if name == "AP_Root":
            continue
        obj = bpy.data.objects[name]
        obj.rotation_mode = "QUATERNION"
        obj.location = bvec(transforms[name]["localTranslation"])
        obj.rotation_quaternion = runtime_quat_to_blender(transforms[name]["localRotation"])
        joint = rig["pivots"].get(name)
        if joint and joint["kind"] != "rotate":
            vector = {"X": Vector((1, 0, 0)), "Y": Vector((0, 1, 0)), "Z": Vector((0, 0, 1))}[joint["axis"]]
            frame_rotation = quat_from_xyzw(joint.get("frameRotation", (0, 0, 0, 1)))
            obj.location += bvec(frame_rotation @ vector * (joint["rest"] / 1000.0))


def camera_for(name, screen, rig, resolution, frame_override=None):
    if name in rig["cameras"]:
        frame = rig["cameras"][name][screen]
    elif name in rig["reveals"]:
        frame = rig["reveals"][name][screen]
    else:
        frame = rig["fitFrames"][name][screen]
    if frame_override:
        frame = {**frame, **frame_override}
    camera_data = bpy.data.cameras.new("Review camera " + name + " " + screen)
    camera_data.type = "PERSP"
    camera_data.sensor_fit = "VERTICAL"
    camera_data.sensor_height = 24
    camera_data.lens = 24 / (2 * math.tan(math.radians(frame["fieldOfViewDegrees"]) / 2))
    camera_data.dof.use_dof = False
    camera = bpy.data.objects.new(camera_data.name, camera_data)
    bpy.context.scene.collection.objects.link(camera)
    camera.location = bvec(frame["position"])
    direction = bvec(rv(frame["target"]) - rv(frame["position"]))
    camera.rotation_euler = direction.to_track_quat("-Z", "Y").to_euler()
    if frame.get("verticalPixelOffset"):
        camera.rotation_euler.rotate_axis("X", math.atan2(frame["verticalPixelOffset"], resolution[1] / 2) * -1)
    bpy.context.scene.camera = camera
    return camera


def verify_pendant_recess_ray(rig):
    """Check the open transmitter's direct line from the opal bulb to the tin recess."""
    scene = bpy.context.scene
    apply_rest_pose(rig)
    apply_pose(rig, {
        "AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105,
        "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32,
    })
    bpy.context.view_layer.update()
    bulb = bvec(rv(rig["runtimeLights"][0]["position"]))
    recess = bvec(panel_point(0.035, 0.005, -0.003))
    ray = recess - bulb
    distance = ray.length
    direction = ray.normalized()
    origin = bulb + direction * 0.024
    remaining = max(0.0, distance - 0.004)
    hit, location, _normal, _face, obj, _matrix = scene.ray_cast(
        bpy.context.evaluated_depsgraph_get(), origin, direction, distance=remaining
    )
    target_hit = hit and obj and obj.name == "AP_RecessBack" and (location - recess).length <= 0.005
    if hit and not target_hit:
        print(f"APARTMENT_DIRECT_RAY blocked object={obj.name} distance={distance:.4f} hit={location}", flush=True)
    else:
        print(f"APARTMENT_DIRECT_RAY clear bulb=AP_Bulb recess=AP_RecessBack distance={distance:.4f}", flush=True)
    apply_rest_pose(rig)
    return not hit or target_hit


def render_review_frames(rig, output_dir):
    os.makedirs(output_dir, exist_ok=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.resolution_percentage = 100
    scene.render.film_transparent = False
    scene.render.image_settings.color_depth = "8"
    scene.render.resolution_x, scene.render.resolution_y = 1040, 845
    scene.render.resolution_percentage = 100
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.image_settings.file_format = "PNG"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "Medium High Contrast"
    scene.view_settings.exposure = 1.0
    scene.view_settings.gamma = 1
    scene.render.resolution_percentage = 100
    scene.render.use_file_extension = True
    scene.camera = None
    verify_pendant_recess_ray(rig)
    frame_filter = {item.strip() for item in os.environ.get("APARTMENT_FRAME_FILTER", "").split(",") if item.strip()}
    records = [
        ("table-arrival-desktop", "table", "desktop", (1040, 845), {}),
        ("table-arrival-phone", "table", "phone", (390, 620), {}),
        ("reveal-desktop", "transmitter-reveal", "desktop", (1040, 845),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32, "AP_Wheel": 15}),
        ("reveal-phone", "transmitter-reveal", "phone", (390, 620),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32, "AP_Wheel": 15}),
        ("reveal-found-desktop", "transmitter-reveal", "desktop", (1040, 845),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32, "AP_Wheel": 15, "AP_PhoneRest": 62, "AP_PhoneSleeve": -70}),
        ("reveal-found-phone", "transmitter-reveal", "phone", (390, 620),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32, "AP_Wheel": 15, "AP_PhoneRest": 62, "AP_PhoneSleeve": -70}),
        ("closeup-key-latch", "fit-bent-key", "desktop", (1040, 845),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105}),
        ("closeup-open-mechanism", "fit-transmitter-open", "desktop", (1040, 845),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RecordShutter": 32, "AP_Button": -4, "AP_Finger": 12, "AP_Rod": 12, "AP_Pawl": 9, "AP_Wheel": 15}),
        ("closeup-repair-cover-tin", "fit-repair-cover", "desktop", (1040, 845),
         {"AP_Key": 90, "AP_Latch": -8, "AP_Flap": -105, "AP_StayL": 105, "AP_StayR": 105, "AP_RepairCover": -100}),
        ("closeup-cup-saucer-turned", "saucer-reveal", "desktop", (1040, 845),
         {"AP_CupCradle": 40, "AP_Cup": -40, "AP_CupParallelLink": 40,
          "AP_SaucerTilt": -75, "AP_SaucerCarrier": -60}),
        ("closeup-phone-raised", "fit-phone-sleeve", "desktop", (1040, 845), {"AP_PhoneRest": 62, "AP_PhoneSleeve": -70}),
        ("kitchen-list-open", "fit-shopping-list", "desktop", (1040, 845), {"AP_ListLeaf": 110, "AP_Magnet": 90}),
        ("entry-sofa-cushion-lifted", "entry-sofa", "desktop", (1040, 845), {"AP_Cushion": 65, "AP_SeamFlap": 25}),
        ("closeup-entry-cushion-lifted", "fit-cushion", "desktop", (1040, 845), {"AP_Cushion": 65, "AP_SeamFlap": 25}),
        ("kitchen-wide-desktop", "kitchen", "desktop", (1040, 845), {"AP_ListLeaf": 110, "AP_Magnet": 90}),
        ("kitchen-wide-phone", "kitchen", "phone", (390, 620), {"AP_ListLeaf": 110, "AP_Magnet": 90}),
        ("entry-sofa-wide-desktop", "entry-sofa", "desktop", (1040, 845), {"AP_Cushion": 65, "AP_SeamFlap": 25}),
        ("entry-sofa-wide-phone", "entry-sofa", "phone", (390, 620), {"AP_Cushion": 65, "AP_SeamFlap": 25}),
        ("entry-sofa-seated-desktop", "entry-sofa", "desktop", (1040, 845), {}),
    ]
    for record_index, (filename, view, screen, resolution, poses) in enumerate(records):
        if frame_filter and filename not in frame_filter:
            continue
        if os.environ.get("APARTMENT_REMAINING_ONLY") == "1" and record_index < 6:
            continue
        for obj in bpy.context.scene.objects:
            if obj.type == "CAMERA":
                bpy.data.objects.remove(obj, do_unlink=True)
        for name in rig["modelNodes"]["required"]:
            obj = bpy.data.objects.get(name)
            if obj:
                obj.rotation_mode = "QUATERNION"
                obj.rotation_quaternion = runtime_quat_to_blender(Quaternion())
                joint = rig["pivots"].get(name)
                if joint and joint["kind"] != "rotate":
                    obj.location = bvec(node_transforms(rig)[name]["localTranslation"])
        apply_rest_pose(rig)
        apply_pose(rig, poses)
        phone_print = bpy.data.objects.get("AP_PrintPhone")
        if phone_print:
            phone_print.hide_render = poses.get("AP_PhoneRest", 0) == 0
        screen_material = bpy.data.materials.get("Apartment inactive phone screen")
        screen_shader = screen_material.node_tree.nodes.get("Principled BSDF") if screen_material and screen_material.use_nodes else None
        screen_colour = "#242824" if poses.get("AP_PhoneRest", 0) else "#101312"
        if screen_shader:
            screen_shader.inputs["Base Color"].default_value = (*rgb(screen_colour), 1)
            emission = screen_shader.inputs.get("Emission Color") or screen_shader.inputs.get("Emission")
            if emission:
                emission.default_value = (*rgb(screen_colour), 1)
            screen_shader.inputs["Emission Strength"].default_value = 0.15 if poses.get("AP_PhoneRest", 0) else 1.0
        scene.render.resolution_x, scene.render.resolution_y = resolution
        frame_name = "transmitter-found" if filename.startswith("reveal-found-") else view
        camera_for(frame_name, screen, rig, resolution)
        scene.render.filepath = os.path.join(output_dir, filename + ".png")
        bpy.ops.render.render(write_still=True)
        if screen_shader:
            screen_shader.inputs["Base Color"].default_value = (*rgb("#101312"), 1)
            emission = screen_shader.inputs.get("Emission Color") or screen_shader.inputs.get("Emission")
            if emission:
                emission.default_value = (*rgb("#101312"), 1)
            screen_shader.inputs["Emission Strength"].default_value = 1.0
        bpy.data.objects.remove(scene.camera, do_unlink=True)
        scene.camera = None
        if os.environ.get("APARTMENT_FIRST_REVIEW_ONLY") == "1" and record_index == 5:
            apply_rest_pose(rig)
            return
    turn_frames = {"table-quarter-turn-left", "table-quarter-turn-right"}
    if frame_filter and not frame_filter.intersection(turn_frames):
        apply_rest_pose(rig)
        return
    for station in ("table",):
        for screen, resolution in (("desktop", (1040, 845)),):
            source = rig["cameras"][station][screen]
            pos = rv(source["position"])
            forward = rv(source["target"]) - pos
            source_camera = bvec(forward).to_track_quat("-Z", "Y")
            if source.get("verticalPixelOffset"):
                pitch_offset = math.atan2(source["verticalPixelOffset"], resolution[1] / 2) * -1
                source_camera = source_camera @ Quaternion((1, 0, 0), pitch_offset)
            forward = rvec(source_camera @ Vector((0, 0, -1)))
            for angle, suffix in ((90, "left"), (-90, "right")):
                filename = f"table-quarter-turn-{suffix}"
                if frame_filter and filename not in frame_filter:
                    continue
                apply_rest_pose(rig)
                turned_forward = Quaternion((0, 1, 0), math.radians(angle)) @ forward
                camera_data = bpy.data.cameras.new(f"Review camera {station} {screen} quarter {suffix}")
                camera_data.sensor_fit = "VERTICAL"
                camera_data.sensor_height = 24
                camera_data.lens = 24 / (2 * math.tan(math.radians(source["fieldOfViewDegrees"]) / 2))
                camera = bpy.data.objects.new(camera_data.name, camera_data)
                scene.collection.objects.link(camera)
                camera.location = bvec(pos)
                camera.rotation_euler = bvec(turned_forward).to_track_quat("-Z", "Y").to_euler()
                scene.camera = camera
                scene.render.resolution_x, scene.render.resolution_y = resolution
                filename += ".png"
                scene.render.filepath = os.path.join(output_dir, filename)
                bpy.ops.render.render(write_still=True)
                bpy.data.objects.remove(camera, do_unlink=True)
                scene.camera = None
    apply_rest_pose(rig)


def validate_scene(rig, objects):
    expected = set(rig["modelNodes"]["required"]) | set(rig["modelNodes"]["auxiliary"]) | set(rig["anchors"])
    expected.add("AP_PrintTinMark")
    missing = sorted(expected - set(objects))
    if missing:
        raise RuntimeError("Missing model or anchor nodes: " + ", ".join(missing))
    for child, parent in rig["modelNodes"]["parentContracts"].items():
        obj = bpy.data.objects.get(child)
        if not obj or not obj.parent or obj.parent.name != parent:
            raise RuntimeError(f"Model parent contract mismatch: {child} must follow {parent}")
    for name in rig["modelNodes"]["required"]:
        if name == "AP_Root":
            continue
        obj = bpy.data.objects.get(name)
        if not obj or obj.type != "MESH" or not obj.data.polygons:
            raise RuntimeError(f"Required node has no fabricated fitting: {name}")
    if any(any(value <= 0 for value in obj.scale) for obj in bpy.data.objects):
        raise RuntimeError("Negative or zero scale found")


def build(output_path, render_dir=None, review_blend_path=None):
    if bpy.app.version[:3] != (5, 2, 2):
        raise RuntimeError(f"Apartment source requires Blender 5.2.2, found {bpy.app.version_string}")
    with open(RIG_PATH, "r", encoding="utf-8") as handle:
        rig = json.load(handle)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.render.resolution_x, scene.render.resolution_y = 64, 64
    scene.render.resolution_percentage = 100
    scene.render.fps = 30
    objects, builders = make_builders(rig)
    materials = make_materials()
    global M
    M = materials
    build_room_shell(builders, materials)
    build_table(builders, materials)
    build_kitchen(builders, materials)
    build_soft_furnishings(builders, materials)
    build_phone_bill_and_plate(builders, materials)
    build_cup_set(builders, materials)
    build_transmitter(builders, materials)
    build_door_and_pendant(builders, materials)
    build_fixed_fittings(builders, materials)
    print(f"APARTMENT_STAGE_GEOMETRY nodes={len(builders)}", flush=True)
    for name, builder in builders.items():
        builder.build(objects, rig)
        builder.vertices.clear()
        builder.faces.clear()
        builder.materials.clear()
    gc.collect()
    for name in rig["modelNodes"]["required"] + rig["modelNodes"]["auxiliary"]:
        if name == "AP_Root":
            continue
        obj = objects[name]
        target = action_target(name)
        if target:
            obj["actionTarget"] = target
    create_anchor_nodes(objects, rig)
    lettering_path = os.path.join(ASSET_DIR, "apartment-lettering.png")
    python = os.environ.get("APARTMENT_PYTHON", "/usr/bin/python3")
    subprocess.run([python, os.path.join(HERE, "lettering.py"), RIG_PATH, lettering_path], check=True)
    add_print_meshes(objects, rig, lettering_path)
    apply_rest_pose(rig)
    setup_lighting(rig)
    print("APARTMENT_STAGE_LIGHTING", flush=True)
    for record in rig["runtimeLights"]:
        light = bpy.data.objects.get(record["name"])
        if light:
            light["runtimeLight"] = True
    validate_scene(rig, objects)
    print("APARTMENT_STAGE_ATLASES", flush=True)
    bake_material_atlases(list(bpy.context.scene.objects), materials)
    # The propkit texture bake temporarily uses a white world for emission maps.
    set_black_world()
    if render_dir:
        if review_blend_path:
            os.makedirs(os.path.dirname(os.path.abspath(review_blend_path)), exist_ok=True)
            bpy.ops.wm.save_as_mainfile(filepath=os.path.abspath(review_blend_path))
        preview_materials(list(bpy.context.scene.objects))
        render_review_frames(rig, render_dir)
    detach_preview_images()
    triangles = sum(sum(max(0, len(poly.vertices) - 2) for poly in obj.data.polygons)
                    for obj in bpy.context.scene.objects if obj.type == "MESH")
    draw_calls = sum(max(1, len(obj.data.materials)) for obj in bpy.context.scene.objects
                     if obj.type == "MESH" and obj.data.polygons)
    print(f"APARTMENT_MODEL nodes={len(bpy.context.scene.objects)} drawCalls={draw_calls} triangles={triangles}", flush=True)
    if triangles > rig["budgets"]["maxTriangles"]:
        raise RuntimeError(f"Apartment exceeds triangle budget: {triangles} > {rig['budgets']['maxTriangles']}")
    if draw_calls > rig["budgets"]["maxDrawCalls"]:
        raise RuntimeError(f"Apartment exceeds draw-call budget: {draw_calls} > {rig['budgets']['maxDrawCalls']}")
    for obj in list(bpy.context.scene.objects):
        if obj.type in {"LIGHT", "CAMERA"}:
            bpy.data.objects.remove(obj, do_unlink=True)
    for image in list(bpy.data.images):
        if image.users == 0:
            bpy.data.images.remove(image)
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    bpy.ops.object.select_all(action="SELECT")
    root = bpy.data.objects[rig["modelNodes"]["root"]]
    bpy.context.view_layer.objects.active = root
    bpy.ops.export_scene.gltf(
        filepath=os.path.abspath(output_path), export_format="GLB", export_yup=True,
        export_apply=True, export_extras=True, export_texcoords=False, export_attributes=True,
        export_normals=True, export_materials="EXPORT", export_image_format="AUTO",
    )
    print(f"APARTMENT_SOURCE {os.path.abspath(output_path)}", flush=True)


arguments = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
if arguments and arguments[0] == "--review-only":
    if len(arguments) != 3:
        raise SystemExit("Usage: blender -b --factory-startup --python build.py -- --review-only <review-scene.blend> <review-render-dir>")
    bpy.ops.wm.open_mainfile(filepath=os.path.abspath(arguments[1]))
    with open(RIG_PATH, "r", encoding="utf-8") as handle:
        review_rig = json.load(handle)
    for obj in list(bpy.context.scene.objects):
        if obj.type == "LIGHT":
            bpy.data.objects.remove(obj, do_unlink=True)
    phone_ink = bpy.data.materials.get("Apartment Phone Lettering")
    if phone_ink and phone_ink.use_nodes:
        phone_ink.node_tree.nodes["Principled BSDF"].inputs["Emission Strength"].default_value = 0.35
    screen_material = bpy.data.materials.get("Apartment inactive phone screen")
    if screen_material and screen_material.use_nodes:
        screen_shader = screen_material.node_tree.nodes.get("Principled BSDF")
        if screen_shader:
            screen_shader.inputs["Base Color"].default_value = (*rgb("#101312"), 1)
            emission = screen_shader.inputs.get("Emission Color") or screen_shader.inputs.get("Emission")
            if emission:
                emission.default_value = (*rgb("#101312"), 1)
            screen_shader.inputs["Roughness"].default_value = 0.78
            screen_specular = screen_shader.inputs.get("Specular IOR Level")
            if screen_specular:
                screen_specular.default_value = 0.06
    list_ink = create_list_ink_material(os.path.join(ASSET_DIR, "apartment-lettering.png"))
    for name in ("AP_PrintShoppingList", "AP_PrintCarbon"):
        obj = bpy.data.objects.get(name)
        if obj and obj.type == "MESH":
            obj.data.materials.clear()
            obj.data.materials.append(list_ink)
    setup_lighting(review_rig)
    set_black_world()
    preview_materials(list(bpy.context.scene.objects))
    render_review_frames(review_rig, arguments[2])
    detach_preview_images()
elif arguments:
    build(arguments[0], arguments[1] if len(arguments) > 1 else os.environ.get("APARTMENT_RENDER_DIR"),
          arguments[2] if len(arguments) > 2 else os.environ.get("APARTMENT_REVIEW_BLEND"))
else:
    raise SystemExit("Usage: blender -b --factory-startup --python build.py -- <source.glb> [review-render-dir] [review-scene.blend]")
