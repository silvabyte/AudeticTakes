# Your look

This folder is yours. Audetic sends updates to the app from time to time, and those updates never change anything in `artist/`. Whatever you set here stays exactly as you left it.

Right now it holds one file, `theme.css`, with your colors and fonts.

## Change a color

1. Open `theme.css`.
2. Find the color you want. Each line says what it's used for, such as `Accent color: record button, active states`.
3. Remove the `/*` at the start of the line and the `*/` right after the value, so this:

   ```css
   /* --color-signal: #ff4d00; */ /* Accent color: ... */
   ```

   becomes this:

   ```css
   --color-signal: #1d4ed8; /* Accent color: ... */
   ```

4. Put in your color. Any web color works: a hex code like `#1d4ed8`, or a name like `teal`.

Lines you leave untouched keep the app's default. Changing the accent color alone also changes the darker shade of the buttons, unless you set that one yourself.

## Use your own font

1. Make a folder called `fonts` here (`artist/fonts/`) and put your font file in it. A `.woff2` file works best.
2. In `theme.css`, delete the `/*` line just above the `@font-face` block and the `*/` line just below it, then put in your font's file name.
3. Uncomment `--font-sans` and put your font's name first, in quotes: `--font-sans: 'My Font', 'Helvetica Neue', sans-serif;`

Use `--font-mono` instead if you want to change the font of the small labels, buttons and the recorder display.

## See your changes

Your changes go live the next time your site is deployed. If you run the app on your computer with `bun run dev`, they show up as soon as you save.

## Not here: your name and tagline

Your artist or band name and the tagline under it are changed in the app itself. Sign in and open **Setup**.
