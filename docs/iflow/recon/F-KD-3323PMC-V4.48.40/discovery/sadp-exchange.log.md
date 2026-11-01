# sadp-exchange (В26, В28): what the terminal answers to key requests
- `exchangecode` (isapi, RSA-1024): no reply in 3 s
- `exchangecode` (pkcs1, RSA-1024): reply in 3 ms, Result=success, Code 172 chars → PKCS#1 type 2, 32 bytes raw
- `exchangecode` (pkcs1, RSA-2048): reply in 5 ms, Result=success, Code 344 chars → PKCS#1 type 2, 32 bytes raw
- `getencryptstring`: reply in 6 ms, Result=success, EncryptString 132 bytes, head `08000000`
- `getencryptstring`: reply in 2 ms, Result=success, EncryptString 132 bytes, head `08000000`, same as the previous request: true
- `getencryptstring_v31`: reply in 3 ms, Result=success, EncryptString 439 bytes, head `76332e31`, tag `reset2_v31`
