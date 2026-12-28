//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { TerrainData } from "../../src/graphics3d/terraindata.js";
import { ViewportTool } from "./gizmotools.js";
import { clampValue, subtractVector } from "./scenemath.js";
import { readLayerList } from "./terrainassets.js";
import { createScreenRay, projectPoint } from "./viewcamera.js";
import { readViewerText } from "./viewertext.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const TERRAIN_BRUSH_LIST = ["raise", "smooth", "level", "noise", "paint"]; // 붓의 갈래. (글 이름 "brush.이름", 아이콘 이름 "brushRaise" 꼴)
export const BRUSH_RADIUS_RANGE = [0.25, 500]; // 미터.
const STAMP_SPACING = 0.25; // 끄는 동안 찍는 간격. (반지름의 배수)
const MAXIMUM_STAMP_COUNT = 12; // 한 프레임에 찍는 수. (빠르게 끌면 간격을 벌린다)
const FIRST_SECONDS = 1 / 30; // 누르자마자 주는 몫.
const SECONDS_PER_RADIUS = 0.35; // 반지름만큼 끌면 이만큼 머문 것과 같이 친다. (느린 화면에서도 길이 이어지게)
const RAISE_RATE = 0.7; // 세기 1 이 초마다 올리는 높이. (반지름의 배수)
const NOISE_RATE = 0.5;
const SMOOTH_RATE = 14; // 세기 1 의 초마다의 다가가는 빠르기.
const LEVEL_RATE = 8;
const PAINT_RATE = 10;
const NOISE_SEED = 7;
const RING_POINT_COUNT = 72;


//==============================================================================
// 지형 붓. (고른 지형 하나를 깎고 칠한다, 유니티의 Terrain 도구)
// - 누르고 있는 동안 프레임마다 찍는다. 세기는 시간으로 셈해 화면이 느려도 깊이가 같고, 빠르게 끌어도 길이 끊기지 않게 사이를 채운다.
// - 닿은 자리는 포인터를 움직일 때만 다시 찾는다. 올리는 동안 땅이 솟아도 붓이 밀리지 않는다.
// - 되돌리기 한 칸은 누르고 뗀 붓질 하나다. (SceneDocument 의 beginTerrainStroke ~ endTerrainStroke)
//==============================================================================
export class TerrainTool extends ViewportTool {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #settings;
	/** @private @type { object | null } */ #hit; // 붓이 닿은 자리. ({ name, x, z } 월드)
	/** @private @type { object | null } */ #stroke; // { data, position, pointer, targetHeight, lastX, lastZ, isNew }.
	/** @private @type { boolean } */ #isShiftHeld;

	constructor(viewport) {
		super(viewport);
		this.#settings = { brush: "raise", radius: 8, strength: 0.5, falloff: 0.6, noiseSize: 8, levelHeight: null, layerIndex: 0 };
		this.#hit = null;
		this.#stroke = null;
		this.#isShiftHeld = false;
		// 포인터를 움직이지 않고 Shift 만 눌러도 자국이 바뀌게.
		for (const eventName of ["keydown", "keyup"]) {
			System.addEventListener(eventName, (keyboardEvent) => {
				this.#isShiftHeld = keyboardEvent.shiftKey === true;
			});
		}
	}

	getName() {
		return "terrain";
	}

	isImmediate() {
		return true;
	}

	getCursor() {
		return this.#hit !== null ? "crosshair" : "default";
	}

	//==============================================================================
	// 붓의 값. ({ brush, radius (미터), strength (0 ~ 1), falloff (0 ~ 1), noiseSize (미터), levelHeight (지형 좌표, null 이면 누른 자리의 높이), layerIndex })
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
	}

	//==============================================================================
	// 고치는 지형. (지형 하나만 골랐고 잠그지 않았을 때, 아니면 null)
	//==============================================================================
	getTerrainName() {
		const viewport = this.getViewport();
		const document = viewport.getDocument();
		const selection = document.getSelection();
		if (selection.length !== 1 || !selection[0].startsWith("object:")) {
			return null;
		}
		const name = selection[0].slice(7);
		const object = document.getLayout().findObject(name);
		return object !== null && object.terrain !== undefined && viewport.readMovableIdList().length > 0 && document.getLayout().isShown(name) && document.readTerrainData(name) !== null ? name : null;
	}

	#findHit(pointer) {
		const viewport = this.getViewport();
		const name = this.getTerrainName();
		const hit = name !== null ? viewport.getPicker().pickTerrain(name, createScreenRay(viewport.getFrame(), pointer.x, pointer.y)) : null;
		return hit !== null ? { name: name, x: hit.point[0], y: hit.point[1], z: hit.point[2] } : null;
	}

	#readPosition(name) {
		return this.getViewport().getDocument().getScene().findObject(name).getTerrain().getPosition();
	}

	hover(pointer) {
		this.#hit = pointer.isAlt ? null : this.#findHit(pointer);
	}

	leave() {
		this.#hit = null;
	}

	//==============================================================================
	// 붓질 시작. (지형 밖을 누르면 보통 고르기, Alt 는 돌아보기)
	//==============================================================================
	pointerDown(pointer) {
		const document = this.getViewport().getDocument();
		const hit = pointer.isAlt ? null : this.#findHit(pointer);
		this.#hit = hit;
		if (hit === null) {
			return false;
		}
		const position = this.#readPosition(hit.name);
		if (this.#settings.brush === "level" && pointer.isShift) {
			this.setSettings({ levelHeight: System.Math.round((hit.y - position.y) * 100) / 100 });
			this.getViewport().notifyStateChanged();
			return true;
		}
		const isPainting = this.#settings.brush === "paint";
		if (isPainting) {
			this.#prepareLayer(hit.name);
		}
		const data = document.beginTerrainStroke(hit.name, !isPainting, isPainting ? "terrainPaint" : "terrainSculpt");
		if (data === null) {
			return false;
		}
		this.#isShiftHeld = pointer.isShift;
		this.#stroke = { data: data, position: position, targetHeight: this.#settings.levelHeight !== null ? this.#settings.levelHeight : hit.y - position.y, lastX: hit.x, lastZ: hit.z };
		this.#stamp(FIRST_SECONDS);
		return true;
	}

	//==============================================================================
	// 칠할 레이어 맞추기. (다른 지형에서 고른 번호가 넘치면 마지막 레이어로, 씬 파일에만 적힌 레이어면 지형 파일에도 늘린다)
	//==============================================================================
	#prepareLayer(name) {
		const document = this.getViewport().getDocument();
		const data = document.readTerrainData(name);
		const layerCount = readLayerList(document.getLayout().findObject(name), data).length;
		if (this.#settings.layerIndex >= layerCount) {
			this.setSettings({ layerIndex: layerCount - 1 });
			this.getViewport().notifyStateChanged();
		}
		if (this.#settings.layerIndex >= data.getLayerCount()) {
			document.changeTerrainLayers("addLayer", name, (terrainData) => terrainData.setLayerCount(layerCount), document.getData());
		}
	}

	pointerMove(pointer) {
		this.#isShiftHeld = pointer.isShift;
		if (this.#stroke !== null) {
			const hit = this.#findHit(pointer);
			this.#hit = hit !== null ? hit : this.#hit;
		}
	}

	pointerUp() {
		this.#stroke = null;
		this.getViewport().getDocument().endTerrainStroke();
	}

	cancel() {
		this.#stroke = null;
		this.getViewport().getDocument().cancelTerrainStroke();
	}

	//==============================================================================
	// 한 프레임. (누르고 있는 동안)
	//==============================================================================
	update(deltaTime) {
		if (this.#stroke !== null && this.getViewport().getDocument().isTerrainStroking()) {
			this.#stamp(deltaTime);
		}
	}

	//==============================================================================
	// 지난 자리에서 지금 자리까지 찍기.
	//==============================================================================
	#stamp(seconds) {
		const stroke = this.#stroke;
		const { radius } = this.#settings;
		const [moveX, moveZ] = [this.#hit.x - stroke.lastX, this.#hit.z - stroke.lastZ];
		const distance = System.Math.hypot(moveX, moveZ);
		const count = clampValue(System.Math.ceil(distance / (radius * STAMP_SPACING)), 1, MAXIMUM_STAMP_COUNT);
		const amount = (seconds + distance / radius * SECONDS_PER_RADIUS) / count;
		let region = null;
		for (let index = 1; index <= count; ++index) {
			const x = stroke.lastX + moveX * index / count - stroke.position.x;
			const z = stroke.lastZ + moveZ * index / count - stroke.position.z;
			region = TerrainData.uniteRegions(region, this.#applyBrush(stroke, x, z, amount));
		}
		stroke.lastX = this.#hit.x;
		stroke.lastZ = this.#hit.z;
		this.getViewport().getDocument().updateTerrainStroke(region);
	}

	#applyBrush({ data, targetHeight }, x, z, seconds) {
		const { brush, radius, strength, falloff, noiseSize, layerIndex } = this.#settings;
		const create = (value) => ({ x: x, z: z, radius: radius, strength: value, falloff: falloff });
		const readShare = (rate) => 1 - System.Math.exp(-rate * strength * seconds);
		switch (brush) {
			case "raise": {
				return data.raiseHeights(create(strength * radius * RAISE_RATE * seconds * (this.#isShiftHeld ? -1 : 1)));
			}
			case "smooth": {
				return data.smoothHeights(create(readShare(SMOOTH_RATE)));
			}
			case "level": {
				return data.levelHeights(create(readShare(LEVEL_RATE)), targetHeight);
			}
			case "noise": {
				return data.addHeightNoise(create(strength * noiseSize * NOISE_RATE * seconds * (this.#isShiftHeld ? -1 : 1)), noiseSize, NOISE_SEED);
			}
			default: {
				return data.paintLayer(create(readShare(PAINT_RATE)), layerIndex);
			}
		}
	}

	//==============================================================================
	// 붓 자국. (땅을 따라가는 바깥 원과 온 힘이 닿는 안쪽 원, 언덕 뒤로 간 곳은 흐리게)
	//==============================================================================
	draw(context) {
		const hit = this.#hit;
		const viewport = this.getViewport();
		if (hit === null || this.getTerrainName() !== hit.name) {
			return;
		}
		const { brush, radius, strength, falloff } = this.#settings;
		const position = this.#readPosition(hit.name);
		const data = viewport.getDocument().readTerrainData(hit.name);
		const outerRing = this.#readRing(hit, radius, data, position, true);
		const innerRing = falloff > 0.02 && falloff < 0.98 ? this.#readRing(hit, radius * (1 - falloff), data, position, false) : null;
		context.save();
		context.lineCap = "round";
		context.lineJoin = "round";
		if (outerRing.every((point) => point !== null)) {
			context.beginPath();
			outerRing.forEach((point, index) => index === 0 ? context.moveTo(point.x, point.y) : context.lineTo(point.x, point.y));
			context.closePath();
			context.fillStyle = `rgba(255,255,255,${(0.05 + 0.1 * strength).toFixed(3)})`;
			context.fill();
		}
		drawRing(context, outerRing, "rgba(0,0,0,0.45)", 4, 1);
		drawRing(context, outerRing, "#ffffff", 1.8, 1);
		if (innerRing !== null) {
			drawRing(context, innerRing, "rgba(255,255,255,0.75)", 1, 1);
		}
		const height = data.readHeight(hit.x - position.x, hit.z - position.z) + position.y;
		const center = projectPoint(viewport.getFrame(), [hit.x, height, hit.z]);
		if (center !== null) {
			this.#drawCenter(context, center, [hit.x, height, hit.z], brush, radius, position);
		}
		context.restore();
	}

	//==============================================================================
	// 붓 가운데의 표시. (올리기와 내리기는 화살표, 평평하게는 맞출 높이)
	//==============================================================================
	#drawCenter(context, center, point, brush, radius, position) {
		const frame = this.getViewport().getFrame();
		const drawLine = (from, to) => {
			for (const [color, width] of [["rgba(0,0,0,0.45)", 4], ["#ffffff", 1.8]]) {
				context.beginPath();
				context.moveTo(from.x, from.y);
				context.lineTo(to.x, to.y);
				context.strokeStyle = color;
				context.lineWidth = width;
				context.stroke();
			}
		};
		if (brush === "raise") {
			const projected = projectPoint(frame, [point[0], point[1] + radius * 0.45 * (this.#isShiftHeld ? -1 : 1), point[2]]);
			const length = projected !== null ? clampValue(System.Math.hypot(projected.x - center.x, projected.y - center.y), 12, 46) : 24;
			const tip = { x: center.x, y: center.y + (this.#isShiftHeld ? length : -length) };
			const back = this.#isShiftHeld ? -6 : 6;
			drawLine(center, tip);
			drawLine(tip, { x: tip.x - 5, y: tip.y + back });
			drawLine(tip, { x: tip.x + 5, y: tip.y + back });
		}
		context.beginPath();
		context.arc(center.x, center.y, 2.6, 0, System.Math.PI * 2);
		context.fillStyle = "#ffffff";
		context.strokeStyle = "rgba(0,0,0,0.5)";
		context.lineWidth = 1;
		context.fill();
		context.stroke();
		if (brush === "level") {
			const target = this.#stroke !== null ? this.#stroke.targetHeight : (this.#settings.levelHeight !== null && !this.#isShiftHeld ? this.#settings.levelHeight : point[1] - position.y);
			const text = readViewerText(this.#isShiftHeld && this.#stroke === null ? "brushPickHeight" : "brushLevelTo", [target.toFixed(2)]);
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
	// 땅을 따라가는 원의 화면 점들. (지형 밖이거나 카메라 뒤면 null, isHidden 은 언덕에 가린 점)
	//==============================================================================
	#readRing(hit, radius, data, position, isOcclusionRead) {
		const viewport = this.getViewport();
		const frame = viewport.getFrame();
		return System.Array.from({ length: RING_POINT_COUNT }, (item, index) => {
			const angle = index / RING_POINT_COUNT * System.Math.PI * 2;
			const [x, z] = [hit.x + System.Math.cos(angle) * radius, hit.z + System.Math.sin(angle) * radius];
			if (!data.contains(x - position.x, z - position.z)) {
				return null;
			}
			const point = [x, data.readHeight(x - position.x, z - position.z) + position.y, z];
			const projected = projectPoint(frame, point);
			if (projected === null) {
				return null;
			}
			let isHidden = false;
			if (isOcclusionRead) {
				const ray = createScreenRay(frame, projected.x, projected.y);
				const nearHit = viewport.getPicker().pickTerrain(hit.name, ray);
				const distance = System.Math.hypot(...subtractVector(point, ray.origin));
				isHidden = nearHit !== null && nearHit.distance < distance - System.Math.max(0.05, distance * 0.01);
			}
			return { x: projected.x, y: projected.y, isHidden: isHidden };
		});
	}
}


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 원 그리기. (가린 곳은 흐리게)
//==============================================================================
function drawRing(context, pointList, color, width, alpha) {
	context.strokeStyle = color;
	context.lineWidth = width;
	for (const isHidden of [false, true]) {
		context.globalAlpha = isHidden ? alpha * 0.28 : alpha;
		context.beginPath();
		pointList.forEach((point, index) => {
			const next = pointList[(index + 1) % pointList.length];
			if (point !== null && next !== null && (point.isHidden || next.isHidden) === isHidden) {
				context.moveTo(point.x, point.y);
				context.lineTo(next.x, next.y);
			}
		});
		context.stroke();
	}
	context.globalAlpha = 1;
}
