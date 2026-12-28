# Elemental Playground

**Play it: https://manav-gupta08.github.io/ElementalPlayground/**

Small physical worlds you can shake, poke and throw things into. There are four so far, and you can pour each one into the others:

- **Lava:** heats up and cracks when you shake it, crusts over when you don't, and erupts if you keep going.
- **Ice:** a cold sea that freezes when left alone. Shake it to crack the sheet, then shatter it. Keep going and a blizzard flash-freezes everything.
- **Sand:** wind drifts the dunes and slowly buries the word. Shake it and the sand loosens, so the letters rise again. Keep going and a sandstorm builds new dunes.
- **Forest:** birds land on the letters, and fireflies come out as evening falls. Shake it and the birds scatter. Keep going and a gale strips the trees.

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check and build to dist/
```

Every push to `main` is built and published to GitHub Pages.

Needs Node 18 or newer and a browser with WebGL 2.

## Mixing

Pick something next to **Pour**, then press and hold where you want it.

| Pour | Into lava | Into the ice sea | Into sand | Into the forest |
| --- | --- | --- | --- | --- |
| **Lava** | | Boils the water, melts the ice, and piles up into an island | Floods the hollows and fuses the sand to glass | Sets the leaves and letters on fire |
| **Water** | Flashes to steam and leaves a black crust | | Gathers in pools and grows an oasis | Puts out fires and soaks the ground |
| **Sand** | Melts into a skin of glass | Sinks and builds up from the sea floor | | Piles up and smothers fires |
| **Leaves** | Burn up | Float and ride the waves | Blow away over the dunes | |

Whatever you add sinks away again if it's left alone for a while.

## Controls

| Do this | What happens |
| --- | --- |
| Drag empty space back and forth | Shakes the whole world |
| Drag a letter or rock | Picks it up; let go to throw it |
| Click or tap | Pops a lava bubble, breaks a hole in the ice, blasts a crater in the sand, or kicks up the leaves |
| Pour buttons, then press and hold | Pours in something from another world; press the button again to stop |
| Lava, Ice, Sand and Forest buttons | Switch worlds; `#lava`, `#ice`, `#sand` and `#forest` in the address open one directly |
| Space, or the Shake button | Shakes it for you |
| Shake the browser window | Works where the browser reports its position (not on most Wayland desktops) |
| Shake or tilt a phone | Needs HTTPS; iPhones ask for permission first |

Keep shaking and the bar at the top right fills up. When it's full, the lava erupts, or the blizzard, sandstorm or gale arrives.

Add `?stats` to the address to see the frame rate and render resolution.

## How it's built

Vite, TypeScript and plain WebGL 2, with no runtime libraries apart from two fonts.

- `src/engine/`: shared by every world
  - `surface.ts`: the moving surface. Volume is conserved, so liquids slosh properly; with friction added it piles up and slides like sand
  - `bodies.ts`: floating objects, collisions and buoyancy
  - `floaters.ts`: the floating word and loose rocks
  - `splashes.ts`: drops that merge into each other and the pool, and run off anything solid
  - `leaves.ts`: falling leaves that swoop, tumble and settle
  - `mix/`: whatever has been poured in from another world, and what it turns into
  - `noise.ts`: one baked texture that all the surface detail comes from
  - `shapes.ts`: turns letters and polygons into something that can be drawn and collided with
  - `motion.ts`: combines every way of shaking into one force
  - `post.ts`: glow, light shafts, heat shimmer and colour
  - `quality.ts`: lowers the resolution if frames run late, and raises it again when there's room
- `src/worlds/lava/`, `src/worlds/ice/`, `src/worlds/sand/`, `src/worlds/forest/`: each world's simulation and shaders
- `src/ui/`: the text and buttons on top

## Adding an element

1. Create `src/worlds/<name>/index.ts` with a class that implements `World` (see `src/engine/world.ts`).
2. Export a `WorldDef` with its id, name, accent colour, description and `create` function.
3. Add it to the list in `src/worlds/index.ts`.
4. To let other elements be poured in, create a `Mix` and list them in the `WorldDef`'s `pours`. Its `touch` callback is where the world reacts.

It then appears in the switcher. Any liquid world can reuse the surface, splashes and floating letters as they are; `ice` is a good one to copy from. For something that holds its shape, start from `sand`.
