# Elemental Playground

Small physical worlds you can shake, poke and throw things into. The first one is **Lava**.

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
| Click or tap | Pops a bubble |
| Space, or the Shake button | Shakes it for you |
| Shake the browser window | Works where the browser reports its position (not on most Wayland desktops) |
| Shake or tilt a phone | Needs HTTPS; iPhones ask for permission first |

Keep shaking and the bar at the top right fills up. When it's full, the lava erupts. Leave it alone and it cools and crusts over.

Add `?stats` to the address to see the frame rate and render resolution.

## How it's built

Vite, TypeScript and plain WebGL 2, with no runtime libraries apart from two fonts.

- `src/engine/`: shared by every world
  - `surface.ts`: the liquid surface (volume is conserved, so it sloshes properly)
  - `bodies.ts`: floating objects, collisions and buoyancy
  - `shapes.ts`: turns letters and polygons into something that can be drawn and collided with
  - `motion.ts`: combines every way of shaking into one force
  - `post.ts`: glow, heat shimmer and colour
  - `quality.ts`: lowers the resolution if frames run late, and raises it again when there's room
- `src/worlds/lava/`: the lava simulation and its shaders
- `src/ui/`: the text and buttons on top

## Adding an element

1. Create `src/worlds/<name>/index.ts` with a class that implements `World` (see `src/engine/world.ts`).
2. Export a `WorldDef` with its id, name, accent colour and `create` function.
3. Add it to the list in `src/worlds/index.ts`.

A switcher appears on the page as soon as there are two worlds. Water and ice can reuse the liquid surface and floating bodies as they are.
