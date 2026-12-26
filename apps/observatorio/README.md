# @aguas/observatorio

The public bathing-water record of Florianópolis as a static site: a 3D scene,
a plain 2D map, a table, one page per sampling point and the pages that explain
the method, the audit, the forecast experiment and the proof.

Every mark on screen is a published sample. The site computes nothing about the
water in the browser; it draws what the pipeline wrote.

## Run it

The site reads `public/data`, which is not in Git. Build a data set first, then
copy it in.

```bash
# from the repository root, once
pnpm install

# 1. a data set (synthetic: invented names and values, no download)
cd pipeline && python3 -m aguas build --synthetic && python3 -m aguas audit --synthetic && cd ..

# 2. copy it into the app and draw the share cards
AGUAS_DATA=synthetic pnpm --filter @aguas/observatorio data

# 3. the site
pnpm --filter @aguas/observatorio dev      # http://localhost:3002
pnpm --filter @aguas/observatorio build    # static files in apps/observatorio/out
```

With the real export (`python3 -m aguas fetch && python3 -m aguas build`, see
`pipeline/README.md`), step 2 without `AGUAS_DATA` picks the real bundle.
`scripts/nightly.sh` at the repository root runs the whole chain.

The relief is optional. `pnpm --filter @aguas/observatorio terrain` downloads
one Copernicus GLO-30 tile and the city's bathymetry bands and bakes them into
`data/terrain`; without it the scene draws the points over a flat sheet and the
2D map has no background.

| Variable | Default | Meaning |
|---|---|---|
| `AGUAS_DATA` | `real` if a real bundle exists, else `synthetic` | Which data set `data` copies |
| `NEXT_PUBLIC_STAGE` | `private` | `public` removes the "private version" banner and the `noindex` tag. Leave it alone until the agency and a scientist have seen the site. |
| `NEXT_PUBLIC_BASE_PATH` | empty | Path prefix when the site is not served from `/` |
| `NEXT_PUBLIC_SITE_URL` | empty | Absolute address, used for share-card links |

## What is where

| Path | What |
|---|---|
| `src/app/` | Pages. `/` scene and map, `/tabela/`, `/ponto/<id>/`, `/auditoria/`, `/experimento/`, `/prova/`, `/metodo/`, `/sobre/` |
| `src/scene/` | The 3D scene in plain three.js: `geo.ts` (coordinates, sun), `layers.ts` (relief, record ribbons, status markers and their shaders), `scene.ts` (camera, picking, render loop) |
| `src/components/` | The 2D map, the table, the point card, the samples table with in-page proof checking |
| `src/lib/` | Formatting in Portuguese, the week grid, the strip and the share card |
| `scripts/sync-data.mjs` | Copies a data set into `public/data` |
| `scripts/cards.ts` | Draws one share image per point (1200×630) |
| `scripts/bake-terrain.mjs` | Bakes the relief and the seabed bands |
| `scripts/shots.mjs` | Screenshots of the built site with a headless browser |

## How the scene reads

- The map is in kilometres, north up, heights exaggerated 2.5 times.
- Each point has a **marker** on the ground: a circle when the agency's status
  is PRÓPRIA, a diamond when it is IMPRÓPRIA, an open ring when the point has
  had no sample for eight weeks. The marker's shape and colour come from the
  official status and nothing else.
- Above each point stands its **record**: one cell per week, the present at the
  ground and 2003 at the top, coloured by that week's count (up to 800, above
  800, above 2,000). Yellow lines mark where the laboratory method changed.
- The time bar moves the present. Playing it runs the whole record in about
  sixteen seconds.
- Nothing is animated for atmosphere. The camera and the light move; a data
  element changes only when the data does.

The colours are drawn without tone mapping, so a cell on screen has exactly the
colour in the legend. Software rendering and `?q=low` skip the glow pass.
`?v=2d` opens the 2D map, which shows the same information and works with a
keyboard and a screen reader, as does `/tabela/`.

## Checks

```bash
pnpm --filter @aguas/observatorio typecheck
pnpm --filter @aguas/observatorio test
pnpm --filter @aguas/observatorio build
node apps/observatorio/scripts/shots.mjs / /tabela/ "/?v=2d"    # needs a Chromium build on the machine
```

The screenshots run under software rendering, which proves the scene draws and
says nothing about frame rate. Frame rate on a real GPU and on phones has not
been measured.

## What stays out of Git

`public/data`, `public/cards`, `out` and `shots` are ignored. They hold the
agency's rows or things derived from them, and no licence is stated for that
data. The repository carries code, tests and a synthetic fixture only.
