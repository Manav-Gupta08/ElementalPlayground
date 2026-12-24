# Elemental Playground

Small physical worlds you can shake, poke and throw things into. There are three so far:

- **Lava:** heats up and cracks when you shake it, crusts over when you don't, and erupts if you keep going.
- **Ice:** a cold sea that freezes when left alone. Shake it to crack the sheet, then shatter it. Keep going and a blizzard flash-freezes everything.
- **Sand:** wind drifts the dunes and slowly buries the word. Shake it and the sand loosens, so the letters rise again. Keep going and a sandstorm builds new dunes.

```sh
npm install
npm run dev      # http://localhost:5173
npm run build    # type-check and build to dist/
```

Needs Node 18 or newer and a browser with WebGL 2.

## Controls

| Do this | What happens |
| --- | --- |
| Drag empty space back and forth | Shakes the whole world |
| Drag a letter or rock | Picks it up; let go to throw it |
| Click or tap | Pops a lava bubble, breaks a hole in the ice, or blasts a crater in the sand |
| Lava, Ice and Sand buttons | Switch worlds; `#lava`, `#ice` and `#sand` in the address open one directly |
| Space, or the Shake button | Shakes it for you |
| Shake the browser window | Works where the browser reports its position (not on most Wayland desktops) |
| Shake or tilt a phone | Needs HTTPS; iPhones ask for permission first |

Keep shaking and the bar at the top right fills up. When it's full, the lava erupts, or the blizzard or sandstorm arrives.

Add `?stats` to the address to see the frame rate and render resolution.

## How it's built

Vite, TypeScript and plain WebGL 2, with no runtime libraries apart from two fonts.

- `src/engine/`: shared by every world
  - `surface.ts`: the moving surface. Volume is conserved, so liquids slosh properly; with friction added it piles up and slides like sand
  - `bodies.ts`: floating objects, collisions and buoyancy
  - `floaters.ts`: the floating word and loose rocks
  - `splashes.ts`: drops that merge into each other and the pool
  - `noise.ts`: one baked texture that all the surface detail comes from
  - `shapes.ts`: turns letters and polygons into something that can be drawn and collided with
  - `motion.ts`: combines every way of shaking into one force
  - `post.ts`: glow, heat shimmer and colour
  - `quality.ts`: lowers the resolution if frames run late, and raises it again when there's room
- `src/worlds/lava/`, `src/worlds/ice/`, `src/worlds/sand/`: each world's simulation and shaders
- `src/ui/`: the text and buttons on top

## Adding an element

1. Create `src/worlds/<name>/index.ts` with a class that implements `World` (see `src/engine/world.ts`).
2. Export a `WorldDef` with its id, name, accent colour, description and `create` function.
3. Add it to the list in `src/worlds/index.ts`.

It then appears in the switcher. Any liquid world can reuse the surface, splashes and floating letters as they are; `ice` is a good one to copy from. For something that holds its shape, start from `sand`.
