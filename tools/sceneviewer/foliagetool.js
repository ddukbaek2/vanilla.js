//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../../src/base/vector3.js";
import { drawBrushRings, drawRing, readBrushRing } from "./brushring.js";
import { ViewportTool } from "./gizmotools.js";
import { clampValue, multiplyQuaternion } from "./scenemath.js";
import { BRUSH_RADIUS_RANGE } from "./terraintool.js";
import { createScreenRay, projectPoint } from "./viewcamera.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const FOLIAGE_BRUSH_LIST = ["plant", "erase", "single", "select"]; // 붓의 갈래. (글 이름 "foliageBrush.이름", 아이콘 이름 "foliagePlant" 꼴)
const STAMP_SPACING = 0.4; // 끄는 동안 찍는 간격. (반지름의 배수)
const MAXIMUM_STAMP_COUNT = 6; // 한 프레임에 찍는 수. (빠르게 끌면 간격을 벌린다)
const SEED_LIMIT = 1000000;
const MARK_LIMIT = 200; // 고른 것이 많으면 이만큼만 두른다.
const PLANT_COLOR = "#ffffff";
const ERASE_COLOR = "#ff9a86";
const SELECT_COLOR = "#ffc247";


//==============================================================================
// 폴리지 붓. (고른 뿌리기 하나에 심고 지운다, 유니티의 나무와 디테일 칠하기, 언리얼의 폴리지 모드)
// - 심기는 종류의 빽빽함에 이를 때까지만 심어, 같은 자리를 거듭 칠해도 그보다 빽빽해지지 않는다.
// - 하나씩은 누른 자리에 놓고 떼기 전까지 옮긴다. 고르기는 심은 것을 집어 옮기고 지운다.
// - 되돌리기 한 칸은 누르고 뗀 붓질 하나다. (SceneDocument 의 beginFoliageStroke ~ endFoliageStroke)
//==============================================================================
export class FoliageTool extends ViewportTool {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #settings;
	/** @private @type { object | null } */ #hit; // 붓이 닿은 자리. ({ name, x, y, z } 월드)
	/** @private @type { number | null } */ #hoverId; // 가리킨 심은 것. (하나씩과 고르기)
	/** @private @type { object | null } */ #stroke; // { kind ("brush", "place", "drag", "idle"), name, data, surface, origin, lastX, lastZ, ... }.
	/** @private @type { boolean } */ #isShiftHeld;
	/** @private @type { number } */ #seed; // 찍을 때마다 다른 자리에 심는다.
	/** @private @type { { data: FoliageData | null, idSet: Set<number> } } */ #picked; // 고르기로 고른 심은 것.
	/** @private @type { { key: Array<any>, surface: Function | null } } */ #surfaceCache;

	constructor(viewport) {
		super(viewport);
		this.#settings = { brush: "plant", radius: 6, strength: 1, falloff: 0.4, typeIndexList: [0], isEveryTypeErased: true };
		this.#hit = null;
		this.#hoverId = null;
		this.#stroke = null;
		this.#isShiftHeld = false;
		this.#seed = System.Math.floor(System.Math.random() * SEED_LIMIT);
		this.#picked = { data: null, idSet: new System.Set() };
		this.#surfaceCache = { key: [], surface: null };
		// 포인터를 움직이지 않고 Shift 만 눌러도 자국이 바뀌게.
		for (const eventName of ["keydown", "keyup"]) {
			System.addEventListener(eventName, (keyboardEvent) => {
				this.#isShiftHeld = keyboardEvent.shiftKey === true;
			});
		}
	}

	getName() {
		return "foliage";
	}

	isImmediate() {
		return true;
	}

	isBrush() {
		return true;
	}

	getCursor() {
		if (this.#settings.brush === "select") {
			return this.#hoverId !== null ? (this.#picked.idSet.has(this.#hoverId) ? "move" : "pointer") : "default";
		}
		return this.#hit !== null ? "crosshair" : "default";
	}

	//==============================================================================
	// 붓의 값. ({ brush, radius (미터), strength (빽빽함에 곱하는 0 ~ 1), falloff (0 ~ 1), typeIndexList (고른 종류들), isEveryTypeErased (지우기가 모든 종류를 지우는지) })
	//==============================================================================
	getSettings() {
		return this.#settings;
	}

	setSettings(values) {
		const settings = { ...this.#settings, ...values };
		settings.radius = clampValue(settings.radius, ...BRUSH_RADIUS_RANGE);
		settings.strength = clampValue(settings.strength, 0.01, 1);
		settings.falloff = clampValue(settings.falloff, 0, 1);
		this.#settings = settings;
		if (settings.brush !== "select") {
			this.clearPicked();
		}
	}

	//==============================================================================
	// 고치는 뿌리기. (뿌리기 하나만 골랐고 잠그지 않았을 때, 아니면 null)
	//==============================================================================
	getFoliageName() {
		const viewport = this.getViewport();
		const document = viewport.getDocument();
		const selection = document.getSelection();
		if (selection.length !== 1 || !selection[0].startsWith("object:")) {
			return null;
		}
		const name = selection[0].slice(7);
		const object = document.getLayout().findObject(name);
		return object !== null && object.foliage !== undefined && viewport.readMovableIdList().length > 0 && document.getLayout().isShown(name) ? name : null;
	}

	//==============================================================================
	// 심을 종류들. (뿌리기를 바꾸거나 종류를 빼 번호가 넘치면 있는 것만, 하나도 없으면 첫 종류)
	//==============================================================================
	readTypeIndexList(data) {
		const usedList = this.#settings.typeIndexList.filter((typeIndex) => typeIndex < data.getTypeCount());
		return usedList.length > 0 || data.getTypeCount() === 0 ? usedList : [0];
	}

	//==============================================================================
	// 심을 면. (월드가 아니라 뿌리기의 좌표로 읽는다, 땅이 아직 없으면 null)
	//==============================================================================
	#readSurface(name) {
		const document = this.getViewport().getDocument();
		const sceneObject = document.getScene().findObject(name);
		const surfaceName = document.getLayout().findObject(name).foliage.surface;
		if (surfaceName === undefined || document.getLayout().findObject(surfaceName) === null) {
			return null;
		}
		const key = [document.getData(), sceneObject, document.readTerrainData(surfaceName)];
		if (this.#surfaceCache.surface === null || key.some((value, index) => value !== this.#surfaceCache.key[index])) {
			this.#surfaceCache = { key: key, surface: sceneObject.createFoliageSurface() };
		}
		return this.#surfaceCache.surface;
	}

	#readOrigin(name) {
		const elements = this.getViewport().getDocument().getScene().findObject(name).getWorldMatrix().getElements();
		return { x: elements[12], y: elements[13], z: elements[14] };
	}

	#findHit(pointer) {
		const viewport = this.getViewport();
		const name = this.getFoliageName();
		const data = name !== null ? viewport.getDocument().readFoliageData(name) : null;
		const surfaceName = data !== null ? viewport.getDocument().getLayout().findObject(name).foliage.surface : undefined;
		const hit = surfaceName !== undefined ? viewport.getPicker().pickGround(surfaceName, createScreenRay(viewport.getFrame(), pointer.x, pointer.y)) : null;
		return hit !== null ? { name: name, x: hit.point[0], y: hit.point[1], z: hit.point[2], distance: hit.distance } : null;
	}

	//==============================================================================
	// 가리킨 심은 것의 번호. (땅에 가리면 고르지 않는다, 없으면 null)
	//==============================================================================
	#findInstance(pointer, hit) {
		const viewport = this.getViewport();
		const name = this.getFoliageName();
		const data = name !== null ? viewport.getDocument().readFoliageData(name) : null;
		const scene = viewport.getDocument().getScene();
		const foliage = data !== null ? scene.findObject(name).getFoliage() : null;
		if (foliage === null) {
			return null;
		}
		const ray = createScreenRay(viewport.getFrame(), pointer.x, pointer.y);
		const [origin, direction, maximumDistance] = [Vector3.create(...ray.origin), Vector3.create(...ray.direction), hit !== null ? hit.distance : System.Infinity];
		const drawn = scene.raycast(origin, direction, maximumDistance, { filter: (object) => object.getName() === name });
		if (drawn !== null) {
			return drawn.foliageInstanceId;
		}
		// 잎 사이를 가리켰으면 두르는 구로. (가는 풀도 고르기 쉽게)
		const found = foliage.raycast(data, origin, direction, maximumDistance);
		return found !== null ? found.id : null;
	}

	hover(pointer) {
		this.#hit = pointer.isAlt ? null : this.#findHit(pointer);
		const isPicking = this.#settings.brush === "select" || (this.#settings.brush === "single" && pointer.isShift);
		this.#hoverId = isPicking && !pointer.isAlt ? this.#findInstance(pointer, this.#hit) : null;
	}

	leave() {
		this.#hit = null;
		this.#hoverId = null;
	}

	//==============================================================================
	// 고른 심은 것. (지우거나 되돌려 없어진 것은 뺀다)
	//==============================================================================
	readPickedIdList() {
		const name = this.getFoliageName();
		const data = name !== null ? this.getViewport().getDocument().readFoliageData(name) : null;
		if (data === null || data !== this.#picked.data) {
			return [];
		}
		return System.Array.from(this.#picked.idSet).filter((id) => data.getInstance(id) !== null);
	}

	setPicked(data, idList) {
		this.#picked = { data: data, idSet: new System.Set(idList) };
		this.getViewport().notifyStateChanged();
	}

	clearPicked() {
		if (this.#picked.idSet.size > 0) {
			this.setPicked(null, []);
		}
	}

	//==============================================================================
	// 붓질 시작. (땅 밖을 누르면 보통 고르기, Alt 는 돌아보기)
	//==============================================================================
	pointerDown(pointer) {
		const document = this.getViewport().getDocument();
		if (pointer.isAlt) {
			this.leave();
			return false;
		}
		this.#isShiftHeld = pointer.isShift;
		this.hover(pointer);
		const hit = this.#hit;
		const { brush } = this.#settings;
		const name = this.getFoliageName();
		const data = name !== null ? document.readFoliageData(name) : null;
		if (data === null || (hit === null && this.#hoverId === null)) {
			return false;
		}
		if (brush === "select") {
			this.#pressSelect(pointer, name, data);
			return true;
		}
		const surface = this.#readSurface(name);
		if (surface === null || data.getTypeCount() === 0) {
			this.#stroke = { kind: "idle" };
			return true;
		}
		const isErasing = brush === "erase" || pointer.isShift;
		document.beginFoliageStroke(name, isErasing ? "foliageErase" : "foliagePlant");
		if (brush === "single") {
			this.#pressSingle(pointer, name, data, surface);
			return true;
		}
		this.#stroke = { kind: "brush", name: name, data: data, surface: surface, origin: this.#readOrigin(name), isErasing: isErasing, lastX: hit.x, lastZ: hit.z };
		this.#stamp(hit.x, hit.z);
		return true;
	}

	//==============================================================================
	// 하나씩. (누른 자리에 놓고 떼기 전까지 옮긴다, Shift 는 가리킨 것 지우기)
	//==============================================================================
	#pressSingle(pointer, name, data, surface) {
		const document = this.getViewport().getDocument();
		this.#stroke = { kind: "idle" };
		if (pointer.isShift) {
			document.updateFoliageStroke(this.#hoverId !== null ? data.removeInstances([this.#hoverId]) : null);
			return;
		}
		if (this.#hit === null) {
			return;
		}
		const typeIndexList = this.readTypeIndexList(data);
		const origin = this.#readOrigin(name);
		this.#seed += 1;
		const change = data.placeInstance(typeIndexList[this.#seed % typeIndexList.length], this.#hit.x - origin.x, this.#hit.z - origin.z, surface, { seed: this.#seed });
		if (change !== null) {
			document.updateFoliageStroke(change);
			this.#stroke = { kind: "drag", name: name, data: data, surface: surface, origin: origin, idList: [change.added.ids[0]], lastX: this.#hit.x, lastZ: this.#hit.z };
		}
	}

	//==============================================================================
	// 고르기. (Shift 로 더하고 빼고, 고른 것을 끌면 땅을 따라 옮긴다)
	//==============================================================================
	#pressSelect(pointer, name, data) {
		const id = this.#hoverId;
		const pickedIdList = this.readPickedIdList();
		this.#stroke = { kind: "idle" };
		if (id === null) {
			if (!pointer.isShift) {
				this.clearPicked();
			}
			return;
		}
		if (pointer.isShift) {
			this.setPicked(data, pickedIdList.includes(id) ? pickedIdList.filter((pickedId) => pickedId !== id) : [...pickedIdList, id]);
			return;
		}
		if (!pickedIdList.includes(id)) {
			this.setPicked(data, [id]);
		}
		const surface = this.#readSurface(name);
		if (surface !== null && this.#hit !== null) {
			this.#stroke = { kind: "drag", name: name, data: data, surface: surface, origin: this.#readOrigin(name), idList: this.readPickedIdList(), lastX: this.#hit.x, lastZ: this.#hit.z };
		}
	}

	pointerMove(pointer) {
		this.#isShiftHeld = pointer.isShift;
		if (this.#stroke !== null && this.#stroke.kind !== "idle") {
			const hit = this.#findHit(pointer);
			this.#hit = hit !== null ? hit : this.#hit;
		}
	}

	pointerUp() {
		this.update(0);
		this.#stroke = null;
		this.getViewport().getDocument().endFoliageStroke();
	}

	cancel() {
		this.#stroke = null;
		this.getViewport().getDocument().cancelFoliageStroke();
	}

	//==============================================================================
	// 한 프레임. (지난 자리에서 지금 자리까지 찍거나, 집은 것을 옮긴다)
	//==============================================================================
	update(deltaTime) {
		const stroke = this.#stroke;
		if (stroke === null || stroke.kind === "idle") {
			return;
		}
		const document = this.getViewport().getDocument();
		if (document.readFoliageData(stroke.name) !== stroke.data || (stroke.kind === "brush" && !document.isFoliageStroking())) {
			return; // 붓질이 이미 끝났다. 자료만 고치면 문서에 남지 않는다.
		}
		const [moveX, moveZ] = [this.#hit.x - stroke.lastX, this.#hit.z - stroke.lastZ];
		const distance = System.Math.hypot(moveX, moveZ);
		if (stroke.kind === "drag") {
			if (distance > 0) {
				this.#moveInstances(stroke, moveX, moveZ);
			}
			return;
		}
		const spacing = this.#settings.radius * STAMP_SPACING;
		if (distance < spacing) {
			return;
		}
		const count = System.Math.min(System.Math.floor(distance / spacing), MAXIMUM_STAMP_COUNT);
		const step = System.Math.max(spacing, distance / (count + 1));
		for (let index = 1; index <= count; ++index) {
			this.#stamp(stroke.lastX + moveX / distance * step * index, stroke.lastZ + moveZ / distance * step * index);
		}
		stroke.lastX += moveX / distance * step * count;
		stroke.lastZ += moveZ / distance * step * count;
	}

	#stamp(x, z) {
		const { data, surface, origin, isErasing } = this.#stroke;
		const { brush, radius, strength, falloff, isEveryTypeErased } = this.#settings;
		const document = this.getViewport().getDocument();
		const typeIndexList = this.readTypeIndexList(data);
		this.#seed += 1;
		const values = { x: x - origin.x, z: z - origin.z, radius: radius, strength: strength, falloff: falloff, seed: this.#seed };
		if (isErasing) {
			document.updateFoliageStroke(data.erase(values, brush === "erase" && isEveryTypeErased ? null : typeIndexList));
			return;
		}
		for (const typeIndex of typeIndexList) {
			document.updateFoliageStroke(data.scatter(typeIndex, values, surface));
		}
	}

	//==============================================================================
	// 심은 것 옮기기. (땅에서 뜬 만큼은 그대로, 땅 밖으로는 나가지 않는다)
	//==============================================================================
	#moveInstances(stroke, moveX, moveZ) {
		const { data, surface } = stroke;
		const document = this.getViewport().getDocument();
		if (stroke.idList.some((id) => data.getInstance(id) === null)) {
			return; // 끄는 사이 지우거나 되돌린 것.
		}
		if (!document.isFoliageStroking()) {
			document.beginFoliageStroke(stroke.name, "foliageMove");
		}
		const movedList = [];
		for (const id of stroke.idList) {
			const { position } = data.getInstance(id);
			const [from, to] = [surface(position.x, position.z, -1), surface(position.x + moveX, position.z + moveZ, -1)];
			if (to === null) {
				return;
			}
			movedList.push({ id: id, position: [position.x + moveX, position.y + to.height - (from !== null ? from.height : to.height), position.z + moveZ] });
		}
		movedList.forEach(({ id, position }) => document.updateFoliageStroke(data.updateInstance(id, { position: position })));
		stroke.lastX += moveX;
		stroke.lastZ += moveZ;
	}

	//==============================================================================
	// 고른 심은 것의 값. (첫 것의 크기와 돌림, 고른 것이 없으면 null)
	//==============================================================================
	readPickedValues() {
		const idList = this.readPickedIdList();
		if (idList.length === 0) {
			return null;
		}
		const instance = this.#picked.data.getInstance(idList[0]);
		return { count: idList.length, scale: instance.widthScale, yaw: readYaw(instance.rotation) };
	}

	//==============================================================================
	// 고른 심은 것의 크기나 돌림 바꾸기. (첫 것이 그 값이 되게 모두 같은 만큼, 놓을 때 SceneDocument.endFoliageStroke)
	//==============================================================================
	changePicked({ scale, yaw }) {
		const idList = this.readPickedIdList();
		const document = this.getViewport().getDocument();
		if (idList.length === 0) {
			return;
		}
		const data = this.#picked.data;
		if (!document.isFoliageStroking()) {
			document.beginFoliageStroke(this.getFoliageName(), scale !== undefined ? "pickedScale" : "pickedYaw");
		}
		const current = this.readPickedValues();
		const ratio = scale !== undefined ? System.Math.max(scale, 0.01) / current.scale : 1;
		const halfTurn = yaw !== undefined ? (yaw - current.yaw) / 2 : 0;
		for (const id of idList) {
			const instance = data.getInstance(id);
			document.updateFoliageStroke(data.updateInstance(id, { widthScale: instance.widthScale * ratio, heightScale: instance.heightScale * ratio, rotation: multiplyQuaternion([instance.rotation.x, instance.rotation.y, instance.rotation.z, instance.rotation.w], [0, System.Math.sin(halfTurn), 0, System.Math.cos(halfTurn)]) }));
		}
	}

	//==============================================================================
	// 고른 심은 것 지우기.
	//==============================================================================
	/**
	 * @returns { boolean } 지웠는지.
	 */
	removePicked() {
		const idList = this.readPickedIdList();
		if (idList.length === 0) {
			return false;
		}
		const document = this.getViewport().getDocument();
		const data = document.beginFoliageStroke(this.getFoliageName(), "foliageErase");
		document.updateFoliageStroke(data.removeInstances(idList));
		document.endFoliageStroke();
		this.clearPicked();
		return true;
	}

	//==============================================================================
	// 붓 자국. (심기와 지우기는 땅을 따라가는 원, 하나씩과 고르기는 심은 것을 두르는 원)
	//==============================================================================
	draw(context) {
		const viewport = this.getViewport();
		const name = this.getFoliageName();
		const data = name !== null ? viewport.getDocument().readFoliageData(name) : null;
		const surface = data !== null ? this.#readSurface(name) : null;
		if (surface === null) {
			return;
		}
		const origin = this.#readOrigin(name);
		const readHeight = (x, z) => {
			const point = surface(x - origin.x, z - origin.z, -1);
			return point !== null ? point.height + origin.y : null;
		};
		context.save();
		context.lineCap = "round";
		context.lineJoin = "round";
		const { brush, radius, strength, falloff } = this.#settings;
		for (const id of this.readPickedIdList().slice(0, MARK_LIMIT)) {
			this.#drawInstanceMark(context, data, id, origin, readHeight, SELECT_COLOR, 2.4);
		}
		if (this.#hoverId !== null && !this.#picked.idSet.has(this.#hoverId) && data.getInstance(this.#hoverId) !== null) {
			this.#drawInstanceMark(context, data, this.#hoverId, origin, readHeight, brush === "single" ? ERASE_COLOR : PLANT_COLOR, 1.8);
		}
		const hit = this.#hit;
		if (hit !== null && hit.name === name && brush !== "select") {
			const surfaceName = viewport.getDocument().getLayout().findObject(name).foliage.surface;
			const isErasing = brush === "erase" || (this.#stroke !== null && this.#stroke.kind === "brush" ? this.#stroke.isErasing : this.#isShiftHeld);
			const color = isErasing ? ERASE_COLOR : PLANT_COLOR;
			if (brush !== "single") {
				const outerRing = readBrushRing(viewport.getFrame(), hit, radius, readHeight, (ray) => viewport.getPicker().pickGround(surfaceName, ray));
				const innerRing = falloff > 0.02 && falloff < 0.98 ? readBrushRing(viewport.getFrame(), hit, radius * (1 - falloff), readHeight, null) : null;
				drawBrushRings(context, outerRing, innerRing, strength, color);
			}
			this.#drawCenter(context, hit, data, color, isErasing);
		}
		context.restore();
	}

	#drawInstanceMark(context, data, id, origin, readHeight, color, width) {
		const { typeIndex, position, widthScale } = data.getInstance(id);
		const settings = data.getType(typeIndex);
		const center = { x: position.x + origin.x, z: position.z + origin.z };
		const ring = readBrushRing(this.getViewport().getFrame(), center, System.Math.max(settings.minimumSpacing * 0.42, 0.35) * widthScale, (x, z) => {
			const height = readHeight(x, z);
			return height !== null ? height : position.y + origin.y;
		}, null);
		drawRing(context, ring, "rgba(0,0,0,0.5)", width + 2.2, 1);
		drawRing(context, ring, color, width, 1);
	}

	//==============================================================================
	// 붓 가운데의 표시. (점과 심을 종류의 이름)
	//==============================================================================
	#drawCenter(context, hit, data, color, isErasing) {
		const center = projectPoint(this.getViewport().getFrame(), [hit.x, hit.y, hit.z]);
		if (center === null) {
			return;
		}
		context.beginPath();
		context.arc(center.x, center.y, this.#settings.brush === "single" ? 4 : 2.6, 0, System.Math.PI * 2);
		context.fillStyle = color;
		context.strokeStyle = "rgba(0,0,0,0.5)";
		context.lineWidth = 1;
		context.fill();
		context.stroke();
		if (this.#stroke !== null) {
			return;
		}
		const typeIndexList = this.readTypeIndexList(data);
		const isEvery = this.#settings.brush === "erase" && this.#settings.isEveryTypeErased;
		const names = isEvery ? readViewerText("foliageEveryType") : typeIndexList.slice(0, 2).map((typeIndex) => readTypeTitle(data.getType(typeIndex), typeIndex)).join(", ") + (typeIndexList.length > 2 ? ` +${typeIndexList.length - 2}` : "");
		if (names === "") {
			return;
		}
		// 심어도 이 거리에서는 그리지 않는 종류뿐이면 알린다. (심었는데 안 보이면 붓이 고장 난 것 같다)
		const reach = System.Math.max(...typeIndexList.map((typeIndex) => data.getType(typeIndex).levels).map((levels) => levels[levels.length - 1].endDistance));
		const distance = System.Math.hypot(...[hit.x, hit.y, hit.z].map((value, axis) => value - this.getViewport().getFrame().eye[axis]));
		const text = isErasing ? readViewerText("foliageErasing", [names]) : (distance > reach ? readViewerText("foliageTooFar", [names, System.Math.round(reach)]) : names);
		context.font = "600 12px -apple-system, \"Segoe UI\", sans-serif";
		context.textAlign = "left";
		context.textBaseline = "middle";
		const width = context.measureText(text).width;
		context.fillStyle = "rgba(20,20,22,0.78)";
		context.beginPath();
		context.roundRect(center.x + 12, center.y - 24, width + 14, 21, 5);
		context.fill();
		context.fillStyle = "#ffffff";
		context.fillText(text, center.x + 19, center.y - 13);
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 선 축으로 돈 각. (누운 기울기는 빼고)
//==============================================================================
function readYaw(rotation) {
	return 2 * System.Math.atan2(rotation.y, rotation.w);
}

//==============================================================================
// 종류의 보일 이름.
//==============================================================================
export function readTypeTitle(settings, typeIndex) {
	if (settings === null || settings.name === undefined || settings.name === "") {
		return readViewerText("foliageUnnamed", [typeIndex + 1]);
	}
	return settings.name;
}
