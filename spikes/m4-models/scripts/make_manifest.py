"""Write models.json (repo, pinned revision, files) from scripts/revisions.txt. Run once; models.json is committed."""
import json
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
rev = dict(l.split() for l in (ROOT / "scripts/revisions.txt").read_text().splitlines() if l.strip())
c, p = ["config.json"], ["preprocessor_config.json"]
M = {
    # segmentation / matting
    "modnet": ("Xenova/modnet", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "birefnet_lite": ("onnx-community/BiRefNet_lite-ONNX", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "birefnet_lite512": ("studioludens/birefnet-lite-512", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "birefnet_lite1024w": ("jiabins0303/birefnet-lite-1024-webgpu", ["onnx/model_fp16.onnx"] + c + p),
    "birefnet": ("onnx-community/BiRefNet-ONNX", ["onnx/model_fp16.onnx"] + c + p),
    "ben2": ("onnx-community/BEN2-ONNX", ["onnx/model_fp16.onnx"] + c + p),
    "ormbg": ("onnx-community/ormbg-ONNX", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "isnet": ("imgly/isnet-general-onnx", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "u2netp": ("BritishWerewolf/U-2-Netp", ["onnx/model.onnx"] + c + p),
    "rmbg14": ("briaai/RMBG-1.4", ["onnx/model_fp16.onnx"] + c + p),
    # depth (and normals)
    "dav2s": ("onnx-community/depth-anything-v2-small", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "dav2b": ("onnx-community/depth-anything-v2-base", ["onnx/model_fp16.onnx"] + c + p),
    "da3s": ("onnx-community/depth-anything-v3-small", ["onnx/model.onnx", "onnx/model.onnx_data"] + c),
    "dads": ("open-noodle/distill-any-depth-small", ["depth/model.onnx"] + c),
    "metric3ds": ("onnx-community/metric3d-vit-small", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "moge2s": ("Ruicheng/moge-2-vits-normal-onnx", ["model.onnx"]),
    # edges (line art)
    "teed": ("Shaboomi/teed-onnx", ["teed.onnx"]),
    # features
    "dinov2s": ("onnx-community/dinov2-small", ["onnx/model.onnx", "onnx/model_fp16.onnx"] + c + p),
    "dinov3s": ("onnx-community/dinov3-vits16-pretrain-lvd1689m-ONNX", ["onnx/model.onnx", "onnx/model.onnx_data"] + c + p),
}
out = {k: {"repo": r, "rev": rev[r], "files": f} for k, (r, f) in M.items()}
(ROOT / "models.json").write_text(json.dumps(out, indent=1) + "\n")
print(len(out), "models")
