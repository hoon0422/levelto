# LevelTO — Design Guide

How the Figma design system maps to this codebase. Read it before touching UI.

- **Figma file:** `ORw1YJb3IWpfmugIqTGxsP` (LevelTO)
  - Design System (v1.0, 30 Nov 2026): node `142:19254` (sheet `142:19255`, Slope system board `142:19254` right side)
  - Screens: node `132:4019` (desktop A1–A8, phone M1–M5, sheets, map states)
  - Place details: A4 `142:16297`, M4 `142:14587`
- **Font:** Inter only (`next/font`, variable `--font-inter`).
- **Rule:** use the role, not the hex. Never type a hex value in a component when a token exists.

## 1. Colour tokens

Tokens are CSS variables on `:root` in `src/app/globals.css` and are exposed to Tailwind through `@theme inline`.

| Role             | Variable                                                                 | Hex                                                         | Tailwind class                       | Used for                                        |
| ---------------- | ------------------------------------------------------------------------ | ----------------------------------------------------------- | ------------------------------------ | ----------------------------------------------- |
| Primary          | `--brand`                                                                | `#5654C4`                                                   | `bg-brand` `text-brand`              | Primary button, links, toggle, selected bar     |
| Hover            | `--brand-hover`                                                          | `#4946AD`                                                   | `hover:bg-brand-hover`               | Primary button hover                            |
| Pressed          | `--brand-pressed`                                                        | `#353468`                                                   | `active:bg-brand-pressed`            | Pressed, selected pin, route edge               |
| Focus ring       | `--brand-focus`                                                          | `#7166D4`                                                   | `outline-brand-focus`                | Keyboard focus outline                          |
| Selected surface | `--surface-selected`                                                     | `#F1F0F9`                                                   | `bg-surface-selected`                | Selected card, highlighted suggestion           |
| Text             | `--text`                                                                 | `#20202B`                                                   | `text-text`                          | Titles, body, icons                             |
| Text secondary   | `--text-secondary`                                                       | `#595968`                                                   | `text-text-secondary`                | Meta, supporting lines                          |
| Placeholder      | `--text-placeholder`                                                     | `#686875`                                                   | `placeholder:text-text-placeholder`  | Input placeholder                               |
| On brand         | `--text-on-brand`                                                        | `#FFFFFF`                                                   | `text-text-on-brand`                 | Text on primary                                 |
| Screen           | `--bg`                                                                   | `#F5F5F8`                                                   | `bg-bg`                              | Home sheet and panel                            |
| Card             | `--surface`                                                              | `#FFFFFF`                                                   | `bg-surface`                         | Sheets, cards, inputs                           |
| Neutral surface  | `--surface-neutral`                                                      | `#F0EFF5`                                                   | `bg-surface-neutral`                 | Icon buttons (save, share)                      |
| Track            | `--surface-track`                                                        | `#ECECF2`                                                   | `bg-surface-track`                   | Slider track, empty star                        |
| Divider          | `--border-ds`                                                            | `#DADAE4`                                                   | `border-line`                        | Dividers, outline button, chip outline, grabber |
| Control border   | `--border-control`                                                       | `#777785`                                                   | `border-line-control`                | Inputs, checkbox, unselected radio              |
| Status yes       | `--status-yes` / `-bg`                                                   | `#1F6F82` / `#DFEEF1`                                       | `text-status-yes` `bg-status-yes-bg` | Accessible chip                                 |
| Status no        | `--status-no` / `-bg`                                                    | `#B63C32` / `#FAE4E2`                                       | `text-status-no` `bg-status-no-bg`   | Not accessible chip, saved heart                |
| Status caution   | `--status-caution` / `-bg`                                               | `#80520C` / `#F0EAE2`                                       | `text-status-caution`                | "1 possible stair" chip                         |
| Categories       | `--cat-cafe` `-restaurant` `-pharmacy` `-washroom` `-library` `-transit` | `#C9782A` `#DB493B` `#199E6B` `#3476F6` `#895AD4` `#288CA3` | `bg-cat-*`                           | Category icon circles                           |
| Rating star      | `--rating`                                                               | `#F2BE38`                                                   | `text-rating`                        | Filled star (empty `#DADAE4`)                   |
| Slope            | `--slope-flat` `-gentle` `-steep` `-very-steep`                          | `#5654C4` `#FFB700` `#FF8A2A` `#DB493B`                     | —                                    | Route line, legend, slope labels only           |
| Route            | `--route-blocked` / `--route-other`                                      | `#DB493B` / `#DBD8FA`                                       | —                                    | Not passable dashes / unselected route          |

Contrast (from the spec): white on brand 6.1:1, secondary text 6.9:1, placeholder 5.5:1, status yes 4.8:1, status no 4.7:1.

## 2. Typography

Inter. Format: weight size/line-height, letter-spacing. Colour is `text-text` unless noted.
There are no CSS variables for type yet; components use Tailwind utilities that match the table.

| Token        | Spec                          | Used for                                 |
| ------------ | ----------------------------- | ---------------------------------------- |
| title-lg     | 600 20/24                     | Place name                               |
| title        | 600 17/24, −0.08%             | Card titles, route names, travel time    |
| heading      | 500 16/auto, −0.45px          | Section headings, search text            |
| button       | 600 16/20                     | Button labels                            |
| input        | 400 16/24                     | Input text                               |
| body-strong  | 600 14/20, −0.08px            | List and step titles, text links (brand) |
| body         | 500 14/24, −0.23%, secondary  | Info rows, addresses                     |
| body-regular | 400 14/20, −0.08px            | Form and checkbox labels                 |
| meta         | 400 13/20, −0.23px, secondary | Supporting lines                         |
| meta-strong  | 500 13/20, −0.23px            | Times in lists, slope values             |
| note         | 600 13/20, −0.23px, brand     | Notes under a step                       |
| chip         | 500 13/auto, −0.08px          | Chips, category labels                   |
| caption      | 400 12/auto, secondary        | Ratings, legend ranges, "Within 1 km"    |
| badge        | 700 12/auto, white            | List number badge                        |

Gotcha: body line-height is inherited as 1.5. Where the spec says `auto`, add `leading-[normal]`.

## 3. Spacing, shape, elevation

- **Steps:** 2, 4, 6, 8, 10, 12, 16, 20, 25.
- Sheet and panel side padding **25**. Home sheet side padding **20**. Floating search margin **16**.
- Section: padding-top 10, padding-bottom 16, 1px divider below. Blocks inside a section: 16.
- Title to supporting line 6. Chip to chip 6. Rows in an info list 4. Icon (20) to text 20.
- Buttons: height 50, gap 10. Chips: height 26, padding 4/8. Inputs: height 44, padding 10/14.
- **Radius:** 4 checkbox and info box · 8 buttons and inputs · 10 suggestion list and legend · 16 category tile · 20 sheet top corners · full for search bar, chips, badges.
- **Elevation:** `shadow-sheet` `0 -2px 16px rgba(15,23,41,.12)` (phone sheet) · `shadow-floating` `0 2px 12px rgba(15,23,41,.14)` (search bar, back button, legend) · `shadow-panel` (desktop side panel).

## 4. Components

Spec first, then where it lives in code.

| Component               | Spec                                                                                           | Code                                                  |
| ----------------------- | ---------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Primary button          | h50, r8, padding 10/16, `bg-brand`, 20px icon, gap 8. Hover/pressed/focus use the brand tokens | `PlaceList.tsx` (Directions), `PlaceDetailsPanel.tsx` |
| Icon button             | 50×50, r8, `surface-neutral`, 20px icon                                                        | `SaveShareButtons.tsx`                                |
| Status chip             | h26, full, 14px icon, gap 4. Yes/No/Caution tinted; no info = white with `line` outline        | `Chip` in `PlaceList.tsx`                             |
| Toggle                  | 44×24, on = brand                                                                              | `PlaceList.tsx`                                       |
| Search                  | floating bar 358×48 full radius (phone); panel input h44 r8 `line-control` (desktop)           | `HomePanel.tsx`, `SearchPanel.tsx`                    |
| Category tile           | 109×94, r16, 44px colour circle with 24px glyph                                                | `HomePanel.tsx`                                       |
| List badge              | 22×22 brand circle, badge type                                                                 | `Pin` in `PlaceMarkers.tsx`                           |
| Result card             | padding 25/10/16, gap 16, 1px divider                                                          | `PlaceList.tsx`                                       |
| Suggestion list         | r10, 1px `line`, row h64 padding 12/14, first row `surface-selected`                           | `SearchPanel.tsx`                                     |
| Info rows               | 20px icon, gap 20, body type, rows 24 high gap 4                                               | `PlaceDetailsPanel.tsx`                               |
| Route cards             | selected: `surface-selected` + 6px brand bar; 24px mode icon left (wheelchair, train, bus)     | `RouteChoicePanel.tsx`                                |
| Step list               | active row `surface-selected` + 4px brand bar                                                  | `RouteStepsPanel.tsx`                                 |
| Place tooltip (desktop) | 317 wide, r8, padding 8/16/16/16                                                               | `PlaceTooltip.tsx`                                    |

## 5. Map and route

- **Map pins:** teardrop `TearPin` (Figma A8, 36×36, anchored at the tip, number in the head; the selected place outside the list has the design's round hole instead). Selected = `brand-pressed`. The list badge (`Pin sm`) stays a 22px circle. Cues below still apply.
- **Pin cues (was round 30×30, 2px border):** Step-free = brand with white border. No info = white, `line-control` border. Not accessible = `surface-track`, `line-control` border. Selected 40×40 `brand-pressed`, 3px white border. Cluster 38×38 white, 2px `text` border.
- **Route line:** edge `#353468` weight 11 under the whole route, body weight 8 (`#5654C4` flat, class colour on slopes), round caps. White chevrons (4px, stroke 1.2) every 15px (steep) or 9px (very steep), pointing uphill.
- **Other route:** `#DBD8FA` weight 6 on a `#5654C4` line of weight 8.
- **Not passable:** `#DB493B` dashes (3.7 wide, 4.3 on, 3.2 off) on a white line of weight 6, with a hazard icon.
- **Markers:** start = white dot with a ring (`#6D1FEA` on the Slope board, `--text` on the sheet; see open items), destination pin, hazard = white tile r6 with a 1.6px `route-blocked` border.
- **Map chrome:** back/report buttons 40×40 white circles with floating shadow. Callout brand r8. Zoom control 46×91 r10, 1px `line`.
- **Legend:** expanded card r10 padding 16; collapsed chip (phone default) h32 full radius with four 8px dots.
- Build order for polylines is in the Slope system board "Build notes".

## 6. Rules that override the design

These keep WCAG 2.1 AA (see `CLAUDE.md`). Do not remove them to match Figma pixel for pixel.

1. **Never colour alone.** Pins keep the dashed border (no info) and the slash (not accessible). Slope tiers keep dash patterns, glyphs and `%` labels. Chips keep a sr-only suffix (": no", ": no info").
2. **Keyboard focus** uses `outline-brand-focus` on every interactive element.
3. **Desktop back and clear controls** stay in the results bar although the design omits them.
4. Google Places data is shown, never stored. Only place ids are saved (the heart, `localStorage` key `levelto:saved-places`).

5. Route options without data (Raised curbs, Prefer underground) are greyed out with a "Coming soon" note. Road work uses City of Toronto restrictions that mention sidewalks; that limit and the source open in a small card from an info button beside the option (closed by its X, Escape or a press outside).
6. The map has no pin key (removed on the product owner's request). Pins keep their shape cues and cards list the same facts as text.
7. The RollTO logo (`Logo.tsx`) tops the desktop panel; on route choice it replaces the design's earlier menu icon. Phone has no logo.
8. Tapping a route card opens its Details at once, so the cards have no "Details" link. Transit Details has "Start navigation" too (not in the design): it follows all legs on one line, never reroutes, and is off when part of the route is blocked.

## 7. Open items in the design (from Figma section 6)

1. Route line has two versions: M5 draws 12px with no edge, the Slope board specifies 8px body with an 11px edge. Follow the Slope board unless design says otherwise.
2. Very steep (8–10%) and Not passable share `#DB493B`; they differ by solid vs dashed.
3. Hover, focus and disabled states are not drawn. Hover and focus come from the colour spec. Disabled is undefined.
4. Copy: "Slop and stairs" must read "Slope and stairs".
5. Start-marker ring colour differs (`#6D1FEA` on the Slope board vs `--text` on the sheet).

## 8. Implementation status

| Screen                                   | Status                                                                                                                                                                                   |
| ---------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1/M1 Home                               | Done                                                                                                                                                                                     |
| A2/M2 Search suggestions                 | Done                                                                                                                                                                                     |
| A3/M3 Results list                       | Done (Save and Share work)                                                                                                                                                               |
| A4/M4 Place details                      | Done. "Reviews" is headed "Helpful?" with only the thumbs-up (placeholder, nothing saved); writing reviews was dropped                                                                   |
| M5 Route choice, A6 Route options        | Done (there is no A5 frame in Figma). Phone shows a round back button instead of the menu/close row                                                                                      |
| A7 Step by step                          | Done (elevation chart and navigation controls kept; the design omits them)                                                                                                               |
| A8 Map + place details                   | Tooltip done (photo, close and buttons dropped to match the design; the panel has them). Map pins are teardrops (36×36, tip = the place, number in the head); the list badge stays round |
| Sheets, map states, legend, Slope system | Not started                                                                                                                                                                              |

**Legacy styling still in the code** (old blue `#206ade`, `var(--primary)`, grey hex values). Migrate screen by screen, not all at once:

- `RouteMapLayer.tsx` (6) · `AppShell.tsx` (5)
- (`RouteLegend`, `RouteMessage`, `CategoryChips`, `ZoomControls` now use tokens)
- `slopeStyle.ts`, `ElevationChart.tsx`, `LocateButton.tsx`, `SheetHandle.tsx`, `layout.tsx` (1 each)

`slopeStyle.ts` is the biggest gap: it still has five tiers with its own colours (`#0f52ba`, `#15803d`, `#b45309`, `#b91c1c`, `#101828`) and no edge line or chevrons. The Slope system board uses `--slope-*` and the edge/chevron anatomy above.

## 9. Workflow for a new screen

1. Read the frame with Figma MCP `get_design_context` (and `get_screenshot`). Treat its code as a reference, not final code.
2. Reuse tokens and the components above. Add a token to `globals.css` only if the design system lists it.
3. Download assets into `public/figma/` with `curl -L`. No temporary Figma URLs in code.
4. Check desktop in the browser and phone in the iOS Simulator, then `npm run typecheck`, `npx eslint <files>`, `npm test`.
