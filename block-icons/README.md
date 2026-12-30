# Block icons

Twelve line icons for block games. They sit on the same grid as [lucide](https://lucide.dev) (24 × 24, 2 px stroke, round caps and joins), so the two sets can be mixed.

| File | Shows | Good for |
| --- | --- | --- |
| `block.svg` | a block with turf on top | a block, the game itself |
| `cage.svg` | a cage with a spark inside | a spawner |
| `chest.svg` | a chest with a latch | storage, an empty list |
| `gem.svg` | a cut gem | a gem, something valuable |
| `ingot.svg` | a metal bar | a metal |
| `pickaxe.svg` | a pickaxe | mining, the game mode |
| `portal.svg` | a frame with a veil | a portal, another dimension |
| `stack.svg` | three stacked blocks | a building, a structure |
| `sword.svg` | a sword | combat, survival |
| `wings.svg` | a pair of wings | flight |
| `workbench.svg` | a workbench | making things |
| `world.svg` | a round world with blocky land | a world |

Every file is a plain SVG. The stroke is `currentColor`, so an inlined icon takes the color of the text around it:

```html
<span style="color: seagreen"><svg …></svg></span>
```

Used from CSS, an icon works as a mask:

```css
.chest {
  width: 24px;
  height: 24px;
  background: currentColor;
  mask: url('chest.svg') center / contain no-repeat;
}
```

There is nothing to build and nothing to install. The shapes are original drawings; none is copied from a game or from another icon set.

## License

[CC0 1.0](LICENSE): public domain. Use them for anything, with or without credit. This covers this folder only.
