# Getting Started

```html
<canvas id="mainCanvas"></canvas>
<script type="module">
	import { Engine, EngineConfiguration, Scene, Vector2, Rect, Colors } from "./build/vanilla.js";

	class MainScene extends Scene {
		draw(graphic) {
			super.draw(graphic);
			graphic.setFillColor(Colors.white);
			graphic.drawRect(Rect.create(100, 100, 200, 120));
		}
	}

	const engineConfiguration = new EngineConfiguration();
	engineConfiguration.canvasId = "mainCanvas";
	engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
	engineConfiguration.autoResizeOnWindowResize = true;
	const engine = new Engine(engineConfiguration);
	engine.run(new MainScene());
</script>
```

![The quick start code running: one white rectangle on a black background](../images/quickstart.webp)

To build the bundle yourself, use esbuild. From the repository root, the command below builds `build/vanilla.js` and `build/vanilla.min.js`.

```bash
node tools/bundle.cjs
```

- `vanilla.js` is the readable build: it keeps lines and indentation and drops comments. The original sources and comments are in the source map (`vanilla.js.map`). `vanilla.min.js` is the minified build.

## Samples

All sources are in `examples/` in the repository, and the links below are the deployed builds.

| Sample | Description | Demo | Source |
| --- | --- | --- | --- |
| Toon Shading | Anime-style rendering of a VRM 1.0 character. 3-tone ramp, spherical-normal face shadows, bangs shadows, angel ring, screen-space rim, outlines, spring bones, 8 Quaternius (CC0) bone animations | [Open](https://vanillapunch.com/tools/demo/toonshading/) | [`examples/toonshading`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonshading) |
| Old Face | PBR MetaHuman face (Epic Games, demo only). Subsurface scattering, expression wrinkle maps, groom card hair, eye refraction, material graph panel. Asset notice: [MetaHuman](https://www.metahuman.com/), [license](https://www.metahuman.com/en-US/license) | [Open](https://vanillapunch.com/tools/demo/oldface/) | [`examples/oldface`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/oldface) |
| Ancient Mountain | Procedural terrain (3-way blending by slope and altitude) with sky, clouds, shadow map, and a character that walks / runs / climbs | [Open](https://vanillapunch.com/tools/demo/ancientmountain/) | [`examples/ancientmountain`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/ancientmountain) |
| Neon Horizon | Procedural sky (chocolate sky, vanilla sun) with fleet 3D models, engine glow, flagship main gun sequence | [Open](https://vanillapunch.com/tools/demo/neonhorizon/) | [`examples/neonhorizon`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/neonhorizon) |
| UI Showcase | UI component showcase. Buttons, scroll views, lists, charts, dialogs, layout | [Open](https://vanillapunch.com/tools/demo/uishowcase/) | [`examples/uishowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uishowcase) |
| Particle Effects | 18 particle presets such as fire / fountain / snow / rain / explosion | [Open](https://vanillapunch.com/tools/demo/particleeffects/) | [`examples/particleeffects`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/particleeffects) |
| Timeline Showcase | Playback of 8 documents made with the timeline editor. Transport, scrubbing, markers / events | [Open](https://vanillapunch.com/tools/demo/timelineshowcase/) | [`examples/timelineshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/timelineshowcase) |
| Sprite Effects | 49 `ShaderSprite` types, 59 `ScreenEffect` types, demos of combined game effects | [Open](https://vanillapunch.com/tools/demo/spriteeffects/) | [`examples/spriteeffects`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/spriteeffects) |

Examples without a deployed build: [`examples/cameratour`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/cameratour) (rotating `Camera2D`, node tweens, `Indicator`), [`examples/toonmaterial`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonmaterial) (toon extension test scene: material shader snippets, textures and decals, point lights, half-Lambert bands, additive holograms, planar mirrors, persistent instance buffers), [`examples/toonstyle`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonstyle) (toon shading and outline comparison scene, the same scene as the Rust example toonstyle), [`examples/scene3d`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scene3d) (reads the 3D scene file `camp.scene3d.json` with `Scene3D` and shows it in a node rectangle, with camera switching and a day and evening change), [`examples/scenewalk`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scenewalk) (a map made of one scene file: walks on the collision in the scene file and follows a baked navigation mesh to the place you click)

Examples with the same names and scenes as the Rust engine examples (no deployed build): [`examples/nodebasics`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/nodebasics) (nodes and components, a hand-written component), [`examples/asyncawait`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/asyncawait) (async loadAssets, `Wait.seconds`, `Wait.nextFrame`, `fadeScreen`), [`examples/blendmodes`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/blendmodes) (26 blend modes, particle quads, swapped shaders, translucent render targets), [`examples/devtoolsshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/devtoolsshowcase) (developer tools hierarchy and inspector), [`examples/loadingshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/loadingshowcase) (`AssetLoader`, a replaced loading screen, `FixedStepper`, `BuildInfo`), [`examples/misctour`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/misctour) (`ImageScroller`, `Camera2D`, `PathFinder`, `NodeLayout`, `Typewriter`, `FloatingText`, `TouchEffect`, `SpriteAnimator`, `VirtualPad`), [`examples/engineextras`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/engineextras) (`Outline`, `UIProgressRing`, `SoftShade`, text decoration, `CameraGestures`, button reactions, toasts), [`examples/inputgallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/inputgallery) (`UIInputField`, rich text, `InputActions`, simulated input), [`examples/effectgallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/effectgallery) (50 `ShaderSprite` types, `ScreenEffect` applied to a region, `TrailRenderer`, eight `ParticleSystem` setups), [`examples/glyphparity`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/glyphparity) (glyph raster comparison), [`examples/audiotone`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/audiotone) (sound device check), [`examples/gamepadlist`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/gamepadlist) (gamepad list)

Examples with the same names and scenes as the Rust engine examples, part 2 (no deployed build, the same frame is captured with `?capture=` and compared): [`examples/quickstart`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/quickstart) (quick start, one white rectangle), [`examples/scenedocument`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/scenedocument) (reading and re-exporting `UIDocument` scene files), [`examples/uiscenelayout`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uiscenelayout) (`UIScene`, `UINode` constraint layout, safe area guides), [`examples/textshaping`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/textshaping) (right-to-left text, italic and bold, word wrapping, color emoji, `DynamicFont`), [`examples/textnodeextras`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/textnodeextras) (glyph cell fitting, `drawRing`, `drawArc`, `drawLineSegments`, `SpriteAtlas`, `convertViewToLocal`), [`examples/toonshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonshowcase) (basic shapes, GLB skeleton motion, 2,000 instanced rocks, shadows, HDR bloom), [`examples/toonfx`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonfx) (`ToonScreenOutline`, `ToonVfx` bursts, beams, lightning, ribbons), [`examples/toonview`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonview) (`ToonView3D`, `ToonDrawQueue`, `Camera3D.projectToView`, color grading), [`examples/toonpost`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/toonpost) (`ToonPostProcess` multisample, multi-level bloom, the LDR path, `ToonVfx` marks and event keys), [`examples/uigallery`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uigallery) (buttons, toggles, sliders, progress, image view, scroll view, simulated input), [`examples/uigallery2`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/uigallery2) (lists, snap view, dropdown, dragging, charts, spinner, toasts, menus, dialogs), [`examples/windowshowcase`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/windowshowcase) (`UIWindowLayer` window stacking, confirm windows, `fadeScreen`, game area reference, play input), [`examples/panelayout`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/panelayout) (`Pane`, `PaneStyle` split panels), [`examples/modelviewer`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/modelviewer) (`SkinnedModel` GLB and FBX reading, attaching FBX animations, a ground GLB built in code, `ShadowMap`, `RenderTarget`, `BloomEffect` compositing, `?measureAssetCache=1` asset cache measurement)
