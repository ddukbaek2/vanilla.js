//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { isSpotLight, parseId, readCameraView, readWorldProbe } from "./placement.js";
import { isEmptyObject, isShapedObject, readList } from "./scenedata.js";
import { addVector, crossVector, normalizeVector, readBoundsCornerList, scaleVector, subtractVector, transformDirection, transformPoint } from "./scenemath.js";
import { projectPoint } from "./viewcamera.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const MARK_RADIUS = 12;
const SELECTED_COLOR = "#ffc247";
const MARK_COLOR = "#f1ede4";
const CIRCLE_STEP_COUNT = 40;
const DEFAULT_OUTER_CONE_ANGLE = System.Math.PI / 4; // 엔진이 적지 않은 스포트라이트에 쓰는 값.
const BOX_EDGE_LIST = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];

const lightObjectCache = new System.WeakMap(); // 물체 목록 → 빛을 단 물체. (물체가 수천이어도 프레임마다 훑지 않는다)


//==============================================================================
// 화면에 모양이 없는 것의 표시. (점광, 스포트라이트, 반사 프로브, 카메라, 빈 물체)
//==============================================================================


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 표시의 목록. (번호표와 자리)
//==============================================================================
function readMarkList(viewport) {
	const document = viewport.getDocument();
	const data = document.getData();
	const layout = document.getLayout();
	const markList = [];
	const pointLights = data.light !== undefined && data.light !== null && System.Array.isArray(data.light.pointLights) ? data.light.pointLights : [];
	pointLights.forEach((light, index) => markList.push({ id: "light:" + index, kind: isSpotLight(light) ? "spot" : "light", position: light.position !== undefined ? light.position : [0, 0, 0], direction: light.direction, light: light }));
	for (const object of readLightObjectList(readList(data, "objects"))) {
		if (layout.isShown(object.name)) {
			const matrix = layout.getWorldMatrix(object.name);
			markList.push({ id: "object:" + object.name, kind: isSpotLight(object.light) ? "spot" : "light", position: transformPoint(matrix, [0, 0, 0]), direction: transformDirection(matrix, [0, 0, -1]), light: object.light });
		}
	}
	readList(data, "reflectionProbes").map((probe) => readWorldProbe(probe, layout)).forEach((probe, index) => markList.push({ id: "probe:" + index, kind: "probe", position: probe.position !== undefined ? probe.position : [0, 0, 0], probe: probe }));
	for (const camera of readList(data, "cameras")) {
		if (camera.name !== viewport.getCamera().getCameraName()) {
			markList.push({ id: "camera:" + camera.name, kind: "camera", position: readCameraView(camera, layout, viewport.readBounds).eye, camera: camera });
		}
	}
	for (const name of document.getSelectedObjectNameList()) {
		const object = layout.findObject(name);
		if (object !== null && isEmptyObject(object)) {
			markList.push({ id: "object:" + name, kind: "empty", position: transformPoint(layout.getWorldMatrix(name), [0, 0, 0]) });
		}
	}
	return markList;
}

function readLightObjectList(objects) {
	let lightObjectList = lightObjectCache.get(objects);
	if (lightObjectList === undefined) {
		lightObjectList = objects.filter((object) => object.light !== undefined);
		lightObjectCache.set(objects, lightObjectList);
	}
	return lightObjectList;
}

//==============================================================================
// 화면의 점에 있는 표시.
//==============================================================================
/**
 * @param { SceneViewport } viewport - 씬 화면.
 * @param { number } x - 화면의 점.
 * @param { number } y - 화면의 점.
 * @returns { string | null } 번호표.
 */
export function findMark(viewport, x, y) {
	let nearestId = null;
	let nearestDepth = System.Infinity;
	for (const mark of readMarkList(viewport)) {
		const point = projectPoint(viewport.getFrame(), mark.position);
		if (point !== null && System.Math.hypot(point.x - x, point.y - y) < MARK_RADIUS + 2 && point.depth < nearestDepth) {
			nearestDepth = point.depth;
			nearestId = mark.id;
		}
	}
	return nearestId;
}

//==============================================================================
// 표시 그리기. (고른 것은 비추는 자리까지)
//==============================================================================
/**
 * @param { SceneViewport } viewport - 씬 화면.
 * @param { CanvasRenderingContext2D } context - 겹친 캔버스.
 */
export function drawSceneMarks(viewport, context) {
	const selectionSet = new System.Set(viewport.getDocument().getSelection());
	for (const mark of readMarkList(viewport)) {
		const isSelected = selectionSet.has(mark.id);
		if (isSelected) {
			drawRange(viewport, context, mark);
		}
		const point = projectPoint(viewport.getFrame(), mark.position);
		if (point !== null) {
			drawMark(context, point, mark, isSelected);
		}
	}
	drawEmptyBounds(viewport, context);
}

function drawMark(context, point, mark, isSelected) {
	if (mark.kind === "empty") {
		context.lineWidth = 2;
		context.strokeStyle = SELECTED_COLOR;
		context.beginPath();
		context.moveTo(point.x - 7, point.y);
		context.lineTo(point.x + 7, point.y);
		context.moveTo(point.x, point.y - 7);
		context.lineTo(point.x, point.y + 7);
		context.stroke();
		return;
	}
	context.beginPath();
	context.arc(point.x, point.y, MARK_RADIUS, 0, System.Math.PI * 2);
	context.fillStyle = "rgba(24,24,26,0.78)";
	context.fill();
	context.lineWidth = isSelected ? 2 : 1;
	context.strokeStyle = isSelected ? SELECTED_COLOR : "rgba(255,255,255,0.28)";
	context.stroke();
	context.save();
	context.translate(point.x, point.y);
	context.strokeStyle = isSelected ? SELECTED_COLOR : MARK_COLOR;
	context.fillStyle = context.strokeStyle;
	context.lineWidth = 1.5;
	context.lineCap = "round";
	context.beginPath();
	if (mark.kind === "light") {
		context.fillStyle = readLightColor(mark.light);
		context.arc(0, 0, 3.2, 0, System.Math.PI * 2);
		context.fill();
		context.beginPath();
		for (let index = 0; index < 8; ++index) {
			const angle = index * System.Math.PI / 4;
			context.moveTo(System.Math.cos(angle) * 5.4, System.Math.sin(angle) * 5.4);
			context.lineTo(System.Math.cos(angle) * 7.6, System.Math.sin(angle) * 7.6);
		}
		context.stroke();
	}
	else if (mark.kind === "spot") {
		context.fillStyle = readLightColor(mark.light);
		context.moveTo(-2.5, -6);
		context.lineTo(2.5, -6);
		context.lineTo(6, 3);
		context.lineTo(-6, 3);
		context.closePath();
		context.fill();
		context.moveTo(-3, 6.5);
		context.lineTo(3, 6.5);
		context.stroke();
	}
	else if (mark.kind === "camera") {
		context.roundRect(-7, -4, 9, 8, 1.5);
		context.fill();
		context.beginPath();
		context.moveTo(3, 0);
		context.lineTo(7.5, -3.8);
		context.lineTo(7.5, 3.8);
		context.closePath();
		context.fill();
	}
	else {
		context.arc(0, 0, 6, 0, System.Math.PI * 2);
		context.stroke();
		context.beginPath();
		context.ellipse(0, 0, 6, 2.4, 0, 0, System.Math.PI * 2);
		context.stroke();
	}
	context.restore();
}

function readLightColor(light) {
	const color = light.color !== undefined ? light.color : [1, 1, 1];
	const maximum = System.Math.max(...color, 0.0001);
	return `rgb(${color.map((value) => System.Math.round(System.Math.pow(System.Math.max(0, value / maximum), 1 / 2.2) * 255)).join(",")})`;
}

//==============================================================================
// 고른 것이 미치는 자리. (빛의 거리와 원뿔, 프로브의 상자, 카메라가 보는 곳)
//==============================================================================
function drawRange(viewport, context, mark) {
	const frame = viewport.getFrame();
	const strokePath = (pointList, isClosed) => {
		context.beginPath();
		let isStarted = false;
		for (const point of isClosed ? [...pointList, pointList[0]] : pointList) {
			const projected = projectPoint(frame, point);
			if (projected === null) {
				isStarted = false;
				continue;
			}
			if (isStarted) {
				context.lineTo(projected.x, projected.y);
			}
			else {
				context.moveTo(projected.x, projected.y);
			}
			isStarted = true;
		}
		context.strokeStyle = "rgba(255,194,71,0.75)";
		context.lineWidth = 1.2;
		context.stroke();
	};
	const readCircle = (center, side, other, radius) => System.Array.from({ length: CIRCLE_STEP_COUNT }, (item, step) => {
		const angle = step / CIRCLE_STEP_COUNT * System.Math.PI * 2;
		return addVector(center, addVector(scaleVector(side, System.Math.cos(angle) * radius), scaleVector(other, System.Math.sin(angle) * radius)));
	});
	if (mark.kind === "light" && mark.light.range > 0) {
		strokePath(readCircle(mark.position, [1, 0, 0], [0, 0, 1], mark.light.range), true);
		strokePath(readCircle(mark.position, [1, 0, 0], [0, 1, 0], mark.light.range), true);
		strokePath(readCircle(mark.position, [0, 1, 0], [0, 0, 1], mark.light.range), true);
	}
	else if (mark.kind === "spot") {
		const direction = normalizeVector(mark.direction, [0, -1, 0]);
		const side = normalizeVector(crossVector(direction, System.Math.abs(direction[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]));
		const other = crossVector(direction, side);
		const length = mark.light.range > 0 ? mark.light.range : 5;
		const center = addVector(mark.position, scaleVector(direction, length));
		const radius = length * System.Math.tan(System.Math.min(mark.light.outerConeAngle !== undefined ? mark.light.outerConeAngle : DEFAULT_OUTER_CONE_ANGLE, 1.5));
		const circle = readCircle(center, side, other, radius);
		strokePath(circle, true);
		for (let index = 0; index < 4; ++index) {
			strokePath([mark.position, circle[index * CIRCLE_STEP_COUNT / 4]], false);
		}
	}
	else if (mark.kind === "probe" && mark.probe.minimum !== undefined && mark.probe.maximum !== undefined) {
		const cornerList = readBoundsCornerList(mark.probe);
		BOX_EDGE_LIST.forEach(([first, second]) => strokePath([cornerList[first], cornerList[second]], false));
	}
	else if (mark.kind === "camera") {
		const view = readCameraView(mark.camera, viewport.getDocument().getLayout(), viewport.readBounds);
		const forward = subtractVector(view.target, view.eye);
		const distance = System.Math.hypot(...forward);
		const direction = normalizeVector(forward, [0, 0, -1]);
		const right = normalizeVector(crossVector(direction, view.up), [1, 0, 0]);
		const up = crossVector(right, direction);
		const isOrthographic = mark.camera.isOrthographic === true;
		const fieldOfView = mark.camera.fieldOfView !== undefined ? mark.camera.fieldOfView : 0.8;
		const height = isOrthographic ? (mark.camera.orthographicHeight !== undefined ? mark.camera.orthographicHeight : 10) * 0.5 : System.Math.tan(fieldOfView * 0.5) * distance;
		const width = height * 16 / 9;
		const readCorners = (center) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, y]) => addVector(center, addVector(scaleVector(right, x * width), scaleVector(up, y * height))));
		const farCorners = readCorners(view.target);
		strokePath(farCorners, true);
		const nearCorners = isOrthographic ? readCorners(view.eye) : farCorners.map(() => view.eye);
		farCorners.forEach((corner, index) => strokePath([nearCorners[index], corner], false));
	}
}

//==============================================================================
// 빈 물체를 골랐을 때 딸린 것을 두르는 상자.
//==============================================================================
function drawEmptyBounds(viewport, context) {
	const layout = viewport.getDocument().getLayout();
	for (const id of viewport.getDocument().getSelection()) {
		const { kind, key } = parseId(id);
		const object = kind === "object" ? layout.findObject(key) : null;
		if (object === null || isShapedObject(object) || layout.getChildNameList(key).length === 0) {
			continue;
		}
		const bounds = viewport.getPicker().getBranchBounds([key]);
		if (bounds === null) {
			continue;
		}
		const cornerList = readBoundsCornerList(bounds).map((corner) => projectPoint(viewport.getFrame(), corner));
		context.beginPath();
		for (const [first, second] of BOX_EDGE_LIST) {
			if (cornerList[first] !== null && cornerList[second] !== null) {
				context.moveTo(cornerList[first].x, cornerList[first].y);
				context.lineTo(cornerList[second].x, cornerList[second].y);
			}
		}
		context.strokeStyle = "rgba(255,194,71,0.7)";
		context.lineWidth = 1.2;
		context.setLineDash([5, 4]);
		context.stroke();
		context.setLineDash([]);
	}
}

