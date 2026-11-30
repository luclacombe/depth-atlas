| model | backend | dtype | size | download (MB, wire) | cold load incl. download (s) | cached load (ms) | first inference (ms) | warm median (ms) | peak GPU-process footprint (MB) | peak renderer footprint (MB) |
|---|---|---|---|---|---|---|---|---|---|---|
| depth | wasm | fp32 | 518 | 94.5 (+25.7 ORT wasm) | 11.2 | 490.2 | 3001.2 | 2702.3 | 142 | 1701 |
| depth | wasm | fp32 | 1036 | 94.5 (+25.7 ORT wasm) | 11.2 | 490.2 | 23429.9 | 22506.4 | 142 | 1701 |
| depth | wasm | q8 | 518 | 26.0 (+25.7 ORT wasm) | 60.6 | 409 | 2792.1 | 2731.4 | 134 | 1310 |
| depth | wasm | q8 | 1036 | 26.0 (+25.7 ORT wasm) | 60.6 | 409 | 21481.3 | 21367.1 | 134 | 1310 |
| depth | webgpu | fp32 | 518 | 94.5 (+25.7 ORT wasm) | 10.8 | 537.6 | 253.7 | 158.6 | 2888 | 795 |
| depth | webgpu | fp32 | 1036 | 94.5 (+25.7 ORT wasm) | 10.8 | 537.6 | 1743 | 1558.3 | 2888 | 795 |
| depth | webgpu | fp16 | 518 | 47.4 (+25.7 ORT wasm) | 49.0 | 448.8 | 704.3 | 109.3 | 1802 | 649 |
| depth | webgpu | fp16 | 1036 | 47.4 (+25.7 ORT wasm) | 49.0 | 448.8 | 875.6 | 870.4 | 1802 | 649 |
| mask | wasm | fp32 | 512 | 24.7 (+25.7 ORT wasm) | 14.2 | 277.9 | 863.5 | 765 | 171 | 486 |
| mask | wasm | q8 | 512 | 6.3 (+25.7 ORT wasm) | 5.7 | 388.7 | 909.3 | 855.7 | 154 | 447 |
| mask | webgpu | fp32 | 512 | 24.7 (+25.7 ORT wasm) | 10.6 | 331.3 | 497.1 | 78.9 | 500 | 518 |
| mask | webgpu | fp16 | 512 | 12.4 (+25.7 ORT wasm) | 3.1 | 329.8 | 478.2 | 64.9 | 378 | 653 |
| mask | webgpu-NCHW | fp32 | 512 | 24.7 (+25.7 ORT wasm) | 8.1 | 309.5 | 321.1 | 82.1 | 436 | 521 |
| mask | webgpu-NCHW | fp16 | 512 | 12.4 (+25.7 ORT wasm) | 7.9 | 321.1 | 417.5 | 73.4 | 342 | 496 |
| depth | webgpu-NCHW | fp16 | 518 | 47.4 (+25.7 ORT wasm) | 13.4 | 397.1 | 359.6 | 129.7 | 1809 | 655 |
| depth | webgpu-NCHW | fp16 | 1036 | 47.4 (+25.7 ORT wasm) | 13.4 | 397.1 | 911.2 | 901.9 | 1809 | 655 |
| depth | webgpu-NCHW | fp32 | 518 | 94.5 (+25.7 ORT wasm) | 13.4 | 447.4 | 349.9 | 187.1 | 685 | 814 |
| depth | wasm | fp16 | 518 | 47.4 (+25.7 ORT wasm) | 7.7 | 501.6 | 2933.9 | 2833.9 | 138 | 884 |
| mask | wasm | fp16 | 512 | 12.4 (+25.7 ORT wasm) | 5.2 | 313.4 | 821.9 | 773.6 | 138 | 641 |
| depth | wasm (COI, 4 threads) | q8 | 518 | 26.0 (+25.7 ORT wasm) | 72.7 | 427.8 | 1201.9 | 837.5 | 134 | 1239 |
| depth | wasm (COI, 4 threads) | q8 | 1036 | 26.0 (+25.7 ORT wasm) | 72.7 | 427.8 | 7190.6 | 7105.6 | 134 | 1239 |
| depth | wasm (COI, 4 threads) | fp32 | 518 | 94.5 (+25.7 ORT wasm) | 146.9 | 482.9 | 1247.6 | 1010.2 | 132 | 870 |
| mask | wasm (COI, 4 threads) | q8 | 512 | 6.3 (+25.7 ORT wasm) | 8.0 | 377.2 | 421.7 | 302.8 | 135 | 465 |

| source | model | size | plain-lindgren | outdoor-fishmonger | glasses-hammock |
|---|---|---|---|---|---|
| browser wasm fp16 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 0.99999 | r 1.00000 / fg 1.00000 |
| browser wasm fp32 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser wasm q8 | depth | 518 | r 0.99965 / fg 0.99935 | r 0.99953 / fg 0.99689 | r 0.99961 / fg 0.99890 |
| browser webgpu fp16 | depth | 518 | r 0.99994 / fg 0.99995 | r 0.99994 / fg 0.99971 | r 0.99998 / fg 0.99993 |
| browser webgpu fp32 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser webgpunchw fp16 | depth | 518 | r 0.99994 / fg 0.99996 | r 0.99995 / fg 0.99975 | r 0.99998 / fg 0.99993 |
| browser webgpunchw fp32 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| python-cpu fp16 | depth | 518 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| python-cpu q8 | depth | 518 | r 0.99965 / fg 0.99945 | r 0.99948 / fg 0.99635 | r 0.99953 / fg 0.99869 |
| browser wasm fp32 | depth | 1036 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser wasm q8 | depth | 1036 | r 0.99895 / fg 0.99943 | r 0.99969 / fg 0.99844 | r 0.99961 / fg 0.99913 |
| browser webgpu fp16 | depth | 1036 | r 0.99843 / fg 0.99974 | r 0.99957 / fg 0.99841 | r 0.99937 / fg 0.99938 |
| browser webgpu fp32 | depth | 1036 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| browser webgpunchw fp16 | depth | 1036 | r 0.99845 / fg 0.99974 | r 0.99960 / fg 0.99845 | r 0.99938 / fg 0.99935 |
| python-cpu fp16 | depth | 1036 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 | r 1.00000 / fg 1.00000 |
| python-cpu q8 | depth | 1036 | r 0.99905 / fg 0.99945 | r 0.99962 / fg 0.99827 | r 0.99968 / fg 0.99915 |
| browser wasm fp16 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| browser wasm fp32 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| browser wasm q8 | mask | 512 | IoU 0.8067 | IoU 0.9977 | IoU 0.9916 |
| browser webgpu fp16 | mask | 512 | IoU 0.6385 | IoU 0.6838 | IoU 0.7967 |
| browser webgpu fp32 | mask | 512 | IoU 0.6567 | IoU 0.6847 | IoU 0.7982 |
| browser webgpunchw fp16 | mask | 512 | IoU 0.9997 | IoU 1.0000 | IoU 0.9999 |
| browser webgpunchw fp32 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| python-cpu fp16 | mask | 512 | IoU 1.0000 | IoU 1.0000 | IoU 1.0000 |
| python-cpu q8 | mask | 512 | IoU 0.8069 | IoU 0.9978 | IoU 0.9916 |
