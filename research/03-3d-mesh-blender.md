# 3D routes: depth-to-mesh, image-to-3D, face meshes, creative rendering (2026-11-27)

Verified = fetched or seen in search results this session. "(unverified)" = from memory or inference.

## Key finding
For a head-and-shoulders portrait that must read at 40px, a **2.5D depth/normal relief** (monocular depth + normals, one displaced plane) beats full image-to-3D. Hosted image-to-3D invents the back/sides and usually smooths faces into a "game asset" look. A relief keeps the real photo's likeness and sunset colour, runs in-browser, and gives a fixed camera, which is what an avatar needs. Face mesh / FLAME is a secondary route for stylised low-poly, mask and wireframe looks.

## 1. Geometry sources

| Name | Input | Output | Quality on faces | Where | Licence | Link |
|---|---|---|---|---|---|---|
| Depth Anything V2 Small/Base | 1 photo | relative depth (inverse) | Good silhouette and nose/brow ordering, soft fine detail, 8-bit quantisation banding (blur/float fix) | Browser (transformers.js, WebGPU, q4f16) and Python | Small = Apache-2.0; Base/Large/Giant = CC-BY-NC (from memory, check card) | https://huggingface.co/spaces/Xenova/webgpu-realtime-depth-estimation ; https://dev.to/martindelophy/building-cinematic-depth-in-the-browser-with-depth-anything-v2-small-and-webgpu-1k07 |
| Depth Anything 3 (DA3) | 1+ photos | depth, pose, optional 3DGS, GLB/PLY export | Newer, strong; no browser/ONNX route seen. PyTorch+CUDA | Local GPU only | DA3-SMALL/BASE/METRIC-LARGE/MONO-LARGE Apache-2.0; LARGE/GIANT/NESTED CC-BY-NC-4.0 | https://github.com/ByteDance-Seed/Depth-Anything-3 |
| MoGe-3 (fal `microsoft/moge-3`) | 1 photo | metric depth, camera FOV, GLB + PLY | Geometry-focused, true 3D points with FOV so the mesh isn't stretched (quality on faces unverified) | fal.ai hosted | unverified | https://fal.ai/explore/image-to-3d-model-apis |
| MediaPipe Face Landmarker | 1 photo | 478 3D landmarks (468 mesh + 10 iris), 52 blendshapes, optional pose matrix | Very robust, coarse. Gives a clean fixed-topology triangle mesh with UVs, so the photo can be texture-mapped on it. Depth (z) is rough | Browser (WASM/GPU) and Python | Apache-2.0 | https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js ; three.js mask tutorial https://tympanus.net/codrops/2026/09/06/building-a-real-time-3d-face-mask-with-mediapipe-threlte-and-three-js/ |
| DECA / EMOCA / SMIRK (FLAME fitters) | 1 photo | FLAME mesh (5023 verts), pose, expression, detail displacement | Good likeness for shape, decent wrinkles (DECA). Needs FLAME model download (registration) | Local Python (CUDA typical; Mac MPS shaky, unverified) | Code mostly research / non-commercial; FLAME licence is non-commercial (from memory) | SMIRK/DECA GitHub (unverified links) |
| Pixel3DMM (ICLR 2026) | 1 image / video | FLAME fit via predicted normals + UV maps | Current academic best for single-image FLAME; heavy install (Py3.9, CUDA 11.8, PyTorch3D, nvdiffrast) so unlikely on a Mac | Local CUDA only | CC BY-NC 4.0 (verified) | https://github.com/SimonGiebenhain/pixel3dmm ; https://arxiv.org/abs/2505.00615 |
| Pix2NPHM (Dec 2025), KaoLRM (2026) | 1 image | NPHM / FLAME params | Papers claim better than DECA/SMIRK; weights availability unverified | Research | unverified | https://arxiv.org/html/2512.17773v1 ; https://arxiv.org/pdf/2601.12736 |
| TRELLIS.2 (Microsoft, 4B) | 1 image | PBR GLB (O-Voxel) | Very good generic objects/heads, but needs 24GB NVIDIA, Linux. Invents back of head | Local (no on a Mac) or fal `trellis-2` | MIT (verified; nvdiffrast/nvdiffrec have separate licences) | https://github.com/microsoft/TRELLIS.2 |
| TRELLIS v1 (fal `trellis`, `trellis/multi`) | 1 or multi images | GLB | Stylised, lower detail | fal | MIT (unverified for v1) | https://fal.ai/docs/model-api-reference/3d-api/trellis |
| Hunyuan3D 2.1 / v3 / v3.1 pro / rapid (fal `hunyuan3d-v3/image-to-3d`, `hunyuan-3d/v3.1/...`) | 1 image | GLB with PBR | High-res, good faces when photo is clean | fal (hosted use sidesteps self-hosting; v2 listed ~$0.16/gen, prices change) | Tencent Community licence: EU, UK, South Korea excluded for self-hosted weights, MAU cap (verified for 2.1) | https://fal.ai/models/fal-ai/hunyuan3d-v3/image-to-3d/llms.txt ; https://gitserver.onethingai.com/ai-models/Hunyuan3D-2.1/raw/branch/main/LICENSE |
| Tripo H3.1 / P2 (fal `tripo3d/h3.1/image-to-3d`, `tripo3d/p2/image-to-3d`) | 1 image | GLB, PBR optional, tri or quad topology, target face count | Clean topology controls, good for a low-poly bust | fal | Hosted API terms (check) | https://fal.ai/models/tripo3d/h3.1/image-to-3d/llms.txt |
| Rodin v2.5 / fast (fal `hyper3d/rodin/v2.5`), Hyper3D low-poly (`hyper3d/lowpoly/image-to-3d`) | 1 image | GLB, PBR, quad option | Often the most face-faithful of the hosted set (unverified opinion); low-poly endpoint is directly useful | fal (~$0.40/gen listed) | Hosted API terms | https://fal.ai/explore/image-to-3d-model-apis |
| Meshy v6/v7.1 (fal), SAM 3D Objects/Body (fal `sam-3/3d-objects`, `sam-3/3d-body`) | 1 image | GLB / body mesh | Meshy fine, SAM body is for full-body pose, not face detail | fal | Hosted | same catalogue page |

Takeaways: (a) fal.ai now lists ~47 image-to-3D endpoints, so a user key can reach TRELLIS.2, Hunyuan3D v3.1, Tripo H3.1, Rodin 2.5, Meshy 7.1, MoGe-3. All return GLB, which three.js loads natively (GLTFLoader), so the "hosted mesh" node is cheap to build. (b) The best fully-local-in-browser stack is Depth Anything V2 Small + MediaPipe Landmarker. (c) Licence trap: Depth Anything V3 larger models, Pixel3DMM, FLAME and DECA are non-commercial. Fine for a personal avatar, but a problem for an open-source app that bundles them. Stay with Apache/MIT models in the app.

## 2. Technique cards

Scoring: Novelty 1-5, Reads-at-40px 1-5 (5 = reads great). Effort S/M/L. Route: T = three.js, B = Blender, both.

**1. Golden medal / coin relief**
- Looks like: the portrait struck in gold on a circular coin with a raised rim and engraved edge text, sunset light glinting across it. The circular avatar crop is the coin.
- Pipeline: photo -> depth (DA2) -> blur/gamma curve + rim ring -> displaced subdivided disc with normals from depth -> PBR metal (gold, high roughness variation) + HDRI of a warm sunset -> render.
- Geometry: depth. Route: both (T for live, B Cycles for hero shot). Effort S. Novelty 2, 40px 5 (strong silhouette, one hue).
- Ref: DepthForge (Blender add-on, shows the displacement workflow) https://superhivemarket.com/products/depthforge/docs ; three.js depth portrait https://flavioow.github.io/threejs-depth-portrait/

**2. Topographic contour model**
- Looks like: the face as a map, glowing iso-height contour lines over a dark terrain, optionally laser-cut layered cardboard look.
- Pipeline: depth -> quantise to N bands -> either (a) shader: fract(depth*N) with fwidth for anti-aliased lines, lit with normals, or (b) stacked extruded slices each lifted by one step (cardboard).
- Geometry: depth. Route: T (fragment shader only, trivial) + B. Effort S. Novelty 3, 40px 4 (use few thick contours; thin lines vanish).
- Ref: similar GLSL contour technique is standard (fract + fwidth); Codrops depth relighting https://tympanus.net/codrops/?p=119000

**3. Pin-art pinscreen**
- Looks like: thousands of metal pins pushed up by a face, steel with specular glint and dark base.
- Pipeline: depth -> grid sample (e.g. 64x80 pins) -> InstancedMesh of capsules/cylinders, y = depth, colour optional from photo or metal -> top-down 3/4 camera, directional rim light.
- Route: T (InstancedMesh, 5k-20k instances trivial) + B (Cycles with real metals). Effort S. Novelty 2, 40px 3 (needs coarse grid, high contrast).
- Ref: Blender 3D pixels listing https://bazaar.blendernation.com/listing/3d-pixels/

**4. Instanced "pixel city" (cubes/spheres/text)**
- Looks like: the portrait built from cubes whose height = depth and colour = photo, an isometric city skyline of a face. Variant: spheres, or letters ("lucl...") scaled by luminance.
- Pipeline: photo + depth -> grid -> InstancedMesh (colour per instance), orthographic isometric camera, soft shadows.
- Route: T for live; B Geometry Nodes for the instancing on Image Info. Effort S. Novelty 3 (skyline framing), 40px 4.
- Ref: Voxelize any image in GN https://www.blendernation.com/2026/03/07/voxelize-any-image-in-geometry-nodes/ ; Codrops voxel art with three.js https://tympanus.net/codrops/2023/03/28/turning-3d-models-to-voxel-art-with-three-js/ ; digitalproduction image-to-skyscrapers https://digitalproduction.com/2023/04/26/photos-of-skyscrapers-an-asset-with-blender-geometry-nodes/

**5. CT-scan / slice stack (volumetric ghost)**
- Looks like: translucent glowing slices layered through the head like an MRI, edges lit, interior fog.
- Pipeline: depth + alpha mask -> build pseudo-volume (voxel filled from front surface to a thickness), render N additive planes with the photo masked to the depth band, or raymarch the 3D texture.
- Route: T (additive-blended planes, or a 3D texture raymarch shader). B possible but slower. Effort M. Novelty 4, 40px 3 (needs strong glow and a dark background).
- Ref: unverified; common medical-viz shader pattern.

**6. Holographic scanline HUD**
- Looks like: cyan-magenta hologram bust: scanlines, chromatic fringe, wireframe grid, small readout glyphs, flicker.
- Pipeline: depth mesh (or MediaPipe mesh) -> fresnel + scanline shader (additive) + grid lines in object space -> bloom -> circle crop with ring HUD.
- Route: T (custom ShaderMaterial + UnrealBloom). Effort M. Novelty 2 (common), 40px 4 (cyan on dark reads well; contradicts the warm sunset palette unless you recolour to amber "warm hologram").
- Ref: three.js bloom/postprocessing examples (standard).

**7. MediaPipe low-poly crystal mask**
- Looks like: the face as 900 flat-shaded facets, each triangle coloured by the sunset photo underneath, facets faintly glass-refractive.
- Pipeline: landmarks -> 468-vertex canonical mesh with fixed triangulation -> per-face colour sampled from photo at triangle centroid -> flat shading + MeshPhysicalMaterial (transmission) + backdrop gradient.
- Extension: add silhouette/hair as depth-displaced coarse Delaunay of random points + landmark points for a full-head low-poly.
- Route: T (all data from landmarker). Effort M. Novelty 3, 40px 4 (flat facets read well; use fewer than 300).
- Ref: https://tympanus.net/codrops/2026/09/06/building-a-real-time-3d-face-mask-with-mediapipe-threlte-and-three-js/ ; https://developers.google.com/edge/mediapipe/solutions/vision/face_landmarker/web_js

**8. Voronoi-shattered portrait (frozen mid-explosion)**
- Looks like: the face fractured into shards drifting apart along a blast direction, sharp warm light on edges, a few shards tumbling away.
- Pipeline: depth relief mesh -> Voronoi cells (jittered 2D seed points -> Delaunay/Voronoi) -> each cell an extruded shard (thickness from depth) -> displace along radial axis from nose with noise + rotation -> freeze frame. No physics needed to get the still.
- Route: B (GN: Voronoi fracture, see Blender Studio Mikassa) or T (d3-delaunay for 2D Voronoi + extruded shapes, InstancedMesh with per-shard attributes). Effort M. Novelty 4, 40px 4 (silhouette of floating shards is distinctive).
- Ref: https://studio.blender.org/blog/shattered-mikassa-using-the-tools ; https://blenderartists.org/t/zebraheads-doodles-and-noodles/1526392

**9. Metaball / isosurface "liquid metal" face**
- Looks like: a mercury or soft-blob version of the face, smooth blobby surface with chrome reflections (T-1000 portrait).
- Pipeline: depth + mask -> sample surface points -> SDF (sum of Gaussians, or blurred depth volume) -> marching cubes (three.js MarchingCubes / or raymarch in fragment shader) -> chrome material on a warm HDRI.
- Route: T (raymarched SDF in one fragment shader is cheapest; three.js has `MarchingCubes`). B via Remesh/Voxel remesh + smooth. Effort M. Novelty 3, 40px 5 (a chrome blob with sunset reflections is bold and smooth).
- Ref: three.js examples webgl_marchingcubes (unverified URL, stock example).

**10. Carved wood / linocut relief**
- Looks like: portrait carved into a plank, with grain flowing across and chisel-like lines following surface form, matte warm wood.
- Pipeline: depth -> normals -> hatch lines oriented along the depth gradient (contour hatching) used as a height map; wood albedo texture procedural (noise rings); light from a low sunset angle to rake across carvings.
- Route: B Cycles (procedural wood + subsurface) ideal; T possible with parallax-occlusion style shader. Effort M. Novelty 3, 40px 3 (low contrast unless raking light is strong).
- Ref: DepthForge luminance mode for artistic displacement https://superhivemarket.com/products/depthforge/docs

**11. Papercraft layers / paper-cut shadowbox**
- Looks like: 6-10 layers of coloured paper (sunset gradient: deep purple back to orange to cream front) cut to depth bands, casting soft drop shadows on each other.
- Pipeline: depth -> N threshold bands -> each band a flat mask extruded 1 unit, stacked with gaps -> colour per layer from palette -> ambient occlusion/soft shadows (shadow maps) -> slight tilt camera.
- Route: T (layers as planes with alpha-masked textures + shadow mapping) and B. Effort S. Novelty 3, 40px 5 (bold flat colour bands are the best small-size look on this list).
- Ref: layered-paper-art style; no single canonical source (unverified).

**12. Wireframe / point cloud with depth-of-field**
- Looks like: a glowing point-cloud head with bokeh, fading to the dark, stars-like.
- Pipeline: photo + depth -> N points (200k) coloured from the photo -> Points material with size by depth -> bokeh/DoF postprocessing -> slow orbit still.
- Route: T (Points, trivial for 1M points). Effort S. Novelty 2, 40px 3 (sparse points vanish; use large soft points).
- Ref: Codrops depth relighting https://tympanus.net/codrops/?p=119000

**13. Cloth / shrink-wrap drape**
- Looks like: a satin sheet draped over the face so only the form shows, warm folds catching light (veiled bust sculpture).
- Pipeline: depth mesh -> cloth sim over it (Blender cloth) OR fake: heavily blur depth + add high-frequency fold noise, then a silky anisotropic material.
- Route: B (cloth modifier, collision with mesh) for real; T fake via blurred depth + noise normal. Effort M (B), S (fake). Novelty 4, 40px 3 (smooth form reads if silhouette is clear).
- Ref: Blender cloth docs (unverified link); concept art "veiled bust" tradition (unverified).

**14. Glass / low-poly refractive head (3D mesh)**
- Looks like: a transparent glass bust with caustic-like warm light bending through it.
- Pipeline: hosted image-to-3D (TRELLIS.2 / Tripo P2 low face count) or depth-mesh -> decimate -> MeshPhysicalMaterial transmission/IOR/thickness + dispersion -> HDRI.
- Route: T (`transmission`, `thickness`, `dispersion` in MeshPhysicalMaterial) good; B Cycles for true caustics (slow with noise). Effort M. Novelty 2, 40px 4.
- Ref: three.js MeshPhysicalMaterial docs (stock).

**15. Toon outline + cel (ink and sunset)**
- Looks like: bold ink-outline cartoon bust with 3-tone cel shading and a halftone sun behind.
- Pipeline: depth + normals -> post-process edge detection (Sobel on depth and normals) + toon ramp + halftone pass (three.js has HalftoneShader with dot/ellipse/line/square, r183) -> composited.
- Route: T (all screen-space, easy) or B Freestyle. Effort S. Novelty 2, 40px 5.
- Ref: https://discourse.threejs.org/t/create-halftone-effect-with-a-diamond-shape/89585.md ; Blender cartoon shading GN https://studio.blender.org/blog/cartoon-character-shading-with-geometry-nodes

**16. Light painting / long-exposure strands**
- Looks like: the face traced by thousands of glowing flowing ribbons, as though painted with a lightstick (depth gradient flow field).
- Pipeline: depth -> gradient field -> seed 20k streamlines in 3D (follow contour or gradient + noise) -> lines/tubes with additive blending, colour from photo -> bloom.
- Route: T (Line2 / instanced tubes + bloom) and B (curves with emission). Effort M. Novelty 4, 40px 3 (needs thick, few lines; dark bg).
- Ref: unverified (common generative-art technique).

**17. Parallax "living portrait" (wiggle / lenticular)**
- Looks like: portrait that tilts in 3D with the cursor, with a background layer and foreground; for GitHub it must be a static or exported animated APNG/WebP (GitHub avatar supports GIF? unverified).
- Pipeline: photo + depth (+ mask) -> displaced plane or parallax shader -> camera sway.
- Route: T. Effort S. Novelty 2, 40px 3 as still (little 3D read), higher if animated.
- Ref: https://flavioow.github.io/threejs-depth-portrait/ ; Codrops relighting https://tympanus.net/codrops/?p=119000

**18. Depth-driven procedural material (marble veins + subsurface gold cracks)**
- Looks like: portrait as statue where marble veins and gold-filled cracks (kintsugi) follow the form, carved relief at 3/4 light.
- Pipeline: depth -> relief; marble albedo from 3D noise sampled at displaced position; kintsugi via Voronoi edges mask (crack lines) blended to gold metal.
- Route: B Cycles ideal (Voronoi + Noise textures + metallic mask); T with noise in shader is fine. Effort M. Novelty 4, 40px 4 (white marble + gold lines on dark background is high contrast).
- Ref: Voronoi crack-pattern GN thread https://blenderartists.org/t/procedural-voronoi-like-geometry-node/1641809

**19. Hosted-3D turntable freeze (TRELLIS.2/Hunyuan/Tripo to clay render)**
- Looks like: an AI-sculpted clay bust, soft AO lighting, sunset rim light, thumbprint-level surface noise.
- Pipeline: photo -> fal image-to-3D -> GLB -> import -> clay material (rough, subtle noise bump) -> sunset area light -> Cycles/EEVEE render.
- Route: B for polish; T to preview GLB. Effort M, plus API cost. Novelty 2 (very common now), 40px 3. Risk: invented geometry may not look like the user.
- Ref: https://fal.ai/explore/image-to-3d-model-apis

## 3. Browser vs Blender

Live in three.js without pain: relief (1, 2, 11), instancing (3, 4), point clouds (12), MediaPipe mesh (7), toon/halftone (15), glass (14 with transmission), SDF blobs (9), holographic (6), light strands (16), volumetric slices (5). WebGPU/TSL (three.js r17x+/r18x) lets you write node materials and compute for 100k+ instances; WebGL2 is enough for all above.

Blender-only-nice: Cycles caustics and true subsurface, real cloth/rigid-body shatter (13, 8 physics), Freestyle line control, wood/marble with accurate light transport (10, 18). Good for hero render of the final avatar and for exploration; app can approximate.

Practical split: build the app in three.js, and use Blender headless (`blender -b -P`) locally as the "gold standard" comparison render for the 2-3 chosen looks.

### Blender Python outlines (headless)

A. Gold relief medal (card 1, 18)
```
import bpy
# 1 args: photo, depth png (from DA2), out path
bpy.ops.mesh.primitive_grid_add(x_subdivisions=512, y_subdivisions=512, size=2)
obj = bpy.context.object
tex = bpy.data.textures.new("d", 'IMAGE'); tex.image = bpy.data.images.load(depth_png)
m = obj.modifiers.new("disp", 'DISPLACE'); m.texture = tex; m.strength = 0.25; m.mid_level = 0.0
# optional: SUBSURF, then Principled BSDF metallic=1, base_color=gold, roughness driven by Noise/ColorRamp
# world: Sky Texture or HDRI sunset; camera ortho, 3/4 key light
scene.render.engine = 'CYCLES'; scene.cycles.samples = 128; scene.render.resolution_x = scene.render.resolution_y = 1024
bpy.ops.render.render(write_still=True)
```
Why: a displaced grid is the simplest, robust path (Displace modifier needs enough subdivisions; 80.lv walkthrough https://80.lv/articles/turning-a-2d-image-into-a-3d-mesh-in-blender).

B. Instanced pixel city / pins (cards 3, 4)
Geometry Nodes tree built via `bpy.data.node_groups.new('GN','GeometryNodeTree')`: Grid -> Sample Image (Image Texture node, position = grid UV) -> Instance on Points (Cube/Cylinder) with Scale Z = depth * k and Color attribute from photo -> Realize Instances not needed. Python builds nodes with `nodes.new('GeometryNodeInstanceOnPoints')`, etc. Material reads the `Color` attribute via Attribute node. Ref: Image Info instancing walkthrough in the search results (packtpub, blendernation).

C. Voronoi shatter (card 8)
Tool: Geometry Nodes only. Scatter 2D points on the relief (Distribute Points on Faces), assign each face to nearest point (Sample Nearest) -> Split Edges by cell id -> Separate by id -> Transform each piece with Random Value (rotation, offset along (pos - nose) direction * noise). Use Extrude Mesh for thickness. Ref: Blender Studio Mikassa https://studio.blender.org/blog/shattered-mikassa-using-the-tools

## 4. Top 3 picks for a focused first version

1. **Relief engine + material set (cards 1, 2, 11, 18): depth plane -> displaced mesh -> pick material.** One pipeline (DA2 Small in-browser, normals from depth, MeshStandard/Physical shader), five looks swappable by node: gold coin, topographic contours, paper layers, marble-kintsugi, chrome. Why: smallest dependency set (one Apache model), runs live on GitHub Pages, keeps the user's likeness and warm light, and the circular crop is a natural medal. Paper layers and coin both score 5 at 40px.
2. **Voronoi-shattered portrait (card 8)**, optionally with the instanced pixel/shard variant (card 4). Why: highest novelty that still reads small (floating shard silhouette), shares the same depth input, can be done in three.js with d3-delaunay and an InstancedMesh, and Blender GN gives a hero render. Treat as the "wow" node.
3. **Liquid-chrome SDF face (card 9)** (alternative: MediaPipe crystal mask, card 7). Why: smooth bold shape plus sunset reflections reads at 5 at 40px, one fragment shader, no extra model. MediaPipe crystal is the better pick if the user prefers a face-aware, mesh-based node because it adds the second signal type (landmarks), proving the architecture of composable nodes.

Architecture note for the app: signals as typed nodes: `Image`, `Depth`, `Normals`, `Mask`, `Landmarks`, `Mesh(GLB)`. Transforms: blur/gamma/quantise depth, mask-cut, landmark-warp. Renderers: relief, instanced, SDF, shards, points. Hosted GLB (fal) enters as a `Mesh` source node via the user's own key.

## Unverified / to check
- Exact licences of DA2 sizes, TRELLIS v1, fal-hosted endpoint terms, FLAME/DECA/SMIRK links.
- Whether fal's MoGe-3 produces good face meshes (try it).
- GitHub avatar animated formats.
- fal prices change; listing prices quoted were inconsistent across pages.
