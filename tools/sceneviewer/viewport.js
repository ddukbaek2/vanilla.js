//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { drawSceneMarks, findMark } from "./scenemarks.js";
import { FoliageTool } from "./foliagetool.js";
import { AXIS_COLOR_LIST, LookTool, TransformTool } from "./gizmotools.js";
import { SurfaceDragTool, VertexTool, findSurface, readRestPosition } from "./placetools.js";
import { isAttachedTo, readPlacement } from "./placement.js";
import { isGroundObject, isShapedObject, SceneLayout } from "./scenedata.js";
import { ViewMode } from "./scenedocument.js";
import { clampValue, IDENTITY_QUATERNION, ONE_VECTOR, readBoundsCornerList } from "./scenemath.js";
import { ScenePicker } from "./scenepicker.js";
import { TerrainTool } from "./terraintool.js";
import { createScreenRay, projectPoint, ViewCamera } from "./viewcamera.js";
import { ViewportRenderer } from "./viewportrenderer.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const ROTATE_RADIAN_PER_PIXEL = 0.008; // 끈 점마다 도는 각.
const LOOK_RADIAN_PER_PIXEL = 0.0035;
const ZOOM_PER_WHEEL_PIXEL = 0.0012; // 휠 한 칸(점)마다 거리의 배를 바꾸는 몫.
const CLICK_DISTANCE = 4; // 이보다 덜 움직이면 누름이다.
const WALL_SLOPE = 0.5; // 면의 위쪽 성분이 이보다 작으면 벽으로 본다.
const COMPASS_RADIUS = 34;
const COMPASS_MARGIN = 54;
const FLY_KEY_TABLE = { KeyW: [0, 0, 1], KeyS: [0, 0, -1], KeyA: [-1, 0, 0], KeyD: [1, 0, 0], KeyQ: [0, -1, 0], KeyE: [0, 1, 0], ArrowUp: [0, 0, 1], ArrowDown: [0, 0, -1], ArrowLeft: [-1, 0, 0], ArrowRight: [1, 0, 0] };
const COMPASS_AXIS_LIST = [
	{ axis: 0, sign: 1, azimuth: System.Math.PI * 0.5, elevation: 0 }, { axis: 0, sign: -1, azimuth: -System.Math.PI * 0.5, elevation: 0 },
	{ axis: 1, sign: 1, azimuth: 0, elevation: System.Math.PI * 0.5 }, { axis: 1, sign: -1, azimuth: 0, elevation: -System.Math.PI * 0.5 },
	{ axis: 2, sign: 1, azimuth: 0, elevation: 0 }, { axis: 2, sign: -1, azimuth: System.Math.PI, elevation: 0 },
];


//==============================================================================
// 씬 화면. (엔진이 그린 캔버스와 그 위의 손잡이, 고르기, 카메라 조작)
// - 고치는 화면: 왼쪽 누르기는 고르기, 빈 곳을 끌면 네모로 고르기, 고른 물체를 끌면 표면을 따라 옮기기, 오른쪽을 누른 채 WASD 로 날기, 가운데 끌기는 옮기기, Alt 끌기는 돌아보기.
// - 보는 화면: 왼쪽 끌기는 돌리기, 오른쪽 끌기는 옮기기. (문서의 카메라를 움직인다)
//==============================================================================
export class SceneViewport {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { HTMLCanvasElement } */ #canvas;
	/** @private @type { HTMLCanvasElement } */ #overlayCanvas;
	/** @private @type { ViewportRenderer } */ #renderer;
	/** @private @type { ScenePicker } */ #picker;
	/** @private @type { ViewCamera } */ #camera;
	/** @private @type { SceneLayout } */ #baseLayout; // 끄는 동안 바탕 문서의 짜임.
	/** @private @type { Map<string, ViewportTool> } */ #toolTable;
	/** @private @type { ViewportTool } */ #tool;
	/** @private @type { SurfaceDragTool } */ #surfaceTool;
	/** @private @type { VertexTool } */ #vertexTool;
	/** @private @type { boolean } */ #isVertexHeld;
	/** @private @type { object } */ #snapSettings;
	/** @private @type { boolean } */ #isEditing;
	/** @private @type { boolean } */ #isGridShown;
	/** @private @type { object } */ #handlers; // { edited, duplicate, contextMenu, frameSelection, fitModel, isLocked, stateChanged }.
	/** @private @type { Map<number, object> } */ #pointerTable; // 누른 손가락과 마우스.
	/** @private @type { object | null } */ #press; // 지금의 끌기. ({ kind, startX, startY, ... })
	/** @private @type { object | null } */ #hoverPointer;
	/** @private @type { Set<string> } */ #flyKeySet;
	/** @private @type { number } */ #flySpeed; // 날기의 빠르기. (배)
	/** @private @type { object | null } */ #placement; // 놓는 중인 애셋. ({ item, name, position })
	/** @private @type { object } */ #statistics;
	/** @private @type { Function } */ #readShapeItems; // 장면에 겹쳐 그릴 선과 면. (충돌 모양, 길 찾기 메시, 걷는 캐릭터)

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 * @param { HTMLCanvasElement } canvas - 엔진이 그리는 캔버스.
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그 렌더링 컨텍스트.
	 * @param { object } handlers - 화면 밖에서 할 일. (duplicate, contextMenu, frameSelection, fitModel, isLocked, stateChanged)
	 */
	constructor(document, canvas, webGL2RenderingContext, handlers) {
		this.#document = document;
		this.#canvas = canvas;
		this.#handlers = handlers;
		this.#renderer = new ViewportRenderer(webGL2RenderingContext);
		this.#picker = new ScenePicker(document);
		this.#camera = new ViewCamera(document);
		this.#baseLayout = new SceneLayout();
		this.#toolTable = new System.Map([new LookTool(this), new TransformTool(this, "move"), new TransformTool(this, "rotate"), new TransformTool(this, "scale"), new TerrainTool(this), new FoliageTool(this)].map((tool) => [tool.getName(), tool]));
		this.#tool = this.#toolTable.get("move");
		this.#surfaceTool = new SurfaceDragTool(this);
		this.#vertexTool = new VertexTool(this);
		this.#isVertexHeld = false;
		this.#snapSettings = { isLocal: false, isMoveSnapped: false, moveStep: 0.5, isRotateSnapped: false, rotateStep: 15, isScaleSnapped: false, scaleStep: 0.1 };
		this.#isEditing = true;
		this.#isGridShown = true;
		this.#pointerTable = new System.Map();
		this.#press = null;
		this.#hoverPointer = null;
		this.#flyKeySet = new System.Set();
		this.#flySpeed = 1;
		this.#placement = null;
		this.#readShapeItems = () => [];
		this.#statistics = { framesPerSecond: 0, frameCount: 0, startTime: 0 };
		this.#element = System.document.createElement("div");
		this.#element.className = "sceneViewport";
		this.#overlayCanvas = System.document.createElement("canvas");
		this.#overlayCanvas.className = "viewportOverlay";
		canvas.classList.add("viewportCanvas");
		this.#element.append(canvas, this.#overlayCanvas);
		this.#listen();
	}

	getElement() {
		return this.#element;
	}

	getDocument() {
		return this.#document;
	}

	getPicker() {
		return this.#picker;
	}

	getCamera() {
		return this.#camera;
	}

	getFrame() {
		return this.#camera.getFrame();
	}

	getBaseLayout() {
		return this.#baseLayout;
	}

	getSnapSettings() {
		return this.#snapSettings;
	}

	setSnapSettings(values) {
		this.#snapSettings = { ...this.#snapSettings, ...values };
	}

	isGridShown() {
		return this.#isGridShown;
	}

	setGridShown(isShown) {
		this.#isGridShown = isShown;
	}

	isEditing() {
		return this.#isEditing;
	}

	//==============================================================================
	// 장면에 겹쳐 그릴 것을 읽는 함수 정하기. (viewportrenderer 의 drawShapes 가 받는 꼴)
	//==============================================================================
	setShapeReader(readShapeItems) {
		this.#readShapeItems = readShapeItems;
	}

	//==============================================================================
	// 고치기와 보기 가르기. (보기는 문서의 카메라를 움직인다)
	//==============================================================================
	setEditing(isEditing) {
		this.#cancelPress();
		this.#isEditing = isEditing;
	}

	getToolName() {
		return this.#tool.getName();
	}

	getTool(name) {
		return this.#toolTable.get(name);
	}

	//==============================================================================
	// 도구가 제 값을 바꿨다고 알리기. (막대와 칸을 다시 채운다)
	//==============================================================================
	notifyStateChanged() {
		this.#handlers.stateChanged();
	}

	//==============================================================================
	// 다른 고치기가 끌기를 끝냈으면 도구도 놓기. (뗄 때까지 남은 움직임은 버린다)
	//==============================================================================
	#dropInterruptedPress() {
		const press = this.#press;
		if (press !== null && press.kind === "tool" && press.interruptCount !== this.#document.getInterruptCount()) {
			press.tool.cancel();
			press.kind = "idle";
			press.isMoved = true;
		}
	}

	setTool(name) {
		if (this.#press !== null && this.#press.kind === "tool") {
			return;
		}
		this.#tool = this.#toolTable.get(name);
		this.#handlers.stateChanged();
	}

	isFlying() {
		return this.#press !== null && this.#press.kind === "fly";
	}

	isBusy() {
		return this.#press !== null || this.#placement !== null;
	}

	//==============================================================================
	// 물체의 월드 상자. (이름이 null 이면 장면 전체, 카메라의 저절로 맞추기에 쓴다)
	//==============================================================================
	readBounds = (name) => {
		if (name === null) {
			const scene = this.#document.getScene();
			return scene !== null ? scene.getBounds() : null;
		}
		return this.#picker.getWorldBounds(name);
	};

	//==============================================================================
	// 함께 움직일 것들. (부모가 함께 골라졌으면 자식은 빼고, 잠근 것도 뺀다)
	//==============================================================================
	readMovableIdList() {
		const selection = this.#document.getSelection();
		const layout = this.#document.getLayout();
		const rootNameSet = new System.Set(layout.readRootNameList(this.#document.getSelectedObjectNameList()));
		// 물체는 있기만 하면 자리가 있다. (많이 골랐을 때 자리를 모두 셈하지 않게)
		return selection.filter((id) => !this.#handlers.isLocked(id) && (id.startsWith("object:") ? rootNameSet.has(id.slice(7)) && layout.findObject(id.slice(7)) !== null : !isAttachedTo(this.#document.getData(), layout, id, rootNameSet) && readPlacement(this.#document.getData(), layout, id, this.readBounds) !== null));
	}

	readPivotPlacement() {
		const idList = this.readMovableIdList();
		return idList.length > 0 ? readPlacement(this.#document.getData(), this.#document.getLayout(), idList[idList.length - 1], this.readBounds) : null;
	}

	duplicateForDrag() {
		this.#handlers.duplicate();
	}

	//==============================================================================
	// 물체가 화면의 점 둘레에 있는지. (꼭짓점을 다 보기 전에 거른다)
	//==============================================================================
	isNearScreenPoint(name, x, y, reach) {
		const rect = this.#readScreenRect(name);
		return rect !== null && x > rect.left - reach && x < rect.right + reach && y > rect.top - reach && y < rect.bottom + reach;
	}

	#readScreenRect(name) {
		const bounds = this.#picker.getWorldBounds(name);
		if (bounds === null) {
			return null;
		}
		const pointList = readBoundsCornerList(bounds).map((corner) => projectPoint(this.getFrame(), corner)).filter((point) => point !== null);
		if (pointList.length === 0) {
			return null;
		}
		const [xList, yList] = [pointList.map((point) => point.x), pointList.map((point) => point.y)];
		return { left: System.Math.min(...xList), right: System.Math.max(...xList), top: System.Math.min(...yList), bottom: System.Math.max(...yList), isWhole: pointList.length === 8 };
	}

	//==============================================================================
	// 화면의 점에 있는 것의 번호표. (표시(빛, 카메라) > 물체)
	//==============================================================================
	pickAt(x, y) {
		const mark = findMark(this, x, y);
		if (mark !== null) {
			return mark;
		}
		const hit = this.#picker.pick(createScreenRay(this.getFrame(), x, y), (name) => this.#handlers.isLocked("object:" + name));
		return hit !== null ? "object:" + hit.name : null;
	}

	//==============================================================================
	// 누름과 휠 듣기.
	//==============================================================================
	#listen() {
		const element = this.#overlayCanvas;
		element.addEventListener("pointerdown", (pointerEvent) => this.#pointerDown(pointerEvent));
		element.addEventListener("pointermove", (pointerEvent) => this.#pointerMove(pointerEvent));
		element.addEventListener("pointerup", (pointerEvent) => this.#pointerUp(pointerEvent));
		element.addEventListener("pointercancel", (pointerEvent) => {
			this.#pointerTable.delete(pointerEvent.pointerId);
			this.#cancelPress();
		});
		element.addEventListener("pointerleave", () => {
			this.#hoverPointer = null;
			if (this.#press === null) {
				this.#tool.leave();
			}
		});
		element.addEventListener("contextmenu", (mouseEvent) => mouseEvent.preventDefault());
		element.addEventListener("dblclick", (mouseEvent) => {
			if (!this.#isEditing) {
				this.#handlers.fitModel();
				return;
			}
			const pointer = this.#readPointer(mouseEvent);
			if (this.#findCompassAxis(pointer.x, pointer.y) === null && this.pickAt(pointer.x, pointer.y) !== null) {
				this.#handlers.frameSelection();
			}
		});
		element.addEventListener("wheel", (wheelEvent) => this.#wheel(wheelEvent), { passive: false });
		System.addEventListener("keydown", (keyboardEvent) => {
			if (this.isFlying() && FLY_KEY_TABLE[keyboardEvent.code] !== undefined) {
				this.#flyKeySet.add(keyboardEvent.code);
			}
			if (keyboardEvent.code === "KeyV" && this.#isEditing && !isTypingTarget(keyboardEvent.target) && !keyboardEvent.ctrlKey && !keyboardEvent.metaKey) {
				this.#isVertexHeld = true;
			}
		});
		System.addEventListener("keyup", (keyboardEvent) => {
			this.#flyKeySet.delete(keyboardEvent.code);
			if (keyboardEvent.code === "KeyV") {
				this.#isVertexHeld = false;
			}
		});
		System.addEventListener("blur", () => {
			this.#flyKeySet.clear();
			this.#isVertexHeld = false;
		});
	}

	#readPointer(mouseEvent) {
		const rect = this.#overlayCanvas.getBoundingClientRect();
		return {
			x: mouseEvent.clientX - rect.left, y: mouseEvent.clientY - rect.top, isAlt: mouseEvent.altKey === true, isShift: mouseEvent.shiftKey === true, isCommand: mouseEvent.ctrlKey === true || mouseEvent.metaKey === true, isTouch: mouseEvent.pointerType === "touch",
		};
	}

	#wheel(wheelEvent) {
		wheelEvent.preventDefault();
		if (this.getFrame() === null) {
			return;
		}
		if (this.isFlying()) {
			this.#flySpeed = clampValue(this.#flySpeed * System.Math.exp(-wheelEvent.deltaY * 0.002), 0.05, 40);
			return;
		}
		const pointer = this.#readPointer(wheelEvent);
		const scale = System.Math.exp(wheelEvent.deltaY * ZOOM_PER_WHEEL_PIXEL);
		this.#camera.zoom(scale, this.#isEditing && this.#camera.isFree() ? this.#readZoomAnchor(pointer) : null);
	}

	//==============================================================================
	// 다가갈 점. (가리킨 자리에서 보는 곳의 깊이)
	//==============================================================================
	#readZoomAnchor(pointer) {
		const frame = this.getFrame();
		const ray = createScreenRay(frame, pointer.x, pointer.y);
		const slope = ray.direction.reduce((sum, value, axis) => sum + value * frame.forward[axis], 0);
		return ray.origin.map((value, axis) => value + ray.direction[axis] * frame.distance / slope);
	}

	//==============================================================================
	// 누르기 시작.
	//==============================================================================
	#pointerDown(pointerEvent) {
		if (this.getFrame() === null) {
			return;
		}
		if (System.document.activeElement !== null && System.document.activeElement !== System.document.body) {
			System.document.activeElement.blur();
		}
		this.#overlayCanvas.setPointerCapture(pointerEvent.pointerId);
		const pointer = this.#readPointer(pointerEvent);
		this.#pointerTable.set(pointerEvent.pointerId, pointer);
		if (this.#pointerTable.size > 1) {
			this.#cancelPress();
			this.#press = { kind: "pinch" };
			return;
		}
		const press = { kind: "orbit", button: pointerEvent.button, startX: pointer.x, startY: pointer.y, lastX: pointer.x, lastY: pointer.y, isMoved: false, isAdded: pointer.isShift || pointer.isCommand };
		this.#press = press;
		const compassAxis = this.#isEditing ? this.#findCompassAxis(pointer.x, pointer.y) : null;
		if (compassAxis !== null && pointerEvent.button === 0) {
			press.kind = "compass";
			press.compassAxis = compassAxis;
			return;
		}
		if (pointerEvent.button === 1) {
			press.kind = "pan";
			return;
		}
		if (pointerEvent.button === 2) {
			press.kind = this.#isEditing ? "fly" : "pan";
			return;
		}
		if (!this.#isEditing) {
			press.kind = pointer.isShift ? "pan" : "orbit";
			return;
		}
		const tool = this.#isVertexHeld ? this.#vertexTool : this.#tool;
		if (tool.pointerDown(pointer)) {
			press.kind = "tool";
			press.tool = tool;
			press.interruptCount = this.#document.getInterruptCount();
			return;
		}
		if (this.#tool.isNavigating()) {
			return;
		}
		press.pickedId = this.pickAt(pointer.x, pointer.y);
		// 지형은 몸통을 끌어 옮기지 않는다. (넓은 땅이라 고르는 네모를 그으려다 땅이 딸려 온다, 옮길 때는 손잡이로)
		const isPickedSelected = press.pickedId !== null && this.#isInSelection(press.pickedId) && !this.#isGround(press.pickedId);
		if (pointer.isTouch) {
			press.kind = isPickedSelected ? "body" : "orbit";
			return;
		}
		press.kind = isPickedSelected && !press.isAdded ? "body" : (pointer.isAlt ? "orbit" : "select");
	}

	#isGround(id) {
		const object = id.startsWith("object:") ? this.#document.getLayout().findObject(id.slice(7)) : null;
		return object !== null && isGroundObject(object);
	}

	//==============================================================================
	// 고른 것이거나 고른 것에 딸린 것인지.
	//==============================================================================
	#isInSelection(id) {
		const selection = this.#document.getSelection();
		if (selection.includes(id)) {
			return true;
		}
		if (!id.startsWith("object:")) {
			return false;
		}
		const layout = this.#document.getLayout();
		for (let object = layout.findObject(id.slice(7)); object !== null && object.parent !== undefined; object = layout.findObject(object.parent)) {
			if (selection.includes("object:" + object.parent)) {
				return true;
			}
		}
		return false;
	}

	//==============================================================================
	// 움직임.
	//==============================================================================
	#pointerMove(pointerEvent) {
		if (this.getFrame() === null) {
			return;
		}
		const pointer = this.#readPointer(pointerEvent);
		const previous = this.#pointerTable.get(pointerEvent.pointerId);
		if (previous === undefined) {
			this.#hoverPointer = pointer.isTouch ? null : pointer;
			return;
		}
		if (this.#pointerTable.size > 1) {
			this.#movePinch(pointerEvent.pointerId, pointer, previous);
			return;
		}
		this.#pointerTable.set(pointerEvent.pointerId, pointer);
		this.#dropInterruptedPress();
		const press = this.#press;
		if (press === null || press.kind === "idle") {
			return;
		}
		const isImmediate = press.kind === "tool" && press.tool.isImmediate();
		if (!press.isMoved && !isImmediate && System.Math.hypot(pointer.x - press.startX, pointer.y - press.startY) < CLICK_DISTANCE && (press.kind !== "orbit" || pointer.isTouch || this.#isEditing)) {
			return;
		}
		press.isMoved = true;
		const deltaX = pointer.x - press.lastX;
		const deltaY = pointer.y - press.lastY;
		press.lastX = pointer.x;
		press.lastY = pointer.y;
		switch (press.kind) {
			case "orbit":
			case "compass": {
				this.#camera.rotate(deltaX * -ROTATE_RADIAN_PER_PIXEL, deltaY * ROTATE_RADIAN_PER_PIXEL);
				break;
			}
			case "pan": {
				this.#camera.pan(deltaX, deltaY);
				break;
			}
			case "fly": {
				this.#camera.look(deltaX * -LOOK_RADIAN_PER_PIXEL, deltaY * LOOK_RADIAN_PER_PIXEL);
				break;
			}
			case "tool": {
				press.tool.pointerMove(pointer);
				break;
			}
			case "body": {
				press.kind = "tool";
				press.tool = this.#surfaceTool;
				this.#surfaceTool.begin({ ...pointer, x: press.startX, y: press.startY }, this.#findSelectedAncestor(press.pickedId));
				press.interruptCount = this.#document.getInterruptCount();
				this.#surfaceTool.pointerMove(pointer);
				break;
			}
			default: {
				press.kind = "marquee";
			}
		}
	}

	#findSelectedAncestor(id) {
		const selection = this.#document.getSelection();
		if (selection.includes(id)) {
			return id;
		}
		const layout = this.#document.getLayout();
		let object = layout.findObject(id.slice(7));
		while (!selection.includes("object:" + object.name)) {
			object = layout.findObject(object.parent);
		}
		return "object:" + object.name;
	}

	#movePinch(pointerId, pointer, previous) {
		const readDistance = () => {
			const [first, second] = System.Array.from(this.#pointerTable.values());
			return System.Math.hypot(first.x - second.x, first.y - second.y);
		};
		const previousDistance = readDistance();
		this.#pointerTable.set(pointerId, pointer);
		const distance = readDistance();
		this.#camera.pan((pointer.x - previous.x) * 0.5, (pointer.y - previous.y) * 0.5);
		if (distance > 0 && previousDistance > 0) {
			this.#camera.zoom(previousDistance / distance);
		}
	}

	//==============================================================================
	// 떼기.
	//==============================================================================
	#pointerUp(pointerEvent) {
		this.#pointerTable.delete(pointerEvent.pointerId);
		this.#dropInterruptedPress();
		const press = this.#press;
		if (press === null) {
			return;
		}
		if (press.kind === "pinch") {
			if (this.#pointerTable.size === 0) {
				this.#press = null;
			}
			return;
		}
		this.#press = null;
		this.#flyKeySet.clear();
		const pointer = this.#readPointer(pointerEvent);
		if (press.kind === "tool") {
			press.tool.pointerUp(pointer);
			return;
		}
		if (press.kind === "marquee") {
			this.#selectInside(press);
			return;
		}
		if (press.isMoved || !this.#isEditing) {
			return;
		}
		if (press.kind === "compass") {
			this.#clickCompass(press.compassAxis);
			return;
		}
		if (press.button === 2) {
			const id = this.pickAt(pointer.x, pointer.y);
			if (id !== null && !this.#isInSelection(id)) {
				this.#document.setSelection([id]);
			}
			this.#handlers.contextMenu(pointerEvent.clientX, pointerEvent.clientY, id);
			return;
		}
		if (press.button === 0 && !this.#tool.isNavigating()) {
			this.#clickSelect(press.pickedId, press.isAdded);
		}
	}

	#clickSelect(id, isAdded) {
		const selection = this.#document.getSelection();
		if (id === null) {
			if (!isAdded) {
				this.#document.setSelection([]);
			}
			return;
		}
		if (!isAdded) {
			this.#document.setSelection([id]);
			return;
		}
		this.#document.setSelection(selection.includes(id) ? selection.filter((entry) => entry !== id) : [...selection, id]);
	}

	//==============================================================================
	// 네모 안의 것 고르기. (다 들었거나 가운데가 든 것)
	//==============================================================================
	#selectInside(press) {
		const [left, right] = [System.Math.min(press.startX, press.lastX), System.Math.max(press.startX, press.lastX)];
		const [top, bottom] = [System.Math.min(press.startY, press.lastY), System.Math.max(press.startY, press.lastY)];
		const layout = this.#document.getLayout();
		const idList = layout.getObjects().filter((object) => !this.#handlers.isLocked("object:" + object.name) && layout.isShown(object.name)).filter((object) => {
			const rect = this.#readScreenRect(object.name);
			if (rect === null || !rect.isWhole) {
				return false;
			}
			const [centerX, centerY] = [(rect.left + rect.right) * 0.5, (rect.top + rect.bottom) * 0.5];
			const isCovering = rect.left < left && rect.right > right && rect.top < top && rect.bottom > bottom; // 네모를 다 덮는 바닥 같은 것은 뺀다.
			return !isCovering && centerX >= left && centerX <= right && centerY >= top && centerY <= bottom;
		}).map((object) => "object:" + object.name);
		const selection = press.isAdded ? this.#document.getSelection() : [];
		this.#document.setSelection([...selection, ...idList.filter((id) => !selection.includes(id))]);
	}

	#cancelPress() {
		if (this.#press !== null && this.#press.kind === "tool") {
			this.#press.tool.cancel();
		}
		this.#press = null;
		this.#flyKeySet.clear();
	}

	//==============================================================================
	// 끄던 것 물리기. (Esc, 물릴 것이 있었으면 true)
	//==============================================================================
	cancelDrag() {
		const isDragging = this.#press !== null && ["tool", "marquee"].includes(this.#press.kind);
		if (isDragging) {
			this.#cancelPress();
		}
		return isDragging;
	}

	//==============================================================================
	// 애셋 놓기. (끄는 동안 놓일 자리에 미리 보이고, 놓으면 그대로 남는다)
	//==============================================================================
	/**
	 * @param { number } clientX - 창의 점.
	 * @param { number } clientY - 창의 점.
	 * @param { object } item - { bounds, scale, add (data, position) => { data, selection } }.
	 * @returns { boolean } 화면 위면 true.
	 */
	movePlacement(clientX, clientY, item) {
		const rect = this.#overlayCanvas.getBoundingClientRect();
		const isInside = clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom && this.getFrame() !== null;
		if (!isInside) {
			this.cancelPlacement();
			return false;
		}
		if (this.#placement === null) {
			this.#document.beginInteraction("add");
			this.#placement = { data: this.#document.getData(), addedNameSet: new System.Set() };
		}
		const placement = this.#placement;
		const position = this.#readDropPosition(clientX - rect.left, clientY - rect.top, item, (name) => placement.addedNameSet.has(name));
		const added = item.add(placement.data, position);
		placement.addedNameSet = new System.Set(added.selection.map((id) => id.slice(7)));
		this.#document.preview(added.data, added.selection);
		return true;
	}

	#readDropPosition(x, y, item, isIgnored) {
		return readRestPosition(findSurface(this, x, y, isIgnored), item.bounds, IDENTITY_QUATERNION, item.scale !== undefined ? item.scale : ONE_VECTOR, this.#snapSettings);
	}

	//==============================================================================
	// 화면의 점이나 가운데에 놓을 자리.
	//==============================================================================
	readDropPosition(clientX, clientY, item) {
		const rect = this.#overlayCanvas.getBoundingClientRect();
		const isInside = clientX !== null && clientX >= rect.left && clientX <= rect.right && clientY >= rect.top && clientY <= rect.bottom;
		if (isInside) {
			return this.#readDropPosition(clientX - rect.left, clientY - rect.top, item, () => false);
		}
		// 자리를 고르지 않고 더한 것. (가운데의 세로 면에 붙어 뜨지 않게 그 앞의 바닥에 세운다)
		const surface = findSurface(this, rect.width * 0.5, rect.height * 0.5, () => false);
		const scale = item.scale !== undefined ? item.scale : ONE_VECTOR;
		const position = readRestPosition(surface, item.bounds, IDENTITY_QUATERNION, scale, this.#snapSettings);
		if (surface.normal[1] > WALL_SLOPE) {
			return position;
		}
		const bounds = item.bounds !== null ? item.bounds : { minimum: [0, 0, 0], maximum: [0, 0, 0] };
		const hit = this.#picker.pick({ origin: [position[0], position[1] + System.Math.max(bounds.maximum[1] * scale[1], 0.001), position[2]], direction: [0, -1, 0] });
		return [position[0], (hit !== null ? hit.point[1] : 0) - bounds.minimum[1] * scale[1], position[2]];
	}

	finishPlacement(label) {
		if (this.#placement !== null) {
			this.#placement = null;
			this.#document.commitInteraction(label);
		}
	}

	cancelPlacement() {
		if (this.#placement !== null) {
			this.#placement = null;
			this.#document.cancelInteraction();
		}
	}

	//==============================================================================
	// 한 프레임. (엔진이 그리고, 그 위에 격자와 테두리와 손잡이)
	//==============================================================================
	/**
	 * @param { number } deltaTime - 지난 시간. (초)
	 */
	draw(deltaTime) {
		const scene = this.#document.getScene();
		this.#measureFrame();
		if (scene === null || this.#document.isFrozen()) {
			return;
		}
		this.resize();
		this.#fly(deltaTime);
		this.#camera.update(deltaTime);
		this.#camera.apply();
		this.#dropInterruptedPress();
		if (this.#press !== null && this.#press.kind === "tool") {
			this.#press.tool.update(deltaTime);
		}
		scene.update(deltaTime);
		this.#drawScene(scene);
		this.#camera.captureFrame(this.#overlayCanvas.clientWidth, this.#overlayCanvas.clientHeight);
		this.#drawMarks();
		this.#drawOverlay();
	}

	#drawScene(scene) {
		const isWireframe = this.#document.getViewMode() === ViewMode.wireframe;
		const isGridDrawn = this.#isGridShown && this.#isEditing && !isWireframe;
		const shapeItemList = isWireframe ? [] : this.#readShapeItems();
		const isMarked = isGridDrawn || shapeItemList.length > 0;
		const drawGrid = () => {
			const camera = scene.getCamera();
			const eye = camera.getEyePosition().toArray();
			this.#renderer.drawShapes(shapeItemList, { viewProjection: camera.getViewProjectionMatrix().getElements(), eye: eye }, true);
			if (!isGridDrawn) {
				return;
			}
			const target = camera.getTargetPosition().toArray();
			const distance = System.Math.max(System.Math.hypot(...eye.map((value, axis) => value - target[axis])), camera.isOrthographic() ? camera.getOrthographicHeight() : 0);
			this.#renderer.drawGrid({ viewProjection: camera.getViewProjectionMatrix().getElements(), target: target, distance: distance }, this.#snapSettings.moveStep > 0 ? this.#snapSettings.moveStep : 1, this.#readIsDarkBackground());
		};
		const postProcess = scene.getPostProcess();
		if (isMarked && postProcess !== null) {
			postProcess.addAfterPostProcessPass(drawGrid);
		}
		scene.draw();
		if (isMarked && postProcess === null && scene.getPostProcess() === null) {
			this.#renderer.setViewportSize(this.#canvas.width, this.#canvas.height); // 씬은 그리기 전의 뷰포트를 되돌려 놓는다.
			drawGrid();
		}
	}

	//==============================================================================
	// 격자 선의 색을 정할 바탕의 밝기.
	//==============================================================================
	#readIsDarkBackground() {
		const environment = this.#document.getData().environment;
		const settings = environment !== undefined && environment !== null ? environment : {};
		const color = settings.isSkyVisible === true ? (settings.sky !== undefined && settings.sky.groundColor !== undefined ? settings.sky.groundColor : [0.4, 0.4, 0.4]) : settings.backgroundColor;
		return color === undefined || color[0] * 0.21 + color[1] * 0.72 + color[2] * 0.07 < 0.22;
	}

	//==============================================================================
	// 고른 것의 테두리와 뼈대 선.
	//==============================================================================
	#drawMarks() {
		const layout = this.#document.getLayout();
		const frame = this.getFrame();
		const [width, height] = [this.#canvas.width, this.#canvas.height];
		if (this.#document.getViewMode() === ViewMode.wireframe) {
			const selectedNameSet = new System.Set(this.#document.getSelectedObjectNameList());
			const itemList = [];
			for (const object of layout.getObjects()) {
				for (const item of layout.isShown(object.name) ? this.#picker.readDrawItemList(object.name) : []) {
					itemList.push({ ...item, color: selectedNameSet.has(object.name) ? [1, 0.76, 0.28, 1] : [0.72, 0.75, 0.8, 0.55] });
				}
			}
			this.#renderer.drawWireframe(itemList, frame.viewProjection, width, height);
			this.#renderer.drawShapes(this.#readShapeItems(), frame, false);
			return;
		}
		if (!this.#isEditing) {
			return;
		}
		// 붓을 든 동안은 붓 자국이 고른 지형이나 폴리지를 알린다. (테두리가 땅의 모양을 가리지 않게)
		const selectedNameList = this.#document.getSelectedObjectNameList().filter((name) => !this.#tool.isBrush() || !this.#isGround("object:" + name));
		const selectedNameSet = new System.Set(selectedNameList);
		const itemList = [];
		for (const name of new System.Set(selectedNameList.flatMap((rootName) => layout.readBranchNameList(rootName)))) {
			for (const item of layout.isShown(name) ? this.#picker.readDrawItemList(name) : []) {
				itemList.push({ ...item, isChild: !selectedNameSet.has(name) });
			}
		}
		this.#renderer.drawSelection(itemList, frame.viewProjection, width, height, System.Math.max(1, System.devicePixelRatio) * 1.6);
	}

	//==============================================================================
	// 겹친 2D. (표시, 손잡이, 고르는 네모, 축)
	//==============================================================================
	#drawOverlay() {
		const canvas = this.#overlayCanvas;
		const context = canvas.getContext("2d");
		const ratio = canvas.width / System.Math.max(1, canvas.clientWidth);
		context.setTransform(1, 0, 0, 1, 0, 0);
		context.clearRect(0, 0, canvas.width, canvas.height);
		if (!this.#isEditing) {
			canvas.style.cursor = "grab";
			return;
		}
		context.setTransform(ratio, 0, 0, ratio, 0, 0);
		drawSceneMarks(this, context);
		const tool = this.#press !== null && this.#press.kind === "tool" ? this.#press.tool : (this.#isVertexHeld ? this.#vertexTool : this.#tool);
		if (this.#press === null && this.#hoverPointer !== null) {
			tool.hover(this.#hoverPointer);
		}
		if (this.#placement === null) {
			tool.draw(context);
		}
		const press = this.#press;
		if (press !== null && press.kind === "marquee") {
			context.fillStyle = "rgba(240,190,90,0.12)";
			context.strokeStyle = "rgba(255,214,120,0.95)";
			context.lineWidth = 1;
			const rect = [press.startX, press.startY, press.lastX - press.startX, press.lastY - press.startY];
			context.fillRect(...rect);
			context.strokeRect(...rect);
		}
		this.#drawCompass(context);
		canvas.style.cursor = press !== null && ["orbit", "pan", "fly", "compass"].includes(press.kind) && press.isMoved ? "grabbing" : tool.getCursor();
	}

	//==============================================================================
	// 축 표시. (오른쪽 위, 누르면 그 축에서 본다, 가운데는 원근과 직교)
	//==============================================================================
	#readCompassPoints() {
		const frame = this.getFrame();
		const center = { x: frame.width - COMPASS_MARGIN, y: COMPASS_MARGIN };
		return {
			center: center,
			pointList: COMPASS_AXIS_LIST.map((entry) => ({
				...entry, x: center.x + frame.right[entry.axis] * entry.sign * COMPASS_RADIUS, y: center.y - frame.up[entry.axis] * entry.sign * COMPASS_RADIUS, depth: -frame.forward[entry.axis] * entry.sign,
			})).sort((first, second) => first.depth - second.depth),
		};
	}

	#findCompassAxis(x, y) {
		const { center, pointList } = this.#readCompassPoints();
		if (System.Math.hypot(x - center.x, y - center.y) > COMPASS_RADIUS + 13) {
			return null;
		}
		const nearPoint = [...pointList].reverse().find((point) => System.Math.hypot(point.x - x, point.y - y) < 11);
		return nearPoint !== undefined ? nearPoint : "center";
	}

	#clickCompass(compassAxis) {
		if (compassAxis === "center") {
			this.#camera.setOrthographic(!this.#camera.readView().isOrthographic);
		}
		else {
			this.#camera.lookFrom(compassAxis.axis === 1 ? this.#camera.readView().azimuth : compassAxis.azimuth, compassAxis.elevation);
		}
		this.#handlers.stateChanged();
	}

	#drawCompass(context) {
		const { center, pointList } = this.#readCompassPoints();
		const isHovered = this.#hoverPointer !== null && System.Math.hypot(this.#hoverPointer.x - center.x, this.#hoverPointer.y - center.y) < COMPASS_RADIUS + 13;
		context.beginPath();
		context.arc(center.x, center.y, COMPASS_RADIUS + 12, 0, System.Math.PI * 2);
		context.fillStyle = isHovered ? "rgba(24,24,26,0.62)" : "rgba(24,24,26,0.34)";
		context.fill();
		context.font = "700 11px -apple-system, \"Segoe UI\", sans-serif";
		context.textAlign = "center";
		context.textBaseline = "middle";
		for (const point of pointList) {
			const color = AXIS_COLOR_LIST[point.axis];
			context.globalAlpha = point.depth < -0.2 ? 0.6 : 1;
			if (point.sign > 0) {
				context.beginPath();
				context.moveTo(center.x, center.y);
				context.lineTo(point.x, point.y);
				context.strokeStyle = color;
				context.lineWidth = 2.4;
				context.stroke();
			}
			context.beginPath();
			context.arc(point.x, point.y, point.sign > 0 ? 9 : 6.5, 0, System.Math.PI * 2);
			context.fillStyle = point.sign > 0 ? color : "rgba(40,40,43,0.92)";
			context.fill();
			if (point.sign < 0) {
				context.strokeStyle = color;
				context.lineWidth = 1.6;
				context.stroke();
			}
			else {
				context.fillStyle = "#17171a";
				context.fillText("XYZ"[point.axis], point.x, point.y + 0.5);
			}
		}
		context.globalAlpha = 1;
	}

	#fly(deltaTime) {
		if (!this.isFlying() || this.#flyKeySet.size === 0) {
			return;
		}
		this.#press.isMoved = true;
		const move = [0, 0, 0];
		for (const code of this.#flyKeySet) {
			FLY_KEY_TABLE[code].forEach((value, axis) => {
				move[axis] += value;
			});
		}
		const amount = clampValue(this.#camera.readView().distance, 1, 60) * 0.9 * this.#flySpeed * deltaTime;
		this.#camera.fly(move[0] * amount, move[1] * amount, move[2] * amount);
	}

	//==============================================================================
	// 캔버스를 놓인 자리의 화소 크기로.
	//==============================================================================
	resize() {
		for (const canvas of [this.#canvas, this.#overlayCanvas]) {
			const width = System.Math.max(1, System.Math.round(canvas.clientWidth * System.devicePixelRatio));
			const height = System.Math.max(1, System.Math.round(canvas.clientHeight * System.devicePixelRatio));
			if (canvas.width !== width || canvas.height !== height) {
				canvas.width = width;
				canvas.height = height;
			}
		}
	}

	#measureFrame() {
		const statistics = this.#statistics;
		const now = System.performance.now();
		statistics.frameCount += 1;
		if (now - statistics.startTime >= 500) {
			statistics.framesPerSecond = statistics.frameCount * 1000 / (now - statistics.startTime);
			statistics.frameCount = 0;
			statistics.startTime = now;
		}
	}

	//==============================================================================
	// 화면의 셈. (초마다 그린 수, 그리기 부른 수, 세모 수)
	//==============================================================================
	readStatistics() {
		const scene = this.#document.getScene();
		if (scene === null || scene.getRenderer() === null) {
			return null;
		}
		const layout = this.#document.getLayout();
		let triangleCount = 0;
		let objectCount = 0;
		for (const object of layout.getObjects()) {
			if ((!isShapedObject(object) && object.prefab === undefined) || !layout.isShown(object.name)) {
				continue;
			}
			objectCount += 1;
			triangleCount += this.countTriangles(object.name);
		}
		return { framesPerSecond: this.#statistics.framesPerSecond, drawCallCount: scene.getRenderer().getFrameStatistics().drawCallCount, triangleCount: triangleCount, objectCount: objectCount };
	}

	countTriangles(name) {
		return this.#picker.readShapeList(name).reduce((total, { object, sceneObject }) => {
			if (object.mesh !== undefined) {
				return total + this.#picker.readMeshGeometry(object.mesh).indices.length / 3;
			}
			if (object.terrain !== undefined) {
				const terrain = sceneObject !== null ? sceneObject.getTerrain() : null;
				return total + (terrain !== null ? terrain.getTriangleCount() : 0);
			}
			if (object.foliage !== undefined) {
				return total + (sceneObject !== null && sceneObject.getFoliage() !== null ? sceneObject.getFoliage().getStatistics().triangleCount : 0);
			}
			const model = sceneObject !== null ? sceneObject.getModel() : null;
			return total + (model !== null ? model.getDrawableList().reduce((sum, drawable) => sum + (drawable.isIndexed ? drawable.indexCount : drawable.vertexCount) / 3, 0) : 0);
		}, 0);
	}

	//==============================================================================
	// 그림으로 뽑을 화면. (격자와 테두리 없이 다시 그린다)
	//==============================================================================
	drawClean() {
		this.resize();
		this.#camera.apply();
		this.#document.getScene().draw();
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 글을 쓰는 칸인지.
//==============================================================================
export function isTypingTarget(target) {
	return target !== null && target !== undefined && (["INPUT", "SELECT", "TEXTAREA"].includes(target.tagName) || target.isContentEditable === true);
}
