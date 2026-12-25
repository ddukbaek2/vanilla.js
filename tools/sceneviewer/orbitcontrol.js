//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Camera3D } from "../../src/graphics3d/camera3d.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const ROTATE_RADIAN_PER_PIXEL = 0.008; // 끈 화소마다 도는 각.
const ZOOM_PER_WHEEL_PIXEL = 0.0012; // 휠 한 칸(화소)마다 거리의 배를 바꾸는 몫.
const POLE_MARGIN_RADIAN = 0.02; // 바로 위와 아래에서 카메라가 뒤집히지 않게 남길 각.


//==============================================================================
// 씬의 카메라를 손으로 돌리기. (끌면 보는 곳 둘레로 돌고, 오른쪽 단추나 시프트로 끌면 옮기고, 휠과 두 손가락으로 가까이 간다)
// - 씬 문서의 카메라를 고친다. 그래서 손으로 맞춘 자리가 그대로 씬 파일에 담긴다. 손을 대면 저절로 맞추기(fit)는 풀린다.
// - 가까운 거리와 먼 거리는 장면의 경계에 맞춰 같이 적는다. (단위가 다른 모델도 잘리지 않게)
//==============================================================================
export class OrbitControl {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { HTMLElement } */ #element;
	/** @private @type { Function } */ #readScene; // () → Scene3D | null.
	/** @private @type { Function } */ #changedEvent; // 카메라를 옮긴 뒤. (화면 글자 맞추기)
	/** @private @type { Map<number, object> } */ #pointerTable; // 누른 손가락과 마우스. (번호 → { x, y })

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @param { HTMLElement } element - 누름을 받을 요소. (캔버스)
	 * @param { Function } readScene - 지금 씬을 돌려주는 함수.
	 * @param { Function } changedEvent - 카메라를 옮긴 뒤 부를 함수.
	 */
	constructor(element, readScene, changedEvent) {
		this.#element = element;
		this.#readScene = readScene;
		this.#changedEvent = changedEvent;
		this.#pointerTable = new System.Map();
		element.style.touchAction = "none";
		element.addEventListener("pointerdown", (pointerEvent) => {
			element.setPointerCapture(pointerEvent.pointerId);
			this.#pointerTable.set(pointerEvent.pointerId, { x: pointerEvent.clientX, y: pointerEvent.clientY });
		});
		for (const eventName of ["pointerup", "pointercancel"]) {
			element.addEventListener(eventName, (pointerEvent) => {
				this.#pointerTable.delete(pointerEvent.pointerId);
			});
		}
		element.addEventListener("pointermove", (pointerEvent) => {
			this.#movePointer(pointerEvent);
		});
		element.addEventListener("contextmenu", (mouseEvent) => {
			mouseEvent.preventDefault();
		});
		element.addEventListener("wheel", (wheelEvent) => {
			wheelEvent.preventDefault();
			this.zoom(System.Math.exp(wheelEvent.deltaY * ZOOM_PER_WHEEL_PIXEL));
		}, { passive: false });
	}

	//==============================================================================
	// 누른 채 움직임. (하나면 돌리거나 옮기고, 둘이면 옮기며 벌린 만큼 가까이)
	//==============================================================================
	#movePointer(pointerEvent) {
		const pointer = this.#pointerTable.get(pointerEvent.pointerId);
		if (pointer === undefined) {
			return;
		}
		const deltaX = pointerEvent.clientX - pointer.x;
		const deltaY = pointerEvent.clientY - pointer.y;
		if (this.#pointerTable.size === 1) {
			pointer.x = pointerEvent.clientX;
			pointer.y = pointerEvent.clientY;
			const isPanning = pointerEvent.shiftKey || (pointerEvent.buttons & 6) !== 0;
			if (isPanning) {
				this.pan(deltaX, deltaY);
			}
			else {
				this.rotate(deltaX * -ROTATE_RADIAN_PER_PIXEL, deltaY * ROTATE_RADIAN_PER_PIXEL);
			}
			return;
		}
		const [first, second] = System.Array.from(this.#pointerTable.values());
		const previousDistance = System.Math.hypot(first.x - second.x, first.y - second.y);
		pointer.x = pointerEvent.clientX;
		pointer.y = pointerEvent.clientY;
		const distance = System.Math.hypot(first.x - second.x, first.y - second.y);
		this.pan(deltaX * 0.5, deltaY * 0.5);
		if (distance > 0 && previousDistance > 0) {
			this.zoom(previousDistance / distance);
		}
	}

	//==============================================================================
	// 지금 카메라의 자리 읽기. (보는 곳에서 눈까지의 구면 좌표, 위는 +Y)
	// - 한 프레임에 여러 번 끌어도 빠지지 않게, 손으로 맞춘 뒤에는 그린 카메라가 아니라 문서의 값에서 잇는다.
	//==============================================================================
	#readView(scene) {
		const cameraName = scene.getActiveCameraName();
		const settings = cameraName !== null ? scene.getCameraSettings(cameraName) : {};
		const camera = scene.getCamera();
		const isWritten = settings.eyePosition !== undefined && settings.targetPosition !== undefined && settings.fit === undefined;
		const target = isWritten ? settings.targetPosition : camera.getTargetPosition().toArray();
		const eye = isWritten ? settings.eyePosition : camera.getEyePosition().toArray();
		const offset = eye.map((value, axis) => value - target[axis]);
		const distance = System.Math.max(System.Math.hypot(offset[0], offset[1], offset[2]), 0.000001);
		const orthographicHeight = isWritten && settings.orthographicHeight !== undefined ? settings.orthographicHeight : camera.getOrthographicHeight();
		return { target: target, distance: distance, orthographicHeight: orthographicHeight, isOrthographic: camera.isOrthographic(), azimuth: System.Math.atan2(offset[0], offset[2]), elevation: System.Math.asin(System.Math.max(-1, System.Math.min(1, offset[1] / distance))) };
	}

	//==============================================================================
	// 카메라의 자리 쓰기.
	//==============================================================================
	#writeView(scene, view) {
		const horizontal = System.Math.cos(view.elevation) * view.distance;
		const eye = [view.target[0] + System.Math.sin(view.azimuth) * horizontal, view.target[1] + System.Math.sin(view.elevation) * view.distance, view.target[2] + System.Math.cos(view.azimuth) * horizontal];
		const values = { eyePosition: eye, targetPosition: view.target, upDirection: null, fit: null };
		if (view.isOrthographic) {
			values.orthographicHeight = view.orthographicHeight;
		}
		const bounds = scene.getBounds();
		if (bounds !== null) {
			const camera = new Camera3D();
			camera.lookAt(eye, view.target);
			camera.fitClipDistances(bounds.minimum.map((value, axis) => (value + bounds.maximum[axis]) * 0.5), System.Math.hypot(...bounds.maximum.map((value, axis) => value - bounds.minimum[axis])) * 0.505);
			values.nearDistance = camera.getNearDistance();
			values.farDistance = camera.getFarDistance();
		}
		const cameraName = scene.getActiveCameraName();
		scene.setCameraSettings(cameraName !== null ? cameraName : "main", values);
		this.#changedEvent();
	}

	//==============================================================================
	// 돌리기.
	//==============================================================================
	/**
	 * @param { number } azimuthDelta - 가로로 도는 각. (라디안)
	 * @param { number } elevationDelta - 세로로 도는 각. (라디안)
	 */
	rotate(azimuthDelta, elevationDelta) {
		const scene = this.#readScene();
		if (scene === null) {
			return;
		}
		const view = this.#readView(scene);
		const elevationLimit = System.Math.PI * 0.5 - POLE_MARGIN_RADIAN;
		view.azimuth += azimuthDelta;
		view.elevation = System.Math.max(-elevationLimit, System.Math.min(elevationLimit, view.elevation + elevationDelta));
		this.#writeView(scene, view);
	}

	//==============================================================================
	// 옮기기. (보는 곳의 깊이에서 끈 화소만큼)
	//==============================================================================
	/**
	 * @param { number } deltaX - 오른쪽으로 끈 화소.
	 * @param { number } deltaY - 아래로 끈 화소.
	 */
	pan(deltaX, deltaY) {
		const scene = this.#readScene();
		if (scene === null) {
			return;
		}
		const camera = scene.getCamera();
		const view = this.#readView(scene);
		const visibleHeight = view.isOrthographic ? view.orthographicHeight : 2 * view.distance * System.Math.tan(camera.getFieldOfView() * 0.5);
		const unitsPerPixel = visibleHeight / System.Math.max(1, this.#element.clientHeight);
		const viewElements = camera.getViewMatrix().getElements();
		for (let axis = 0; axis < 3; ++axis) {
			view.target[axis] += (-deltaX * viewElements[axis * 4] + deltaY * viewElements[axis * 4 + 1]) * unitsPerPixel;
		}
		this.#writeView(scene, view);
	}

	//==============================================================================
	// 가까이 가거나 물러나기. (직교는 보이는 높이를 바꾼다)
	//==============================================================================
	/**
	 * @param { number } scale - 거리의 배. (1 보다 작으면 가까이)
	 */
	zoom(scale) {
		const scene = this.#readScene();
		if (scene === null) {
			return;
		}
		const view = this.#readView(scene);
		if (view.isOrthographic) {
			view.orthographicHeight *= scale;
		}
		else {
			view.distance *= scale;
		}
		this.#writeView(scene, view);
	}
}
