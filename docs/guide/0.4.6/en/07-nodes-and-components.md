# Nodes and Components

What you see in a scene is built as a node tree. Nodes have a position and a place in the hierarchy, while features such as drawing and movement are handled by components attached to nodes. This chapter covers how the node classes relate, attaching children, adding and finding components, transforms, writing your own components, and walking the tree.

## How the classes relate

```text
Node                 parent and children, active state, name
└── ComponentNode    component list, tick
    └── TransformNode    local position, rotation, scale, opacity, drawing
        ├── WorldNode    content size, pivot, anchor, touch hit test (placed by hand)
        └── UINode       position solved from constraint variables (constraint based layout)
Component            feature attached to a node (Paint, Sprite, Text, Mask, UIButton ...)
```

- Ordinary 2D objects and screen elements are made with `WorldNode`. The scene's root node (`scene.getRoot()`) is a `WorldNode` too.
- `UINode` is a separate branch that does not connect to `WorldNode`. Placing nodes with constraints is covered in the "UI" chapter.
- `Component` is not a node. It attaches to a node derived from `ComponentNode` and draws and updates at that node's position.

## Creating and attaching nodes

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, Paint, Vector2, Color } from "./build/vanilla.js";

class NodeScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();

		const panel = new WorldNode();
		panel.setName("Panel");
		panel.setContentSize(Vector2.create(400, 240));
		panel.setLocalPosition(Vector2.create(640, 360));
		const panelPaint = panel.addComponent(Paint);
		panelPaint.setColor(new Color(0.2, 0.25, 0.35, 1));
		panelPaint.setRoundSize(16);
		root.addChild(panel);

		const badge = new WorldNode();
		badge.setName("Badge");
		badge.setContentSize(Vector2.create(64, 64));
		badge.setLocalPosition(Vector2.create(400, 0));
		const badgePaint = badge.addComponent(Paint);
		badgePaint.setColor("#ffcc33");
		badgePaint.setRoundSize(32);
		panel.addChild(badge);
	}

	preDraw(graphic) {
		super.preDraw(graphic);
		const engine = this.getEngine();
		const viewManager = engine.getViewManager();
		viewManager.applyViewRect(graphic);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new NodeScene());
```

- `addChild(child)` appends to the end of the child list. If the node was attached to another parent, it is detached from there first.
- `removeChild(child)` only detaches; it does not destroy the node. A detached node can be attached again.
- A node starts with default values from its constructor (position 0, 0, scale 1, rotation 0, opacity 1, active). A `WorldNode` has content size (0, 0) and its pivot and anchor at the center (0.5, 0.5).

## Positioning a WorldNode

The local position of a `WorldNode` is "where this node's pivot is, measured from the top left of the parent's content area". The pivot is a ratio inside the content area (0 to 1), so with the default (0.5, 0.5) the center of the node sits on its local position. In the example above, the center of `Badge` sits on the top right corner of `Panel` (400, 0).

| Method | Description |
| --- | --- |
| `setContentSize(size)`, `setContentSizeXY(width, height)` | Content size. `Paint` and `Sprite` fill this size |
| `setPivot(pivot)` | Pivot (clamped to 0 to 1). There are nine values such as `Pivot.topLeft`, `Pivot.middleCenter` and `Pivot.bottomRight` |
| `setAnchor(anchor)` | Anchor (0 to 1). Not used for drawing; only `setAnchoredPosition` uses it to compute a position |
| `setAnchoredPosition(position)` | Sets the local position measured from the anchor point (parent size x anchor) inside the parent's content area |
| `setRect(x, y, width, height)` | Sets the content size and local position together so the top left lands on (x, y), wherever the pivot is |

```javascript
import { WorldNode, Pivot, Vector2 } from "./build/vanilla.js";

const parent = new WorldNode();
parent.setPivot(Pivot.topLeft);
parent.setContentSize(Vector2.create(800, 600));

const corner = new WorldNode();
corner.setAnchor(Pivot.bottomRight);
corner.setContentSize(Vector2.create(100, 50));
parent.addChild(corner);
corner.setAnchoredPosition(Vector2.create(-60, -35));
const localPosition = corner.getLocalPosition();
console.log(localPosition.x, localPosition.y);

const label = new WorldNode();
label.setPivot(Pivot.topLeft);
parent.addChild(label);
label.setRect(20, 20, 300, 40);
const labelPosition = label.getLocalPosition();
console.log(labelPosition.x, labelPosition.y);
```

The first line is `740 565`. (800 x 1 - 60, 600 x 1 - 35) The second line is `20 20` because the pivot is the top left.

## Transforms

| Local (relative to parent) | Global (relative to root) | Description |
| --- | --- | --- |
| `setLocalPosition`, `setLocalPositionXY`, `getLocalPosition` | `setPosition`, `getPosition` | Position |
| `setLocalRotation`, `getLocalRotation` | `setRotation`, `getRotation` | Rotation (degrees, clockwise) |
| `setLocalScale`, `setLocalScaleXY`, `getLocalScale` | `setScale`, `getScale` | Scale |
| `setLocalOpacity`, `getLocalOpacity` | `getOpacity` | Opacity (clamped to 0 to 1, multiplied down to children) |

When drawing, a node moves to its local position, rotates, applies its scale, then moves back by the pivot (content size x pivot) and draws its components with the top left of the content area as the origin. Children repeat the same steps from that origin. So rotating and scaling a parent rotates and scales its children with it.

`WorldNode` also provides screen side tests.

- `getWorldCorners()`: the four corners after all parents' position, rotation and scale (top left, top right, bottom right, bottom left)
- `getWorldBounds()`: the axis aligned rectangle around those four points
- `contains(viewPosition)`: whether a point in view coordinates is inside the node (correct for rotated nodes too)
- `convertViewToLocal(viewPosition)`: converts view coordinates to this node's content area coordinates (top left is 0, 0)

## Active state and draw order

- A node with `setActive(false)` and its descendants receive no updates (`tick`), no drawing and no touch hit tests. `isActiveInHierarchy()` checks that every node up to the root is active.
- A node with opacity 0 draws neither itself nor its descendants, but still receives updates.
- Children are drawn in child list order. Later children appear on top. Change the order among siblings with `setSiblingIndex(index)` and read it with `getSiblingIndex()`.

## Adding and finding components

| Method | Description |
| --- | --- |
| `addComponent(Type)` | Takes a class, creates and attaches a new instance, and returns it |
| `getOrAddComponent(Type)` | The existing one if there is one, otherwise a newly attached one |
| `getComponent(Type)` | The first component of that class (or a subclass), or `null` |
| `getComponents(Type)` | Every component of that class (array) |
| `hasComponent(Type)` | Whether there is one |
| `getAllComponents()` | All of them, in attach order |
| `removeComponent(component)` | Detaches the instance |

A component declares the components it needs with `require()`. Right before attaching, `addComponent` first attaches that list to the same node with `getOrAddComponent`. For example, `UILabel` requires `Text` and `RichText`, and `UIScrollView` requires `Mask`.

Attaching goes constructor, node assignment (`setNode`), attaching required components, then `attach(node)`. Detaching clears the node, removes it from the list, and then calls `detach(node)`.

## Writing a component

Extend `Component` and override only what you need.

| Method to override | When it is called |
| --- | --- |
| `attach(node)`, `detach(node)` | When attached to a node, when detached |
| `tick(timeDelta)` | Every frame while the node is active. Only components that override `tick` are called (`isTickNeeded()`) |
| `draw(graphic)` | When the node is visible and the component is enabled (`isEnable()`). The origin is the top left of the node's content area |
| `require()` | Right before attaching. The list of classes to attach with it |
| `isDrawnInsideContent()` | Return `true` if you draw only inside the content area. When every enabled component of the node says so, off-screen culling skips drawing the node while it is off screen |

```javascript
import { Engine, EngineConfiguration, Scene, WorldNode, Component, Paint, Vector2, Color } from "./build/vanilla.js";

class Spin extends Component {
	#degreesPerSecond;

	constructor() {
		super();
		this.#degreesPerSecond = 90;
	}

	setDegreesPerSecond(degreesPerSecond) {
		this.#degreesPerSecond = degreesPerSecond;
	}

	tick(timeDelta) {
		const node = this.getNode();
		const rotation = node.getLocalRotation();
		node.setLocalRotation(rotation + this.#degreesPerSecond * timeDelta);
	}
}

class CrossMark extends Component {
	draw(graphic) {
		const node = this.getNode();
		const contentSize = node.getContentSize();
		graphic.setStrokeColor("#ffffff");
		graphic.drawLine([Vector2.create(0, 0), Vector2.create(contentSize.x, contentSize.y)], 4);
		graphic.drawLine([Vector2.create(contentSize.x, 0), Vector2.create(0, contentSize.y)], 4);
	}

	isDrawnInsideContent() {
		return true;
	}
}

class ComponentScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		const root = this.getRoot();
		const node = new WorldNode();
		node.setContentSize(Vector2.create(160, 160));
		node.setLocalPosition(Vector2.create(640, 360));
		const paint = node.addComponent(Paint);
		paint.setColor(new Color(0.8, 0.3, 0.3, 1));
		node.addComponent(CrossMark);
		const spin = node.addComponent(Spin);
		spin.setDegreesPerSecond(45);
		root.addChild(node);

		const foundSpin = node.getComponent(Spin);
		const hasCrossMark = node.hasComponent(CrossMark);
		console.log(foundSpin === spin, hasCrossMark);
	}

	preDraw(graphic) {
		super.preDraw(graphic);
		const engine = this.getEngine();
		const viewManager = engine.getViewManager();
		viewManager.applyViewRect(graphic);
	}
}

const engineConfiguration = new EngineConfiguration();
engineConfiguration.referenceResolutionSize = Vector2.create(1280, 720);
engineConfiguration.autoResizeOnWindowResize = true;
const engine = new Engine(engineConfiguration);
engine.run(new ComponentScene());
```

Components draw in attach order. In the example above, `Paint` fills the background and then `CrossMark` draws lines on top of it.

## Walking the node tree

| Method | Description |
| --- | --- |
| `getParent()`, `isRoot()`, `isLeaf()` | Parent, whether it has no parent, whether it has no children |
| `getChildren()`, `getChildCount()`, `getChild(index)` | Direct children |
| `findChildByName(name)`, `findChild(predicate)` | First match among direct children |
| `findDescendantByName(name)`, `findChildRecursive(predicate)` | First match among all descendants, depth first (`findChildRecursiveByName` is the same as `findDescendantByName`) |
| `removeChildByName(name)`, `removeChildAt(index)`, `removeChildren()` | Detach direct children |
| `destroyChildrenWhere(predicate)` | Detaches the direct children that match, calls `destroy()` on them, and returns how many |

```javascript
import { WorldNode, Paint } from "./build/vanilla.js";

function createNode(name) {
	const node = new WorldNode();
	node.setName(name);
	return node;
}

function visit(node, depth, lines) {
	const name = node.getName();
	lines.push(`${"  ".repeat(depth)}${name}`);
	const children = node.getChildren();
	for (const child of children) {
		visit(child, depth + 1, lines);
	}
}

const root = createNode("root");
const player = createNode("Player");
const weapon = createNode("Weapon");
const enemies = createNode("Enemies");
root.addChild(player);
player.addChild(weapon);
root.addChild(enemies);
for (let index = 0; index < 3; ++index) {
	const enemy = createNode(`Enemy${index}`);
	enemy.addComponent(Paint);
	enemies.addChild(enemy);
}

const lines = [];
visit(root, 0, lines);
console.log(lines.join("\n"));

const foundWeapon = root.findDescendantByName("Weapon");
const paintedNode = root.findChildRecursive((node) => {
	return node.hasComponent(Paint);
});
const removedCount = enemies.destroyChildrenWhere((node) => {
	return node.getName() !== "Enemy0";
});
const paintedName = paintedNode.getName();
const enemyCount = enemies.getChildCount();
console.log(foundWeapon === weapon, paintedName, removedCount, enemyCount);
```

## 2D physics

`PhysicsWorld2D` holds the bodies and shapes and computes collisions, and the `RigidBody2D` component copies the position of a body to its node. The simulation does not depend on drawing, so it also runs on a server or in a tool.

![The physics2d example: the character jumps from a moving platform to a diving board while a bridge, a windmill, a cart and a lift move on joints](../images/physics2d.webp)

### Directions and units

- Positions use the same screen coordinates as nodes. x grows to the right and **y grows downward**. The default gravity is `(0, 10)` meters per second squared, so bodies fall down the screen. A jump has a negative y velocity.
- Angles are in radians and **positive is clockwise on the screen**, the same as node angles. A positive surface speed or motor speed is also clockwise.
- The 50 in `new WorldDefinition2D(50)` is the length of 1 meter. To use pixels, pass how many pixels make 1 meter. Gravity, the maximum speed, the contact margin and the sleep speed all follow this value. If you leave it out it is 1, and bodies placed in pixels seem to fall very slowly.
- In 3D physics y points up. Everything else has the same names and structure, with `2D` or `3D` at the end.

### Let a body move a node

```javascript
import { BodyDefinition2D, BodyType2D, Engine, EngineConfiguration, Paint, PhysicsWorld2D, Pivot, Polygon2D, RigidBody2D, Scene, Segment2D, ShapeDefinition2D, Vector2, WorldDefinition2D, WorldNode } from "./build/vanilla.js";

class MainScene extends Scene {
	initialize(engine) {
		super.initialize(engine);
		// 50 pixels are 1 meter, so gravity is 500 pixels per second squared, down the screen.
		this.world = new PhysicsWorld2D(new WorldDefinition2D(50));
		const groundId = this.world.createBody(new BodyDefinition2D());
		this.world.createShape(groundId, new ShapeDefinition2D(), Segment2D.create(Vector2.create(0, 600), Vector2.create(1280, 600)));

		const bodyDefinition = new BodyDefinition2D();
		bodyDefinition.type = BodyType2D.dynamic;
		bodyDefinition.position = Vector2.create(640, 100);
		bodyDefinition.angle = 0.4;
		const bodyId = this.world.createBody(bodyDefinition);
		this.world.createShape(bodyId, new ShapeDefinition2D(), Polygon2D.makeBox(40, 40));

		const boxNode = new WorldNode();
		boxNode.setPivot(Pivot.middleCenter);
		boxNode.setContentSize(Vector2.create(80, 80));
		boxNode.addComponent(Paint).setColor("#e6b34d");
		boxNode.addComponent(RigidBody2D).setBody(this.world, bodyId);
		this.getRoot().addChild(boxNode);
	}

	tick(timeDelta) {
		// Move the world first, then the nodes that follow its bodies.
		this.world.advance(timeDelta);
		super.tick(timeDelta);
	}
}

const engine = new Engine(new EngineConfiguration());
engine.run(new MainScene());
```

- `advance` runs fixed steps (1/60 second with 4 sub-steps by default) and keeps the leftover time. To count steps yourself, call `step(1 / 60, 4)`.
- The node is drawn between the last two steps, so motion is smooth at any refresh rate. Turn this off with `setInterpolationEnabled(false)`.
- The origin of the body is the position of the node. With the pivot at the center, the node lines up with `Polygon2D.makeBox`. The world position stays right even if the parent node is moved, rotated or scaled.
- Removing the node does not remove the body. Call `world.destroyBody(bodyId)` as well.
- `PhysicsDebugDraw2D.draw(world, graphic, 2)` draws the shapes and joints from inside the `draw` of a scene. Static bodies are green, kinematic blue, dynamic orange, sleeping gray and sensors light blue.

### Bodies and shapes

| Body | Use |
| --- | --- |
| `BodyType2D.static` | The map, which does not move (default) |
| `BodyType2D.kinematic` | Platforms that move at a set velocity and are never pushed. `setTargetTransform` makes one follow a position |
| `BodyType2D.dynamic` | Things that react to gravity and forces |

| Shape | |
| --- | --- |
| `Circle2D`, `Capsule2D` | Circle and capsule |
| `Polygon2D` | Convex polygon with up to 8 vertices and optional rounded corners |
| `Segment2D` | Line segment that blocks from both sides |
| `createChain` | Ground made of connected segments. Bodies do not catch on the joints |

These go into `ShapeDefinition2D`.

- `friction`, `restitution`, `density` and `rollingResistance` (makes rolling balls stop).
- `surfaceSpeed`: a conveyor belt. A positive value carries things on top to the right of the screen.
- `isOneWay`: a one-way platform. It holds only what comes from the `oneWayDirection` side (up by default).
- `isSensor`: does not block and only reports overlaps. Read them after a step with `getSensorBeginEvents` and `getSensorEndEvents`.
- `filter`: chooses what collides with `categoryBits`, `maskBits` and `groupIndex`.
- `enableHitEvents`: reports the point and speed of hard hits through `getContactHitEvents`. Use it for sounds or breaking things.

The start and end of a contact are in `getContactBeginEvents` and `getContactEndEvents`. Events stay only until the next step. If `advance` runs several steps, it keeps the events of all of them.

A dynamic body does not pass through static shapes, no matter how fast it is. To stop fast bodies from passing through other moving bodies too, turn on `isBullet` for the body. Thin walls can be a `Segment2D` or a chain.

### A character that walks and jumps

`CharacterController2D` is a capsule that moves by the amount you give it, not by forces. It slides along walls, climbs steps and stays on the ground when going downhill.

```javascript
import { BodyDefinition2D, BodyType2D, CharacterController2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(50));
const mapId = world.createBody(new BodyDefinition2D());
world.createShape(mapId, new ShapeDefinition2D(), Polygon2D.makeOffsetBox(400, 10, Vector2.create(400, 610), 0));

// A platform that holds only what comes from above.
const oneWayDefinition = new ShapeDefinition2D();
oneWayDefinition.isOneWay = true;
world.createShape(mapId, oneWayDefinition, Polygon2D.makeOffsetBox(60, 5, Vector2.create(200, 535), 0));

// A platform that moves to the right at 40 pixels per second.
const liftDefinition = new BodyDefinition2D();
liftDefinition.type = BodyType2D.kinematic;
liftDefinition.position = Vector2.create(500, 590);
liftDefinition.linearVelocity = Vector2.create(40, 0);
world.createShape(world.createBody(liftDefinition), new ShapeDefinition2D(), Polygon2D.makeBox(50, 5));

const controller = new CharacterController2D(14, 52);
controller.setFootPosition(Vector2.create(200, 599));
const stepSeconds = 1 / 60;
let fallSpeed = 0;
const walk = (direction, isJumping) => {
	world.step(stepSeconds, 4);
	controller.followGround(world, stepSeconds);
	if (controller.isGrounded()) {
		fallSpeed = isJumping ? -480 : 0;
	}
	fallSpeed += 1000 * stepSeconds;
	controller.moveBy(world, Vector2.create(direction * 180 * stepSeconds, fallSpeed * stepSeconds));
};

walk(0, false);
walk(0, true);
for (let step = 0; step < 90; ++step) {
	walk(0, false);
}
if (!controller.isGrounded() || controller.getFootPosition().y > 530) {
	throw new Error("the character is not on the platform");
}
```

- The game computes gravity and jumps as a vertical speed and adds it to the movement. Set the vertical speed back to 0 while the character is on the ground.
- The default size is radius 0.4 and height 1.8. If you use pixels, pass pixels as above. The skin width and step height follow the size, and you can change them with `setSkinWidth`, `setStepHeight`, `setSlopeLimit` and `setGroundSnapDistance`.
- `followGround` lets the character ride moving platforms, turning platforms and belts. Call it after the world step and before `moveBy`.
- The character jumps through one-way platforms from below. To drop through one, keep `setOneWayIgnored(true)` on while the down key is held.
- Dynamic bodies only block the character. To push one, call `applyForce` at the point given by `getHits`.
- The controller does not create a body, so sensors and other bodies do not see the character. If they should, create a kinematic body of the same size, make it follow with `setTargetTransform`, and exclude it from the character with `setIgnoredBody`.

### Joints

| Joint | What it does |
| --- | --- |
| `createDistanceJoint` | Keeps the distance between two points. Ropes and springs |
| `createHingeJoint` | Turns around a point. Doors, bridges and windmills |
| `createSliderJoint` | Slides along an axis. Lifts and pistons |
| `createWeldJoint` | Glues two bodies. Bends if you give it a frequency |
| `createWheelJoint` | Wheel with suspension |
| `createMotorJoint` | Matches the relative velocity and place of two bodies within the force you give. Floor friction, a following body |
| `createMouseJoint` | Drags the grabbed point of a body to a target. Picking up with a mouse or a finger |

Set the motor, limit and spring in the definition, or change them later on the joint from `getJoint`. Forces use the length unit of the world, so the numbers are large when you work in pixels.

```javascript
import { BodyDefinition2D, BodyType2D, HingeJointDefinition2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(50));
const wallId = world.createBody(new BodyDefinition2D());
const doorDefinition = new BodyDefinition2D();
doorDefinition.type = BodyType2D.dynamic;
doorDefinition.position = Vector2.create(640, 300);
const doorId = world.createBody(doorDefinition);
world.createShape(doorId, new ShapeDefinition2D(), Polygon2D.makeBox(50, 5));

const hingeDefinition = new HingeJointDefinition2D();
hingeDefinition.bodyIdA = wallId;
hingeDefinition.bodyIdB = doorId;
hingeDefinition.setWorldFrame(world, Vector2.create(590, 300));
hingeDefinition.enableLimit = true;
hingeDefinition.lowerAngle = 0;
hingeDefinition.upperAngle = Math.PI / 4;
const hingeId = world.createHingeJoint(hingeDefinition);

for (let step = 0; step < 240; ++step) {
	world.step(1 / 60, 4);
}
// Gravity turns the door clockwise until it reaches the limit.
console.log(world.getJointAngle(hingeId).toFixed(2)); // 0.79
```

The motor joint and the mouse joint pull with force. They are not teleports, so the body catches on walls and pushes other bodies. Create a mouse joint when you grab, move the target with `setTarget` while dragging, and remove it with `destroyJoint` on release. Without a force limit the body follows closely; set one to keep heavy things from being lifted.

The type of a body (static, kinematic, dynamic) can be changed after it is made with `PhysicsWorld2D.setBodyType`, for platforms that break off or objects you pick up and put down. Shapes, joints and place stay, the mass is computed again, and bodies that touch it or are joined to it wake up. The velocity carries over, and a body that becomes static stops.

```javascript
import { BodyDefinition2D, BodyType2D, MouseJointDefinition2D, PhysicsWorld2D, Polygon2D, ShapeDefinition2D, Vector2, WorldDefinition2D } from "./build/vanilla.js";

const world = new PhysicsWorld2D(new WorldDefinition2D(1));
const groundId = world.createBody(new BodyDefinition2D());
const boxDefinition = new BodyDefinition2D();
boxDefinition.type = BodyType2D.dynamic;
const boxId = world.createBody(boxDefinition);
world.createShape(boxId, new ShapeDefinition2D(), Polygon2D.makeBox(0.5, 0.5));

// Grab the box at its center and drag it. The ground body takes no force.
const mouseDefinition = new MouseJointDefinition2D();
mouseDefinition.bodyIdA = groundId;
mouseDefinition.bodyIdB = boxId;
mouseDefinition.setWorldFrame(world, Vector2.create(0, 0));
const jointId = world.createMouseJoint(mouseDefinition);
world.getJoint(jointId).setTarget(Vector2.create(3, -2));
for (let step = 0; step < 120; ++step) {
	world.step(1 / 60, 4);
}
if (Math.abs(world.getBody(boxId).getPosition().x - 3) > 0.05) {
	throw new Error("the box did not follow");
}
world.destroyJoint(jointId);

// A held object stops being dynamic and becomes dynamic again when released.
world.setBodyType(boxId, BodyType2D.kinematic);
world.setBodyType(boxId, BodyType2D.dynamic);
```

### Queries

- `castRayClosest`, `castRayAll`: rays. Pass a translation and get the shape, point, normal and fraction of the hit.
- `castShapeClosest`, `castShapeAll`: push a shape along a path. Use them for wide bullets or the path of a sword.
- `overlapPoint`, `overlapShape`, `overlapAabb`: call back for each overlapping shape. Use them for explosion ranges or picking.
- `findClosestPoint`: the closest shape within a distance, and the point on it.
- All of them narrow the search with `QueryFilter2D`.

### Good to know

- Bodies at rest fall asleep and are left out of the simulation. They wake up when something hits them, a force is applied or their support disappears. `setTransform` moves a body directly, without checking what lies on the way.
- NaN and infinity are not accepted. Setters keep the previous value, and definitions fall back to the default. Shapes with zero size are not created and return `null`. `Polygon2D.makePolygon` wraps its points in a convex outline, so split a concave shape into convex pieces on one body.
- The simulation uses 64-bit floats and its own trigonometry. If you create things in the same order and run the same steps, vanilla.js and vanilla-engine give bit-identical results.

The example [`examples/physics2d`](https://github.com/ddukbaek2/vanilla.js/blob/release/examples/physics2d) has everything from this section in one scene.

## Things to watch

- `getLocalPosition()`, `getLocalScale()`, `getPivot()` and `getContentSize()` return copies. Changing the returned vector does not change the node, so `set` the changed value back.
- `getComponent(Type)` finds subclasses too. `Sprite` extends `Paint`, so `getComponent(Paint)` may return a `Sprite`.
- `setEnable(false)` stops that component's drawing, but its `tick` keeps being called while the node is active. To stop updates too, check `isEnable()` inside the component or turn the node off.
- For a node to receive touches, besides `WorldNode.setInteractable(true)`, the scene has to pass touches to nodes. (`TouchRecognizer`, "Input" chapter)
- The root node is created in the scene's `create()` and gets the view size in `load`. Attach nodes after `create` has run (after `super.create()`), or in `load` or `initialize`.

## Related classes

Node, ComponentNode, TransformNode, WorldNode, UINode, Component, Pivot, Paint, Scene, BodyDefinition2D, BodyType2D, CharacterController2D, PhysicsDebugDraw2D, PhysicsWorld2D, RigidBody2D, ShapeDefinition2D, WorldDefinition2D
