# fal.ai models worth trying for portrait-lab

Source: fal catalog (1413 endpoints), filtered to image-to-image, vision, image-to-video, video-to-video, text-to-3d (image-to-3d, 3d-to-3d, worlds skipped). Schemas and prices confirmed from each model's llms.txt. No model endpoints were called.

Prices are as listed on 2026-11-27. "Per MP" means per megapixel.

## Ranked table

| # | endpoint_id | What it does | Price | Why interesting | Pipeline idea |
|---|---|---|---|---|---|
| 1 | fal-ai/patina | From one image, predicts basecolor (albedo), normal, roughness, metalness and height maps in one call. Input: image_url, optional maps list. | $0.01 + $0.01 per MP per map; all 5 maps at 1MP = $0.06 | Real intrinsic decomposition plus normals in one request. Albedo has the lighting removed, which makes band and moire effects look cleaner. Built for materials, so faces may look odd, which is the fun part. | albedo -> contour bands; normal map -> Python relight with a moving light -> frame grid; height -> moire |
| 2 | speridlabs/iris-z | Depth from a single image. Returns a colorized map AND a float32 log-depth array at input resolution. Optional multi-seed ensemble (up to 10). | $0.01 per ensemble member | The raw float array is the real prize: exact numeric depth for iso-contours, Blender displacement, or splat seeds. A $0.10 ensemble gives very clean depth. | float depth -> contour lines / bands in numpy; depth -> displaced Blender mesh |
| 3 | fal-ai/marigold-v2 | Diffusion-based depth model. The output type setting offers depth, see-through-depth, normals, albedo. Input: image_url. | $0.03 per image | Depth, normals and albedo from one model, so the three are consistent with each other. Caveat: the doc says the depth output is a colorized (Spectral) PNG, not raw floats. The see-through-depth mode is odd and good for weird looks. | normals -> matcap/moire; albedo -> halftone; see-through-depth -> glitchy layered contour art |
| 4 | minimax/h3-max/camera-controls | Single image to video with keyframed camera orbit, elevation and distance. Also accepts camera_poses (for example sampled from a Blender camera). | $0.05/0.08/0.16 per second at 480/768/1080p (standard from Nov 16, 2026; promo rates lower earlier) | Direct "orbit video" for novel views of the face. Custom camera path means a Blender-matched orbit. Generative, so geometry will drift a bit. | orbit video -> extract frames -> contact sheet / depth per frame; frames -> splat training |
| 5 | fal-ai/vggt-1b | Takes multiple images or a video, returns per-frame depth maps, camera poses (extrinsics, intrinsics) and a colored point cloud. | $0.000975 per compute second (very cheap) | Closes the loop for a splat pipeline: orbit video in, camera poses and point cloud out. Point cloud can be rendered as dots or splats in Python. | orbit video (#4) -> VGGT -> point cloud -> custom dot/splat render |
| 6 | fal-ai/qwen-image-edit-plus-lora-gallery/multiple-angles | Camera control (rotate left/right, move forward, vertical angle, wide lens) via LoRA. Input: image_urls. | $0.035 per MP | Cheap still-image novel views, no video needed. Good for a 3x3 turntable grid. | one portrait -> 9 angles -> depth on each -> grid |
| 7 | fal-ai/iclight-v2 | Relight a photo and optionally change the background from a text description of lighting. Has mask input. | $0.10 per MP | Relighting gives strong directional shading, which drives normals/moire/band looks. | relight (hard side light) -> contour bands or moire |
| 8 | bria/fibo-edit/relight | Structured text relighting, trained on licensed data. | $0.04 per image | Cheaper relight, safe licensing for an open-source app. | relight -> normals -> moire |
| 9 | hitem3d/hi3d/image-to-relief | Single image to a 3D relief depth map. Optional background removal. | $0.20 per generation | Relief-style depth made for carving/displacement. Pricey for what it gives. | relief -> Blender displace -> orthographic render |
| 10 | fal-ai/image-preprocessors/teed | TEED edge detection. | $0 listed (compute seconds) | Crisp thin edges, good for line-art looks. Siblings: lineart, hed, mlsd (line segments), all $0 listed. | edges -> plotter-style lines / distance-field bands |
| 11 | fal-ai/imageutils/marigold-depth, fal-ai/image-preprocessors/depth-anything/v2, imageutils/depth (MiDaS), image-preprocessors/zoe | Older classic depth estimators. | $0 listed | Free-looking fallbacks and a way to compare depth models for variety. Outputs are 8-bit images. | depth -> bands |
| 12 | fal-ai/birefnet/v2, fal-ai/sam-3/image | Matting / promptable segmentation. SAM 3 is $0.005 per request. | birefnet shows $0 per compute second | Clean subject mask for the square crop, and masks to apply different effects to hair, face and background. | mask -> per-region effect (bands on face, moire on hair) |
| 13 | fal-ai/seedvr/upscale/image | SeedVR2 upscaler. | $0.001 per MP | Almost free. Adds fine texture before an effect pass. | upscale -> halftone / moire |
| 14 | fal-ai/dwpose | Pose and face/hand keypoints as an image. | $0.0006 per compute second | Keypoint skeleton overlay is a quick "ML vision" look. | skeleton drawn over depth bands |
| 15 | bytedance/seedream/v5.5/layerize | Splits an image into a base plus separate PNG layers. | $0.03 per output image plus $0.012 input | Layers could be parallax-shifted for an animated avatar. Layer quality on a face is unknown. | layers -> parallax loop |
| 16 | fal-ai/motion-to-code/glsl | From a prompt, image or video, writes a looping GLSL shader and renders it. | $0.20 to $0.30 per second, 5 second minimum (about $1 to $1.50 minimum) | Odd and mathematical; a generative shader loop. Worth one test, not a core tool. | shader loop as animated background |

## Best 5 to try first

1. **fal-ai/patina** ($0.06): albedo, normal, roughness and height in one call. This is the "intrinsic decomposition" the project wants, and it feeds bands and moire directly.
2. **speridlabs/iris-z** ($0.01 to $0.10): raw float depth. Everything numeric (contours, displacement, splat seeding) works better from floats than from an 8-bit picture.
3. **fal-ai/marigold-v2** ($0.03): normals and albedo from the same model, plus the odd see-through-depth mode. Compare against Patina.
4. **minimax/h3-max/camera-controls** (about $0.4 for 5 seconds at 768p): orbit video for novel views, with the option to feed a Blender camera path.
5. **fal-ai/vggt-1b** (a few cents): turns the orbit video into camera poses, depth and a point cloud for a custom splat or dot render.

Cheap fallback if the orbit video drifts: multiple-angles (#6).

## Licensing and proxy notes

- The catalog lists license_type as "commercial" for almost everything and "None" for the older preprocessors and imageutils models. No endpoint in my shortlist is flagged non-commercial in the catalog.
- The upstream Marigold repo (linked from the imageutils/marigold-depth page) has its own LICENSE file. Marigold V1 weights were released under an open licence, but check the V1 and V2 licences before shipping them inside an open-source app. I did not verify this.
- Vendor-backed or proxied: minimax/h3-max (MiniMax), bytedance/seedream (ByteDance), topaz/* (Topaz Labs), pixelcut/* (Pixelcut), bria/* (Bria, own models, trained on licensed data), openai/gpt-image-* (OpenAI, not in the shortlist). These run on fal, but the models and terms belong to the vendor.
- Marigold V2 is described as built on Qwen-Image-Edit, so Qwen's terms may apply as well.
- The "$0 per compute seconds" prices on the preprocessors and birefnet look like placeholders, not necessarily free. Check the first invoice.
- minimax camera-controls prices had promotional rates that ended Nov 15, 2026. Standard rates are used above.
