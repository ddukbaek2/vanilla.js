//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import {
	addVector, AXIS_VECTOR_LIST, clampValue, createAxisQuaternion, crossVector, DEGREES_PER_RADIAN, dotVector, IDENTITY_QUATERNION, intersectRayPlane, invertQuaternion, multiplyQuaternion, normalizeVector, readAxisParameter, rotateVector,
	scaleVector, subtractVector,
} from "./scenemath.js";
import { readPlacement, writePlacements } from "./placement.js";
import { createScreenRay, projectPoint, readUnitsPerPixel } from "./viewcamera.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const AXIS_COLOR_LIST = ["#f0566c", "#8fca4a", "#4c9bf5"];
const ACTIVE_COLOR = "#ffd873";
const HANDLE_LENGTH = 92; // 손잡이의 길이. (화면의 점)
const PLANE_OFFSET = 24;
const PLANE_SIZE = 20;
const RING_RADIUS = 80;
const RING_STEP_COUNT = 64;
const GRAB_DISTANCE = 9;
const TOUCH_GRAB_DISTANCE = 20;
const FREE_HANDLE = "free"; // 가운데. (옮기기는 화면에 나란히, 돌리기는 보는 쪽 둘레, 크기는 세 축을 같이)


//==============================================================================
// 화면의 도구 하나. (누르고 끄는 것을 받는 꼴, 새 도구는 이것을 이어받아 도구 막대의 목록에 더한다)
// - 화면(SceneViewport)이 누른 자리를 먼저 도구에 준다. pointerDown 이 참을 돌려주면 그 누름은 도구의 것이다.
//==============================================================================
export class ViewportTool {
	/** @private @type { SceneViewport } */ #viewport;

	/**
	 * @param { SceneViewport } viewport - 씬 화면.
	 */
	constructor(viewport) {
		this.#viewport = viewport;
	}

	getViewport() {
		return this.#viewport;
	}

	/** 도구의 이름. (단추와 명령, 글 이름이 같다) */
	getName() {
		return "";
	}

	getCursor() {
		return "default";
	}

	/** 왼쪽 끌기가 돌아보기인지. */
	isNavigating() {
		return false;
	}

	/** 땅을 깎거나 심는 붓인지. (고른 땅의 테두리 대신 붓 자국을 보인다) */
	isBrush() {
		return false;
	}

	hover(pointer) {}

	/** 포인터가 화면을 떠났을 때. (남은 자국을 지운다) */
	leave() {}

	/** 누르고 있는 동안 프레임마다. (붓처럼 멈춰 있어도 이어지는 도구) */
	update(deltaTime) {}

	/** 누르자마자 끌기로 치는지. (아니면 몇 점을 움직여야 끌기다) */
	isImmediate() {
		return false;
	}

	pointerDown(pointer) {
		return false;
	}

	pointerMove(pointer) {}

	pointerUp(pointer) {}

	cancel() {}

	draw(context) {}
}


//==============================================================================
// 보기 도구. (왼쪽 끌기로 돌아본다)
//==============================================================================
export class LookTool extends ViewportTool {
	getName() {
		return "look";
	}

	getCursor() {
		return "grab";
	}

	isNavigating() {
		return true;
	}
}


//==============================================================================
// 고른 것을 옮기고 돌리고 늘이는 손잡이. (유니티의 W, E, R)
// - 손잡이는 겹친 2D 캔버스에 그리고, 맞춤도 화면의 점으로 본다. 그래서 크기가 늘 같고 물체에 가리지 않는다.
// - 여럿을 고르면 마지막에 고른 것의 자리를 축으로 함께 움직인다.
//==============================================================================
export class TransformTool extends ViewportTool {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { string } */ #mode; // "move", "rotate", "scale".
	/** @private @type { any } */ #hoveredHandle; // 축 번호, "0,1" 같은 평면, "free", 없으면 null.
	/** @private @type { object | null } */ #drag;

	/**
	 * @param { SceneViewport } viewport - 씬 화면.
	 * @param { string } mode - "move", "rotate", "scale".
	 */
	constructor(viewport, mode) {
		super(viewport);
		this.#mode = mode;
		this.#hoveredHandle = null;
		this.#drag = null;
	}

	getName() {
		return this.#mode;
	}

	getCursor() {
		return this.#hoveredHandle !== null ? "grab" : "default";
	}

	//==============================================================================
	// 손잡이가 놓일 자리와 축.
	//==============================================================================
	#readPivot() {
		const viewport = this.getViewport();
		const placement = viewport.readPivotPlacement();
		if (placement === null || (this.#mode === "rotate" && !placement.canRotate) || (this.#mode === "scale" && !placement.canScale)) {
			return null;
		}
		const isLocal = this.#mode === "scale" || viewport.getSnapSettings().isLocal;
		return { position: placement.position, rotation: isLocal ? placement.rotation : [...IDENTITY_QUATERNION] };
	}

	#readShape(pivot) {
		const frame = this.getViewport().getFrame();
		const center = projectPoint(frame, pivot.position);
		if (center === null) {
			return null;
		}
		const unitsPerPixel = readUnitsPerPixel(frame, pivot.position);
		const axisList = AXIS_VECTOR_LIST.map((axis) => rotateVector(pivot.rotation, axis));
		const toEye = frame.isOrthographic ? scaleVector(frame.forward, -1) : normalizeVector(subtractVector(frame.eye, pivot.position));
		const projectOffset = (offset) => projectPoint(frame, addVector(pivot.position, scaleVector(offset, unitsPerPixel)));
		return { frame: frame, center: center, unitsPerPixel: unitsPerPixel, axisList: axisList, toEye: toEye, projectOffset: projectOffset };
	}

	//==============================================================================
	// 화면의 점이 짚은 손잡이.
	//==============================================================================
	#findHandle(shape, x, y, reach) {
		const { center, axisList, toEye, projectOffset } = shape;
		if (this.#mode === "rotate") {
			let nearestAxis = null;
			let nearestDistance = reach;
			for (let axis = 0; axis < 3; ++axis) {
				for (const segment of readRing(shape, axisList[axis], RING_RADIUS)) {
					const distance = segment.isFront ? readSegmentDistance(x, y, segment.from, segment.to) : System.Infinity;
					if (distance < nearestDistance) {
						nearestDistance = distance;
						nearestAxis = axis;
					}
				}
			}
			const isOnOuterRing = System.Math.abs(System.Math.hypot(x - center.x, y - center.y) - RING_RADIUS * 1.2) < reach * 0.8;
			return nearestAxis !== null ? nearestAxis : (isOnOuterRing ? FREE_HANDLE : null);
		}
		if (System.Math.hypot(x - center.x, y - center.y) < reach + 2) {
			return FREE_HANDLE;
		}
		if (this.#mode === "move") {
			for (const [first, second] of [[0, 1], [1, 2], [0, 2]]) {
				const polygon = readPlaneHandle(shape, first, second);
				if (polygon !== null && isInsidePolygon(x, y, polygon)) {
					return `${first},${second}`;
				}
			}
		}
		let nearestAxis = null;
		let nearestDistance = reach;
		for (let axis = 0; axis < 3; ++axis) {
			const end = projectOffset(scaleVector(axisList[axis], HANDLE_LENGTH + 8));
			if (end === null || System.Math.abs(dotVector(axisList[axis], toEye)) > 0.985) {
				continue;
			}
			const distance = readSegmentDistance(x, y, center, end);
			if (distance < nearestDistance) {
				nearestDistance = distance;
				nearestAxis = axis;
			}
		}
		return nearestAxis;
	}

	hover(pointer) {
		const pivot = this.#readPivot();
		const shape = pivot !== null ? this.#readShape(pivot) : null;
		this.#hoveredHandle = shape !== null ? this.#findHandle(shape, pointer.x, pointer.y, GRAB_DISTANCE) : null;
	}

	//==============================================================================
	// 손잡이 잡기. (Alt 를 누르고 잡으면 복제한 것을 끈다)
	//==============================================================================
	pointerDown(pointer) {
		const viewport = this.getViewport();
		let pivot = this.#readPivot();
		const shape = pivot !== null ? this.#readShape(pivot) : null;
		const handle = shape !== null ? this.#findHandle(shape, pointer.x, pointer.y, pointer.isTouch ? TOUCH_GRAB_DISTANCE : GRAB_DISTANCE) : null;
		if (handle === null) {
			return false;
		}
		const document = viewport.getDocument();
		const isDuplicated = pointer.isAlt && this.#mode === "move";
		document.beginInteraction(isDuplicated ? "duplicate" : "tool." + this.#mode);
		if (isDuplicated) {
			viewport.duplicateForDrag();
		}
		const data = document.getData();
		const idList = viewport.readMovableIdList();
		const placementTable = new System.Map(idList.map((id) => [id, readPlacement(data, document.getLayout(), id, viewport.readBounds)]));
		this.#hoveredHandle = handle;
		this.#drag = {
			handle: handle, pivot: pivot, shape: shape, data: data, placementTable: placementTable, isDuplicated: isDuplicated, startX: pointer.x, startY: pointer.y, amount: null, text: "",
			start: this.#readGrab(handle, pivot, shape, pointer), lastAngle: 0, angle: 0,
		};
		return true;
	}

	//==============================================================================
	// 잡은 자리의 기준 값. (축은 축 위의 거리, 평면은 평면 위의 점, 돌리기는 각)
	//==============================================================================
	#readGrab(handle, pivot, shape, pointer) {
		const ray = createScreenRay(shape.frame, pointer.x, pointer.y);
		if (this.#mode === "rotate") {
			const axis = handle === FREE_HANDLE ? shape.toEye : shape.axisList[handle];
			const isFacing = System.Math.abs(dotVector(axis, shape.toEye)) > 0.3;
			const point = isFacing ? intersectRayPlane(ray, pivot.position, axis) : null;
			if (point !== null) {
				return { axis: axis, reference: normalizeVector(subtractVector(point, pivot.position)), tangent: null };
			}
			// 고리가 옆으로 누우면 화면에서 고리를 따라 끈 거리로 돌린다.
			const along = normalizeVector(crossVector(axis, shape.toEye));
			const end = shape.projectOffset(scaleVector(along, 10));
			const length = System.Math.max(System.Math.hypot(end.x - shape.center.x, end.y - shape.center.y), 0.001);
			return { axis: axis, reference: null, tangent: [(end.x - shape.center.x) / length, (end.y - shape.center.y) / length] };
		}
		if (typeof handle === "number") {
			return { axis: shape.axisList[handle], parameter: readAxisParameter(ray, pivot.position, shape.axisList[handle]) };
		}
		const normal = handle === FREE_HANDLE ? shape.toEye : crossVector(...handle.split(",").map((axis) => shape.axisList[System.Number(axis)]));
		return { normal: normal, point: intersectRayPlane(ray, pivot.position, normal) };
	}

	pointerMove(pointer) {
		const drag = this.#drag;
		if (drag === null) {
			return;
		}
		const viewport = this.getViewport();
		const changeTable = this.#mode === "move" ? this.#readMoveChange(pointer) : (this.#mode === "rotate" ? this.#readRotateChange(pointer) : this.#readScaleChange(pointer));
		if (changeTable !== null) {
			const document = viewport.getDocument();
			viewport.getBaseLayout().setData(drag.data);
			document.preview(writePlacements(drag.data, viewport.getBaseLayout(), changeTable, viewport.readBounds));
		}
	}

	//==============================================================================
	// 옮기기. (꼭짓점 붙이기 > 격자 붙이기)
	//==============================================================================
	#readMoveChange(pointer) {
		const { handle, pivot, shape, start, placementTable } = this.#drag;
		const viewport = this.getViewport();
		const snap = viewport.getSnapSettings();
		const ray = createScreenRay(shape.frame, pointer.x, pointer.y);
		let delta = null;
		if (typeof handle === "number") {
			const parameter = readAxisParameter(ray, pivot.position, start.axis);
			delta = parameter !== null && start.parameter !== null ? scaleVector(start.axis, parameter - start.parameter) : null;
		}
		else {
			const point = intersectRayPlane(ray, pivot.position, start.normal);
			delta = point !== null && start.point !== null ? subtractVector(point, start.point) : null;
		}
		if (delta === null) {
			return null;
		}
		const isSnapped = snap.isMoveSnapped !== pointer.isCommand;
		if (isSnapped && snap.moveStep > 0) {
			delta = this.#snapDelta(delta, handle, pivot, shape, snap.moveStep, snap.isLocal);
		}
		this.#drag.text = shape.axisList.map((axis, index) => `${"XYZ"[index]} ${formatSigned(dotVector(delta, axis))}`).filter((text, index) => handle === FREE_HANDLE || String(handle).includes(String(index))).join("   ");
		return new System.Map(System.Array.from(placementTable, ([id, placement]) => [id, { position: addVector(placement.position, delta) }]));
	}

	#snapDelta(delta, handle, pivot, shape, step, isLocal) {
		const movedAxisList = typeof handle === "number" ? [handle] : (handle === FREE_HANDLE ? [0, 1, 2] : handle.split(",").map(System.Number));
		let result = [0, 0, 0];
		for (const axisIndex of movedAxisList) {
			const axis = shape.axisList[axisIndex];
			const amount = dotVector(delta, axis);
			// 월드 축은 격자의 줄에, 물체의 축은 끈 거리를 칸으로.
			const origin = isLocal ? 0 : pivot.position[axisIndex];
			const snapped = System.Math.round((origin + amount) / step) * step - origin;
			result = addVector(result, scaleVector(axis, snapped));
		}
		return result;
	}

	//==============================================================================
	// 돌리기.
	//==============================================================================
	#readRotateChange(pointer) {
		const drag = this.#drag;
		const { pivot, shape, start, placementTable } = drag;
		if (start.reference !== null) {
			const point = intersectRayPlane(createScreenRay(shape.frame, pointer.x, pointer.y), pivot.position, start.axis);
			if (point === null) {
				return null;
			}
			const direction = normalizeVector(subtractVector(point, pivot.position));
			const angle = System.Math.atan2(dotVector(crossVector(start.reference, direction), start.axis), dotVector(start.reference, direction));
			let step = angle - drag.lastAngle;
			step -= System.Math.round(step / (System.Math.PI * 2)) * System.Math.PI * 2;
			drag.lastAngle = angle;
			drag.angle += step;
		}
		else {
			drag.angle = ((pointer.x - drag.startX) * start.tangent[0] + (pointer.y - drag.startY) * start.tangent[1]) / RING_RADIUS;
		}
		const snap = this.getViewport().getSnapSettings();
		const isSnapped = snap.isRotateSnapped !== pointer.isCommand && snap.rotateStep > 0;
		const stepRadian = snap.rotateStep / DEGREES_PER_RADIAN;
		const angle = isSnapped ? System.Math.round(drag.angle / stepRadian) * stepRadian : drag.angle;
		drag.amount = angle;
		drag.text = `${formatSigned(angle * DEGREES_PER_RADIAN, 1)}°`;
		const turn = createAxisQuaternion(start.axis, angle);
		return new System.Map(System.Array.from(placementTable).map(([id, placement]) => {
			const change = { position: addVector(pivot.position, rotateVector(turn, subtractVector(placement.position, pivot.position))) };
			if (placement.canRotate) {
				change.rotation = multiplyQuaternion(turn, placement.rotation);
			}
			return [id, change];
		}));
	}

	//==============================================================================
	// 늘이고 줄이기.
	//==============================================================================
	#readScaleChange(pointer) {
		const { handle, pivot, shape, start, placementTable, startX, startY } = this.#drag;
		let factor = 1;
		if (handle === FREE_HANDLE) {
			factor = System.Math.max(0.01, 1 + ((pointer.x - startX) - (pointer.y - startY)) / 120);
		}
		else {
			const parameter = readAxisParameter(createScreenRay(shape.frame, pointer.x, pointer.y), pivot.position, start.axis);
			if (parameter === null || start.parameter === null || System.Math.abs(start.parameter) < 1e-9) {
				return null;
			}
			factor = parameter / start.parameter;
		}
		const snap = this.getViewport().getSnapSettings();
		const isSnapped = snap.isScaleSnapped !== pointer.isCommand && snap.scaleStep > 0;
		if (isSnapped) {
			factor = System.Math.round(factor / snap.scaleStep) * snap.scaleStep;
		}
		factor = System.Math.abs(factor) < 0.001 ? 0.001 : clampValue(factor, -1000, 1000);
		const factorList = [0, 1, 2].map((axis) => handle === FREE_HANDLE || handle === axis ? factor : 1);
		this.#drag.amount = factorList;
		this.#drag.text = `x ${factor.toFixed(2)}`;
		const inverseRotation = invertQuaternion(pivot.rotation);
		return new System.Map(System.Array.from(placementTable).filter(([, placement]) => placement.canScale).map(([id, placement]) => {
			const offset = rotateVector(inverseRotation, subtractVector(placement.position, pivot.position));
			return [id, {
				position: addVector(pivot.position, rotateVector(pivot.rotation, offset.map((value, axis) => value * factorList[axis]))),
				scale: placement.scale.map((value, axis) => value * factorList[axis]),
			}];
		}));
	}

	pointerUp(pointer) {
		if (this.#drag !== null) {
			const label = this.#drag.isDuplicated ? "duplicate" : "tool." + this.#mode;
			this.#drag = null;
			this.getViewport().getDocument().commitInteraction(label);
		}
	}

	cancel() {
		if (this.#drag !== null) {
			this.#drag = null;
			this.getViewport().getDocument().cancelInteraction();
		}
	}

	//==============================================================================
	// 손잡이 그리기.
	//==============================================================================
	draw(context) {
		const pivot = this.#readPivot();
		if (pivot === null) {
			return;
		}
		// 도는 동안 축은 잡은 때의 것으로 둔다.
		const shape = this.#readShape(this.#drag !== null && this.#mode === "rotate" ? this.#drag.pivot : pivot);
		if (shape === null) {
			return;
		}
		context.lineCap = "round";
		context.lineJoin = "round";
		if (this.#mode === "rotate") {
			this.#drawRings(context, shape);
		}
		else {
			this.#drawAxes(context, shape);
		}
		if (this.#drag !== null && this.#drag.text !== "") {
			drawBadge(context, shape.center.x, shape.center.y - (this.#mode === "rotate" ? RING_RADIUS * 1.2 + 22 : HANDLE_LENGTH + 34), this.#drag.text);
		}
	}

	#readColor(handle, color) {
		const activeHandle = this.#drag !== null ? this.#drag.handle : this.#hoveredHandle;
		return activeHandle === handle ? ACTIVE_COLOR : color;
	}

	#drawAxes(context, shape) {
		const { center, axisList, toEye, projectOffset } = shape;
		if (this.#mode === "move") {
			for (const [first, second, normal] of [[0, 1, 2], [1, 2, 0], [0, 2, 1]]) {
				const polygon = readPlaneHandle(shape, first, second);
				if (polygon === null) {
					continue;
				}
				const color = this.#readColor(`${first},${second}`, AXIS_COLOR_LIST[normal]);
				context.beginPath();
				polygon.forEach((point) => context.lineTo(point.x, point.y));
				context.closePath();
				context.globalAlpha = 0.35;
				context.fillStyle = color;
				context.fill();
				context.globalAlpha = 0.95;
				context.lineWidth = 1.5;
				context.strokeStyle = color;
				context.stroke();
				context.globalAlpha = 1;
			}
		}
		// 뒤로 가는 축부터 그려 앞의 것이 위에 온다.
		const order = [0, 1, 2].sort((first, second) => dotVector(axisList[first], toEye) - dotVector(axisList[second], toEye));
		for (const axis of order) {
			const stretch = this.#mode === "scale" && this.#drag !== null && this.#drag.amount !== null ? clampValue(this.#drag.amount[axis], -2, 3) : 1;
			const end = projectOffset(scaleVector(axisList[axis], HANDLE_LENGTH * stretch));
			if (end === null || System.Math.abs(dotVector(axisList[axis], toEye)) > 0.985) {
				continue;
			}
			const color = this.#readColor(axis, AXIS_COLOR_LIST[axis]);
			strokeLine(context, center, end, "rgba(0,0,0,0.45)", 5);
			strokeLine(context, center, end, color, 2.6);
			const length = System.Math.max(System.Math.hypot(end.x - center.x, end.y - center.y), 0.001);
			const [directionX, directionY] = [(end.x - center.x) / length, (end.y - center.y) / length];
			context.fillStyle = color;
			context.beginPath();
			if (this.#mode === "move") {
				context.moveTo(end.x + directionX * 13, end.y + directionY * 13);
				context.lineTo(end.x - directionY * 6, end.y + directionX * 6);
				context.lineTo(end.x + directionY * 6, end.y - directionX * 6);
			}
			else {
				context.rect(end.x - 5.5, end.y - 5.5, 11, 11);
			}
			context.closePath();
			context.fill();
		}
		const freeColor = this.#readColor(FREE_HANDLE, "#f4f1ea");
		context.beginPath();
		if (this.#mode === "move") {
			context.arc(center.x, center.y, 6.5, 0, System.Math.PI * 2);
		}
		else {
			context.rect(center.x - 7, center.y - 7, 14, 14);
		}
		context.fillStyle = freeColor;
		context.fill();
		context.lineWidth = 1.5;
		context.strokeStyle = "rgba(0,0,0,0.55)";
		context.stroke();
	}

	#drawRings(context, shape) {
		const { center, axisList } = shape;
		const drag = this.#drag;
		context.beginPath();
		context.arc(center.x, center.y, RING_RADIUS, 0, System.Math.PI * 2);
		context.fillStyle = "rgba(20,20,22,0.12)";
		context.fill();
		if (drag !== null && drag.amount !== null && drag.start.reference !== null) {
			// 돌린 만큼의 부채꼴.
			const points = [];
			const stepCount = System.Math.max(2, System.Math.ceil(System.Math.min(System.Math.abs(drag.amount), System.Math.PI * 2) / 0.08));
			for (let step = 0; step <= stepCount; ++step) {
				points.push(shape.projectOffset(scaleVector(rotateVector(createAxisQuaternion(drag.start.axis, drag.amount * step / stepCount), drag.start.reference), RING_RADIUS)));
			}
			context.beginPath();
			context.moveTo(center.x, center.y);
			points.forEach((point) => point !== null && context.lineTo(point.x, point.y));
			context.closePath();
			context.fillStyle = "rgba(255,216,115,0.32)";
			context.fill();
		}
		for (let axis = 0; axis < 3; ++axis) {
			if (drag !== null && drag.handle !== axis) {
				continue;
			}
			const color = this.#readColor(axis, AXIS_COLOR_LIST[axis]);
			for (const isShadow of [true, false]) {
				context.beginPath();
				for (const segment of readRing(shape, axisList[axis], RING_RADIUS)) {
					if (segment.isFront || drag !== null) {
						context.moveTo(segment.from.x, segment.from.y);
						context.lineTo(segment.to.x, segment.to.y);
					}
				}
				context.lineWidth = isShadow ? 5 : 2.6;
				context.strokeStyle = isShadow ? "rgba(0,0,0,0.35)" : color;
				context.stroke();
			}
		}
		if (drag === null || drag.handle === FREE_HANDLE) {
			context.beginPath();
			context.arc(center.x, center.y, RING_RADIUS * 1.2, 0, System.Math.PI * 2);
			context.lineWidth = 2;
			context.strokeStyle = this.#readColor(FREE_HANDLE, "rgba(244,241,234,0.75)");
			context.stroke();
		}
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
function formatSigned(value, digitCount = 2) {
	const text = value.toFixed(digitCount);
	return System.Number(text) > 0 ? "+" + text : (System.Number(text) === 0 ? (0).toFixed(digitCount) : text);
}

function strokeLine(context, from, to, color, width) {
	context.beginPath();
	context.moveTo(from.x, from.y);
	context.lineTo(to.x, to.y);
	context.strokeStyle = color;
	context.lineWidth = width;
	context.stroke();
}

//==============================================================================
// 끄는 값을 적은 작은 판.
//==============================================================================
export function drawBadge(context, x, y, text) {
	context.font = "600 12.5px -apple-system, \"Segoe UI\", \"Apple SD Gothic Neo\", \"Malgun Gothic\", sans-serif";
	context.textAlign = "center";
	context.textBaseline = "middle";
	const width = context.measureText(text).width + 18;
	context.fillStyle = "rgba(22,22,24,0.88)";
	context.beginPath();
	context.roundRect(x - width * 0.5, y - 12, width, 24, 5);
	context.fill();
	context.fillStyle = "#f4f1ea";
	context.fillText(text, x, y + 0.5);
}

//==============================================================================
// 두 축 사이의 네모 손잡이. (옆으로 누워 얇으면 null)
//==============================================================================
function readPlaneHandle(shape, first, second) {
	const { axisList, toEye, projectOffset } = shape;
	const normal = crossVector(axisList[first], axisList[second]);
	if (System.Math.abs(dotVector(normal, toEye)) < 0.2) {
		return null;
	}
	const cornerList = [[PLANE_OFFSET, PLANE_OFFSET], [PLANE_OFFSET + PLANE_SIZE, PLANE_OFFSET], [PLANE_OFFSET + PLANE_SIZE, PLANE_OFFSET + PLANE_SIZE], [PLANE_OFFSET, PLANE_OFFSET + PLANE_SIZE]];
	const pointList = cornerList.map(([along, across]) => projectOffset(addVector(scaleVector(axisList[first], along), scaleVector(axisList[second], across))));
	return pointList.includes(null) ? null : pointList;
}

function isInsidePolygon(x, y, pointList) {
	let isInside = false;
	for (let index = 0, previous = pointList.length - 1; index < pointList.length; previous = index, ++index) {
		const point = pointList[index];
		const other = pointList[previous];
		if ((point.y > y) !== (other.y > y) && x < (other.x - point.x) * (y - point.y) / (other.y - point.y) + point.x) {
			isInside = !isInside;
		}
	}
	return isInside;
}

function readSegmentDistance(x, y, from, to) {
	const deltaX = to.x - from.x;
	const deltaY = to.y - from.y;
	const lengthSquared = deltaX * deltaX + deltaY * deltaY;
	const amount = lengthSquared > 0 ? clampValue(((x - from.x) * deltaX + (y - from.y) * deltaY) / lengthSquared, 0, 1) : 0;
	return System.Math.hypot(x - from.x - deltaX * amount, y - from.y - deltaY * amount);
}

//==============================================================================
// 돌리는 고리의 마디. (구의 앞쪽인지 함께)
//==============================================================================
function readRing(shape, axis, radius) {
	const side = normalizeVector(System.Math.abs(axis[1]) < 0.9 ? crossVector(axis, [0, 1, 0]) : crossVector(axis, [1, 0, 0]));
	const other = crossVector(axis, side);
	const segmentList = [];
	let previous = null;
	for (let step = 0; step <= RING_STEP_COUNT; ++step) {
		const angle = step / RING_STEP_COUNT * System.Math.PI * 2;
		const offset = addVector(scaleVector(side, System.Math.cos(angle) * radius), scaleVector(other, System.Math.sin(angle) * radius));
		const point = shape.projectOffset(offset);
		const isFront = dotVector(offset, shape.toEye) > -radius * 0.04;
		if (previous !== null && point !== null && previous.point !== null) {
			segmentList.push({ from: previous.point, to: point, isFront: isFront && previous.isFront });
		}
		previous = { point: point, isFront: isFront };
	}
	return segmentList;
}
