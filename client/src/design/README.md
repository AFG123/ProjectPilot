# ProjectPilot design system

Run `npm run dev` from `client/` and open `/design-system`. Start with the project brief, switch themes in the navigation, then review the forms and build plan. The showcase uses sample data and can run without the backend.

## Foundations

Dark pairs charcoal with progressively lighter green-gray surfaces. Light uses warm paper, ink and soft olive-gray borders. Teal identifies actions and focus. Ochre highlights learning context. Success, warning, error and information pair color with readable labels. Use the semantic roles in design.css for new components.

Georgia gives display and section headings an editorial voice. The UI uses Inter where available, falling back to system sans. Code and metadata use the platform monospace. Display uses 52–108px with .98 line height, section headings use 32–52px with 1.08 line height, card headings use 20px at weight 650, and body copy uses 16px with 1.6 line height. Labels and buttons use 14px, with metadata at 11–12px. Heading tracking tightens from −.02em for cards to −.065em for display. Metadata uses positive tracking when uppercase.

Use a 4px spacing grid, 16–48px fluid gutters, 24px grid gaps, and a 1280px outer container. Keep prose to about 64 characters per line. Two columns become one at 760px. Use 16–28px card padding, 4/8/12px corner radii, and one-pixel borders. Reserve the shadow for floating menus and dialogs.

Use 140ms for hover feedback and 220ms for state transitions with a decelerating ease. Motion is disabled under reduced-motion preferences. Keep loading placeholders static and use native disclosure and dialog behaviors for keyboard interaction.

The pre-render theme script defaults to dark and reads the stored choice before React mounts. Tokens are scoped to the design system shell. Adopt that shell as individual pages are redesigned.
