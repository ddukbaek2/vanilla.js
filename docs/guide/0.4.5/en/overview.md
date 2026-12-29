# vanilla.js

**A lightweight web game engine built with vanilla JavaScript and no external dependencies**

## Introduction

vanilla.js is a web game engine that runs directly in the browser without external libraries.
Load a single bundle as a module and scenes, nodes, input, UI, particles and audio are all ready.

![Toon Shading example: a VRM character rendered with a 3 tone ramp, face shadows, hair highlights, outlines and bloom](../images/toon-shading.webp)

- Zero runtime dependencies. Bundling the 0.4.5 source with the commands below gives `vanilla.min.js` at about 2.6 MB, about 0.76 MB with `gzip -9`. (The drafts in src/experimental are not in the bundle) When a game is bundled from source with esbuild, only what it uses is included. (A game that uses only 2D and UI drops 3D)
- WebGL2 renderer. Sprites, text, shapes and masks share the same output path, and batching and off-screen culling are on by default
- Blend modes cover all 26 Canvas2D compositing modes. 13 of them, such as overlay, soft-light and hue, plus multiply when drawing to a render target, copy the area under the draw region and blend in a shader following the W3C Compositing and Blending formulas
- A UI system with a node / component structure, resolution-aware views, constraint-based layout and window stacking
- Particles, shader effects, timelines, skinned 3D and toon 3D sit on top of the same API
- Public API and behavior are kept in line with [vanilla-engine](https://github.com/ddukbaek2/vanilla-engine), the Rust port
- JSDoc types cover the entire public API, so editor autocompletion and type hints work

## Key Features

| Area | Contents |
| --- | --- |
| Core | `Engine` loop (max FPS, page events, screen capture for verification), `Scene` / `SceneManager`, `Node` hierarchy (`WorldNode` / `UINode`), `Component`, `TimeManager`, `InputManager` (mouse buttons, finger list, last input device, keys to block), `InputActions` (input actions), `GamepadManager` (vibration, pad type), `ViewManager` (resolution handling, safe area, render scale cap), `TouchRaycaster` / `TouchRecognizer`, `PointerCursor` |
| Rendering | WebGL2 `Graphic` (sprites, baked text and distance field text, rich text, shapes, rounded rectangles, rings and arcs, line segment batches, stencil clipping, 26 blend modes), batching and off-screen culling (on by default), `Mask`, `Outline`, `SoftShade`, `ShadowText`, `ShadowImage`, `Camera2D`, glyph texture cache, runtime atlas, GPU compressed textures (`CompressedTexture`, KTX2), shader program switching, `ShaderWarmer` |
| UI | Button / toggle / scroll view / scroll bar / slider / input field / progress bar / progress ring / list view / dropdown / context menu / dialog / toast / spinner / line and bar charts, window stacking (`UIWindowLayer`, `UIWindow`, `UIConfirmWindow`), `ButtonMotion`, `ToastMotion`, `UIHitArea`, `UIScale`, `UIDocument`, constraint-based layout (`LayoutSolver`) |
| Effects | `ParticleSystem` (emission shapes, render shapes, bursts, lifetime curves, attractors, world space), `TrailRenderer`, 49 `ShaderSprite` types, 58 `ScreenEffect` types, `HeatHazeEffect`, `Shaker`, `FloatingText` |
| Animation | `Timeline` runtime (track interpolation, 31 easings + Bezier, events / markers / sounds / particles), `Animator` state machine, `Tween` (including node property tweens), `SpriteAnimator` |
| 3D | `DrawQueue3D` (a draw queue that mixes materials), `LitMaterial` / `UnlitMaterial` / `ToonMaterial` / `SkinMaterial` (human skin), `SkinnedModel` (glTF / GLB / FBX, skinning, morph targets), `LightEnvironment` (sun, point lights, environment map `EnvironmentMap`, procedural sky, reflection probes, light probes, lightmaps), `ShadowMap` (character shadow slot) / `ShadowAtlas`, `PostProcessStack` (bloom, tone mapping, color grading, FXAA, ambient occlusion, depth rim, screen-space reflection), stencil and depth comparison, texture streaming, `LodGroup`, `SkinnedModelRenderer`, `HumanSkinRenderer`, `Camera3D`, `RenderTarget` (multisample) / `FullscreenPass`, `Scene3D` (reads, edits, and saves the camera, light, post-processing, materials, and objects from one scene file `.scene3d.json`, with the Scene Editor tool) |
| Toon 3D | `ToonRenderer` (shade-ramp cel shading: Step and Feather for the base and the 1st and 2nd shades, ramp textures, shadows in the shade color, hard toon highlights and rim, shade-side rim, matcap, angel ring (2nd UV), per-color light-color on/off, shell outlines that keep their width with distance and vanish when far, dissolve, bangs shadow, instancing, sun shadows and point lights, spotlight shadow atlas (`ShadowAtlas`), `ToonLightSet` light sets with point lights and spotlights, `ToonMaterial` shader snippets, instance formats and persistent instance buffers), `MeshBuilder`, `readGlbArrays`, `ScreenOutline` (screen-space outline that is picked up at the immediate neighbor edge and widened with jump flooding, separate widths for silhouette and crease lines, switchable per model), `ToonVfx`, `ToonView3D` |
| Physics and pathfinding | `PhysicsWorld2D` / `PhysicsWorld3D` (rigid bodies, joints, sensors, ray and shape casts), `CharacterController2D` / `CharacterController3D`, `RigidBody2D` (a node that follows a body), `NavigationMesh3D` / `NavigationCrowd3D` |
| Game helpers | `FiniteStateMachine`, `PathFinder`, `Grid`, `Collision2D`, `Steering2D`, `PlatformerBody`, `ObjectPool`, `SeededRandom`, `FixedStepper`, `Localization`, `LanguagePack`, `UIFont`, `DynamicFont`, `Format`, `PersistedStore`, `LocalStorage`, `DialogueRunner`, `Typewriter`, `CameraGestures`, `FrameProbe`, `GraphicsQualityGovernor`, `BuildInfo`, `SaveGameManager` (save slots), `PlatformService` (accounts, achievements, cloud saves) |
| Assets | `ImageAsset`, `TextAsset`, `JsonAsset`, `BlobAsset`, `FontAsset`, `AudioAsset`, `AssetLoader` (concurrent loading, progress, failure list), `LoadingProgress`, `SpriteAtlas` |
| Audio | `AudioPlayer`, `AudioBus`, `SoundSystem` (sound table, background music, sound effect bus, mute rules), `SoundEffectPool`, `BeepPlayer` |

## Games

Playable results made with the engine.

| Game | Link |
| --- | --- |
| Pipe Mania | [Open](https://vanillapunch.com/games/#pipemania) |

## Repository Structure

```
src/            Engine source
	base/         Math, color, data structures (collection/), random numbers
	core/         Engine loop, scenes, nodes, input, rendering (Graphic), sound
	ui/           UI components, layout
	effect/       Particles, trails, ShaderSprite, ScreenEffect, HeatHazeEffect
	animation/    Timeline, Animator, Action
	graphics3d/   3D graphics (toon 3D in toon/)
	physics2d/    2D rigid body physics, joints and the character controller
	physics3d/    3D rigid body physics and the character controller
	navigation3d/ 3D navigation mesh and crowd
	scenecollision3d/ Collision and pathfinding of 3D scene files
	game/ misc/   Game helper features
	resource/     Asset loader
	web/          Browser integration
	experimental/ Drafts of features after 0.4.0 (not in import.js or the bundle, load experimental.js directly, the API may change)
	deprecated/   Deprecated and to be deprecated
examples/       Samples (same source as the deployed builds)
tools/          Web authoring tools and command-line tools
build/          Bundle output (vanilla.js / vanilla.min.js)
import.js       Public API entry point
UPDATE.md       Update history
```

## Development Environment

- Windows 11 Pro, macOS (Apple silicon)
- VSCode
	- Gemini Code Assist / Korean Language Pack / Live Server / Task Explorer
- Node.js v25
	- esbuild (bundling), jsdoc (documentation generation)

## Links

- Repository: <https://github.com/ddukbaek2/vanilla.js>
- Engine page: <https://vanillapunch.com/tools/#vanillajs>
- Documentation: <https://vanillapunch.com/docs/vanilla.js/>
- Update news: <https://vanillapunch.com/news/?kind=patch>
- Contact: <https://vanillapunch.com/support/>

## License

[MIT](https://github.com/ddukbaek2/vanilla.js/blob/release/LICENSE) © vanillapunch

- Notices for the third-party code and tables in the engine (Chromium and Blink, tween.js, Kiwi, gl-matrix, Separable SSS, Box2D, and the drafts' libtiled) are collected in [THIRD_PARTY_LICENSES.md](https://github.com/ddukbaek2/vanilla.js/blob/release/THIRD_PARTY_LICENSES.md). There are no runtime package dependencies. A one-line comment at the head of the bundle and of the web tool html files points to the engine license and this file. A game that ships a bundled engine ships LICENSE and this file together. (`tools/project.cjs build` copies both files into the output)
- The default font DOSGothic (MIT, https://github.com/hurss/fonts) is not in the bundle and is downloaded from jsDelivr at run time. (`src/core/engine.js`)
- The sources and licenses of the example assets (`examples/`) are in the Example Assets section of THIRD_PARTY_LICENSES.md and in the README.md in each asset folder. The 3D characters and animations are Quaternius (CC0), and the fox is a Khronos sample (CC0 and CC BY 4.0). The face asset of oldface is MetaHuman (Epic Games, demo only, https://www.metahuman.com/ , https://www.metahuman.com/en-US/license) and is not covered by the engine license. Send inquiries or removal requests to contact@vanillapunch.com. (`examples/oldface/ASSETS_LICENSE.md`)
