# UI rules

These rules apply to the admin and team web interfaces. Read them before changing
`src/server/page.ts` or the client-rendered markup in `src/client/`.

## Spacing

- `--layout-space` is the single structural spacing value. Use it for page
  insets, header padding, card padding, layout gaps, action gaps, and vertical
  separation between sections.
- Structural spacing must not change at mobile breakpoints. A narrow screen may
  change layout, wrapping, or map height, but it must not introduce a different
  outer inset or card padding.
- Do not add a special top inset to `main`. Its top, side, and bottom padding are
  identical.
- Headings have no top margin. Their bottom separation is one
  `--layout-space`. Components that provide their own `gap` reset child margins
  to avoid doubling the space.
- Small internal measurements that are intrinsic to a control or decoration
  may differ: button/input padding, status-pill padding, table-cell padding,
  borders, radii, and tooltip offsets are not structural layout spacing.

## Map interaction

- Maps must support mouse-wheel zoom, one-pointer dragging, and two-pointer
  pinch zoom with simultaneous panning around the gesture midpoint.
- Use Pointer Events for mouse, pen, and touch input; do not create a separate
  touch-only interaction path.
- Keep `touch-action:none` on the interactive SVG so the browser does not take
  over a map gesture.
- Capture every active pointer and clean it up on both `pointerup` and
  `pointercancel`.
- Any drag or multi-pointer gesture must suppress the following map click. A tap
  must remain available for selecting or positioning a map point.
- Zoom should stay anchored under the wheel cursor or pinch midpoint rather than
  jumping toward the SVG origin.
- Do not replace the whole map SVG for a selection-only change. Update the
  affected node classes or overlay layer in place so the current pan and zoom
  viewport is preserved.

## Responsive behavior

- Prefer wrapping grids and flex rows over device-specific markup.
- Preserve controls at usable touch sizes and never depend on hover alone.
- Mobile media queries should change only what the smaller viewport requires,
  such as map height or column count. Keep shared spacing and interaction rules
  unchanged.
- On phones, the team navbar is one continuous rounded bar with an equal small
  inset from the viewport on every side. Its order and status menu toggles stay
  inside that bar at opposite ends and use the same button styling.
- Mobile scroll panels must use the dynamic viewport height (`dvh`) and reserve
  the bottom safe area. Content at the end of an expanded panel must remain
  reachable above the browser toolbar and the device's system navigation area.
