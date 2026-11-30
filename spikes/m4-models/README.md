# M4 models spike

Times candidate ONNX models in Chrome (WebGPU and single-threaded WASM, as on GitHub Pages) and checks their
outputs against onnxruntime CPU. Quality is judged in Python by rendering the app's effects (`explore/m4_*.py`).
Findings: [research/M4-effects-models.md](../../research/M4-effects-models.md).

Everything runs on the CC0 portrait `tools/portraits/outdoor-fishmonger.jpg` and the CC0 scenes in `tools/scenes/`.
Weights, inputs, outputs and sheets land in `models/` and `out/` (both gitignored, regenerable).

## Commands

From the repo root. Python uses the `explore/` uv project.

```sh
# 1. weights (about 3.3 GB, pinned revisions in models.json)
python3 spikes/m4-models/scripts/fetch_models.py

# 2. CPU signals + the exact input tensors the browser will use (out/inputs, out/signals)
cd explore
uv run python m4_signals.py modnet:fp32 birefnet_lite:fp32 birefnet_lite:fp16 birefnet ben2 ormbg:fp32 \
  isnet:fp32 u2netp rmbg14 birefnet_lite512:fp32 birefnet_lite512:fp16 birefnet_lite1024w \
  dav2s:fp32 dav2b da3s dads metric3ds:fp32 moge2s dinov2s:fp32 dinov3s dinov2s:fp32@1022 dinov3s:fp32@1024 teed
# optional: the Split/Concat rewrite of the official BiRefNet files (still fails later, see the report)
M=../spikes/m4-models/models
uv run --with onnx==1.19.1 python m4_split_concat.py $M/birefnet_lite/onnx/model_fp16.onnx $M/birefnet_lite/onnx/model_fp16_split.onnx
uv run --with onnx==1.19.1 python m4_split_concat.py $M/birefnet_lite/onnx/model.onnx $M/birefnet_lite/onnx/model_split.onnx
uv run --with onnx==1.19.1 python m4_split_concat.py $M/birefnet/onnx/model_fp16.onnx $M/birefnet/onnx/model_fp16_split.onnx
HF_HUB_DISABLE_XET=1 uv run python m4_marigold.py      # Marigold normals reference (diffusers, MPS, ~1 min/photo)
cd ..

# 3. browser bench (installed Chrome, headless, real Metal WebGPU adapter)
cd spikes/m4-models
npm install && python3 scripts/gen_configs.py
npx vite --port 5281 --strictPort &                    # dev server (ports 5280-5289 for this spike)
for g in fft masks_gpu masks_gpu_big masks_gpu_split masks_gpu_community edges depth_gpu feats masks_wasm depth_wasm; do
  node scripts/run.mjs configs/$g.json results/$g.json
done
cd ../../explore
uv run python m4_compare.py results/masks_gpu.json results/masks_gpu_big.json results/masks_gpu_community.json \
  results/edges.json results/depth_gpu.json results/feats.json
python3 ../spikes/m4-models/scripts/tables.py           # -> results/tables.md

# 4. judge by rendering (local sheets in out/sheets) and the committed contact sheet
uv run python m4_sheets.py masks; uv run python m4_sheets.py depth
uv run python m4_render_models.py depth; uv run python m4_render_models.py masks
uv run python m4_looks.py normals; uv run python m4_looks.py dino
uv run python m4_looks.py sheet                         # -> research/m4/looks.webp
```

## What is measured

- `fetchMs`: reading the file from the local dev server (not a network download; sizes are in the report).
- `createMs`: `InferenceSession.create` from bytes in memory, i.e. a cached load.
- `firstMs`: first run, includes WebGPU shader compilation. `warmMs`: median of the next runs.
- Every run reads the outputs back to the CPU (`getData()`), so times cover the whole inference.
- `node scripts/limits.mjs` prints the adapter's WebGPU limits (Metal: 10 storage buffers per shader stage).
- Chrome 158 headless, `apple / metal-3` adapter with `shader-f16`, Apple M3, onnxruntime-web
  1.31.0-dev.20260914 (the build transformers.js 4.3.2 pins). WASM is one thread (no COOP/COEP on Pages).
- `bigLimits`: the page creates the WebGPU device itself with the adapter's maximum limits and hands it to ORT
  (`ort.env.webgpu.device`). BiRefNet and BEN2 need this (see the report).
