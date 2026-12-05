# Political map data (GeoVision 2.11)

Prepared for the **Politics** tab (`js/politics.js`). Geometry is simplified and stored as
encoded polylines (precision 1e-4°, lat/lng order, same codec as `data/railway`).

| File | Content | Source & licence |
|---|---|---|
| `lok-sabha-2024.json` | 543 constituencies, all candidates (top 8 kept), votes, shares, margins, NOTA, alliance; party table | Election Commission of India results (results.eci.gov.in), CSV compiled by [arjunswaj/elections](https://github.com/arjunswaj/elections). Alliances = NDA / INDIA partners as contested in 2024. |
| `vidhan-sabha.json` | ~4,100 assembly seats: latest general election of each state (2022–2026), bye-elections → sitting MLA, top 6 candidates, turnout, electors | [Indian Assembly Election Map](https://garudadevdataservices.github.io/indian_mlas/) dataset (`raw_data/india_asm.xlsx`), ECI results |
| `geo-ac.json` | Assembly constituency polygons (+ “not available” gap polygons) | same project (`raw_data/india_asm.geojson`, derived from ECI / DataMeet maps) |
| `geo-pc.json` | Parliamentary constituencies — dissolved from the assembly map; UTs and gap-filled seats from DataMeet `india_pc_2019_simplified` | [DataMeet maps](https://github.com/datameet/maps) (CC0 / CC BY-SA 2.5 IN) |
| `geo-states.json` | States & UTs dissolved from the constituencies | derived |
| `geo-india.json` | India outline (Survey of India) | DataMeet `Country/india-soi.geojson` (CC BY 4.0) |
| `geo-districts.json` | Districts, Census 2011 boundaries | DataMeet `Districts/Census_2011` (CC BY 2.5 IN) |

Known limitations: Assam (2023 delimitation) — Lok Sabha seats drawn on predecessor shapes,
assembly results not mapped; ~40 urban areas without assembly polygons in the source;
districts are 2011 boundaries. Panchayat / ward boundaries are not bundled — use
*Local bodies…* with your own boundaries and results.

Rebuild: the preparation scripts are not part of the site; regenerate from the sources above.
