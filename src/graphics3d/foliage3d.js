//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { FOLIAGE_VALUE_COUNT, readDensityThreshold } from "./foliagedata.js";
import { InstanceLayout3D, extractFrustumPlanes } from "./renderer3d.js";
import { encodeVertexColors } from "./skinnedmodelmesh.js";
import { MeshBuilder } from "./toon/meshbuilder.js";
import { ToonBufferUsage } from "./toon/toonmaterial.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 인스턴스 하나의 어트리뷰트. (FoliageData 의 심은 것 하나의 값 그대로라 칸째 베껴 올린다)
const FOLIAGE_ATTRIBUTES = [{ name: "instancePlacement", size: 4 }, { name: "instanceTurn", size: 4 }, { name: "instanceTint", size: 4 }];
// 유니폼 값의 수. (바람이 없으면 앞의 둘만, vec4 단위)
const PLAIN_VECTOR_COUNT = 2;
const WIND_VECTOR_COUNT = 4;
// 버퍼의 가장 작은 인스턴스 수와 늘릴 때의 여유.
const MINIMUM_CAPACITY = 64;
const CAPACITY_MARGIN = 1.25;
// 점광을 고를 칸 하나의 수 개수. (구의 가운데 셋, 반지름, 인스턴스 수, ToonRenderer 의 applyCellPointLights 가 읽는다)
const POINT_LIGHT_CELL_VALUE_COUNT = 5;
// 그림자를 고르는 눈 자리를 끊는 칸. (그림자 거리의 이만큼마다, 카메라가 조금 움직일 때 구운 그림자를 다시 굽지 않게)
const SHADOW_EYE_STEP_COUNT = 64;
// 바람의 세 물결의 빠르기. (돌풍, 좌우 흔들림, 잔떨림 둘, 초마다 라디안)
const WIND_RATES = [1, 1.7, 2.3, 4.1];
const TWO_PI = System.Math.PI * 2;

//==============================================================================
// 심은 것 하나의 모형 행렬을 짓는 정점 조각. (insertInstanceMatrix 머리말의 꼴)
// - instanceValues: [0] 눈의 자리와 거리 배율, [1] (시작 거리, 시작 폭, 끝 거리, 끝 폭), [2] (바람의 방향 x, z, 세기, 1 / 메시 높이), [3] 물결 넷의 위상.
// - 교차 페이드: 끝 폭 안에서는 1 에서 0 으로 사라지고(instanceFade 양수), 시작 폭 안에서는 앞 단계와 엇갈린 화소로 나타난다. (음수, LodGroup 의 lodFade 와 같은 디더)
//   다 사라진 것은 화면 밖 아주 아래로 옮긴다. (화소를 그리지 않는다)
// - 바람: 뿌리(메시의 y 0)는 그대로 두고 높이의 제곱에 비례해 눕힌다. 누운 만큼 아래로 내려 길이가 늘지 않는다. 위상은 심은 자리로 어긋나 물결이 들판을 지난다.
//==============================================================================
/**
 * @param { boolean } isWindy - 바람을 넣을지. (아니면 셈이 셰이더에 없다)
 * @returns { string } GLSL.
 */
function composeMatrixChunk(isWindy) {
	const windText = `	float windHeight = max(localPosition.y, 0.0) * instanceTurn.w;
	float windRatio = clamp(localPosition.y * instanceValues[2].w, 0.0, 1.0);
	float windPhase = dot(placement.xz, instanceValues[2].xy) * 0.25;
	float windOffset = dot(placement.xz, vec2(1.7, 2.3));
	float windAlong = 0.35 + 0.45 * (0.5 + 0.5 * sin(instanceValues[3].x - windPhase)) + 0.14 * sin(instanceValues[3].z + windOffset) + 0.06 * sin(instanceValues[3].w + windOffset * 1.3 + localPosition.x * 2.0);
	float windAcross = 0.18 * sin(instanceValues[3].y + windOffset * 0.7);
	float windReach = min(windHeight * windRatio * instanceValues[2].z, windHeight * 0.9);
	vec2 windShift = (instanceValues[2].xy * windAlong + vec2(-instanceValues[2].y, instanceValues[2].x) * windAcross) * windReach;
	placement += vec3(windShift.x, sqrt(max(windHeight * windHeight - dot(windShift, windShift), 0.0)) - windHeight, windShift.y);
`;
	return `uniform highp vec4 instanceValues[${isWindy ? WIND_VECTOR_COUNT : PLAIN_VECTOR_COUNT}];
mat4 readInstanceMatrix(mat4 objectMatrix, vec3 localPosition) {
	vec3 placement = instancePlacement.xyz;
	float eyeDistance = distance(placement, instanceValues[0].xyz) * instanceValues[0].w;
	vec4 fadeRange = instanceValues[1];
	float outgoing = clamp((fadeRange.z - eyeDistance) / max(fadeRange.w, 0.0001), 0.0, 1.0);
	float incoming = fadeRange.x > 0.0 ? clamp((fadeRange.x - eyeDistance) / max(fadeRange.y, 0.0001), 0.0, 1.0) : 0.0;
	instanceFade = incoming > 0.0 ? -incoming : outgoing;
${isWindy ? windText : ""}	if (outgoing <= 0.0 || incoming >= 1.0) {
		placement.y -= 1000000.0;
	}
	vec3 turn = instanceTurn.xyz;
	float turnW = sqrt(max(1.0 - dot(turn, turn), 0.0));
	vec3 doubled = turn * 2.0;
	vec3 squared = turn * doubled;
	float xy = turn.x * doubled.y;
	float xz = turn.x * doubled.z;
	float yz = turn.y * doubled.z;
	vec3 turnedW = turnW * doubled;
	float widthScale = instancePlacement.w;
	return mat4(
		vec4(vec3(1.0 - squared.y - squared.z, xy + turnedW.z, xz - turnedW.y) * widthScale, 0.0),
		vec4(vec3(xy - turnedW.z, 1.0 - squared.x - squared.z, yz + turnedW.x) * instanceTurn.w, 0.0),
		vec4(vec3(xz + turnedW.y, yz - turnedW.x, 1.0 - squared.x - squared.y) * widthScale, 0.0),
		vec4(objectMatrix[3].xyz + placement, 1.0)
	);
}
`;
}

// 인스턴스 꼴 둘. (바람 없음, 있음, 처음 쓸 때 짓고 모든 Foliage3D 가 같이 써서 프로그램을 나눠 쓴다)
const FOLIAGE_LAYOUTS = [null, null];

//==============================================================================
// 인스턴스 꼴 반환.
//==============================================================================
/**
 * @param { boolean } isWindy - 바람을 넣은 꼴인지.
 * @returns { InstanceLayout3D } 인스턴스 꼴.
 */
function readFoliageLayout(isWindy) {
	const index = isWindy ? 1 : 0;
	if (FOLIAGE_LAYOUTS[index] === null) {
		FOLIAGE_LAYOUTS[index] = new InstanceLayout3D(FOLIAGE_ATTRIBUTES, composeMatrixChunk(isWindy));
	}
	return FOLIAGE_LAYOUTS[index];
}

//==============================================================================
// 칸의 상자를 넓힌 것이 절두체에 닿는지. (면마다 가장 안쪽 모서리)
//==============================================================================
/**
 * @param { Array<Array<number>> } planes - 면 여섯의 [a, b, c, d].
 * @param { object } cell - 칸. ({ minimum, maximum })
 * @param { number } margin - 넓힐 길이.
 * @returns { boolean } 닿으면 true.
 */
function isCellInFrustum(planes, cell, margin) {
	for (const plane of planes) {
		let distance = plane[3];
		for (let axis = 0; axis < 3; ++axis) {
			distance += plane[axis] * (plane[axis] >= 0 ? cell.maximum[axis] + margin : cell.minimum[axis] - margin);
		}
		if (distance < 0) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 자리와 칸의 상자 사이의 가장 가까운 거리와 가장 먼 거리.
//==============================================================================
/**
 * @param { Array<number> } point - 자리.
 * @param { object } cell - 칸.
 * @param { Array<number> } result - 쓸 칸. ([가까운 거리, 먼 거리])
 */
function writeCellDistances(point, cell, result) {
	let nearest = 0;
	let farthest = 0;
	for (let axis = 0; axis < 3; ++axis) {
		const below = cell.minimum[axis] - point[axis];
		const above = point[axis] - cell.maximum[axis];
		const near = System.Math.max(below, above, 0);
		const far = System.Math.max(-below, -above);
		nearest += near * near;
		farthest += far * far;
	}
	result[0] = System.Math.sqrt(nearest);
	result[1] = System.Math.sqrt(farthest);
}


//==============================================================================
// 뿌리기 그리기. (FoliageData 의 나무, 풀, 바위를 칸 단위로 골라 종류와 단계마다 인스턴스 그리기 한 번으로, 유니티 Terrain 의 나무와 디테일, 언리얼 Foliage 자리)
// - 고르기: 칸마다 절두체와 단계의 거리로 거른다. 심은 것 하나하나는 정점 셰이더가 거리로 단계를 고르고 바람을 준다. 매 프레임 스크립트가 심은 것마다 돌지 않는다.
// - 올리기: 보이는 칸의 목록이나 칸의 내용이 바뀐 단계만, 바뀐 칸부터 뒤로 다시 올린다. 카메라가 멈춰 있으면 아무것도 올리지 않는다.
// - 단계: setTypeLevels 가 종류의 단계마다 메시와 재질을 준다. 거리는 FoliageData 의 단계 endDistance 이고 엔진 전역 LOD 배율(Engine.setLodBias)이 곱해진다.
//   단계 사이와 끝 거리에서는 fadeRatio 만큼의 폭에서 엇갈린 디더로 바뀐다. (LodGroup 의 교차 페이드와 같은 디더, 그림자와 선의 판도 같이)
// - 밀도 배율: isDensityScaled 를 켠 종류는 엔진 전역 밀도 배율(Engine.setFoliageDensityScale)만큼만 올려 그린다. 빠지는 것은 심은 자리로 정해져 카메라가 움직여도 같다.
// - 그림자: 종류의 shadowDistance 안의 것만, 화면 밖의 칸도 드리운다. 그리기 줄에는 그림자만 드리우는 항목으로 따로 담는다. (isShadowOnly)
// - 점광: 장면의 점광과 스포트라이트가 여덟보다 많으면 칸마다 그 칸에 닿는 센 여덟을 고른다. 그리기 수는 늘지 않는다. (LightEnvironment 의 설명)
//   한 칸에 닿는 빛이 여덟보다 많으면 FoliageData 의 cellSize 를 줄인다.
// - 재질: LitMaterial, UnlitMaterial, 툰 재질을 모두 받는다. 부분마다의 꼴은 DrawQueue3D.addMesh 와 같다. (바깥선, 알파 시험, 양면, 스텐실) 심은 것의 틴트는 바탕색에 곱한다.
// - 바람: setWind 로 방향과 세기와 빠르기를 준다. 종류의 windInfluence 를 곱하고, 바람이 없거나 0 인 종류는 셈이 셰이더에 없다.
// - 자리: 심은 것의 자리는 setPosition 이 정한 원점에서 잰다. Terrain3D.setPosition 과 같은 값을 주면 지형 자료의 좌표로 심은 것이 지형 위에 놓인다.
// - FoliageData 와 메시와 재질은 쥐지 않거나 지우지 않는다. (destroy 는 인스턴스 버퍼만 지운다)
//==============================================================================
/**
 * @example <caption>지형 없이 땅 하나에 풀 뿌리기</caption>
 * import { Foliage3D, FoliageData, createGrassTuftArrays, LitMaterial, ToonRenderer, DrawQueue3D, Camera3D, Vector3 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const foliageData = FoliageData.create();
 * foliageData.addType({ name: "Grass", levels: [{ source: "", endDistance: 40 }], density: 4, minimumScale: 0.8, maximumScale: 1.3, windInfluence: 1 });
 * foliageData.scatter(0, { x: 0, z: 0, radius: 10 }, () => ({ height: 0, normal: { x: 0, y: 1, z: 0 } }));
 * const foliage = new Foliage3D(renderer);
 * foliage.setTypeLevels(0, [[{ mesh: renderer.createMesh(createGrassTuftArrays()), material: new LitMaterial() }]]);
 * foliage.setWind({ direction: 0.5, strength: 0.4, speed: 1.5 });
 * const camera = new Camera3D();
 * camera.setPerspective(1, 0.1, 100);
 * camera.lookAt(Vector3.create(0, 2, 12), Vector3.create(0, 0, 0));
 * const drawQueue = new DrawQueue3D();
 * foliage.setTime(1.25);
 * foliage.update(foliageData, camera);
 * foliage.addToDrawQueue(drawQueue);
 * drawQueue.draw(renderer, camera);
 * if (foliage.getStatistics().instanceCount === 0) {
 * 	throw new Error("nothing is visible");
 * }
 * foliage.destroy();
 */
export class Foliage3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { object } */ #renderer;
	/** @private @type { Array<object | null> } */ #typeList; // 종류마다 { levels: [{ parts, view, shadow }], reach, height, thinning }. (단계를 주지 않은 종류는 null)
	/** @private @type { Vector3 } */ #position;
	/** @private @type { Array<number> } */ #worldOffset; // 모든 부분의 꼴이 같이 쥐는 옮김.
	/** @private @type { object | null } */ #wind; // { directionX, directionZ, strength, speed }.
	/** @private @type { number | null } */ #time; // setTime 이 준 시각. (null 이면 엔진의 시각)
	/** @private @type { number } */ #dataIdentity; // 마지막으로 읽은 자료의 번호.
	/** @private @type { number } */ #uploadedInstanceCount;

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { object } renderer ToonRenderer.
	 */
	constructor(renderer) {
		super();

		this.#renderer = renderer;
		this.#typeList = [];
		this.#position = Vector3.create(0, 0, 0);
		this.#worldOffset = [0, 0, 0];
		this.#wind = null;
		this.#time = null;
		this.#dataIdentity = -1;
		this.#uploadedInstanceCount = 0;
	}

	//==============================================================================
	// 종류의 단계마다 그릴 메시 정하기. (자료의 단계와 같은 차례, 모자란 단계는 그리지 않는다)
	// - 단계 하나는 부분의 배열이다. (줄기와 잎처럼 재질이 다른 메시들) 부분마다 그리기 한 번이다.
	// - 메시의 y 0 이 뿌리다. (바람이 그 위를 눕힌다)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @param { Array<Array<{ mesh: object, material?: object, options?: object }>> | null } levels 단계마다 부분의 배열. (material 이 없으면 툰 기본 재질, options 는 DrawQueue3D.addMesh 의 꼴, castsShadow 가 false 면 그림자를 드리우지 않는다, null 이면 그 종류를 그리지 않는다)
	 * @example <caption>가까운 바위와 먼 바위</caption>
	 * import { Foliage3D, ToonRenderer, MeshBuilder, Matrix4, createSphereGeometry, LitMaterial } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const createRock = (segments) => {
	 * 	const builder = new MeshBuilder();
	 * 	builder.addPart(createSphereGeometry(0.5, segments, segments), Matrix4.createIdentity(), "#8a8478");
	 * 	return renderer.createMesh(builder.readArrays());
	 * };
	 * const material = new LitMaterial({ roughnessFactor: 0.9 });
	 * const foliage = new Foliage3D(renderer);
	 * foliage.setTypeLevels(0, [[{ mesh: createRock(16), material: material }], [{ mesh: createRock(6), material: material }]]);
	 */
	setTypeLevels(typeIndex, levels) {
		if (!System.Number.isInteger(typeIndex) || typeIndex < 0) {
			return;
		}
		while (this.#typeList.length <= typeIndex) {
			this.#typeList.push(null);
		}
		this.releaseType(this.#typeList[typeIndex]);
		this.#typeList[typeIndex] = null;
		if (levels === null) {
			return;
		}
		let reach = 0;
		let height = 0;
		const levelList = levels.map((parts, levelIndex) => {
			const partList = parts.map((part) => {
				const center = part.mesh.boundingCenter;
				reach = System.Math.max(reach, System.Math.hypot(center[0], center[1], center[2]) + part.mesh.boundingRadius);
				if (levelIndex === 0) {
					height = System.Math.max(height, center[1] + part.mesh.boundingRadius);
				}
				const options = System.Object.assign({}, part.options);
				if (part.material !== undefined && part.material !== null) {
					options.material = part.material;
				}
				options.worldOffset = this.#worldOffset;
				const castsShadow = options.castsShadow !== false;
				const viewOptions = System.Object.assign({}, options, { castsShadow: false });
				const shadowOptions = System.Object.assign({}, options, { castsShadow: true, isShadowOnly: true });
				return { mesh: part.mesh, castsShadow: castsShadow, viewOptions: viewOptions, shadowOptions: shadowOptions };
			});
			return { parts: partList, view: this.createSlot(), shadow: this.createSlot() };
		});
		this.#typeList[typeIndex] = { levels: levelList, reach: reach, height: System.Math.max(height, 0.0001), thinning: null };
	}

	//==============================================================================
	// 단계 하나의 인스턴스 자리 짓기. (버퍼는 처음 보일 때 짓는다)
	//==============================================================================
	/**
	 * @returns { object } { buffer, scratch, keys, generations, cells, count, isWindy }
	 * @private
	 */
	createSlot() {
		return { buffer: null, scratch: new System.Float32Array(0), keys: [], generations: [], cells: [], count: 0, isWindy: false };
	}

	//==============================================================================
	// 종류 하나의 버퍼 지우기.
	//==============================================================================
	/**
	 * @param { object | null | undefined } type #typeList 의 칸.
	 * @private
	 */
	releaseType(type) {
		if (type === null || type === undefined) {
			return;
		}
		for (const level of type.levels) {
			for (const slot of [level.view, level.shadow]) {
				if (slot.buffer !== null) {
					this.#renderer.deleteInstanceBuffer(slot.buffer);
					slot.buffer = null;
				}
			}
		}
	}

	//==============================================================================
	// 심은 자리의 원점 바꾸기.
	//==============================================================================
	/**
	 * @param { number } x 월드 x.
	 * @param { number } y 월드 y.
	 * @param { number } z 월드 z.
	 */
	setPosition(x, y, z) {
		this.#position = Vector3.create(x, y, z);
		this.#worldOffset[0] = x;
		this.#worldOffset[1] = y;
		this.#worldOffset[2] = z;
	}

	//==============================================================================
	// 심은 자리의 원점 반환.
	//==============================================================================
	/**
	 * @returns { Vector3 } 월드 자리. (담아 둔 벡터, 고치지 않는다)
	 */
	getPosition() {
		return this.#position;
	}

	//==============================================================================
	// 바람 바꾸기.
	//==============================================================================
	/**
	 * @param { { direction?: number, strength?: number, speed?: number } | null } wind 바람. (direction = 0 부는 쪽의 각도, 라디안, 0 이면 +x 이고 늘면 +z 쪽, strength = 0.3 끝이 눕는 정도, 1 이면 키만큼, speed = 1 물결의 빠르기, null 이거나 strength 가 0 이하면 바람이 없다)
	 */
	setWind(wind) {
		const readNumber = (value, defaultValue) => typeof value === "number" && System.Number.isFinite(value) ? value : defaultValue;
		const strength = wind !== null ? System.Math.min(readNumber(wind.strength, 0.3), 1) : 0;
		if (!(strength > 0)) {
			this.#wind = null;
			return;
		}
		const direction = readNumber(wind.direction, 0);
		this.#wind = { directionX: System.Math.cos(direction), directionZ: System.Math.sin(direction), strength: strength, speed: readNumber(wind.speed, 1) };
	}

	//==============================================================================
	// 바람의 시각 바꾸기. (주지 않으면 엔진의 시각)
	//==============================================================================
	/**
	 * @param { number | null } time 초. (null 이면 다시 엔진의 시각)
	 */
	setTime(time) {
		this.#time = time;
	}

	//==============================================================================
	// 이번 프레임에 그릴 칸 고르고 올리기. (프레임마다 한 번, addToDrawQueue 앞에)
	//==============================================================================
	/**
	 * @param { FoliageData } foliageData 뿌리기 자료.
	 * @param { object } camera 주 카메라. (Camera3D, 그림자의 거리도 이 카메라로 잰다)
	 */
	update(foliageData, camera) {
		const engine = System.vanillaEngine;
		const hasEngine = engine !== undefined && engine !== null;
		const distanceScale = 1 / System.Math.max(hasEngine ? engine.getLodBias() : 1, 0.0001);
		const time = this.#time !== null ? this.#time : (hasEngine ? engine.getTimeManager().getTime() : 0);
		const eyePosition = camera.getEyePosition();
		const position = this.#position;
		const eye = [eyePosition.x - position.x, eyePosition.y - position.y, eyePosition.z - position.z];
		// 심은 자리의 좌표로 옮긴 절두체.
		const planes = extractFrustumPlanes(camera.getViewProjectionMatrix());
		for (const plane of planes) {
			plane[3] += plane[0] * position.x + plane[1] * position.y + plane[2] * position.z;
		}
		if (this.#dataIdentity !== foliageData.getIdentity()) {
			this.#dataIdentity = foliageData.getIdentity();
			this.forgetCells();
		}
		this.#uploadedInstanceCount = 0;
		const windPhases = WIND_RATES.map((rate) => {
			const phase = this.#wind !== null ? (time * this.#wind.speed * rate) % TWO_PI : 0;
			return System.Number.isFinite(phase) ? phase : 0;
		});
		for (let typeIndex = 0; typeIndex < this.#typeList.length; ++typeIndex) {
			const type = this.#typeList[typeIndex];
			if (type !== null) {
				const settings = foliageData.getType(typeIndex);
				this.updateType(type, settings, settings !== null ? this.readDrawnCells(type, foliageData, typeIndex, Foliage3D.readDensityScale(settings)) : [], eye, planes, distanceScale, windPhases);
			}
		}
	}

	//==============================================================================
	// 담아 둔 칸 잊기. (자료가 다른 것으로 바뀌었을 때, 다음에 모두 다시 올린다)
	//==============================================================================
	/**
	 * @private
	 */
	forgetCells() {
		for (const type of this.#typeList) {
			if (type !== null) {
				type.thinning = null;
				this.forgetTypeCells(type);
			}
		}
	}

	//==============================================================================
	// 종류 하나의 담아 둔 칸 잊기.
	//==============================================================================
	/**
	 * @param { object } type #typeList 의 칸.
	 * @private
	 */
	forgetTypeCells(type) {
		for (const level of type.levels) {
			for (const slot of [level.view, level.shadow]) {
				slot.keys.length = 0;
				slot.generations.length = 0;
				slot.count = 0;
			}
		}
	}

	//==============================================================================
	// 종류가 받는 밀도 배율. (정적, 받지 않는 종류와 엔진이 없는 곳은 1)
	//==============================================================================
	/**
	 * @param { object } settings FoliageData.getType 의 값.
	 * @returns { number } 0 ~ 1.
	 * @private
	 */
	static readDensityScale(settings) {
		const engine = System.vanillaEngine;
		return settings.isDensityScaled && engine !== undefined && engine !== null ? engine.getFoliageDensityScale() : 1;
	}

	//==============================================================================
	// 종류의 그릴 칸. (밀도 배율이 1 이면 자료의 칸 그대로, 아니면 솎은 칸, 자료나 배율이 바뀐 때만 다시 솎는다)
	//==============================================================================
	/**
	 * @param { object } type #typeList 의 칸.
	 * @param { FoliageData } foliageData 뿌리기 자료.
	 * @param { number } typeIndex 종류 번호.
	 * @param { number } densityScale 그리는 몫.
	 * @returns { Array<object> } 칸. (readTypeCells 와 같은 꼴과 차례, 솎아서 빈 칸은 없다)
	 * @private
	 */
	readDrawnCells(type, foliageData, typeIndex, densityScale) {
		if ((type.thinning !== null ? type.thinning.densityScale : 1) !== densityScale) {
			type.thinning = densityScale < 1 ? { densityScale: densityScale, generation: -1, cellTable: new System.Map(), cells: [] } : null;
			this.forgetTypeCells(type);
		}
		const sourceCells = foliageData.readTypeCells(typeIndex);
		const thinning = type.thinning;
		if (thinning === null) {
			return sourceCells;
		}
		if (thinning.generation !== foliageData.getGeneration()) {
			thinning.generation = foliageData.getGeneration();
			const cellTable = new System.Map(); // 자료의 칸 → 솎은 칸. (내용이 그대로인 칸은 앞에 솎은 것을 쓴다)
			for (const cell of sourceCells) {
				const thinnedCell = thinning.cellTable.get(cell);
				cellTable.set(cell, thinnedCell !== undefined && thinnedCell.generation === cell.generation ? thinnedCell : Foliage3D.createThinnedCell(cell, densityScale));
			}
			thinning.cellTable = cellTable;
			thinning.cells = [...cellTable.values()].filter((cell) => cell.ids.length > 0);
		}
		return thinning.cells;
	}

	//==============================================================================
	// 칸 하나 솎기. (정적, 경계는 자료의 칸 것 그대로)
	//==============================================================================
	/**
	 * @param { object } cell 자료의 칸.
	 * @param { number } densityScale 그리는 몫.
	 * @returns { object } 솎은 칸.
	 * @private
	 */
	static createThinnedCell(cell, densityScale) {
		const values = new System.Float32Array(cell.values.length);
		const ids = [];
		for (let index = 0; index < cell.ids.length; ++index) {
			const offset = index * FOLIAGE_VALUE_COUNT;
			if (readDensityThreshold(cell.values, offset) < densityScale) {
				values.set(cell.values.subarray(offset, offset + FOLIAGE_VALUE_COUNT), ids.length * FOLIAGE_VALUE_COUNT);
				ids.push(cell.ids[index]);
			}
		}
		return { ...cell, ids: ids, values: values.slice(0, ids.length * FOLIAGE_VALUE_COUNT) };
	}

	//==============================================================================
	// 종류 하나의 칸 고르기.
	//==============================================================================
	/**
	 * @param { object } type #typeList 의 칸.
	 * @param { object | null } settings FoliageData.getType 의 값. (없는 종류면 null)
	 * @param { Array<object> } cells FoliageData.readTypeCells 의 칸.
	 * @param { Array<number> } eye 심은 좌표의 눈 자리.
	 * @param { Array<Array<number>> } planes 심은 좌표의 절두체.
	 * @param { number } distanceScale 거리에 곱할 값.
	 * @param { Array<number> } windPhases 물결 넷의 위상.
	 * @private
	 */
	updateType(type, settings, cells, eye, planes, distanceScale, windPhases) {
		const wind = this.#wind;
		const windInfluence = settings !== null && wind !== null ? settings.windInfluence * wind.strength : 0;
		const isWindy = windInfluence > 0;
		const shadowDistance = settings !== null ? settings.shadowDistance : 0;
		const shadowStep = shadowDistance / SHADOW_EYE_STEP_COUNT;
		const shadowEye = shadowStep > 0 ? eye.map((value) => System.Math.round(value / shadowStep) * shadowStep) : eye;
		const windValues = isWindy ? [wind.directionX, wind.directionZ, windInfluence, 1 / type.height, windPhases[0], windPhases[1], windPhases[2], windPhases[3]] : [];
		const distances = [0, 0];
		for (let levelIndex = 0; levelIndex < type.levels.length; ++levelIndex) {
			const level = type.levels[levelIndex];
			level.view.cells.length = 0;
			level.shadow.cells.length = 0;
			if (settings === null || levelIndex >= settings.levels.length || level.parts.length === 0) {
				for (const slot of [level.view, level.shadow]) {
					slot.keys.length = 0;
					slot.generations.length = 0;
					slot.count = 0;
				}
				continue;
			}
			const startDistance = levelIndex > 0 ? settings.levels[levelIndex - 1].endDistance : 0;
			const startWidth = startDistance * settings.fadeRatio;
			const endDistance = settings.levels[levelIndex].endDistance;
			const shadowEndDistance = System.Math.min(endDistance, shadowDistance);
			const isShadowed = shadowEndDistance > startDistance - startWidth && shadowEndDistance > 0 && level.parts.some((part) => part.castsShadow);
			for (const cell of cells) {
				writeCellDistances(eye, cell, distances);
				if (distances[0] * distanceScale < endDistance && distances[1] * distanceScale > startDistance - startWidth && isCellInFrustum(planes, cell, type.reach * cell.maximumScale * (1 + windInfluence))) {
					level.view.cells.push(cell);
				}
				if (isShadowed) {
					writeCellDistances(shadowEye, cell, distances);
					if (distances[0] * distanceScale < shadowEndDistance && distances[1] * distanceScale > startDistance - startWidth) {
						level.shadow.cells.push(cell);
					}
				}
			}
			const windReach = type.reach * windInfluence;
			this.writeSlot(level.view, isWindy, windReach);
			this.writeSlotLightCells(level.view, type.reach + windReach);
			this.writeSlotValues(level.view, [eye[0], eye[1], eye[2], distanceScale, startDistance, startWidth, endDistance, endDistance * settings.fadeRatio, ...windValues]);
			this.writeSlot(level.shadow, isWindy, windReach);
			this.writeSlotValues(level.shadow, [shadowEye[0], shadowEye[1], shadowEye[2], distanceScale, startDistance, startWidth, shadowEndDistance, shadowEndDistance * settings.fadeRatio, ...windValues]);
		}
	}

	//==============================================================================
	// 고른 칸을 버퍼에 이어 담기. (앞의 프레임과 같은 앞쪽 칸은 두고 달라진 칸부터 뒤로 올린다)
	//==============================================================================
	/**
	 * @param { object } slot 단계의 인스턴스 자리.
	 * @param { boolean } isWindy 바람을 넣은 꼴로 그릴지.
	 * @param { number } windReach 배율 1 인 것이 바람에 옮겨질 수 있는 거리.
	 * @private
	 */
	writeSlot(slot, isWindy, windReach) {
		const cells = slot.cells;
		let sameCount = 0;
		let firstInstance = 0;
		while (sameCount < cells.length && sameCount < slot.keys.length && slot.keys[sameCount] === cells[sameCount].key && slot.generations[sameCount] === cells[sameCount].generation) {
			firstInstance += cells[sameCount].ids.length;
			sameCount += 1;
		}
		let count = firstInstance;
		for (let index = sameCount; index < cells.length; ++index) {
			count += cells[index].ids.length;
		}
		const isChanged = sameCount < cells.length || cells.length !== slot.keys.length;
		if (isChanged) {
			slot.keys.length = cells.length;
			slot.generations.length = cells.length;
			for (let index = sameCount; index < cells.length; ++index) {
				slot.keys[index] = cells[index].key;
				slot.generations[index] = cells[index].generation;
			}
			slot.count = count;
			if (count > firstInstance) {
				this.uploadSlot(slot, sameCount, firstInstance);
			}
		}
		if (slot.buffer === null) {
			return;
		}
		if (slot.isWindy !== isWindy) {
			slot.isWindy = isWindy;
			slot.buffer.layout = readFoliageLayout(isWindy);
			slot.buffer.generation += 1;
		}
		if (isChanged && count > 0) {
			slot.buffer.bounds = Foliage3D.readCellBounds(cells);
		}
		if (slot.buffer.bounds !== null) {
			slot.buffer.bounds.radius = slot.buffer.bounds.placementRadius + slot.buffer.bounds.scale * windReach;
		}
	}

	//==============================================================================
	// 몸을 그릴 버퍼에 칸마다의 경계 구와 심은 수 적기. (장면의 점광이 많을 때 렌더러가 칸마다 빛을 고른다, 달라졌을 때만 다시 적는다)
	//==============================================================================
	/**
	 * @param { object } slot 단계의 인스턴스 자리. (칸은 버퍼에 담은 차례)
	 * @param { number } reach 배율 1 인 것이 심은 자리에서 닿는 거리. (바람에 옮겨지는 거리까지)
	 * @private
	 */
	writeSlotLightCells(slot, reach) {
		if (slot.buffer === null) {
			return;
		}
		if (slot.buffer.pointLightCells === null) {
			slot.buffer.pointLightCells = { count: 0, values: new System.Float64Array(0), offset: this.#worldOffset, generation: 0 };
		}
		const lightCells = slot.buffer.pointLightCells;
		const cells = slot.cells;
		let isChanged = lightCells.count !== cells.length;
		if (lightCells.values.length < cells.length * POINT_LIGHT_CELL_VALUE_COUNT) {
			lightCells.values = new System.Float64Array(cells.length * POINT_LIGHT_CELL_VALUE_COUNT * 2);
		}
		const values = lightCells.values;
		for (let index = 0; index < cells.length; ++index) {
			const cell = cells[index];
			const offset = index * POINT_LIGHT_CELL_VALUE_COUNT;
			const sizeX = cell.maximum[0] - cell.minimum[0];
			const sizeY = cell.maximum[1] - cell.minimum[1];
			const sizeZ = cell.maximum[2] - cell.minimum[2];
			const centerX = (cell.minimum[0] + cell.maximum[0]) * 0.5;
			const centerY = (cell.minimum[1] + cell.maximum[1]) * 0.5;
			const centerZ = (cell.minimum[2] + cell.maximum[2]) * 0.5;
			const radius = System.Math.sqrt(sizeX * sizeX + sizeY * sizeY + sizeZ * sizeZ) * 0.5 + cell.maximumScale * reach;
			isChanged = isChanged || values[offset] !== centerX || values[offset + 1] !== centerY || values[offset + 2] !== centerZ || values[offset + 3] !== radius || values[offset + 4] !== cell.ids.length;
			values[offset] = centerX;
			values[offset + 1] = centerY;
			values[offset + 2] = centerZ;
			values[offset + 3] = radius;
			values[offset + 4] = cell.ids.length;
		}
		if (isChanged) {
			lightCells.count = cells.length;
			lightCells.generation += 1;
		}
	}

	//==============================================================================
	// 달라진 칸부터 버퍼에 올리기. (모자라면 늘려 전부, 절반이 넘게 바뀌어도 전부, 아니면 그 구간만)
	//==============================================================================
	/**
	 * @param { object } slot 단계의 인스턴스 자리.
	 * @param { number } firstCell 달라진 첫 칸.
	 * @param { number } firstInstance 그 칸의 첫 인스턴스 자리.
	 * @private
	 */
	uploadSlot(slot, firstCell, firstInstance) {
		const renderer = this.#renderer;
		const floatCount = slot.count * FOLIAGE_VALUE_COUNT;
		const isGrown = slot.scratch.length < floatCount;
		if (isGrown) {
			const capacity = System.Math.max(MINIMUM_CAPACITY, System.Math.ceil(slot.count * CAPACITY_MARGIN));
			const scratch = new System.Float32Array(capacity * FOLIAGE_VALUE_COUNT);
			scratch.set(slot.scratch.subarray(0, firstInstance * FOLIAGE_VALUE_COUNT));
			slot.scratch = scratch;
		}
		let offset = firstInstance * FOLIAGE_VALUE_COUNT;
		for (let index = firstCell; index < slot.cells.length; ++index) {
			slot.scratch.set(slot.cells[index].values, offset);
			offset += slot.cells[index].values.length;
		}
		if (slot.buffer === null) {
			slot.buffer = renderer.createInstanceBuffer(readFoliageLayout(slot.isWindy), slot.scratch, ToonBufferUsage.dynamic);
			this.#uploadedInstanceCount += slot.count;
		}
		else if (isGrown || firstInstance * 2 < slot.count) {
			renderer.updateInstanceBuffer(slot.buffer, slot.scratch);
			this.#uploadedInstanceCount += slot.count;
		}
		else {
			renderer.updateInstanceBufferRange(slot.buffer, firstInstance, slot.scratch.subarray(firstInstance * FOLIAGE_VALUE_COUNT, floatCount));
			this.#uploadedInstanceCount += slot.count - firstInstance;
		}
	}

	//==============================================================================
	// 단계의 유니폼 값 쓰기. (달라졌으면 버퍼의 고친 횟수도 올려 구운 그림자가 안다)
	//==============================================================================
	/**
	 * @param { object } slot 단계의 인스턴스 자리.
	 * @param { Array<number> } values vec4 를 이어 담은 수.
	 * @private
	 */
	writeSlotValues(slot, values) {
		const buffer = slot.buffer;
		if (buffer === null) {
			return;
		}
		if (buffer.uniformValues === null || buffer.uniformValues.length !== values.length) {
			buffer.uniformValues = new System.Float32Array(values.length);
			buffer.generation += 1;
		}
		let isChanged = false;
		for (let index = 0; index < values.length; ++index) {
			const value = System.Math.fround(values[index]);
			isChanged = isChanged || buffer.uniformValues[index] !== value;
			buffer.uniformValues[index] = value;
		}
		if (isChanged) {
			buffer.generation += 1;
		}
	}

	//==============================================================================
	// 칸들의 경계. (정적, 심은 자리들의 상자를 두른 구와 가장 큰 배율, Renderer3D 의 인스턴스 버퍼 경계와 같은 꼴)
	//==============================================================================
	/**
	 * @param { Array<object> } cells 칸.
	 * @returns { object } { center, radius, scale, placementRadius }
	 * @private
	 */
	static readCellBounds(cells) {
		const minimum = [System.Infinity, System.Infinity, System.Infinity];
		const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
		let scale = 0;
		for (const cell of cells) {
			for (let axis = 0; axis < 3; ++axis) {
				minimum[axis] = System.Math.min(minimum[axis], cell.minimum[axis]);
				maximum[axis] = System.Math.max(maximum[axis], cell.maximum[axis]);
			}
			scale = System.Math.max(scale, cell.maximumScale);
		}
		const radius = System.Math.hypot(maximum[0] - minimum[0], maximum[1] - minimum[1], maximum[2] - minimum[2]) * 0.5;
		return { center: [0, 1, 2].map((axis) => (minimum[axis] + maximum[axis]) * 0.5), radius: radius, scale: scale, placementRadius: radius };
	}

	//==============================================================================
	// 그리기 줄에 담기. (update 가 고른 것, 종류와 단계와 부분마다 하나, 그림자는 따로 하나)
	//==============================================================================
	/**
	 * @param { DrawQueue3D } drawQueue 그리기 줄. (clear 뒤)
	 */
	addToDrawQueue(drawQueue) {
		for (const type of this.#typeList) {
			if (type === null) {
				continue;
			}
			for (const level of type.levels) {
				for (const part of level.parts) {
					if (level.view.count > 0) {
						drawQueue.addMeshInstanceBuffer(part.mesh, level.view.buffer, level.view.count, part.viewOptions);
					}
					if (level.shadow.count > 0 && part.castsShadow) {
						drawQueue.addMeshInstanceBuffer(part.mesh, level.shadow.buffer, level.shadow.count, part.shadowOptions);
					}
				}
			}
		}
	}

	//==============================================================================
	// 마지막 update 의 통계.
	//==============================================================================
	/**
	 * @returns { { instanceCount: number, shadowInstanceCount: number, drawCount: number, triangleCount: number, uploadedInstanceCount: number } } 화면과 그림자에 담은 심은 것의 수(단계 사이에 걸친 칸은 두 단계에서 센다), 그리기 수(부분마다 하나, 그림자까지), 화면에 담은 세모의 수, 이번에 올린 수.
	 */
	getStatistics() {
		const statistics = { instanceCount: 0, shadowInstanceCount: 0, drawCount: 0, triangleCount: 0, uploadedInstanceCount: this.#uploadedInstanceCount };
		for (const type of this.#typeList) {
			if (type === null) {
				continue;
			}
			for (const level of type.levels) {
				statistics.instanceCount += level.view.count;
				statistics.shadowInstanceCount += level.shadow.count;
				statistics.drawCount += level.view.count > 0 ? level.parts.length : 0;
				statistics.triangleCount += level.parts.reduce((sum, part) => sum + part.mesh.bodyIndexCount / 3, 0) * level.view.count;
				statistics.drawCount += level.shadow.count > 0 ? level.parts.filter((part) => part.castsShadow).length : 0;
			}
		}
		return statistics;
	}

	//==============================================================================
	// 월드의 광선으로 심은 것 고르기. (가장 고운 단계 메시의 경계 구로 맞힌다, 편집기에서 하나를 집을 때)
	//==============================================================================
	/**
	 * @param { FoliageData } foliageData 뿌리기 자료.
	 * @param { Vector3 } origin 월드 시작 자리.
	 * @param { Vector3 } direction 방향. (길이는 상관없다)
	 * @param { number } [maximumDistance] 볼 거리. (미터, 기본 끝없이)
	 * @returns { { id: number, typeIndex: number, distance: number } | null } 가장 가까운 것. (맞지 않으면 null, 거리는 경계 구에 닿는 거리)
	 * @example <caption>바위 하나 집기</caption>
	 * import { Foliage3D, FoliageData, ToonRenderer, MeshBuilder, Matrix4, Vector3, createSphereGeometry } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 8, 6), Matrix4.createIdentity(), "#808080");
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ name: "Rock" });
	 * const id = foliageData.addInstance(0, { position: [3, 0, 0] }).added.ids[0];
	 * const foliage = new Foliage3D(renderer);
	 * foliage.setTypeLevels(0, [[{ mesh: renderer.createMesh(builder.readArrays()) }]]);
	 * const hit = foliage.raycast(foliageData, Vector3.create(3, 10, 0), Vector3.create(0, -1, 0));
	 * if (hit === null || hit.id !== id || Math.abs(hit.distance - 9.5) > 0.01) {
	 * 	throw new Error("the rock is not picked");
	 * }
	 */
	raycast(foliageData, origin, direction, maximumDistance = System.Infinity) {
		let nearest = null;
		for (const { id, typeIndex, distance } of this.readRayInstances(foliageData, origin, direction, maximumDistance)) {
			if (nearest === null || distance < nearest.distance) {
				nearest = { id: id, typeIndex: typeIndex, distance: distance };
			}
		}
		return nearest;
	}

	//==============================================================================
	// 월드의 광선이 경계 구에 닿는 심은 것 모두. (raycast 와 Scene3D 의 광선이 함께 쓴다)
	//==============================================================================
	/**
	 * @param { FoliageData } foliageData 뿌리기 자료.
	 * @param { Vector3 } origin 월드 시작 자리.
	 * @param { Vector3 } direction 방향. (길이는 상관없다)
	 * @param { number } maximumDistance 볼 거리.
	 * @returns { Array<{ id: number, typeIndex: number, distance: number, elements: Float32Array }> } 심은 것과 구에 닿는 거리와 놓은 행렬. (심은 좌표, 차례는 정하지 않는다)
	 * @private
	 */
	readRayInstances(foliageData, origin, direction, maximumDistance) {
		const instanceList = [];
		const length = System.Math.hypot(direction.x, direction.y, direction.z);
		if (!(length > 0)) {
			return instanceList;
		}
		const ray = [direction.x / length, direction.y / length, direction.z / length];
		const start = [origin.x - this.#position.x, origin.y - this.#position.y, origin.z - this.#position.z];
		// 구에 닿는 거리. (안에서 시작하면 0, 닿지 않으면 끝없음)
		const readSphereDistance = (center, radius) => {
			const offset = [start[0] - center[0], start[1] - center[1], start[2] - center[2]];
			const along = offset[0] * ray[0] + offset[1] * ray[1] + offset[2] * ray[2];
			const outside = offset[0] * offset[0] + offset[1] * offset[1] + offset[2] * offset[2] - radius * radius;
			const discriminant = along * along - outside;
			if (outside <= 0) {
				return 0;
			}
			return along > 0 || discriminant < 0 ? System.Infinity : -along - System.Math.sqrt(discriminant);
		};
		for (let typeIndex = 0; typeIndex < this.#typeList.length; ++typeIndex) {
			const type = this.#typeList[typeIndex];
			const settings = type !== null && type.levels.length > 0 ? foliageData.getType(typeIndex) : null;
			if (settings === null) {
				continue;
			}
			const densityScale = Foliage3D.readDensityScale(settings);
			for (const cell of foliageData.readTypeCells(typeIndex)) {
				const cellBounds = Foliage3D.readCellBounds([cell]);
				if (readSphereDistance(cellBounds.center, cellBounds.radius + cellBounds.scale * type.reach) > maximumDistance) {
					continue;
				}
				for (let index = 0; index < cell.ids.length; ++index) {
					if (densityScale < 1 && readDensityThreshold(cell.values, index * FOLIAGE_VALUE_COUNT) >= densityScale) {
						continue; // 밀도 배율로 그리지 않는 것.
					}
					const modelMatrix = Foliage3D.createInstanceMatrix(cell.values, index * FOLIAGE_VALUE_COUNT);
					const scale = System.Math.max(cell.values[index * FOLIAGE_VALUE_COUNT + 3], cell.values[index * FOLIAGE_VALUE_COUNT + 7]);
					const elements = modelMatrix.getElements();
					let nearestDistance = System.Infinity;
					for (const part of type.levels[0].parts) {
						const meshCenter = part.mesh.boundingCenter;
						const center = [0, 1, 2].map((axis) => elements[axis] * meshCenter[0] + elements[4 + axis] * meshCenter[1] + elements[8 + axis] * meshCenter[2] + elements[12 + axis]);
						nearestDistance = System.Math.min(nearestDistance, readSphereDistance(center, part.mesh.boundingRadius * scale));
					}
					if (nearestDistance < maximumDistance) {
						instanceList.push({ id: cell.ids[index], typeIndex: typeIndex, distance: nearestDistance, elements: elements });
					}
				}
			}
		}
		return instanceList;
	}

	//==============================================================================
	// 심은 것 하나의 모형 행렬. (정적, 정점 조각과 같은 셈)
	//==============================================================================
	/**
	 * @param { Float32Array } values 칸의 값.
	 * @param { number } offset 심은 것의 첫 자리.
	 * @returns { Matrix4 } 심은 좌표의 모형 행렬.
	 * @private
	 */
	static createInstanceMatrix(values, offset) {
		const x = values[offset + 4];
		const y = values[offset + 5];
		const z = values[offset + 6];
		const w = System.Math.sqrt(System.Math.max(1 - x * x - y * y - z * z, 0));
		const width = values[offset + 3];
		const height = values[offset + 7];
		const matrix = Matrix4.createIdentity();
		matrix.getElements().set([
			(1 - 2 * (y * y + z * z)) * width, 2 * (x * y + z * w) * width, 2 * (x * z - y * w) * width, 0,
			2 * (x * y - z * w) * height, (1 - 2 * (x * x + z * z)) * height, 2 * (y * z + x * w) * height, 0,
			2 * (x * z + y * w) * width, 2 * (y * z - x * w) * width, (1 - 2 * (x * x + y * y)) * width, 0,
			values[offset], values[offset + 1], values[offset + 2], 1,
		]);
		return matrix;
	}

	//==============================================================================
	// 스킨 없는 모형에서 단계의 부분 만들기. (정적, 불러온 GLB 와 FBX 를 뿌릴 메시로, 드로어블마다 부분 하나)
	// - 지금 자세의 꼭짓점을 굳혀 새 메시를 짓는다. 재질은 드로어블의 것을 그대로 쓴다. 꼭짓점 색은 rgb 만 옮긴다. (뼈와 모프는 움직이지 않는다)
	//==============================================================================
	/**
	 * @param { object } renderer ToonRenderer.
	 * @param { SkinnedModel } model 불러온 모형.
	 * @returns { Array<{ mesh: object, material: object }> } setTypeLevels 에 줄 단계 하나. (메시는 부른 쪽이 deleteMesh 로 지운다)
	 * @example <caption>모형 파일을 나무로 쓰기</caption>
	 * import { Foliage3D, SkinnedModel, ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const model = await SkinnedModel.loadFromUrl(renderer.getWebGL2RenderingContext(), "examples/ancientmountain/assets/fox.glb");
	 * const foliage = new Foliage3D(renderer);
	 * foliage.setTypeLevels(0, [Foliage3D.createModelParts(renderer, model)]);
	 */
	static createModelParts(renderer, model) {
		const skinList = model.getSkinList();
		return model.getDrawableList().map((drawable, drawableIndex) => {
			const description = drawable.meshDescription;
			const skin = skinList[description.skinIndex];
			const jointMatrixArray = skin !== undefined ? skin.jointMatrixArray : null;
			const baked = Foliage3D.bakeVertices(description, jointMatrixArray, model);
			const vertexCount = baked.positions.length / 3;
			const indices = description.indices !== null && description.indices !== undefined ? description.indices : System.Uint32Array.from({ length: vertexCount }, (value, index) => index);
			const builder = new MeshBuilder();
			builder.addTriangles(baked.positions, baked.normals, indices, Matrix4.createIdentity(), [1, 1, 1], 0, false, null, null, description.textureCoordinates, description.secondTextureCoordinates);
			if (description.vertexColors !== null && description.vertexColors !== undefined && description.vertexColors.length === vertexCount * 4) {
				const bytes = encodeVertexColors(description.vertexColors, renderer.getColorSpace());
				const colors = new System.Float32Array(vertexCount * 3);
				for (let index = 0; index < colors.length; ++index) {
					colors[index] = bytes[System.Math.floor(index / 3) * 4 + index % 3] / 255;
				}
				builder.writeVertexColors(0, colors);
			}
			return { mesh: renderer.createMesh(builder.readArrays()), material: model.getSharedMaterial(drawableIndex) };
		});
	}

	//==============================================================================
	// 메시 서술의 꼭짓점을 지금 자세로 굳히기. (정적, 정점 셰이더의 스키닝과 같은 셈)
	//==============================================================================
	/**
	 * @param { object } description 메시 서술.
	 * @param { Float32Array | null } jointMatrixArray 관절 행렬. (없으면 그대로)
	 * @param { SkinnedModel } model 노멀이 없는 메시의 노멀을 지을 모형.
	 * @returns { { positions: Float32Array, normals: Float32Array } } 굳힌 꼭짓점.
	 * @private
	 */
	static bakeVertices(description, jointMatrixArray, model) {
		const positions = System.Float32Array.from(description.positions);
		const hasNormals = description.normals !== null && description.normals !== undefined && description.normals.length === positions.length;
		const normals = System.Float32Array.from(hasNormals ? description.normals : model.generateSmoothNormals(description.positions, description.indices));
		const joints = description.joints;
		const weights = description.weights;
		if (jointMatrixArray === null || joints === null || joints === undefined || weights === null || weights === undefined) {
			return { positions: positions, normals: normals };
		}
		const matrix = new System.Float64Array(12); // 왼쪽 위 3x3 과 옮김. (열 차례)
		for (let vertexIndex = 0; vertexIndex * 3 < positions.length; ++vertexIndex) {
			matrix.fill(0);
			for (let influence = 0; influence < 4; ++influence) {
				const weight = weights[vertexIndex * 4 + influence];
				const jointOffset = joints[vertexIndex * 4 + influence] * 16;
				// 없는 관절은 건너뛴다.
				if (!(jointOffset + 16 <= jointMatrixArray.length) || weight === 0) {
					continue;
				}
				for (let column = 0; column < 4; ++column) {
					for (let row = 0; row < 3; ++row) {
						matrix[column * 3 + row] += jointMatrixArray[jointOffset + column * 4 + row] * weight;
					}
				}
			}
			const offset = vertexIndex * 3;
			const position = [positions[offset], positions[offset + 1], positions[offset + 2]];
			const normal = [normals[offset], normals[offset + 1], normals[offset + 2]];
			// 노멀은 여인수 행렬로. (역의 전치에 행렬식을 곱한 것, 뒤집는 행렬이면 부호가 바뀌니 행렬식의 부호를 곱한다)
			const cofactors = [
				matrix[4] * matrix[8] - matrix[5] * matrix[7], matrix[5] * matrix[6] - matrix[3] * matrix[8], matrix[3] * matrix[7] - matrix[4] * matrix[6],
				matrix[7] * matrix[2] - matrix[8] * matrix[1], matrix[8] * matrix[0] - matrix[6] * matrix[2], matrix[6] * matrix[1] - matrix[7] * matrix[0],
				matrix[1] * matrix[5] - matrix[2] * matrix[4], matrix[2] * matrix[3] - matrix[0] * matrix[5], matrix[0] * matrix[4] - matrix[1] * matrix[3],
			];
			const sign = matrix[0] * cofactors[0] + matrix[1] * cofactors[1] + matrix[2] * cofactors[2] < 0 ? -1 : 1;
			const turned = [0, 1, 2].map((row) => (cofactors[row] * normal[0] + cofactors[3 + row] * normal[1] + cofactors[6 + row] * normal[2]) * sign);
			const turnedLength = System.Math.sqrt(turned[0] * turned[0] + turned[1] * turned[1] + turned[2] * turned[2]);
			for (let row = 0; row < 3; ++row) {
				positions[offset + row] = matrix[row] * position[0] + matrix[3 + row] * position[1] + matrix[6 + row] * position[2] + matrix[9 + row];
				normals[offset + row] = turnedLength > 0 ? turned[row] / turnedLength : normal[row];
			}
		}
		return { positions: positions, normals: normals };
	}

	//==============================================================================
	// 파괴. (인스턴스 버퍼를 지운다, 메시와 재질은 남긴다)
	//==============================================================================
	destroy() {
		for (const type of this.#typeList) {
			this.releaseType(type);
		}
		this.#typeList = [];
	}
}
