//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Camera3D } from "../../src/graphics3d/camera3d.js";
import { readFitView } from "../../src/graphics3d/scene3dbounds.js";
import { addVector, clampValue, dotVector, normalizeVector, readBoundsCenter, readBoundsSize, subtractVector } from "./scenemath.js";
import { readWorldCamera, writeWorldCamera } from "./placement.js";
import { readList, writeValue } from "./scenedata.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const POLE_MARGIN_RADIAN = 0.02; // 바로 위와 아래에서 카메라가 뒤집히지 않게 남길 각.
const FREE_POLE_MARGIN_RADIAN = 0.0005;
const DEFAULT_FIELD_OF_VIEW = 0.8;
const MOVE_SECONDS = 0.18; // 맞추기와 축 보기에서 미끄러지는 시간.


//==============================================================================
// 둘러보는 카메라. (편집 화면의 자유 시점이거나, 씬 문서의 카메라 하나를 바로 움직인다)
// - 자유 시점은 씬 파일에 담기지 않는다. 문서의 카메라로 볼 때는 손으로 맞춘 자리가 그대로 담기고, 손을 대면 저절로 맞추기(fit)가 풀린다.
// - 가까운 거리와 먼 거리는 장면의 경계에 맞춘다. (단위가 다른 모델도 잘리지 않게)
//==============================================================================
export class ViewCamera {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneDocument } */ #document;
	/** @private @type { string | null } */ #cameraName; // 움직이는 문서의 카메라. (자유 시점이면 null)
	/** @private @type { object } */ #freeView; // { target, distance, azimuth, elevation, isOrthographic, orthographicHeight, fieldOfView, nearDistance (정한 때만) }.
	/** @private @type { object | null } */ #movement; // { from, to, elapsed }.
	/** @private @type { object } */ #frame; // 마지막으로 그린 카메라.

	/**
	 * @param { SceneDocument } document - 고치고 있는 씬.
	 */
	constructor(document) {
		this.#document = document;
		this.#cameraName = null;
		this.#freeView = createDefaultView();
		this.#movement = null;
		this.#frame = null;
	}

	getCameraName() {
		return this.#cameraName;
	}

	isFree() {
		return this.#cameraName === null;
	}

	//==============================================================================
	// 움직일 카메라 고르기. (null 은 자유 시점, 지금 보는 자리에서 이어진다)
	//==============================================================================
	setCameraName(name) {
		if (name === this.#cameraName) {
			return;
		}
		if (name === null && this.#frame !== null) {
			this.#freeView = this.readView();
		}
		this.#movement = null;
		this.#cameraName = name;
	}

	setFreeView(view) {
		this.#movement = null;
		this.#freeView = view;
	}

	//==============================================================================
	// 그릴 카메라를 씬에 걸고 그린 뒤의 값을 담기.
	//==============================================================================
	apply() {
		this.#document.setDrawCamera(this.#cameraName, this.isFree() ? this.#composeSettings(this.#freeView) : null);
	}

	/**
	 * @param { number } width - 화면의 너비. (점)
	 * @param { number } height - 화면의 높이. (점)
	 */
	captureFrame(width, height) {
		const camera = this.#document.getScene().getCamera();
		const viewElements = camera.getViewMatrix().getElements();
		const eye = camera.getEyePosition().toArray();
		const target = camera.getTargetPosition().toArray();
		this.#frame = {
			viewProjection: System.Array.from(camera.getViewProjectionMatrix().getElements()),
			eye: eye, target: target, distance: System.Math.max(System.Math.hypot(...subtractVector(eye, target)), 0.000001),
			right: [viewElements[0], viewElements[4], viewElements[8]], up: [viewElements[1], viewElements[5], viewElements[9]], forward: [-viewElements[2], -viewElements[6], -viewElements[10]],
			isOrthographic: camera.isOrthographic(), orthographicHeight: camera.getOrthographicHeight(), fieldOfView: camera.getFieldOfView(), width: System.Math.max(1, width), height: System.Math.max(1, height),
		};
	}

	getFrame() {
		return this.#frame;
	}

	//==============================================================================
	// 시간 보내기. (미끄러지는 동안)
	//==============================================================================
	update(deltaTime) {
		const movement = this.#movement;
		if (movement === null) {
			return;
		}
		movement.elapsed += deltaTime;
		const progress = System.Math.min(1, movement.elapsed / MOVE_SECONDS);
		const amount = 1 - (1 - progress) * (1 - progress) * (1 - progress);
		const mix = (from, to) => from + (to - from) * amount;
		this.#freeView = {
			...movement.to, target: movement.from.target.map((value, axis) => mix(value, movement.to.target[axis])), distance: mix(movement.from.distance, movement.to.distance),
			azimuth: mix(movement.from.azimuth, movement.to.azimuth), elevation: mix(movement.from.elevation, movement.to.elevation), orthographicHeight: mix(movement.from.orthographicHeight, movement.to.orthographicHeight),
		};
		if (progress >= 1) {
			this.#freeView = movement.to;
			this.#movement = null;
		}
	}

	isMoving() {
		return this.#movement !== null;
	}

	//==============================================================================
	// 지금 카메라의 자리 읽기. (보는 곳에서 눈까지의 구면 좌표, 위는 +Y)
	// - 한 프레임에 여러 번 끌어도 빠지지 않게, 손으로 맞춘 뒤에는 그린 카메라가 아니라 문서의 값에서 잇는다.
	//==============================================================================
	readView() {
		if (this.isFree()) {
			return this.#movement !== null ? this.#movement.to : this.#freeView;
		}
		const settings = this.#readSettings();
		const isWritten = settings.eyePosition !== undefined && settings.targetPosition !== undefined && settings.fit === undefined;
		const frame = this.#frame;
		const target = isWritten ? settings.targetPosition : frame.target;
		const eye = isWritten ? settings.eyePosition : frame.eye;
		const offset = subtractVector(eye, target);
		const distance = System.Math.max(System.Math.hypot(...offset), 0.000001);
		return {
			target: target, distance: distance, azimuth: System.Math.atan2(offset[0], offset[2]), elevation: System.Math.asin(clampValue(offset[1] / distance, -1, 1)),
			isOrthographic: settings.isOrthographic === true, orthographicHeight: isWritten && settings.orthographicHeight !== undefined ? settings.orthographicHeight : frame.orthographicHeight,
			fieldOfView: settings.fieldOfView !== undefined ? settings.fieldOfView : DEFAULT_FIELD_OF_VIEW,
		};
	}

	#readSettings() {
		const camera = readList(this.#document.getData(), "cameras").find((entry) => entry.name === this.#cameraName);
		return camera !== undefined ? readWorldCamera(camera, this.#document.getLayout()) : {};
	}

	//==============================================================================
	// 카메라의 자리 쓰기.
	//==============================================================================
	#writeView(view) {
		if (this.isFree()) {
			this.#movement = null;
			this.#freeView = view;
			return;
		}
		const settings = this.#composeSettings(view);
		const camera = { ...this.#readSettings(), name: this.#cameraName, eyePosition: settings.eyePosition, targetPosition: settings.targetPosition };
		delete camera.fit;
		delete camera.upDirection;
		if (view.isOrthographic) {
			camera.orthographicHeight = view.orthographicHeight;
		}
		if (settings.nearDistance !== null) {
			camera.nearDistance = settings.nearDistance;
			camera.farDistance = settings.farDistance;
		}
		const data = this.#document.getData();
		const cameras = readList(data, "cameras");
		const isKnown = cameras.some((entry) => entry.name === camera.name);
		const nextCamera = writeWorldCamera(camera, this.#document.getLayout());
		const nextCameras = isKnown ? cameras.map((entry) => entry.name === camera.name ? nextCamera : entry) : [...cameras, nextCamera];
		this.#document.change("changeCamera", writeValue(data, ["cameras"], nextCameras), { isView: true, mergeKey: "view:" + camera.name });
	}

	//==============================================================================
	// 구면 좌표를 엔진 카메라의 값으로.
	//==============================================================================
	#composeSettings(view) {
		const horizontal = System.Math.cos(view.elevation) * view.distance;
		const eye = [view.target[0] + System.Math.sin(view.azimuth) * horizontal, view.target[1] + System.Math.sin(view.elevation) * view.distance, view.target[2] + System.Math.cos(view.azimuth) * horizontal];
		const settings = {
			eyePosition: eye, targetPosition: [...view.target], upDirection: null, fit: null, fieldOfView: view.fieldOfView, isOrthographic: view.isOrthographic ? true : null, orthographicHeight: view.isOrthographic ? view.orthographicHeight : null,
			nearDistance: null, farDistance: null,
		};
		const scene = this.#document.getScene();
		const bounds = scene !== null ? scene.getBounds() : null;
		if (bounds !== null) {
			const camera = new Camera3D();
			camera.lookAt(eye, view.target);
			camera.fitClipDistances(readBoundsCenter(bounds), System.Math.hypot(...readBoundsSize(bounds)) * 0.505);
			settings.nearDistance = camera.getNearDistance();
			settings.farDistance = camera.getFarDistance();
		}
		if (this.isFree()) {
			// 격자와 놓을 자리까지 보이게 넉넉히 둔다.
			settings.farDistance = System.Math.max(settings.farDistance !== null ? settings.farDistance : 0, view.distance * 12);
			settings.nearDistance = System.Math.min(settings.nearDistance !== null ? settings.nearDistance : view.distance * 0.01, view.distance * 0.05);
			settings.nearDistance = System.Math.max(settings.nearDistance, settings.farDistance * 0.00002);
			if (view.nearDistance !== undefined) {
				settings.nearDistance = view.nearDistance; // 걸어 보기. (벽에 바짝 붙는다)
			}
		}
		return settings;
	}

	//==============================================================================
	// 보는 곳 둘레로 돌기.
	//==============================================================================
	/**
	 * @param { number } azimuthDelta - 가로로 도는 각. (라디안)
	 * @param { number } elevationDelta - 세로로 도는 각. (라디안)
	 */
	rotate(azimuthDelta, elevationDelta) {
		const view = this.readView();
		this.#writeView({ ...view, azimuth: view.azimuth + azimuthDelta, elevation: this.#clampElevation(view.elevation + elevationDelta) });
	}

	#clampElevation(elevation) {
		const limit = System.Math.PI * 0.5 - (this.isFree() ? FREE_POLE_MARGIN_RADIAN : POLE_MARGIN_RADIAN);
		return clampValue(elevation, -limit, limit);
	}

	//==============================================================================
	// 제자리에서 둘러보기. (눈은 그대로, 보는 곳이 돈다)
	//==============================================================================
	look(azimuthDelta, elevationDelta) {
		const view = this.readView();
		const eye = readEye(view);
		const nextView = { ...view, azimuth: view.azimuth + azimuthDelta, elevation: this.#clampElevation(view.elevation + elevationDelta) };
		const nextEye = readEye(nextView);
		this.#writeView({ ...nextView, target: addVector(view.target, subtractVector(eye, nextEye)) });
	}

	//==============================================================================
	// 옮기기. (보는 곳의 깊이에서 끈 점만큼)
	//==============================================================================
	/**
	 * @param { number } deltaX - 오른쪽으로 끈 점.
	 * @param { number } deltaY - 아래로 끈 점.
	 */
	pan(deltaX, deltaY) {
		const view = this.readView();
		const { right, up } = readBasis(view);
		const visibleHeight = view.isOrthographic ? view.orthographicHeight : 2 * view.distance * System.Math.tan(view.fieldOfView * 0.5);
		const unitsPerPixel = visibleHeight / this.#frame.height;
		this.#writeView({ ...view, target: view.target.map((value, axis) => value + (-deltaX * right[axis] + deltaY * up[axis]) * unitsPerPixel) });
	}

	//==============================================================================
	// 날기. (보는 쪽 기준의 오른쪽, 위, 앞으로)
	//==============================================================================
	fly(right, up, forward) {
		const view = this.readView();
		const basis = readBasis(view);
		this.#writeView({ ...view, target: view.target.map((value, axis) => value + basis.right[axis] * right + (axis === 1 ? up : 0) + basis.forward[axis] * forward) });
	}

	//==============================================================================
	// 가까이 가거나 물러나기. (직교는 보이는 높이를 바꾼다, 점을 주면 그 점이 화면의 제자리에 남는다)
	//==============================================================================
	/**
	 * @param { number } scale - 거리의 배. (1 보다 작으면 가까이)
	 * @param { Array<number> | null } [anchor] - 제자리에 남길 월드의 점.
	 */
	zoom(scale, anchor = null) {
		const view = this.readView();
		const target = anchor !== null ? view.target.map((value, axis) => value + (anchor[axis] - value) * (1 - scale)) : view.target;
		this.#writeView(view.isOrthographic ? { ...view, target: target, orthographicHeight: view.orthographicHeight * scale } : { ...view, target: target, distance: view.distance * scale });
	}

	//==============================================================================
	// 상자가 화면에 다 들게. (자유 시점)
	//==============================================================================
	frameBounds(bounds, margin = 1.25) {
		const view = this.readView();
		const size = System.Math.max(...readBoundsSize(bounds), 0.001);
		const paddedBounds = { minimum: bounds.minimum.map((value) => value - size * 0.01), maximum: bounds.maximum.map((value) => value + size * 0.01) };
		const fit = readFitView(paddedBounds, { eyePosition: readEye(view), targetPosition: view.target, upDirection: [0, 1, 0], isOrthographic: view.isOrthographic, fieldOfView: view.fieldOfView, aspectRatio: this.#frame.width / this.#frame.height, margin: margin });
		const distance = System.Math.max(System.Math.hypot(...subtractVector(fit.eyePosition, fit.targetPosition)), size * 0.1);
		this.moveTo({ ...view, target: fit.targetPosition, distance: distance, orthographicHeight: view.isOrthographic ? fit.orthographicHeight : view.orthographicHeight });
	}

	//==============================================================================
	// 축에서 보기. (방위와 높이, 라디안)
	//==============================================================================
	lookFrom(azimuth, elevation) {
		const view = this.readView();
		const turn = System.Math.PI * 2;
		const nearestAzimuth = azimuth + System.Math.round((view.azimuth - azimuth) / turn) * turn;
		this.moveTo({ ...view, azimuth: nearestAzimuth, elevation: this.#clampElevation(elevation) });
	}

	//==============================================================================
	// 원근과 직교. (보이는 크기는 그대로)
	//==============================================================================
	setOrthographic(isOrthographic) {
		const view = this.readView();
		const tangent = System.Math.tan(view.fieldOfView * 0.5) * 2;
		this.#writeView({ ...view, isOrthographic: isOrthographic, orthographicHeight: isOrthographic ? view.distance * tangent : view.orthographicHeight, distance: isOrthographic || !view.isOrthographic ? view.distance : view.orthographicHeight / tangent });
	}

	moveTo(view) {
		if (!this.isFree()) {
			this.#writeView(view);
			return;
		}
		const from = this.#freeView;
		this.#movement = { from: from, to: view, elapsed: System.matchMedia("(prefers-reduced-motion: reduce)").matches ? MOVE_SECONDS : 0 };
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
export function createDefaultView() {
	return { target: [0, 0.6, 0], distance: 8, azimuth: 0.62, elevation: 0.42, isOrthographic: false, orthographicHeight: 6, fieldOfView: DEFAULT_FIELD_OF_VIEW };
}

export function readEye(view) {
	const horizontal = System.Math.cos(view.elevation) * view.distance;
	return [view.target[0] + System.Math.sin(view.azimuth) * horizontal, view.target[1] + System.Math.sin(view.elevation) * view.distance, view.target[2] + System.Math.cos(view.azimuth) * horizontal];
}

function readBasis(view) {
	const [sinA, cosA, sinE, cosE] = [System.Math.sin(view.azimuth), System.Math.cos(view.azimuth), System.Math.sin(view.elevation), System.Math.cos(view.elevation)];
	return { right: [cosA, 0, -sinA], up: [-sinA * sinE, cosE, -cosA * sinE], forward: [-sinA * cosE, -sinE, -cosA * cosE] };
}

//==============================================================================
// 화면의 점에서 나가는 빛줄기.
//==============================================================================
/**
 * @param { object } frame - 그린 카메라. (ViewCamera.getFrame)
 * @param { number } x - 화면의 점.
 * @param { number } y - 화면의 점.
 * @returns { { origin: Array<number>, direction: Array<number> } } 빛줄기. (방향의 길이는 1)
 */
export function createScreenRay(frame, x, y) {
	const horizontal = (x / frame.width * 2 - 1) * frame.width / frame.height;
	const vertical = 1 - y / frame.height * 2;
	if (frame.isOrthographic) {
		const half = frame.orthographicHeight * 0.5;
		return { origin: frame.eye.map((value, axis) => value + frame.right[axis] * horizontal * half + frame.up[axis] * vertical * half), direction: [...frame.forward] };
	}
	const tangent = System.Math.tan(frame.fieldOfView * 0.5);
	return { origin: [...frame.eye], direction: normalizeVector(frame.forward.map((value, axis) => value + (frame.right[axis] * horizontal + frame.up[axis] * vertical) * tangent)) };
}

//==============================================================================
// 월드의 점이 보이는 화면의 점. (뒤에 있으면 null)
//==============================================================================
export function projectPoint(frame, point) {
	const matrix = frame.viewProjection;
	const w = matrix[3] * point[0] + matrix[7] * point[1] + matrix[11] * point[2] + matrix[15];
	const depth = dotVector(subtractVector(point, frame.eye), frame.forward);
	if (w <= 0.000001 || (!frame.isOrthographic && depth <= 0)) {
		return null;
	}
	const x = (matrix[0] * point[0] + matrix[4] * point[1] + matrix[8] * point[2] + matrix[12]) / w;
	const y = (matrix[1] * point[0] + matrix[5] * point[1] + matrix[9] * point[2] + matrix[13]) / w;
	return { x: (x + 1) * 0.5 * frame.width, y: (1 - y) * 0.5 * frame.height, depth: depth };
}

//==============================================================================
// 그 깊이에서 화면의 한 점이 덮는 월드의 길이.
//==============================================================================
export function readUnitsPerPixel(frame, point) {
	if (frame.isOrthographic) {
		return frame.orthographicHeight / frame.height;
	}
	const depth = System.Math.max(dotVector(subtractVector(point, frame.eye), frame.forward), 0.00001);
	return 2 * depth * System.Math.tan(frame.fieldOfView * 0.5) / frame.height;
}
