"""Headless Blender render of a GLB from several yaw angles, in several looks, plus raw depth/normal passes.

blender -b -P render_glb.py -- <in.glb> <out_dir> [--yaws 0,25,-25] [--front -y] [--res 1024] [--looks tex,clay,matcap,passes]
Looks:
  tex     Workbench, texture/vertex colour, studio light
  clay    Workbench, single colour + cavity
  matcap  Workbench matcap
  passes  Eevee emission override -> <yaw>_normal.exr (camera-space normals) and <yaw>_depth.exr (view z)
"""
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1 :]
glb, out = Path(argv[0]), Path(argv[1])
opts = dict(zip(argv[2::2], argv[3::2]))
yaws = [float(y) for y in opts.get("--yaws", "0,25,-25").split(",")]
res = int(opts.get("--res", 1024))
looks = opts.get("--looks", "tex,clay,matcap,passes").split(",")
front = opts.get("--front", "-y")  # which world axis the subject faces after import
pitch = float(opts.get("--pitch", 0))
zoom = float(opts.get("--zoom", 1.0))
out.mkdir(parents=True, exist_ok=True)

bpy.ops.wm.read_factory_settings(use_empty=True)
if glb.suffix.lower() == ".ply":
    bpy.ops.wm.ply_import(filepath=str(glb))
else:
    bpy.ops.import_scene.gltf(filepath=str(glb))
meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
if not meshes:
    sys.exit("no meshes")

# bounds in world space
pts = [o.matrix_world @ Vector(c) for o in meshes for c in o.bound_box]
lo = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
hi = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
ctr, size = (lo + hi) / 2, (hi - lo)
radius = max(size) * 0.62
frame = opts.get("--frame", "bust")
if frame == "head":  # avatar framing: head + top of shoulders (assumes Z-up after glTF import)
    ctr = Vector((ctr.x, ctr.y, hi.z - 0.36 * size.z))
    radius = max(size) * 0.36

fdir = {"-y": Vector((0, -1, 0)), "y": Vector((0, 1, 0)), "x": Vector((1, 0, 0)), "-x": Vector((-1, 0, 0)),
        "z": Vector((0, 0, 1)), "-z": Vector((0, 0, -1))}[front]
up = Vector((0, 0, 1)) if abs(fdir.z) < 0.9 else Vector((0, 1, 0))

scene = bpy.context.scene
scene.render.resolution_x = scene.render.resolution_y = res
scene.render.film_transparent = True
cam_data = bpy.data.cameras.new("cam")
cam_data.lens = 85
cam = bpy.data.objects.new("cam", cam_data)
scene.collection.objects.link(cam)
scene.camera = cam
fov = 2 * math.atan(cam_data.sensor_width / (2 * cam_data.lens))
dist = radius / math.tan(fov / 2) * 1.05 / zoom


def place(yaw):
    from mathutils import Matrix

    d = Matrix.Rotation(math.radians(yaw), 4, up) @ fdir
    side = d.cross(up).normalized()
    d = Matrix.Rotation(math.radians(pitch), 4, side) @ d
    cam.location = ctr + d * dist
    cam.rotation_euler = (ctr - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam_data.clip_start, cam_data.clip_end = dist * 0.05, dist * 4


def workbench(look):
    scene.render.engine = "BLENDER_WORKBENCH"
    sh = scene.display.shading
    sh.light = "MATCAP" if look == "matcap" else "STUDIO"
    sh.color_type = {"tex": "TEXTURE", "clay": "SINGLE", "matcap": "SINGLE"}[look]
    if look == "tex":
        # vertex-coloured meshes (point-cloud-ish GLBs) have no image texture
        has_tex = any(n.type == "TEX_IMAGE" for o in meshes for s in o.material_slots if s.material and s.material.node_tree
                      for n in s.material.node_tree.nodes)
        if not has_tex and any(o.data.color_attributes for o in meshes):
            sh.color_type = "VERTEX"
    sh.single_color = (0.82, 0.78, 0.72)
    sh.show_cavity = look == "clay"
    if look == "clay":
        sh.cavity_type = "BOTH"
        sh.curvature_ridge_factor = sh.curvature_valley_factor = 1.0
    scene.display_settings.display_device = "sRGB"
    scene.view_settings.view_transform = "Standard"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"


def pass_material(kind):
    m = bpy.data.materials.new(kind)
    m.use_nodes = True
    nt = m.node_tree
    nt.nodes.clear()
    o = nt.nodes.new("ShaderNodeOutputMaterial")
    em = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(em.outputs[0], o.inputs[0])
    if kind == "normal":
        g = nt.nodes.new("ShaderNodeNewGeometry")
        vt = nt.nodes.new("ShaderNodeVectorTransform")
        vt.vector_type, vt.convert_from, vt.convert_to = "NORMAL", "WORLD", "CAMERA"
        nt.links.new(g.outputs["Normal"], vt.inputs[0])
        enc = nt.nodes.new("ShaderNodeVectorMath")  # encode n*0.5+0.5: negative colours get clamped
        enc.operation = "MULTIPLY_ADD"
        enc.inputs[1].default_value = (0.5, 0.5, 0.5)
        enc.inputs[2].default_value = (0.5, 0.5, 0.5)
        nt.links.new(vt.outputs[0], enc.inputs[0])
        nt.links.new(enc.outputs[0], em.inputs["Color"])
    else:
        cd = nt.nodes.new("ShaderNodeCameraData")
        nt.links.new(cd.outputs["View Z Depth"], em.inputs["Color"])
    return m


def passes(tag):
    engines = [e.identifier for e in bpy.types.RenderSettings.bl_rna.properties["engine"].enum_items]
    scene.render.engine = "BLENDER_EEVEE" if "BLENDER_EEVEE" in engines else "BLENDER_EEVEE_NEXT"
    scene.view_settings.view_transform = "Raw" if "Raw" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Standard"
    scene.render.image_settings.file_format = "OPEN_EXR"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "32"
    for kind in ("normal", "depth"):
        vl = scene.view_layers[0]
        vl.material_override = pass_material(kind)
        p = out / f"{tag}_{kind}.exr"
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        import numpy as np  # Blender bundles numpy; save a plain array (top row first) for the Python effects

        im = bpy.data.images.load(str(p))
        px = np.empty(im.size[0] * im.size[1] * 4, np.float32)
        im.pixels.foreach_get(px)
        arr = px.reshape(im.size[1], im.size[0], 4)[::-1].copy()
        if kind == "normal":
            arr[..., :3] = arr[..., :3] * 2 - 1
            arr[..., 2] *= -1  # Blender camera space has +z away; flip so +z faces the camera (+x right, +y up)
        np.save(out / f"{tag}_{kind}.npy", arr)
        bpy.data.images.remove(im)
    scene.view_layers[0].material_override = None


for yaw in yaws:
    place(yaw)
    tag = f"y{int(yaw):+d}"
    for look in looks:
        if look == "passes":
            passes(tag)
        else:
            workbench(look)
            scene.render.filepath = str(out / f"{tag}_{look}.png")
            bpy.ops.render.render(write_still=True)
print("RENDERED", out)
