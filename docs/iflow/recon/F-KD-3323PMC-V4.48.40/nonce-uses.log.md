# nonce-uses (15 requests, one every 1500 ms, pre-emptive auth)
- request 1: HTTP 200, nc=1, new challenges 1 (stale=false, same nonce as before: false)
- request 2: HTTP 200, nc=2, new challenges 0
- request 3: HTTP 401, nc=3, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 4: HTTP 401, nc=4, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 5: HTTP 401, nc=5, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 6: HTTP 401, nc=6, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 7: HTTP 401, nc=7, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 8: HTTP 401, nc=8, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 9: HTTP 401, nc=9, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 10: HTTP 401, nc=10, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 11: HTTP 401, nc=11, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 12: HTTP 401, nc=12, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 13: HTTP 401, nc=13, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 14: HTTP 401, nc=14, new challenges 0
  - immediately, brand-new context: HTTP 200
- request 15: HTTP 401, nc=15, new challenges 0
  - immediately, brand-new context: HTTP 200
reuse after 1000 ms: 200 (new challenges 0)
reuse after 2000 ms: 200 (new challenges 0)
reuse after 2500 ms: 200 (new challenges 0)
reuse after 2900 ms: 200 (new challenges 0)
reuse after 3200 ms: 401 (new challenges 0)
reuse after 4000 ms: 401 (new challenges 0)
reuse after 8000 ms: 401 (new challenges 0)
every 1 s on one nonce: 200,200,401,401,401,401,401,401
