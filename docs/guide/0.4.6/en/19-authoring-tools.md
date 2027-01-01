# Authoring Tools

This chapter covers how to load the files made by the engine's authoring tools in your game. It walks through UI Editor's `.uiasset.json`, Timeline Editor's `.timeline.json`, Particle Editor's `.vfx.json`, Visual Editor's `.scene.json` and `.prefab.json`, and Scene Editor's `.scene3d.json`, and ends with where the outputs of the command-line tools are used. The tool list and where to open each tool are in the "Tools" chapter.

## Tools and files

| Tool | Demo | File it makes | Read in the engine by |
| --- | --- | --- | --- |
| UI Editor | [Open](https://vanillapunch.com/tools/editor/uieditor/) | `.uiasset.json` (default name `ui.uiasset.json`) | `new UIDocument().fromJsonText` |
| Timeline Editor | [Open](https://vanillapunch.com/tools/editor/timelineeditor/) | `.timeline.json` (default name `titlecard.timeline.json`) | `Timeline.loadFromUrl`, `loadFromText`, `createFromJsonAsset` |
| Particle Editor | [Open](https://vanillapunch.com/tools/editor/particleeditor/) | `.vfx.json` (default name `effect.vfx.json`) | `ParticleSystem.applyDescription` |
| Visual Editor | [Open](https://vanillapunch.com/tools/editor/visualeditor/) | `scenes/*.scene.json`, `prefabs/*.prefab.json` | `new UIDocument().fromJsonText` |
| Scene Editor | [Open](https://vanillapunch.com/tools/editor/sceneviewer/) | `.scene3d.json` | `Scene3D.loadFromUrl`, `createFromFiles` ("3D" chapter) |

- Each tool's `tools/<tool name>/<tool name>.html` is a build that bundles the engine into one file, so it works when opened as a file without a server. After changing the source, rebuild it with `node tools/<tool name>/build.mjs`.
- UI Editor, Timeline Editor, and Particle Editor save by downloading the file through the browser. In Chromium-based browsers, Visual Editor writes directly into a folder opened with Open Folder, and Scene Editor writes to the file you picked. In other browsers they download.
- Put the saved files in your game's asset folder and load them as shown below.

## Loading UI Editor documents

A `.uiasset.json` is a UI document that records a node tree as is. It holds a version number and one root node, and each node records its type, name, position, scale, rotation, opacity, pivot, anchor, content size, components, and children.

![UI Editor with the UI Showcase components document open: component list and hierarchy on the left, the document in the middle, the inspector on the right](../images/tool-ui-editor.webp)

```json
{
	"version": 1,
	"root": {
		"type": "WorldNode",
		"name": "Root",
		"position": [0, 0],
		"contentSize": [960, 640],
		"components": [],
		"children": [
			{
				"type": "WorldNode",
				"name": "StartButton",
				"position": [40, 300],
				"contentSize": [240, 64],
				"components": [
					{ "type": "Paint", "color": [0.25, 0.5, 0.9, 1], "roundSize": 12 },
					{ "type": "UIButton" },
					{ "type": "UILabel", "text": "Start", "fontSize": 24 }
				],
				"children": []
			}
		]
	}
}
```

`fromJsonText(jsonText)` of a document made with `new UIDocument()` turns this text back into a live engine node tree (`WorldNode`) and returns its root. Attach it to the scene root and it shows up as is; then find nodes by name and attach behavior. `UIDocument.findNodeByPath(rootNode, pathText)` finds a node by a path of names joined with `/` from the document root (leaving out the root's own name and starting with `/`), and returns `null` when missing.

```javascript
import { Engine, EngineConfiguration, UIScene, UIDocument, UIButton, UILabel, TextAsset, Vector2 } from "./build/vanilla.js";

class TitleScene extends UIScene {
	#documentRoot;

	constructor() {
		super();
		this.setLoadingMinDurationMs(0);
		this.#documentRoot = null;
	}

	async loadAssets() {
		await super.loadAssets();
		const textAsset = new TextAsset();
		await textAsset.load("examples/uisample/assets/title.uiasset.json");
		this.#documentRoot = new UIDocument().fromJsonText(textAsset.text);
	}

	initialize(engine) {
		super.initialize(engine);
		const documentRoot = this.#documentRoot;
		const root = this.getRoot();
		root.addChild(documentRoot);

		const startButtonNode = UIDocument.findNodeByPath(documentRoot, "/Panel/StartButton");
		const descriptionNode = UIDocument.findNodeByPath(documentRoot, "/Panel/Description");
		const startButton = startButtonNode.getComponent(UIButton);
		const descriptionLabel = descriptionNode.getComponent(UILabel);
		startButton.setClickedEvent(() => {
			descriptionLabel.setText("Start pressed");
		});
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(960, 640);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new TitleScene());
```

- `UIScene.loadAssets()` is the hook `UIScene` calls while it shows its loading screen. Call `super.loadAssets()` when you override it. If you derive directly from `Scene`, read the file in `load`.
- Widgets of the `UIView` family, such as scroll views, create their inner content node themselves when attached. So the document records only the widget, and children placed inside the content (list items and so on) are recorded separately as `contentChildren` and attached under the content when restored. The content node is named `content`, so include it in the path. (For example, `/Panel/ItemList/content/Item0`)
- Values that point to other nodes (node references) are recorded as `$nodeRef` with a path from the root, and they are connected after the whole tree is built. Paths are names only, so with same-named siblings the earlier one is linked. Pointing to such a node gives a warning when written, so give siblings different names.
- A hidden node (`setVisible(false)`) is written as `visible: false` and restored. Visible nodes do not write this field.
- Components and children that a node constructor makes by itself (the title bar of `UIWindow`, the `Sprite` that `UIImageView` attaches, and so on) receive the document values when their order and type (name for children) match from the front of the document, instead of being created twice. So loading and saving again gives the same document.

### Resolving image paths

Documents record only image paths (`imagePath`), not the images themselves. `Sprite` and `UIImageView` use this field. To connect images on restore, register a path to `HTMLImageElement` function on that document with `uiDocument.setImageResolver(resolver)` before calling `fromJsonText`. The function must return immediately (it cannot be asynchronous), so load the images first. Instead of a resolver, you can load the document's images by path first with `await Promise.all(uiDocument.loadImages(jsonText))`. Images still loading are kept by the document and set by `uiDocument.bindPendingImages()` (it returns how many remain). An image that is not found gives a warning, and the component is restored without an image with only the path left in its `imagePath`. A component whose image the game set or whose path it changed in the meantime is not overwritten, and an image that failed to load is requested again by the next `loadImages`.

A document that writes nodes remembers, by path, the image of each component that writes an `imagePath`. So a copy written and read back with the same document (such as the items of `UIListView.setTemplateNode`) uses the original's images without a resolver or `loadImages`.

### Registering component and node types

The components the game-side `UIDocument` knows from the start are `Paint`, `Sprite`, `Text`, `RichText`, `Mask`, `Outline`, `SoftShade`, `ShadowText`, `UIProgressRing`, `UILabel`, `UIImageView`, `UIButton`, `UIToggleButton`, `UIProgressView`, `UISlider`, `UIScrollView`, and `ShadowImage` (`new UIDocument().getComponentTypeNames()`), and the only node type is `WorldNode`. UI Editor registers every component and every `WorldNode`-derived node the engine exports with the document format. So when a type used in the editor is missing from the game-side table, that component is dropped on load with a warning and that node comes back as a plain `WorldNode` with a warning.

A game that loads documents saved by the editors calls `uiDocument.registerEditorTypes()` once before `fromJsonText`. It registers every type the editors register (35 components, 12 node types) under the same names and leaves names that are already registered as they are. To register types one at a time, use `registerNodeType` and `registerComponentType`. For example, the input field (`UIInputField`) and the scroll bar (`UIScrollBar`) are nodes derived from `WorldNode`, while the snap scroll view (`UISnapScrollView`) is a component.

```javascript
import { UIDocument, UIInputField, UIScrollBar, UISnapScrollView, SoftShade, WorldNode } from "./build/vanilla.js";

const uiDocument = new UIDocument();
uiDocument.registerNodeType("UIInputField", UIInputField);
uiDocument.registerNodeType("UIScrollBar", UIScrollBar);
uiDocument.registerComponentType("UISnapScrollView", UISnapScrollView);
uiDocument.registerEditorTypes();

const componentTypeNames = uiDocument.getComponentTypeNames();
console.log(componentTypeNames.includes("UISnapScrollView"), componentTypeNames.length, uiDocument.createComponent(new WorldNode(), "SoftShade") instanceof SoftShade);
```

Components without dedicated save rules are saved and restored through the values read and written by matching `get` and `set` methods (`saveByReflection`, `loadByReflection`).

### Saving documents from the game

`uiDocument.toJsonText(rootNode, isPretty = true)` turns a node tree into text of the same shape. Node and component type names are written with the names registered in the tables, so the document is the same even in a bundle that shortens class names (esbuild's `--minify`). Only types that are not registered are written with their JavaScript class names (`constructor.name`), so to save such types as well, use a bundle that keeps class names (`--keep-names`). The README commands and `tools/project.cjs build` minify with `--keep-names`. Loading (`fromJsonText`) looks up the table by the names in the document, so it works with any bundle.

## Playing Timeline Editor documents

A `.timeline.json` is a document made of a list of stage nodes, tracks (target name, property, keys), and markers. At the top level are `name`, `duration` (seconds), `frameRate`, `loop`, `stage` (`width`, `height`, `backgroundColor`, `nodes`), `tracks`, and `markers`.

![Timeline Editor with a cutscene document open: the stage with letterbox and dialogue box, tracks and keys below, the inspector on the right](../images/tool-timeline-editor.webp)

```javascript
import { Engine, EngineConfiguration, Scene, Timeline, ImageAsset, Vector2 } from "./build/vanilla.js";

class LogoScene extends Scene {
	#timeline;

	constructor() {
		super();
		this.#timeline = null;
	}

	async load(engine) {
		await super.load(engine);
		const emblemAsset = new ImageAsset();
		await emblemAsset.load("examples/timelineshowcase/assets/emblem.png");
		const timeline = await Timeline.loadFromUrl("examples/timelineshowcase/assets/logo.timeline.json");
		const root = this.getRoot();
		timeline.buildStage(root, (imageName) => {
			return imageName === "emblem.png" ? emblemAsset.getImage() : null;
		});
		timeline.setMarkerHandler((markerName) => {
			console.log("marker", markerName);
		});
		timeline.setCompleteHandler(() => {
			console.log("complete");
		});
		timeline.setLoop(false);
		timeline.play();
		this.#timeline = timeline;
	}

	tick(timeDelta) {
		super.tick(timeDelta);
		this.#timeline.tick(timeDelta);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(960, 540);
const engine = new Engine(engineConfiguration);
engine.run(new LogoScene());
```

- Loading: `Timeline.loadFromUrl(url)` (fetches and builds), `Timeline.loadFromText(text)` (from JSON text), `Timeline.createFromJsonAsset(jsonAsset)` (from a loaded `JsonAsset`; it copies the document; returns `null` if not loaded). When loading together with other assets through `AssetLoader`, load it with `addJson` and then use `createFromJsonAsset`.
- Stage: `buildStage(parentNode, imageResolver)` creates the document's stage nodes, attaches them under `parentNode`, and returns a `Map` of name to node. To drive an existing node tree instead, `bind(rootNode)` finds nodes whose names match the tracks' target names; for targets that are not nodes, use `setTarget(name, target)` or `setTargetResolver(resolver)`.
- Images: images imported in the editor go into the document's `image` field as `data:` URLs, and the runtime reads them by itself. Images written by name (`"emblem.png"`), as in the example, must be returned by `imageResolver`.
- Playback: `play()`, `pause()`, `stop()` (back to the start), `seek(time)` (fires no events), and `tick(timeDelta)` every frame. Change looping and speed with `setLoop` and `setSpeed`.
- Notifications: `setMarkerHandler((markerName, marker, timeline) => {})`, `setEventHandler((targetName, eventName, key, timeline) => {})`, and `setCompleteHandler((timeline) => {})`. Completion is reported when a non-looping timeline reaches its end.
- Documents with sound nodes need `Timeline.setAudioManager(engine.getAudioManager())` first to make sound.

The detailed rules for tracks, easing, and keys are in the "Tweens and Timelines" chapter.

## Using Particle Editor assets

A `.vfx.json` is a list of particle system descriptions. Each system records its name together with the description fields accepted by `ParticleSystem.applyDescription`.

![Particle Editor at start: the view running the Fire preset, the preset list on the left, emission and shape settings on the right](../images/tool-particle-editor.webp)

```json
{
	"systems": [
		{ "name": "Fire", "looping": true, "duration": 1, "emissionRate": 60, "shape": "cone", "lifetime": [0.6, 1.2], "speed": [80, 180], "renderShape": "circle", "blendMode": "lighter" }
	]
}
```

In the engine, create one node per system, add a `ParticleSystem`, and apply the description. A `ParticleSystem` starts playing as soon as it is added. If a particle image was imported in the editor, it is stored in the description's `imageDataUrl` field as a `data:` URL; `applyDescription` does not read that field, so load the image yourself and pass it to `setImage`.

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, ParticleSystem, Vector2 } from "./build/vanilla.js";

const vfxAssetText = `{
	"systems": [
		{
			"name": "Sparks",
			"looping": true,
			"duration": 1,
			"emissionRate": 80,
			"shape": "circle",
			"shapeRadius": 10,
			"lifetime": [0.4, 0.8],
			"speed": [120, 260],
			"size": [3, 6],
			"gravity": [0, 300],
			"startColorA": [1, 0.9, 0.4, 1],
			"startColorB": [1, 0.5, 0.1, 1],
			"colorOverLifetime": [{ "time": 0, "color": [1, 1, 1, 1] }, { "time": 1, "color": [1, 0.3, 0.05, 0] }],
			"renderShape": "streak",
			"blendMode": "lighter"
		}
	]
}`;

class EffectScene extends Scene {
	async load(engine) {
		await super.load(engine);
		const vfxAsset = JSON.parse(vfxAssetText);
		const root = this.getRoot();
		for (const description of vfxAsset.systems) {
			const systemNode = new WorldNode();
			systemNode.setName(description.name);
			systemNode.setLocalPosition(Vector2.create(640, 360));
			const particleSystem = systemNode.addComponent(ParticleSystem);
			particleSystem.applyDescription(description);
			if (description.imageDataUrl) {
				const imageElement = new Image();
				imageElement.src = description.imageDataUrl;
				await imageElement.decode();
				particleSystem.setImage(imageElement);
			}
			root.addChild(systemNode);
		}
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
const engine = new Engine(engineConfiguration);
engine.run(new EffectScene());
```

In a game, load the file with `JsonAsset` and loop over `jsonAsset.data.systems` as above. The editor also reads an older shape without `systems` (an object holding a single description), so for such a file use that one object as the description. The meaning of each description field is covered in the "Particles" chapter.

## Loading Visual Editor scenes

Visual Editor saves scenes in the same shape as UI documents (`UIDocument`). The default save path is `scenes/untitled.scene.json`, and the frame size used only by the editor (`frameSize`) sits in the same JSON. `UIDocument` skips keys it does not know, so the game reads the file as is with `fromJsonText` of a `new UIDocument()`. The scene root is a `WorldNode` named `sceneRoot` with its pivot at the top left.

![Visual Editor with the UI Showcase components document open as a scene: hierarchy on the left, the scene view with move handles in the middle, the inspector on the right](../images/tool-visual-editor.webp)

Saving the selected node as a prefab creates a UI document at `prefabs/<name>.prefab.json` with that node as its root. To use the same prefab many times in a game, load the text once and call `fromJsonText` each time; every call returns a new node tree.

Visual Editor's `Sprite` records the image's project-relative path in `imagePath`. In the game, load the image at that path first and return it from the resolver. The example below keeps a trimmed version of what Visual Editor saves in code.

```javascript
import { Engine, EngineConfiguration, Scene, UIDocument, ImageAsset, Vector2 } from "./build/vanilla.js";

const sceneJsonText = JSON.stringify({
	version: 1,
	frameSize: [1280, 720],
	root: {
		type: "WorldNode",
		name: "sceneRoot",
		pivot: [0, 0],
		contentSize: [0, 0],
		components: [],
		children: [
			{
				type: "WorldNode",
				name: "Hero",
				position: [640, 360],
				contentSize: [300, 300],
				components: [{ type: "Sprite", imagePath: "images/spritesheet.png" }],
				children: [],
			},
		],
	},
});

const prefabJsonText = JSON.stringify({
	version: 1,
	root: {
		type: "WorldNode",
		name: "Coin",
		contentSize: [80, 80],
		components: [{ type: "Paint", color: [1, 0.8, 0.2, 1], roundSize: 40 }],
		children: [],
	},
});

class VisualScene extends Scene {
	async load(engine) {
		await super.load(engine);
		const imageTable = new Map();
		const spritesheetAsset = new ImageAsset();
		await spritesheetAsset.load("examples/assets/spritesheet.png");
		imageTable.set("images/spritesheet.png", spritesheetAsset.getImage());
		const uiDocument = new UIDocument();
		uiDocument.setImageResolver((imagePath) => {
			return imageTable.has(imagePath) ? imageTable.get(imagePath) : null;
		});

		const root = this.getRoot();
		const sceneRoot = uiDocument.fromJsonText(sceneJsonText);
		root.addChild(sceneRoot);

		for (let index = 0; index < 3; ++index) {
			const coinNode = uiDocument.fromJsonText(prefabJsonText);
			coinNode.setLocalPosition(Vector2.create(200 + index * 120, 120));
			sceneRoot.addChild(coinNode);
		}
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
const engine = new Engine(engineConfiguration);
engine.run(new VisualScene());
```

In a game, load a file such as `scenes/main.scene.json` with `TextAsset` and pass `textAsset.text`.

## Building 3D scenes in the Scene Editor

The Scene Editor lays out 3D scenes and saves them as scene files (`.scene3d.json`). It has the engine inside, so it also opens from a file without a server. Opened from a file it cannot read by address, so drop the files onto it. The folder and address of the tool keep the name `sceneviewer`. The shape of the scene file and how a game reads it are in the "3D scene files" section of the "3D" chapter.

![The Scene Editor with the example scene open: hierarchy on the left, the viewport and move gizmo in the middle, the assets panel below, the inspector on the right](../images/tool-scene-editor.webp)

When it opens, pick one of seven scene templates: Empty, Studio, Outdoor, Terrain, Toon, PBR Showroom, or Example.

### Placing objects

- Drag primitives, lights, cameras and models from the assets panel into the viewport. A preview rests on the floor or on other objects, and the object is created where you drop it. Clicking a card puts the object on the floor in the middle of the view. Drag a material onto an object to assign it.
- Drop model files (`.glb`, `.vrm`, `.fbx`) on the window. Once imported, a model can be placed many times from the assets panel. If an FBX uses external textures, drop those with it. Textures that are not found are named in the status bar, and the model reloads when you drop them later.
- A model whose longest side is over 40 or under 0.05 is placed at a power-of-ten scale, and the editor tells you so.
- A VRM you place is drawn with the toon materials (MToon) in its file. Turn this off under "Model" in the inspector. A VRM in a scene saved earlier looks the same until you turn it on.

| Key | Action |
| --- | --- |
| `W`, `E`, `R` | Move, rotate, scale gizmo |
| `B` | Terrain brush |
| `P` | Foliage brush |
| `X` | Toggle local and world axes |
| `F` | Frame the selection |
| `End` | Drop onto the object below or the floor |
| Hold `Ctrl` while dragging | Invert grid, rotation and scale snapping |
| Hold `V` while dragging | Vertex snapping |
| Hold `Alt` while dragging the gizmo | Duplicate and move |
| `Ctrl+D`, `Ctrl+Shift+D` | Duplicate, duplicate again with the same offset |
| `Ctrl+G` | Group |
| `Alt` drag, right drag with `W A S D` | Orbit, flythrough |
| `Tab` | Toggle Edit and View |

On a Mac, `Cmd` also works in place of `Ctrl`. The remaining shortcuts are listed in the tool's Help menu.

- In the hierarchy you drag to change the parent, hide, lock, and rename. Changing the parent keeps the object where it is on screen.
- Drag a light, camera, or reflection probe onto an object in the hierarchy to attach it, and it moves with that object. A light is an object with a name, and `F2` renames it. An unnamed light from an earlier scene becomes an object when you drag it onto one or choose "Convert to Object" in the right-click menu.
- For a model with animations, turn off the loop under "Animation" in the inspector to stop in the last pose of the clip. The loop button on the playback bar is the same value, and it is saved in the scene.
- The inspector edits the transform, mesh, material and animation of the selection. With nothing selected it shows the scene settings: directional light, ambient, sky, fog, post-processing and outline.
- Every change can be undone (`Ctrl+Z`) and redone (`Ctrl+Shift+Z`).
- A scene holds up to 512 point and spot lights together. Each object receives up to eight of the lights that reach it, strongest first. Set a range on each light so that distant lights do not take up those places.

### Making and sculpting terrain

![The Scene Editor with the terrain template open, raising a hill with the brush](../images/tool-scene-terrain.webp)

Choose "Create Terrain" in the Add menu or the terrain in the assets panel, and the editor asks for the size and resolution. About one meter between points suits ground you walk on. You can change the size and resolution later. Dropping a saved `.terrain` file on the window also makes a terrain.

Select the terrain and press `B` for the brush. The round mark on the ground shows where the brush reaches: full strength up to the inner circle, then weaker toward the edge. One stroke is one undo step.

| Key | Action |
| --- | --- |
| `1` | Raise. Hold `Shift` to lower |
| `2` | Smooth |
| `3` | Level to the height you press on. `Shift`-click picks a height to keep using |
| `4` | Noise. Hold `Shift` to invert |
| `5` | Paint the selected layer |
| `6` | Cut holes. Hold `Shift` to fill them |
| `[`, `]` | Brush size |
| `-`, `=` | Strength |
| `,`, `.` | Edge falloff |

- Pick a layer from the cards in the inspector. A new terrain has grass, dirt and rock, and you can have up to sixteen. Drop an image on the list to add a layer, or on a card to use it as the texture of that layer. If the file name says it is a normal map, it goes into the normal slot.
- When you remove a layer, the remaining layers show in its place.
- Use holes for the entrance to a cave or a basement. Characters fall through them, the NavMesh leaves them empty, and whatever is planted there is removed with them. Holes are cut in steps of the distance between points, so cover the edge with primitives or rocks.
- "Resize Terrain" in the inspector changes the size, resolution and height range while keeping the landscape. Choose whether to extend or cut the ground as it is, or to stretch it to the new size. Planted foliage snaps to the new ground, and what falls outside is removed.
- Under "Terrain Material" choose PBR or toon, and turn on height blend and triplanar mapping.
- Primitives, models and prefabs you drag in rest on the terrain. Dropping with `End` also lands on it.

### Planting trees and grass

![The Scene Editor planting trees on terrain with the foliage brush: the brush mark, and the brush and type cards on the right](../images/tool-scene-foliage.webp)

Press `P` for the foliage brush. When the scene has no foliage, the editor makes one on the terrain, or on the selected object when there is no terrain. With neither, it makes a terrain first. New foliage comes with grass, flowers, a bush, a broadleaf tree, a conifer and a rock. One stroke is one undo step.

| Key | Action |
| --- | --- |
| `1` | Paint. Hold `Shift` to erase only the selected types |
| `2` | Erase. At first it erases every type |
| `3` | Single. Drag while pressing to position it. `Shift`-click removes one |
| `4` | Select. Drag to move, `Shift`-click to select several, `Delete` to remove |
| `[`, `]` | Brush size |
| `-`, `=` | Brush density |
| `,`, `.` | Edge falloff |

- Pick the type to plant from the cards in the inspector. `Shift`-click selects several to plant together. The number on a card is how many are planted.
- Drop a model file on the cards to make a new type. Files whose names end in `_LOD0` and `_LOD1` become the LODs of one type when dropped together. You can also drag a model card from the assets panel.
- Under "Painting" set the density, the minimum spacing, and the ranges of scale, rotation and tint. A changed value applies to what you plant next. What is already planted stays as it is.
- Under "Placement" set the slope, the height and the terrain layer. With the layer set to grass, nothing is planted on a painted dirt path.
- Under "Shape and LODs" set the end distance of each LOD, the shadow distance and the wind influence. Built-in grass also has blade height, blade count and colors. Beyond the end distance of the last LOD, what you plant is not drawn, and the label next to the brush says so.
- A type with "Density Scaling" on, under "Shape and LODs", is drawn thinner when the game runs at low quality. It is on for the built-in grass and flowers, and off for bushes, trees and rocks.
- "Fill Surface" plants the selected types everywhere the placement allows, up to 60,000 of each type.
- To clear the grass where you placed a house, a path or a rock, select the object and press "Clear Foliage Under". Set the clearance height and the margin while watching how many will be removed. Grass under high eaves or bridges stays.
- After painting a path over planted ground, press "Remove Misplaced" on the foliage. It removes everything that no longer meets its placement rules. To clear grass from a path, the terrain layer of the grass has to be set to grass.
- When you sculpt the terrain, planted foliage follows the ground, and one undo brings both back. After moving an object that serves as the surface, press "Snap to Surface".

### Colliders and NavMesh

![The Scene Editor with collider lines and the NavMesh surface shown over the scene, and the Collider section of the inspector on the right](../images/tool-scene-collision.webp)

Colliders are the collision of the map, and the NavMesh is the surface characters can walk on. Both are saved with the scene, and the game reads them as they are (see "Walking a map from a scene file" in the "3D" chapter).

| Key | Action |
| --- | --- |
| `C` | Show colliders |
| `N` | Show the NavMesh |
| `T` | Walk mode |

- Primitives and terrain you place already have a collider. Add one to models yourself. For a scene made earlier, choose "Add Colliders to All Objects" in the Edit menu.
- Pick the shape under "Collider" in the inspector. "Automatic" uses a shape that suits the object and shows which one it is below. For a box, sphere or capsule, turn off "Fit to Model" to edit the size. With "Is Trigger" on, it blocks nothing.
- The colliders of a prefab are set in its source. You can turn them off for each instance.
- Foliage such as trees and rocks has a "Foliage Collider" for each type. The built-in trees and rock already have one.
- In the Add menu, "Invisible Wall" is a box that only blocks, and "NavMesh Volume" is a box that changes the ground inside it to another area. Place one over water and set it to "Not Walkable" to keep characters out.
- With nothing selected, "NavMesh" in the scene settings shows the size of the character, the step height, the maximum slope and "Bake NavMesh". You can keep editing while it bakes, and if the map changes it bakes the new map. Under "NavMesh Areas", give a swamp or water a cost, or block it.
- When you change the map after baking, the status becomes "Out of date, bake again". Bake again before you save.
- The baked file (`.navigation`) is saved in the same folder as the scene file. Drop it together with the scene when you open it again.
- "Walk Mode" puts a capsule character on the ground at the center of the view. Walk with `W A S D`, look with the mouse, run with `Shift`, jump with `Space`, and leave with `Esc`. The size of the character comes from the NavMesh settings.

### Making and placing prefabs

Make a group you place many times, such as a tree or a section of fence, into a prefab. A prefab is a scene file (`.scene3d.json`) with only objects and materials, and the game uses the same file (see "Prefabs" in the "3D" chapter).

- Select an object and choose "Create Prefab" in the Edit menu or the right-click menu, or drag it from the hierarchy to the assets panel. With several objects selected, they are grouped into one prefab. An instance stays in their place and the picture does not change.
- Drag it from the "Prefabs" tab of the assets panel into the viewport. To use another scene file as a prefab, press "Import" in that tab or drop the file on the assets panel.
- In the hierarchy a prefab is a single blue row. Each instance can have its own transform, visibility, tag and user data.
- A light inside a prefab turns on once for each placement, so a house with a lantern or a street lamp is one prefab. The editor shows no marks for lights inside a prefab.
- To edit the source, turn one instance into regular objects with "Unpack Prefab", edit it, then right-click the card and choose "Replace Prefab with Selection". Every instance changes with it. If you edited the prefab file yourself, drop it on the window again. "Unpack Prefab Completely" also unpacks the prefabs inside.
- Creating, replacing and unpacking can all be undone.

### Reading a large map in zones

Select a prefab instance and turn on "Level Streaming" in the Inspector to read that zone only when it is near. Edit "Load Distance", "Unload Distance", "Volume Center" and "Volume Size", or fit the box to the objects inside with "Fit Volume to Contents". The editor always keeps everything loaded.

### Baking lightmaps

In the "Lightmap" group of an object's Inspector set "Lightmap Static" (Inherit from Parent, On, Off), "Scale in Lightmap" and "Receive Lightmap". With nothing selected, the "Lightmap" and "Lightmap Details" groups of the scene settings hold the bake settings such as texels per meter, samples, bounces and light probes.

"Bake Lightmap" bakes inside the browser and applies the result to the scene. It is in the Edit menu as well. The progress is shown at the bottom with a cancel button, and you can keep editing while it bakes. One bake is one undo step, and the baked files are saved with the scene.

- The time depends heavily on the texels per meter and the samples. Preview with low values and raise them at the end.
- If the tool reports that memory ran out, lower the texels per meter or the maximum atlas size.
- For textures in scene materials, the colors of PNG and JPEG files go into the bounced light. For other formats only the base color of the material does.

Large scenes bake faster on the command line, with more memory. Save the data with "Save Lightmap Bake Data", put it next to the scene file and bake it. The files are the same as those baked in the browser.

```bash
node tools/lightbaker.mjs <bake.json> --out baked
```

Pick every file written with "Load Baked Lightmap" to apply it to the scene. "Remove Lightmap" takes it off.

### Tag and user data

Under "Tag & User Data" in the inspector, write the values your game reads. The tag is one string, and the user data is a list of keys and values. Numbers, `true`, `false`, `[1, 2]` and `{"a": 1}` are saved as those values, and anything else is saved as text. With several objects selected, you edit them together.

### Saving

- Chromium-based browsers write over the file you picked first (`Ctrl+S`). Other browsers download the file.
- Models and textures are not stored in the scene file, so keep them in the same folder. "Save Scene with Models and Prefabs to Folder" in the File menu writes them all at once. New prefabs, sculpted terrain and planted foliage (`.foliage`) are also saved separately from the scene file. When there are such files, `Ctrl+S` asks for a folder, and after that it writes only the changed files to the folder you picked. Browsers that cannot write to a folder download the files one by one.
- Values only the tool uses, such as the lock, go in the `editor` field of the object. The engine keeps that field and does not use it.

### Opening by address

When address tails name a scene or a model, the tool opens in View with the editing panels folded away. Use this to show a scene to your team or to capture the screen with a headless browser.

| Tail | Meaning |
| --- | --- |
| `scene` | the address of a scene file, or the name of a template (`empty`, `studio`, `outdoor`, `terrain`, `toon`, `realistic`, `example`) |
| `model` | the address of a model. It is put in the model slot (`isSlot`) of the scene, and in a scene with no slot an object is added for it |
| `clip`, `time` | the name of the clip to play and the time (seconds) to stop at. Omitted, the model stays in its bind pose |
| `lang` | the language of the tool (`ko`, `en`) |
| `capture` | with `1` it draws on the whole window with no panels. After the models and textures are read and the shaders are built it freezes the picture and sets `window.__sceneReady` to true, and if reading fails it puts the message in `window.__sceneError` |

In View, drag to orbit, right drag or shift drag to pan, wheel and two fingers to zoom, double click or `F` to fit the model. A model dropped in View goes into the model slot and stays when you change to another scene. A model with animations shows a playback bar at the bottom.

## Command-line tools

The command-line tools run with Node.js. Full usage is in [`tools/TOOLS.md`](https://github.com/ddukbaek2/vanilla.js/blob/release/tools/TOOLS.md); this section only covers where their outputs are used in the engine.

```bash
node tools/atlas.cjs assets/ui --extrude 1 --padding 2
node tools/webm.cjs assets/sounds
node tools/project.cjs build --script main.js --input . --output build/web
node tools/project.cjs check --input .
node tools/project.cjs stage --source build/web --destination ../site/game --skip README.md
node tools/mangle.cjs build/web/js/bundle.min.js build/web/js/bundle.mangled.js images x y width height
node tools/lightbaker.mjs room.json --out assets/room
node tools/apidoc.cjs 0.4.6 --check-examples
```

| Tool | Output | Used in the engine by |
| --- | --- | --- |
| `atlas.cjs` | `<folder name>.json` and page images next to the input folder. Needs the npm package `canvas` | `SpriteAtlas.load` ("Loading Assets" chapter) |
| `webm.cjs` | A libopus `.webm` next to each audio file under the folder (mp3, wav, ogg, flac, aac, m4a, wma, opus, aiff, au). Originals are kept. Needs the npm packages `fluent-ffmpeg` and `ffmpeg-static` | `AudioAsset`, `AssetLoader.addAudio` ("Sound" chapter) |
| `project.cjs build` | Empties the output folder, copies the build template (by default `tools/buildtemplate`; change it with `-t` or `--template`) and `<input>/assets`, then bundles the entry file with esbuild into `<output>/js/bundle.min.js` (iife, minified) | The template's `index.html` loads `./js/bundle.min.js` |
| `project.cjs check` | Reports the images and atlases under `<input>/assets/sprites`. Needs the npm package `canvas` | None (for checking) |
| `project.cjs stage` | Copies a source folder to a destination folder (emptying the destination first). Top-level names given to `--skip`, comma separated, are skipped | None (for deployment) |
| `mangle.cjs` | Renames `.name` property names outside strings in a bundled file to short names such as `$a` and `$b`, and writes the mapping to `<output>.map.json` | None (for size) |
| `lightbaker.mjs` | Bakes the scene data written by `LightBakeScene` and writes lightmaps, directional lightmaps, and light probes to a folder. The computation is done by the command-line tool in the vanilla-engine repository | `LightmapBake.createFromFiles` ("3D" chapter) |
| `apidoc.cjs` | `docs/api/<version>.json`. `--check-examples` runs the API examples and the code blocks in this guide | None (for the documentation site) |

`mangle.cjs` does not rename the keys of JSON read at run time. JSON keys your code reads as `.name` (such as fields of documents made by the tools) must be passed as exclusions from the third argument on, or they will be renamed. The example in the tool's header passes `images x y width height`, the keys of the atlas JSON. Features that build method names as strings and call them (such as `UIDocument` reading `get` and `set` pairs) also stop working when those names change.

GPU compressed textures (KTX2) are made not by an engine tool but by Khronos's `ktx` tool. The commands that were checked are in `tools/TOOLS.md`.

`tools/excel.cjs` is a module that only exports functions, so other scripts load it with `require`. (See the "Tools" chapter)

## Things to watch for

- UI documents record only image paths. Load the images and register `setImageResolver` before `fromJsonText`.
- Component and node types used in the editor but missing from the game-side `UIDocument` table are silently dropped or become `WorldNode`. Register any type beyond the 16 built-in components.
- To save with `uiDocument.toJsonText` in a game, use a bundle that keeps class names.
- A `Timeline` only moves when `tick` is called every frame. For documents with sound, call `Timeline.setAudioManager` first.
- `applyDescription` does not read `imageDataUrl` in a `.vfx.json`. Load the image yourself and pass it to `setImage`.
- When you use `mangle.cjs`, put the JSON keys read at run time in the exclusion list.

## Related classes

UIDocument, UIScene, Scene3D, TextAsset, JsonAsset, ImageAsset, Timeline, ParticleSystem, WorldNode, UIButton, UILabel, UIInputField, UIScrollBar, UISnapScrollView, SpriteAtlas, AudioAsset
