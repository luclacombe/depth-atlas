# Test portraits (public domain / CC0)

Originals downloaded unmodified from Wikimedia Commons on 2026-11-29 (SHA-1 checked against the Commons API). Each licence was checked on the file's own page. All subjects are adults. These are the only images allowed into git as fixtures (see `docs/spec/foundation.md` §6).

| File | Covers | Size | Commons file page | Author | Licence | Accessed |
|---|---|---|---|---|---|---|
| `plain-lindgren.jpg` | plain (dark studio) background, three-quarter pose, crossed arms | 3260 x 4118 | https://commons.wikimedia.org/wiki/File:Kjell_Lindgren_Official_NASA_Portrait_in_2021_(cropped).jpg | NASA / Josh Valcarcel (JSC, 2021-05-07) | Public domain (`PD-USGov-NASA`, work of a US federal employee) | 2026-11-29 |
| `outdoor-fishmonger.jpg` | busy outdoor background (street market, Maracaibo), flat cap, landscape frame | 3765 x 2581 | https://commons.wikimedia.org/wiki/File:Fishmonger_smiling.jpg | Wilfredor (Commons user "The Photographer"), own work, 2013-03-16 | CC0 1.0 (`self|cc-zero`), page also carries `consent|full` | 2026-11-29 |
| `glasses-hammock.jpg` | eyeglasses, flag background, frontal head and shoulders | 3000 x 4000 | https://commons.wikimedia.org/wiki/File:Christina_M._Hammock_portrait.jpg | NASA / Robert Markowitz (JSC2014-E-007974, 2014-01-10) | Public domain (`PD-USGov-NASA`) | 2026-11-29 |

SHA-1:

- `plain-lindgren.jpg` 878e032faed8f85edef0f4b0e5acb317b4378f6e
- `outdoor-fishmonger.jpg` 02e240e820b82b42a8105d32489180ceaeafce10
- `glasses-hammock.jpg` 8d70b051fa71fa4282a96af64cd3250e5979a073

Notes:

- The NASA files show the NASA insignia (meatball logo, patches). That is a trademark matter, not copyright: fine as test fixtures, but do not use them in marketing or in a way that implies NASA endorsement. Same for personality rights: these are identifiable people, so keep them to test/dev use (fixtures, parity goldens), not as promotional imagery for the app.
- Default crop (top-centred square of side `min(W, H)`) frames all three acceptably; the fishmonger is landscape, so its square comes from the centre third.
