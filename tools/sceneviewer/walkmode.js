//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Quaternion } from "../../src/base/quaternion.js";
import { Vector3 } from "../../src/base/vector3.js";
import { createCapsuleGeometry } from "../../src/graphics3d/toon/meshbuilder.js";
import { BodyDefinition3D } from "../../src/physics3d/body3d.js";
import { CharacterCollision3D, CharacterController3D } from "../../src/physics3d/charactercontroller3d.js";
import { Capsule3D } from "../../src/physics3d/geometry3d.js";
import { PhysicsDebugDraw3D } from "../../src/physics3d/physicsdebugdraw3d.js";
import { PhysicsWorld3D } from "../../src/physics3d/physicsworld3d.js";
import { QueryFilter3D, ShapeDefinition3D } from "../../src/physics3d/shape3d.js";
import { SceneNavigation3D } from "../../src/scenecollision3d/scenenavigation3d.js";
import { ScenePhysics3D } from "../../src/scenecollision3d/scenephysics3d.js";
import { composeLinePositions, composeMatrix } from "./collisionview.js";
import { clampValue } from "./scenemath.js";
import { createButton, createElement } from "./viewercontrols.js";
import { readViewerText } from "./viewertext.js";
import { isTypingTarget } from "./viewport.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const STEP_SECONDS = 1 / 60;
const MAXIMUM_STEP_COUNT = 8; // 한 프레임에 걷는 걸음의 한도.
const STANDARD_HEIGHT = 1.8; // 아래의 빠르기들이 맞는 키. (다른 키는 비율로)
const WALK_SPEED = 3.5;
const RUN_SPEED = 7;
const JUMP_SPEED = 6;
const GRAVITY = 18;
const LOOK_RADIAN_PER_PIXEL = 0.0032;
const CAMERA_DISTANCE = 4.5;
const CAMERA_MARGIN = 0.2; // 벽에서 카메라를 띄우는 거리.
const FIRST_PERSON_DISTANCE = 0.6; // 이보다 다가가면 눈높이에서 본다.
const EYE_DISTANCE = 0.05;
const DROP_HEIGHT = 0.5; // 닿은 자리에서 이만큼 위에서 떨어진다.
const FALL_DEPTH = 30; // 맵 아래로 이만큼 떨어지면 다시 세운다.
const BODY_COLOR = [0.24, 0.52, 0.95, 0.72];
const LINE_COLOR = [0.86, 0.93, 1, 0.9];
const MOVE_KEY_TABLE = { KeyW: [0, 1], KeyS: [0, -1], KeyA: [-1, 0], KeyD: [1, 0], ArrowUp: [0, 1], ArrowDown: [0, -1], ArrowLeft: [-1, 0], ArrowRight: [1, 0] };


//==============================================================================
// 걸어 보기. (씬의 충돌로 지은 세계를 캡슐 캐릭터로 걷는다)
// - 게임이 씬 파일을 읽어 짓는 것과 같은 ScenePhysics3D 를 쓰고, 몸의 크기는 길 찾기의 에이전트 값이다.
// - 마우스는 가두고(포인터 잠금), 가두지 못하는 브라우저면 끌어서 둘러본다. Esc 로 끝난다.
//==============================================================================
export class WalkMode {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { SceneViewport } */ #viewport;
	/** @private @type { Function } */ #ended; // 끝났을 때 부른다.
	/** @private @type { HTMLElement } */ #element; // 씬 화면을 덮는 칸.
	/** @private @type { PhysicsWorld3D | null } */ #world; // (걷지 않으면 null)
	/** @private @type { ScenePhysics3D | null } */ #physics;
	/** @private @type { CharacterController3D | null } */ #controller;
	/** @private @type { Vector3 } */ #startPosition;
	/** @private @type { Vector3 } */ #previousFoot; // 앞 걸음의 발끝. (걸음 사이를 잇는다)
	/** @private @type { number } */ #height;
	/** @private @type { number } */ #lowestY;
	/** @private @type { number } */ #remainder; // 아직 걷지 않은 시간.
	/** @private @type { number } */ #verticalSpeed;
	/** @private @type { boolean } */ #isJumpPressed; // 뛰기를 눌렀는지. (걸음 사이에 눌렀다 떼도 다음 걸음이 쓴다)
	/** @private @type { number } */ #azimuth; // 보는 곳에서 눈까지의 방위.
	/** @private @type { number } */ #elevation;
	/** @private @type { number } */ #distance;
	/** @private @type { boolean } */ #isBodyShown;
	/** @private @type { Array<object> } */ #bodyItemList;
	/** @private @type { object | null } */ #savedView; // 끝나면 돌아갈 시점.
	/** @private @type { string | null } */ #savedCameraName;
	/** @private @type { Set<string> } */ #keySet;
	/** @private @type { boolean } */ #isLocked; // 마우스를 가뒀는지.

	/**
	 * @param { SceneViewport } viewport - 씬 화면.
	 * @param { Function } ended - 끝났을 때.
	 */
	constructor(viewport, ended) {
		this.#viewport = viewport;
		this.#ended = ended;
		this.#world = null;
		this.#physics = null;
		this.#controller = null;
		this.#savedView = null;
		this.#savedCameraName = null;
		this.#keySet = new System.Set();
		this.#isLocked = false;
		this.#bodyItemList = [];
		this.#element = createElement("div", "walkLayer", { hidden: true });
		this.refreshText();
		this.#listen();
	}

	//==============================================================================
	// 화면 언어에 맞추기.
	//==============================================================================
	refreshText() {
		this.#element.replaceChildren(createElement("div", "walkHint", {}, [createElement("span", "", { text: readViewerText("walkHint") }), createButton({ icon: "close", text: readViewerText("leaveWalk"), className: "small", click: () => this.stop() })]));
	}

	getElement() {
		return this.#element;
	}

	isWalking() {
		return this.#world !== null;
	}

	//==============================================================================
	// 걷는 캐릭터의 자리. (확인용)
	//==============================================================================
	readState() {
		if (this.#world === null) {
			return null;
		}
		const foot = this.#controller.getFootPosition();
		return { foot: [foot.x, foot.y, foot.z], isGrounded: this.#controller.isGrounded(), azimuth: this.#azimuth, isBodyShown: this.#isBodyShown };
	}

	//==============================================================================
	// 걷기 시작. (화면 가운데가 닿은 자리에서, 못 서면 까닭의 글 이름)
	//==============================================================================
	/**
	 * @param { Scene3D } scene - 걸을 씬.
	 * @returns { string | null } 서지 못한 까닭의 글 이름. (걷기 시작했으면 null)
	 */
	start(scene) {
		const world = new PhysicsWorld3D();
		const physics = new ScenePhysics3D(scene, world);
		if (physics.getShapeCount() === 0) {
			return "walkNoCollider";
		}
		const settings = new SceneNavigation3D(scene).createSettings();
		const camera = this.#viewport.getCamera();
		const view = camera.readView();
		const start = this.#findStart(world, this.#viewport.getFrame(), settings.agentRadius);
		if (start === null) {
			return "walkNoGround";
		}
		this.#world = world;
		this.#physics = physics;
		this.#height = System.Math.max(settings.agentHeight, settings.agentRadius * 2);
		this.#controller = new CharacterController3D(settings.agentRadius, this.#height);
		this.#controller.setStepHeight(settings.stepHeight);
		this.#controller.setSlopeLimit(settings.slopeLimit);
		this.#startPosition = start;
		const bounds = scene.getBounds();
		this.#lowestY = System.Math.min(start.y, bounds !== null ? bounds.minimum[1] : start.y) - FALL_DEPTH;
		this.#reset();
		this.#savedCameraName = camera.getCameraName();
		camera.setCameraName(null);
		this.#savedView = camera.readView();
		this.#azimuth = view.azimuth;
		this.#elevation = clampValue(view.elevation, 0.1, 0.5);
		this.#distance = CAMERA_DISTANCE * this.#height / STANDARD_HEIGHT;
		this.#keySet.clear();
		this.#remainder = 0;
		this.#bodyItemList = this.#createBodyItems(settings.agentRadius);
		this.#element.hidden = false;
		this.#lockPointer();
		this.#follow(0);
		return null;
	}

	stop() {
		if (this.#world === null) {
			return;
		}
		this.#world = null;
		this.#physics = null;
		this.#controller = null;
		this.#element.hidden = true;
		this.#keySet.clear();
		if (this.#isLocked) {
			this.#isLocked = false;
			System.document.exitPointerLock();
		}
		const camera = this.#viewport.getCamera();
		camera.setCameraName(null);
		camera.setFreeView(this.#savedView);
		camera.setCameraName(this.#savedCameraName);
		this.#ended();
	}

	//==============================================================================
	// 걷는 동안 바뀐 씬에 맞추기. (지을 수 없으면 앞의 모습 그대로 걷는다)
	//==============================================================================
	synchronize() {
		if (this.#physics !== null) {
			try {
				this.#physics.synchronize();
			}
			catch {
				return; // 그 까닭은 물체의 칸에 뜬다.
			}
		}
	}

	//==============================================================================
	// 설 자리. (화면 가운데의 광선이 닿은 곳의 바닥, 비었으면 보는 곳의 아래)
	//==============================================================================
	#findStart(world, frame, radius) {
		const filter = new QueryFilter3D();
		const eye = Vector3.create(...frame.eye);
		const reach = frame.distance * 20 + 1000;
		const hit = world.castRayClosest(eye, Vector3.create(...frame.forward).multiply(reach), filter);
		const candidateList = [Vector3.create(frame.target[0], System.Math.max(frame.target[1], frame.eye[1]), frame.target[2])];
		if (hit !== null) {
			// 벽을 봤으면 벽 앞으로 물러난 바닥.
			candidateList.unshift(hit.point.add(hit.normal.multiply(radius + 0.1)).add(Vector3.create(0, DROP_HEIGHT, 0)));
		}
		for (const candidate of candidateList) {
			const ground = world.castRayClosest(candidate, Vector3.create(0, -reach, 0), filter);
			if (ground !== null) {
				return ground.point.add(Vector3.create(0, DROP_HEIGHT, 0));
			}
		}
		return null;
	}

	#reset() {
		this.#controller.setFootPosition(this.#startPosition);
		this.#previousFoot = this.#startPosition;
		this.#verticalSpeed = 0;
		this.#isJumpPressed = false;
	}

	//==============================================================================
	// 캡슐의 면과 선. (발끝이 원점)
	//==============================================================================
	#createBodyItems(radius) {
		const straightLength = System.Math.max(0, this.#height - radius * 2);
		const geometry = createCapsuleGeometry(radius, straightLength, 6, 20);
		const facePositions = new System.Float32Array(geometry.indices.length * 3);
		geometry.indices.forEach((vertex, index) => facePositions.set([geometry.positions[vertex * 3], geometry.positions[vertex * 3 + 1] + this.#height / 2, geometry.positions[vertex * 3 + 2]], index * 3));
		const world = new PhysicsWorld3D();
		world.createShape(world.createBody(new BodyDefinition3D()), new ShapeDefinition3D(), Capsule3D.create(Vector3.create(0, radius, 0), Vector3.create(0, radius + System.Math.max(straightLength, 0.001), 0), radius));
		return [{ positions: facePositions, color: BODY_COLOR, isFilled: true }, { positions: composeLinePositions(PhysicsDebugDraw3D.buildLines(world)), color: LINE_COLOR, isFilled: false }];
	}

	//==============================================================================
	// 입력. (걷는 동안의 글쇠는 편집의 단축키로 가지 않는다)
	//==============================================================================
	#listen() {
		const element = this.#element;
		let dragPointer = null;
		element.addEventListener("pointerdown", (pointerEvent) => {
			if (pointerEvent.target.closest("button") !== null) {
				return;
			}
			if (!this.#isLocked) {
				dragPointer = pointerEvent.pointerId;
				element.setPointerCapture(pointerEvent.pointerId);
				this.#lockPointer();
			}
		});
		element.addEventListener("pointermove", (pointerEvent) => {
			if (this.#isLocked || dragPointer === pointerEvent.pointerId) {
				this.#azimuth -= pointerEvent.movementX * LOOK_RADIAN_PER_PIXEL;
				this.#elevation = clampValue(this.#elevation + pointerEvent.movementY * LOOK_RADIAN_PER_PIXEL, -1.4, 1.4);
			}
		});
		const release = () => {
			dragPointer = null;
		};
		element.addEventListener("pointerup", release);
		element.addEventListener("pointercancel", release);
		element.addEventListener("contextmenu", (mouseEvent) => mouseEvent.preventDefault());
		element.addEventListener("wheel", (wheelEvent) => {
			wheelEvent.preventDefault();
			this.#distance = clampValue(System.Math.max(this.#distance, 0.3) * System.Math.exp(wheelEvent.deltaY * 0.0015), 0.3, 20 * this.#height / STANDARD_HEIGHT);
		}, { passive: false });
		System.document.addEventListener("pointerlockchange", () => {
			const isLocked = System.document.pointerLockElement === element;
			if (this.#isLocked && !isLocked) {
				this.#isLocked = false;
				this.stop(); // 가둔 동안의 Esc 는 브라우저가 가져가 글쇠로 오지 않는다.
			}
			this.#isLocked = isLocked;
		});
		System.addEventListener("keydown", (keyboardEvent) => {
			if (this.#world === null || isTypingTarget(keyboardEvent.target) || keyboardEvent.ctrlKey || keyboardEvent.metaKey || System.document.querySelector("dialog[open]") !== null) {
				return;
			}
			keyboardEvent.preventDefault();
			keyboardEvent.stopImmediatePropagation();
			if (keyboardEvent.code === "Escape") {
				this.stop();
				return;
			}
			this.#keySet.add(keyboardEvent.code);
			if (keyboardEvent.code === "Space" && !keyboardEvent.repeat) {
				this.#isJumpPressed = true;
			}
		}, { capture: true });
		System.addEventListener("keyup", (keyboardEvent) => this.#keySet.delete(keyboardEvent.code), { capture: true });
		System.addEventListener("blur", () => this.#keySet.clear());
	}

	#lockPointer() {
		if (typeof this.#element.requestPointerLock === "function" && System.matchMedia("(pointer: fine)").matches) {
			const promise = this.#element.requestPointerLock();
			if (promise !== undefined) {
				promise.catch(() => {}); // 가두지 못하면 끌어서 둘러본다.
			}
		}
	}

	//==============================================================================
	// 한 프레임.
	//==============================================================================
	update(deltaTime) {
		if (this.#world === null) {
			return;
		}
		this.#remainder = System.Math.min(this.#remainder + deltaTime, STEP_SECONDS * MAXIMUM_STEP_COUNT);
		while (this.#remainder >= STEP_SECONDS) {
			this.#remainder -= STEP_SECONDS;
			this.#step();
		}
		this.#follow(this.#remainder / STEP_SECONDS);
	}

	#step() {
		const controller = this.#controller;
		const scale = this.#height / STANDARD_HEIGHT;
		let [side, forward] = [0, 0];
		for (const code of this.#keySet) {
			const direction = MOVE_KEY_TABLE[code];
			if (direction !== undefined) {
				side += direction[0];
				forward += direction[1];
			}
		}
		const length = System.Math.hypot(side, forward);
		const speed = length > 0 ? (this.#keySet.has("ShiftLeft") || this.#keySet.has("ShiftRight") ? RUN_SPEED : WALK_SPEED) * scale / length : 0;
		const [sine, cosine] = [System.Math.sin(this.#azimuth), System.Math.cos(this.#azimuth)];
		if (controller.isGrounded()) {
			this.#verticalSpeed = 0;
		}
		if (this.#isJumpPressed && controller.isGrounded()) {
			this.#verticalSpeed = JUMP_SPEED * scale;
		}
		this.#isJumpPressed = false;
		this.#verticalSpeed -= GRAVITY * scale * STEP_SECONDS;
		this.#previousFoot = controller.getFootPosition();
		const collision = controller.moveBy(this.#world, Vector3.create((cosine * side - sine * forward) * speed * STEP_SECONDS, this.#verticalSpeed * STEP_SECONDS, (-sine * side - cosine * forward) * speed * STEP_SECONDS));
		if ((collision & CharacterCollision3D.above) !== 0 && this.#verticalSpeed > 0) {
			this.#verticalSpeed = 0;
		}
		if (controller.getFootPosition().y < this.#lowestY) {
			this.#reset();
		}
	}

	//==============================================================================
	// 따라가는 카메라. (벽에 가리면 벽 앞까지 다가온다)
	//==============================================================================
	#follow(amount) {
		const foot = this.#previousFoot.add(this.#controller.getFootPosition().subtract(this.#previousFoot).multiply(amount));
		const head = Vector3.create(foot.x, foot.y + this.#height * 0.9, foot.z);
		const horizontal = System.Math.cos(this.#elevation);
		const direction = Vector3.create(System.Math.sin(this.#azimuth) * horizontal, System.Math.sin(this.#elevation), System.Math.cos(this.#azimuth) * horizontal);
		let distance = this.#distance;
		if (distance > FIRST_PERSON_DISTANCE) {
			const hit = this.#world.castRayClosest(head, direction.multiply(distance + CAMERA_MARGIN), new QueryFilter3D());
			distance = hit !== null ? hit.fraction * (distance + CAMERA_MARGIN) - CAMERA_MARGIN : distance;
		}
		this.#isBodyShown = distance > FIRST_PERSON_DISTANCE;
		distance = this.#isBodyShown ? distance : EYE_DISTANCE;
		this.#viewport.getCamera().setFreeView({ ...this.#savedView, target: [head.x, head.y, head.z], distance: distance, azimuth: this.#azimuth, elevation: this.#elevation, isOrthographic: false, nearDistance: EYE_DISTANCE });
		const matrix = composeMatrix(foot, Quaternion.create(0, 0, 0, 1));
		this.#bodyItemList.forEach((item) => {
			item.matrix = matrix;
		});
	}

	//==============================================================================
	// 그릴 캐릭터. (viewportrenderer 의 drawShapes 에 준다)
	//==============================================================================
	readShapeItems() {
		return this.#world !== null && this.#isBodyShown ? this.#bodyItemList : [];
	}
}
