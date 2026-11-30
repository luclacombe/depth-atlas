| model | file | backend | download MB | session create ms | first run ms | warm ms | note |
|---|---|---|---|---|---|---|---|
| modnet | onnx/model.onnx | webgpu NCHW | 26 | 331 | 127 | 84 | |
| modnet | onnx/model_fp16.onnx | webgpu NCHW | 13 | 330 | 130 | 74 | |
| birefnet_lite | onnx/model.onnx | webgpu | 224 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| birefnet_lite | onnx/model_fp16.onnx | webgpu | 115 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| birefnet | onnx/model_fp16.onnx | webgpu | 490 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| ben2 | onnx/model_fp16.onnx | webgpu | 219 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/buffer_manager.cc:562 WGP |
| ormbg | onnx/model_fp16.onnx | webgpu | 88 | 377 | 347 | 266 | |
| isnet | onnx/model_fp16.onnx | webgpu | 88 | 399 | 299 | 266 | |
| u2netp | onnx/model.onnx | webgpu | 5 | 347 | 376 | 72 | |
| rmbg14 | onnx/model_fp16.onnx | webgpu | 88 | 494 | 303 | 272 | |
| birefnet_lite | onnx/model.onnx | webgpu big limits | 224 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| birefnet_lite | onnx/model_fp16.onnx | webgpu big limits | 115 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| birefnet | onnx/model_fp16.onnx | webgpu big limits | 490 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/shader_helper.cc:308 Shad |
| ben2 | onnx/model_fp16.onnx | webgpu big limits | 219 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/buffer_manager.cc:562 WGP |
| ben2 | onnx/model_fp16.onnx | webgpu big limits | 219 | | | | fails: /mnt/azure_nvme_temp/_work/1/s/onnxruntime/core/providers/webgpu/buffer_manager.cc:562 WGP |
| metric3ds | onnx/model.onnx | webgpu NCHW | 151 | 550 | 596 | 448 | |
| birefnet_lite | onnx/model_split.onnx | webgpu | 224 | | | | fails: Error: page.evaluate: RuntimeError: Aborted(). Build with -sASSERTIONS for more info.
     |
| birefnet_lite | onnx/model_fp16_split.onnx | webgpu | 115 | | | | fails: std::bad_alloc
    at V (http://localhost:5281/node_modules/onnxruntime-web/dist/ort.webgp |
| birefnet | onnx/model_fp16_split.onnx | webgpu | 490 | | | | fails: std::bad_alloc
    at V (http://localhost:5281/node_modules/onnxruntime-web/dist/ort.webgp |
| birefnet_lite512 | onnx/model.onnx | webgpu | 192 | 1372 | 1109 | 860 | |
| birefnet_lite512 | onnx/model_fp16.onnx | webgpu | 98 | 2680 | 1260 | 777 | |
| birefnet_lite1024w | onnx/model_fp16.onnx | webgpu | 115 | 2491 | 1882 | 1782 | |
| teed | teed.onnx | webgpu | 0 | 282 | 293 | 114 | |
| teed | teed.onnx | wasm | 0 | 239 | 1087 | 739 | |
| dav2s | onnx/model.onnx | webgpu | 99 | 461 | 210 | 159 | |
| dav2s | onnx/model_fp16.onnx | webgpu | 50 | 434 | 160 | 111 | |
| dav2b | onnx/model_fp16.onnx | webgpu | 195 | 515 | 334 | 289 | |
| da3s | onnx/model.onnx | webgpu | 105 | 947 | 905 | 218 | |
| dads | depth/model.onnx | webgpu | 101 | 506 | 686 | 466 | |
| metric3ds | onnx/model.onnx | webgpu | 151 | 642 | 950 | 317 | |
| moge2s | model.onnx | webgpu | 141 | 740 | 921 | 830 | |
| dinov2s | onnx/model.onnx | webgpu | 89 | 409 | 192 | 140 | |
| dinov2s | onnx/model.onnx | wasm | 89 | 402 | 2286 | 2243 | |
| dinov2s | onnx/model_fp16.onnx | webgpu | 44 | 392 | 198 | 89 | |
| dinov2s | onnx/model_fp16.onnx | wasm | 44 | 489 | 2574 | 2414 | |
| dinov3s | onnx/model.onnx | webgpu | 86 | 400 | 299 | 137 | |
| dinov3s | onnx/model.onnx | wasm | 86 | 398 | 1570 | 1503 | |
| modnet | onnx/model_fp16.onnx | wasm | 13 | 326 | 872 | 767 | |
| birefnet_lite | onnx/model_fp16.onnx | wasm | 115 | | | | fails: std::bad_alloc
    at V (http://localhost:5281/node_modules/onnxruntime-web/dist/ort.webgp |
| birefnet_lite1024w | onnx/model_fp16.onnx | wasm | 115 | | | | fails: std::bad_alloc
    at V (http://localhost:5281/node_modules/onnxruntime-web/dist/ort.webgp |
| birefnet_lite512 | onnx/model_fp16.onnx | wasm | 98 | 3683 | 5456 | 4704 | |
| u2netp | onnx/model.onnx | wasm | 5 | 281 | 956 | 893 | |
| isnet | onnx/model_fp16.onnx | wasm | 88 | 364 | 6912 | 6828 | |
| ben2 | onnx/model_fp16.onnx | wasm | 219 | 908 | 42495 | 42232 | |
| rmbg14 | onnx/model_fp16.onnx | wasm | 88 | 425 | 6880 | 6839 | |
| dav2s | onnx/model_fp16.onnx | wasm | 50 | 490 | 2882 | 2851 | |
| da3s | onnx/model.onnx | wasm | 105 | 947 | 2744 | 2666 | |
| dads | depth/model.onnx | wasm | 101 | 456 | 2792 | 2731 | |
| metric3ds | onnx/model.onnx | wasm | 151 | 518 | 4774 | 4698 | |
| moge2s | model.onnx | wasm | 141 | 627 | 11971 | 11873 | |

| model | dtype | input | onnxruntime CPU median ms (6 photos) |
|---|---|---|---|
| modnet | fp32 | default | 128 |
| birefnet_lite | fp32 | default | 7482 |
| birefnet_lite | fp16 | default | 8106 |
| ormbg | fp32 | default | 1052 |
| isnet | fp32 | default | 1024 |
| u2netp | fp32 | default | 142 |
| rmbg14 | fp16 | default | 1041 |
| ben2 | fp16 | default | 7074 |
| dav2s | fp32 | default | 362 |
| dav2b | fp16 | default | 1208 |
| da3s | fp32 | default | 443 |
| dads | fp32 | default | 456 |
| metric3ds | fp32 | default | 662 |
| moge2s | fp32 | default | 1730 |
| dinov2s | fp32 | default | 347 |
| dinov3s | fp32 | default | 242 |
| birefnet | fp16 | default | 14872 |
| dinov2s | fp32 | 1022 | 3330 |
| dinov3s | fp32 | 1024 | 2097 |
| teed | fp32 | default | 396 |
| birefnet_lite512 | fp32 | default | 1002 |
| birefnet_lite512 | fp16 | default | 1042 |
| birefnet_lite1024w | fp16 | default | 6320 |
