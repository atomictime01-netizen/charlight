# Contributing to Charlight

Thanks for helping. Small fixes can go straight to a pull request. For anything bigger, open an issue first so we can agree on the approach.

## Set up

You need Node 22.12 or newer.

```
npm install
npm run dev      # http://localhost:5199
npm test
npm run build    # also checks types
```

## Good first things

- Try a 3D file that fails to load, and report it
- Test in Firefox or Safari
- Test the formats marked "not yet tested" in the README
- Add a built-in shape in `src/three/objects.ts`, a motion in `src/engine/motion.ts`, or an entrance in `src/engine/effects.ts`

## What to know before changing code

- **Everything runs in the browser.** Please do not add a server, an account, analytics, or anything that sends a user's files elsewhere.
- **Frames must be repeatable.** The same settings and time must always give the same frame, so previews match exports. Use `hash()` from `src/engine/grid.ts` for noise, not `Math.random()`.
- **Loops must not jump.** A motion has to end where it started. A test checks this.
- **Share links are public.** Anything new in a link needs a rule in `src/state.ts`, because links come from strangers. Never rename an existing frame key, or old links will break.
- **The three code templates must agree.** A change to one of the files in `src/codegen/` belongs in all three, and the result has to run.
- **Plain words.** Interface text should be short and clear to someone who has never used a 3D tool.

## Pull requests

1. Make a branch and keep the change focused.
2. Add or update a test when behaviour changes.
3. Run `npm test` and `npm run build`.
4. For anything visual, include a screenshot or a short clip.
5. If you add a dependency, font or other asset, check its licence works with MIT and add it to `public/THIRD_PARTY_NOTICES.txt`.

By contributing, you agree that your work is released under the [MIT License](LICENSE). Please also follow the [Code of Conduct](CODE_OF_CONDUCT.md).
