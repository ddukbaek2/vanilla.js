//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { readFitView } from "../../src/graphics3d/scene3dbounds.js";
import {
	addVector, clampValue, createArcQuaternion, createBasisQuaternion, crossVector, decomposeMatrix, IDENTITY_QUATERNION, invertMatrix, invertQuaternion, multiplyQuaternion, normalizeVector, ONE_VECTOR, readBoundsCenter, readBoundsSize, readLength,
	rotateVector, roundVector, subtractVector, transformDirection, transformPoint,
} from "./scenemath.js";
import { isGroundObject, POSITION_DIGIT_COUNT, readList, readTransform, replaceObjects, writeTransform, writeValue } from "./scenedata.js";


//==============================================================================
// 고른 것의 놓임새. (물체, 점광, 반사 프로브, 카메라를 손잡이 하나로 옮기려고 월드의 자리와 돌림으로 맞춘다)
// - 번호표: object:이름, light:번호, probe:번호, camera:이름, sun. (sun 은 자리가 없다)
//==============================================================================


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 번호표 나누기.
//==============================================================================
export function parseId(id) {
	const colonIndex = id.indexOf(":");
	return colonIndex < 0 ? { kind: id, key: "" } : { kind: id.slice(0, colonIndex), key: id.slice(colonIndex + 1) };
}

export function readPointLight(data, key) {
	const light = data.light !== undefined && data.light !== null && System.Array.isArray(data.light.pointLights) ? data.light.pointLights[System.Number(key)] : undefined;
	return light !== undefined ? light : null;
}

//==============================================================================
// 스포트라이트인지. (물체의 light 칸은 type 으로, 이름 없는 light.pointLights 는 방향으로 가른다)
//==============================================================================
export function isSpotLight(light) {
	return light.type !== undefined ? light.type === "spot" : light.direction !== undefined && light.direction !== null;
}

export function readProbe(data, key) {
	const probe = readList(data, "reflectionProbes")[System.Number(key)];
	return probe !== undefined ? probe : null;
}

//==============================================================================
// 카메라나 반사 프로브가 달린 물체의 월드 행렬. (달리지 않았으면 null)
//==============================================================================
export function readAttachedMatrix(settings, layout) {
	return settings.parent !== undefined && layout.findObject(settings.parent) !== null ? layout.getWorldMatrix(settings.parent) : null;
}

//==============================================================================
// 카메라나 반사 프로브가 그 물체들 가운데 하나(나 그 아래)에 달렸는지.
//==============================================================================
export function isAttachedTo(data, layout, id, nameSet) {
	const { kind, key } = parseId(id);
	const settings = kind === "camera" ? readList(data, "cameras").find((camera) => camera.name === key) : (kind === "probe" ? readProbe(data, key) : null);
	if (settings === undefined || settings === null) {
		return false;
	}
	for (let name = settings.parent; name !== undefined; ) {
		if (nameSet.has(name)) {
			return true;
		}
		const object = layout.findObject(name);
		name = object !== null ? object.parent : undefined;
	}
	return false;
}

//==============================================================================
// 카메라의 값을 행렬로 옮기기. (눈과 보는 곳과 위쪽, 행렬이 null 이면 그대로)
//==============================================================================
function convertCamera(camera, matrix) {
	if (matrix === null) {
		return camera;
	}
	const result = { ...camera, eyePosition: transformPoint(matrix, camera.eyePosition !== undefined ? camera.eyePosition : [0, 0, 5]), targetPosition: transformPoint(matrix, camera.targetPosition !== undefined ? camera.targetPosition : [0, 0, 0]) };
	const up = normalizeVector(transformDirection(matrix, camera.upDirection !== undefined ? camera.upDirection : [0, 1, 0]), [0, 1, 0]);
	if (camera.upDirection !== undefined || readLength(subtractVector(up, [0, 1, 0])) > 0.0001) {
		result.upDirection = up;
	}
	return result;
}

//==============================================================================
// 물체에 달린 카메라를 월드의 값으로, 월드의 값을 문서의 값으로. (달리지 않았으면 그대로)
//==============================================================================
export function readWorldCamera(camera, layout) {
	return convertCamera(camera, readAttachedMatrix(camera, layout));
}

export function writeWorldCamera(camera, layout) {
	const matrix = readAttachedMatrix(camera, layout);
	const inverseMatrix = matrix !== null ? invertMatrix(matrix) : null;
	if (inverseMatrix === null) {
		return camera;
	}
	const result = convertCamera({ upDirection: [0, 1, 0], ...camera }, inverseMatrix);
	result.eyePosition = roundVector(result.eyePosition, POSITION_DIGIT_COUNT);
	result.targetPosition = roundVector(result.targetPosition, POSITION_DIGIT_COUNT);
	result.upDirection = roundVector(result.upDirection, 5);
	if (camera.upDirection === undefined && readLength(subtractVector(result.upDirection, [0, 1, 0])) < 0.0001) {
		delete result.upDirection;
	}
	return result;
}

//==============================================================================
// 물체에 달린 반사 프로브를 월드의 값으로, 월드의 값을 문서의 값으로. (자리는 행렬로, 상자는 자리가 움직인 만큼만)
//==============================================================================
export function readWorldProbe(probe, layout) {
	return convertProbe(probe, readAttachedMatrix(probe, layout));
}

export function writeWorldProbe(probe, layout) {
	const matrix = readAttachedMatrix(probe, layout);
	return convertProbe(probe, matrix !== null ? invertMatrix(matrix) : null);
}

function convertProbe(probe, matrix) {
	return matrix !== null ? moveProbe(probe, { position: transformPoint(matrix, probe.position !== undefined ? probe.position : [0, 0, 0]) }) : probe;
}

//==============================================================================
// 카메라의 눈과 보는 곳. (월드의 값, 저절로 맞추는 카메라는 맞춘 자리)
//==============================================================================
/**
 * @param { object } documentCamera - 문서의 카메라.
 * @param { SceneLayout } layout - 물체들의 짜임. (물체에 달린 카메라의 자리를 안다)
 * @param { Function } readBounds - (물체의 이름 | null) => 상자 | null.
 * @returns { { eye: Array<number>, target: Array<number>, up: Array<number> } } 자리.
 */
export function readCameraView(documentCamera, layout, readBounds) {
	const camera = readWorldCamera(documentCamera, layout);
	const eye = camera.eyePosition !== undefined ? camera.eyePosition : [0, 0, 5];
	const target = camera.targetPosition !== undefined ? camera.targetPosition : [0, 0, 0];
	const up = camera.upDirection !== undefined ? camera.upDirection : [0, 1, 0];
	const bounds = camera.fit !== undefined ? readBounds(camera.fit.object !== undefined ? camera.fit.object : null) : null;
	if (bounds === null) {
		return { eye: eye, target: target, up: up };
	}
	const view = readFitView(bounds, { eyePosition: eye, targetPosition: target, upDirection: up, isOrthographic: camera.isOrthographic === true, fieldOfView: camera.fieldOfView !== undefined ? camera.fieldOfView : 0.8, aspectRatio: 16 / 9, margin: camera.fit.margin !== undefined ? camera.fit.margin : 1.15 });
	return { eye: view.eyePosition, target: view.targetPosition, up: up };
}

//==============================================================================
// 놓임새 읽기.
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { SceneLayout } layout - 물체들의 짜임.
 * @param { string } id - 번호표.
 * @param { Function } readBounds - (물체의 이름 | null) => 상자 | null.
 * @returns { object | null } { position, rotation, scale, canRotate, canScale }. (자리가 없는 것은 null)
 */
export function readPlacement(data, layout, id, readBounds) {
	const { kind, key } = parseId(id);
	switch (kind) {
		case "object": {
			const object = layout.findObject(key);
			if (object === null) {
				return null;
			}
			const world = decomposeMatrix(layout.getWorldMatrix(key));
			return { position: world.position, rotation: world.rotation, scale: readTransform(object).scale, canRotate: !isGroundObject(object), canScale: !isGroundObject(object) }; // 지형과 뿌리기는 옮기기만 한다.
		}
		case "light": {
			const light = readPointLight(data, key);
			if (light === null) {
				return null;
			}
			const rotation = isSpotLight(light) ? createArcQuaternion([0, -1, 0], normalizeVector(light.direction, [0, -1, 0])) : [...IDENTITY_QUATERNION];
			return { position: light.position !== undefined ? light.position : [0, 0, 0], rotation: rotation, scale: [...ONE_VECTOR], canRotate: isSpotLight(light), canScale: false };
		}
		case "probe": {
			const documentProbe = readProbe(data, key);
			if (documentProbe === null) {
				return null;
			}
			const probe = readWorldProbe(documentProbe, layout);
			return { position: probe.position !== undefined ? probe.position : [0, 0, 0], rotation: [...IDENTITY_QUATERNION], scale: probe.minimum !== undefined && probe.maximum !== undefined ? readBoundsSize(probe) : [...ONE_VECTOR], canRotate: false, canScale: probe.minimum !== undefined && probe.maximum !== undefined };
		}
		case "camera": {
			const camera = readList(data, "cameras").find((entry) => entry.name === key);
			if (camera === undefined) {
				return null;
			}
			const view = readCameraView(camera, layout, readBounds);
			const back = normalizeVector(subtractVector(view.eye, view.target), [0, 0, 1]);
			const right = normalizeVector(crossVector(view.up, back), [1, 0, 0]);
			return { position: view.eye, rotation: createBasisQuaternion(right, crossVector(back, right), back), scale: [...ONE_VECTOR], canRotate: true, canScale: false, distance: readLength(subtractVector(view.eye, view.target)) };
		}
		default: {
			return null;
		}
	}
}

//==============================================================================
// 놓임새 쓰기. (월드의 자리와 돌림, 준 것만)
//==============================================================================
/**
 * @param { object } data - 씬 문서.
 * @param { SceneLayout } layout - 바탕 문서(data)의 짜임.
 * @param { Map<string, object> } changeTable - 번호표 → { position, rotation, scale }.
 * @param { Function } readBounds - (물체의 이름 | null) => 상자 | null.
 * @returns { object } 고친 문서.
 */
export function writePlacements(data, layout, changeTable, readBounds) {
	const objectTable = new System.Map();
	let result = data;
	for (const [id, change] of changeTable) {
		const { kind, key } = parseId(id);
		if (kind === "object") {
			const object = layout.findObject(key);
			const transform = {};
			const parentMatrix = layout.getParentMatrix(key);
			if (change.position !== undefined) {
				const inverseMatrix = invertMatrix(parentMatrix);
				transform.position = inverseMatrix !== null ? transformPoint(inverseMatrix, change.position) : change.position;
			}
			if (change.rotation !== undefined) {
				transform.rotation = multiplyQuaternion(invertQuaternion(decomposeMatrix(parentMatrix).rotation), change.rotation);
			}
			if (change.scale !== undefined) {
				transform.scale = change.scale;
			}
			objectTable.set(key, writeTransform(object, transform));
		}
		else if (kind === "light") {
			const light = readPointLight(data, key);
			const nextLight = { ...light };
			if (change.position !== undefined) {
				nextLight.position = roundVector(change.position, POSITION_DIGIT_COUNT);
			}
			if (change.rotation !== undefined && isSpotLight(light)) {
				nextLight.direction = roundVector(rotateVector(change.rotation, [0, -1, 0]), 5);
			}
			result = writeValue(result, ["light", "pointLights", System.Number(key)], nextLight);
		}
		else if (kind === "probe") {
			result = writeValue(result, ["reflectionProbes", System.Number(key)], writeWorldProbe(moveProbe(readWorldProbe(readProbe(data, key), layout), change), layout));
		}
		else if (kind === "camera") {
			const camera = readList(data, "cameras").find((entry) => entry.name === key);
			result = writeValue(result, ["cameras", { name: key }], writeWorldCamera(moveCamera(camera, change, readPlacement(data, layout, id, readBounds)), layout));
		}
	}
	return replaceObjects(result, objectTable);
}

//==============================================================================
// 반사 프로브 옮기고 늘이기. (비추는 상자도 같이)
//==============================================================================
function moveProbe(probe, change) {
	const nextProbe = { ...probe };
	const position = probe.position !== undefined ? probe.position : [0, 0, 0];
	const nextPosition = change.position !== undefined ? change.position : position;
	nextProbe.position = roundVector(nextPosition, POSITION_DIGIT_COUNT);
	const pairList = [["minimum", "maximum"], ["projectionMinimum", "projectionMaximum"]].filter(([minimumName, maximumName]) => probe[minimumName] !== undefined && probe[maximumName] !== undefined);
	for (const [minimumName, maximumName] of pairList) {
		const bounds = { minimum: probe[minimumName], maximum: probe[maximumName] };
		const ratio = change.scale !== undefined && minimumName === "minimum" ? readBoundsSize(bounds).map((size, axis) => size > 0 ? clampValue(change.scale[axis], 0.001, 1000000) / size : 1) : [1, 1, 1];
		const center = readBoundsCenter(bounds);
		const move = subtractVector(nextPosition, position);
		nextProbe[minimumName] = roundVector(center.map((value, axis) => value + move[axis] - (value - bounds.minimum[axis]) * ratio[axis]), POSITION_DIGIT_COUNT);
		nextProbe[maximumName] = roundVector(center.map((value, axis) => value + move[axis] + (bounds.maximum[axis] - value) * ratio[axis]), POSITION_DIGIT_COUNT);
	}
	return nextProbe;
}

//==============================================================================
// 카메라 옮기고 돌리기. (보는 곳도 같이 옮긴다, 저절로 맞추기는 풀린다)
//==============================================================================
function moveCamera(camera, change, placement) {
	const { fit, upDirection, ...rest } = camera;
	const position = change.position !== undefined ? change.position : placement.position;
	const rotation = change.rotation !== undefined ? change.rotation : placement.rotation;
	const target = addVector(position, rotateVector(rotation, [0, 0, -placement.distance]));
	const up = rotateVector(rotation, [0, 1, 0]);
	const nextCamera = { ...rest, eyePosition: roundVector(position, POSITION_DIGIT_COUNT), targetPosition: roundVector(target, POSITION_DIGIT_COUNT) };
	// 옆으로 기울인 만큼만 위쪽을 적는다.
	const forward = normalizeVector(subtractVector(target, position));
	const levelRight = crossVector(forward, [0, 1, 0]);
	if (readLength(levelRight) < 0.01 || System.Math.abs(up[0] * levelRight[0] + up[2] * levelRight[2]) > 0.001 * readLength(levelRight) || up[1] < 0) {
		nextCamera.upDirection = roundVector(up, 5);
	}
	return nextCamera;
}
