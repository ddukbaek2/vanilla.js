//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS, LightBakeMode } from "./lightenvironment.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const POINT_LIGHT_LIST_ATTRIBUTE_LOCATION = 13; // 인스턴스마다의 빛 번호 어트리뷰트 자리. (사용자 인스턴스 꼴의 첫 자리와 같다, 꼴이 있는 그리기는 InstanceLayout3D.getPointLightLocation 의 자리나 유니폼으로 받는다)
const POINT_LIGHT_LIST_ATTRIBUTE_NAME = "instancePointLights";
const POINT_LIGHT_LIST_UNIFORM_NAME = "drawPointLights";
const POINT_LIGHT_PAGE_NAMES = ["PointLightPage0", "PointLightPage1"]; // 빛 값 블록 둘. (WebGL2 가 보장하는 블록 크기 16KB 씩)
const POINT_LIGHT_PAGE_BINDINGS = [5, 6];
const POINT_LIGHT_PAGE_SIZE = LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS / 2; // 블록 하나에 담는 빛 수. (256)
const POINT_LIGHT_FLOAT_COUNT = 16; // 빛 하나의 float 수. (vec4 넷)
const POINT_LIGHT_INDEX_SCALE = 4096; // 번호 둘을 float 하나에 담을 때 뒤 번호에 곱할 수. (12 비트씩, 2^24 - 1 까지 float 이 정확히 담는다)
const POINT_LIGHT_INDEX_NONE = 4095; // 빈 자리의 번호.
const POINT_LIGHT_RECORD_LIMIT = 16; // 처음에 기억할 장면 빛 수. (넘으면 가장 오래 읽지 않은 것부터 버리고, 버린 것을 다시 읽으면 두 배로 늘린다)
const POINT_LIGHT_DROPPED_MAXIMUM = 1024; // 버린 것으로 기억할 장면 빛 번호 수. (넘으면 가장 먼저 버린 것부터 잊는다)
const POINT_LIGHT_REACH_SCALE = 1.001; // 닿는지 볼 때 반지름의 합에 곱할 여유. (Renderer3D 의 물체별 빛 목록과 같은 값)
const POINT_LIGHT_REACH_MARGIN = 0.001; // 더할 여유. (월드 단위)
const POINT_LIGHT_UNREACHED_WINDOW = 0.0001; // 경계를 믿지 못하는 그리기에서 닿지 않아 보이는 빛에 남길 창. (닿는 빛이 모자랄 때만 뽑힌다)

// 고르기에 쓰는 빛마다의 값. (Float64Array 의 칸)
const LIGHT_VALUE_COUNT = 14;
const LIGHT_VALUE_RANGE = 3;
const LIGHT_VALUE_STRENGTH = 4;
const LIGHT_VALUE_DECAY = 5;
const LIGHT_VALUE_RANGE_EXPONENT = 6;
const LIGHT_VALUE_IS_SPOT = 7;
const LIGHT_VALUE_DIRECTION = 8;
const LIGHT_VALUE_CONE_COSINE = 11;
const LIGHT_VALUE_CONE_SINE = 12;
const LIGHT_VALUE_IS_BAKED = 13;

const SELECTED_INDICES = new System.Int32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS); // 고른 빛 번호. (selectPointLights 가 다시 쓴다, 번호 오름차순)
const SELECTED_SCORES = new System.Float64Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS);

// 셰이더 글에서 바꿀 자리. (Lit 과 툰의 몸 조각 셰이더에 같은 글로 들어 있다)
const POINT_LIGHT_UNIFORM_ANCHOR = `uniform int pointLightCount;
uniform vec4 pointLightPositions[8];
uniform vec3 pointLightColors[8];
uniform vec3 pointLightShapes[8];
uniform vec4 pointLightSpots[8];
uniform vec2 pointLightCones[8];
uniform int pointLightCulledMask;
`;
const POINT_LIGHT_LOOP_START_ANCHOR = "	int pointLightActiveMask = ~pointLightCulledMask & ((1 << pointLightCount) - 1);\n	for (int index = 0; index < 8; ++index) {\n";
const POINT_LIGHT_LOOP_END_ANCHOR = "		if (((pointLightActiveMask >> index) & 1) == 0) {\n			continue;\n		}\n";
const POINT_LIGHT_ARRAY_NAMES = ["pointLightCount", "pointLightPositions", "pointLightColors", "pointLightShapes", "pointLightSpots", "pointLightCones", "pointLightCulledMask", "pointLightActiveMask"];
const POINT_LIGHT_READ_REPLACEMENTS = [
	["pointLightPositions[index]", "listedLightPosition"],
	["pointLightColors[index]", "listedLightColor.rgb"],
	["pointLightShapes[index]", "vec3(listedLightColor.w, listedLightShape.xy)"],
	["pointLightSpots[index]", "listedLightSpot"],
	["pointLightCones[index]", "listedLightShape.zw"],
	["pointLightShadowSlots[index]", "listedLightShadowSlot"],
];
const POINT_LIGHT_LIST_FRAGMENT_GLSL = `flat in highp vec4 pointLightList;
layout(std140) uniform PointLightPage0 {
	highp vec4 pointLightPage0[${POINT_LIGHT_PAGE_SIZE * 4}];
};
layout(std140) uniform PointLightPage1 {
	highp vec4 pointLightPage1[${POINT_LIGHT_PAGE_SIZE * 4}];
};
highp vec4 listedLightPosition;
highp vec4 listedLightColor;
highp vec4 listedLightShape;
highp vec4 listedLightSpot;
highp float listedLightShadowSlot;
highp int readPointLightIndex(int slot) {
	highp int indexPair = int(pointLightList[slot >> 1]); // 조각 셰이더의 int 는 처음에 mediump 라, 적지 않으면 16 비트로 셈하는 GPU(아드레노)가 24 비트를 담지 못한다.
	highp int index = (slot & 1) == 0 ? (indexPair & ${POINT_LIGHT_INDEX_NONE}) : (indexPair >> 12);
	return index == ${POINT_LIGHT_INDEX_NONE} ? -1 : index;
}
void selectPointLight(highp int index) {
	highp int offset = (index & ${POINT_LIGHT_PAGE_SIZE - 1}) * 4;
	if (index < ${POINT_LIGHT_PAGE_SIZE}) {
		listedLightPosition = pointLightPage0[offset];
		listedLightColor = pointLightPage0[offset + 1];
		listedLightShape = pointLightPage0[offset + 2];
		listedLightSpot = pointLightPage0[offset + 3];
	}
	else {
		listedLightPosition = pointLightPage1[offset];
		listedLightColor = pointLightPage1[offset + 1];
		listedLightShape = pointLightPage1[offset + 2];
		listedLightSpot = pointLightPage1[offset + 3];
	}
	highp float packedSpot = listedLightSpot.w;
	listedLightShadowSlot = floor(packedSpot * 0.5 + 0.25);
	listedLightSpot.w = packedSpot - listedLightShadowSlot * 2.0;
}
`;
const POINT_LIGHT_LIST_LOOP_GLSL = `	for (int slot = 0; slot < 8; ++slot) {
		highp int index = readPointLightIndex(slot);
		if (index < 0) {
			break;
		}
		selectPointLight(index);
`;


//==============================================================================
// 셰이더 글에 점광 이름이 있는지. (줄마다 // 뒤의 설명은 보지 않는다)
//==============================================================================
/**
 * @param { string } source - 셰이더 글.
 * @returns { boolean } 점광 유니폼이나 비트 이름이 하나라도 있으면 true.
 */
function hasPointLightName(source) {
	for (const line of source.split("\n")) {
		const commentIndex = line.indexOf("//");
		const code = commentIndex >= 0 ? line.slice(0, commentIndex) : line;
		if (POINT_LIGHT_ARRAY_NAMES.some((name) => code.includes(name))) {
			return true;
		}
	}
	return false;
}

//==============================================================================
// 다 지은 몸 셰이더 글을 빛 번호 목록을 도는 글로 바꾸기. (점광이 물체마다의 한도보다 많은 장면의 변형, ShaderProgramCache.startProgram 이 부른다)
// - 유니티 URP 포워드의 unity_LightIndices 처럼 물체마다 번호 목록을 받고, 빛 값은 장면의 유니폼 블록에서 번호로 읽는다. 빛 하나의 셈은 바꾸지 않는다.
// - 바꿀 자리가 없거나 재질 조각이 점광 유니폼을 직접 읽으면 null 이다. (보통 글로 짓고, 그리기마다 고른 빛을 옛 유니폼에 모아 올린다)
//==============================================================================
/**
 * @param { object } sources - Shader.readProgramSources 의 결과. ({ vertexShader, fragmentShader, attributeLocationTable }, 고치지 않는다)
 * @param { object } request - 프로그램 요청. (material, instanceLayout)
 * @returns { object | null } 바꾼 글. (sources 와 같은 꼴)
 * @private
 */
export function insertPointLightList(sources, request) {
	const material = request.material !== undefined ? request.material : null;
	if (material !== null && hasPointLightName([material.getVertexChunk(), material.getUniformChunk(), material.getSurfaceChunk(), material.getLightChunk()].join("\n"))) {
		return null;
	}
	let fragmentShader = sources.fragmentShader;
	const uniformIndex = fragmentShader.indexOf(POINT_LIGHT_UNIFORM_ANCHOR);
	const loopIndex = fragmentShader.indexOf(POINT_LIGHT_LOOP_START_ANCHOR);
	const loopEndIndex = fragmentShader.indexOf(POINT_LIGHT_LOOP_END_ANCHOR, loopIndex + 1);
	if (uniformIndex < 0 || loopIndex < uniformIndex || loopEndIndex < 0) {
		return null;
	}
	fragmentShader = fragmentShader.slice(0, uniformIndex) + POINT_LIGHT_LIST_FRAGMENT_GLSL + fragmentShader.slice(uniformIndex + POINT_LIGHT_UNIFORM_ANCHOR.length, loopIndex) + POINT_LIGHT_LIST_LOOP_GLSL + fragmentShader.slice(loopEndIndex + POINT_LIGHT_LOOP_END_ANCHOR.length);
	for (const [readText, listedText] of POINT_LIGHT_READ_REPLACEMENTS) {
		fragmentShader = fragmentShader.replaceAll(readText, listedText);
	}
	const vertexShader = sources.vertexShader;
	const mainText = "void main() {\n";
	const mainIndex = vertexShader.lastIndexOf(mainText);
	if (mainIndex < 0 || hasPointLightName(fragmentShader)) {
		return null;
	}
	const instanceLayout = request.instanceLayout !== undefined ? request.instanceLayout : null;
	const listLocation = instanceLayout === null ? POINT_LIGHT_LIST_ATTRIBUTE_LOCATION : instanceLayout.getPointLightLocation();
	const isInstanceRead = listLocation >= 0 && !System.Object.values(sources.attributeLocationTable).includes(listLocation);
	const declaration = `uniform highp vec4 ${POINT_LIGHT_LIST_UNIFORM_NAME};\nflat out highp vec4 pointLightList;\n${isInstanceRead ? `in highp vec4 ${POINT_LIGHT_LIST_ATTRIBUTE_NAME};\n` : ""}`;
	const readList = isInstanceRead ? `${POINT_LIGHT_LIST_UNIFORM_NAME}.x < -0.5 ? ${POINT_LIGHT_LIST_ATTRIBUTE_NAME} : ${POINT_LIGHT_LIST_UNIFORM_NAME}` : POINT_LIGHT_LIST_UNIFORM_NAME;
	return {
		vertexShader: `${vertexShader.slice(0, mainIndex)}${declaration}${mainText}	pointLightList = ${readList};\n${vertexShader.slice(mainIndex + mainText.length)}`,
		fragmentShader: fragmentShader,
		attributeLocationTable: isInstanceRead ? { ...sources.attributeLocationTable, [POINT_LIGHT_LIST_ATTRIBUTE_NAME]: listLocation } : sources.attributeLocationTable,
	};
}


//==============================================================================
// 물체마다의 빛 번호 목록. (장면의 점광이 물체마다의 한도(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS)보다 많을 때만 쓴다)
// - 장면 빛마다 고르기에 쓸 값과 유니폼 블록 둘을 기억한다. 점광, 렌더 원점, 점광 그림자의 칸이 바뀔 때만 다시 쓴다.
// - 고르기: 물체의 경계 구에 닿는 빛 가운데 점수(밝기 x 범위 창 x 거리 감쇠)가 큰 것부터 한도까지. 카메라를 보지 않아 카메라가 움직여도 고름이 그대로다.
//   범위 창은 구에서 빛에 가장 가까운 자리로 셈한다. 빛이 물체에서 멀어지면 화면의 기여와 함께 점수가 0 으로 가서, 빠지는 빛은 이미 보이지 않는 빛이다.
//   한도보다 많은 빛이 세게 닿으면 가장 약한 것이 빠지고, 순서가 바뀌는 자리에서는 밝기가 갈린다. (유니티 URP 포워드와 같다, 큰 물체는 나누는 것이 정석이다)
//==============================================================================
/**
 * @class
 * @private
 */
export class PointLightList {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { Map<number, object> } */ #recordTable; // 장면 빛 번호 → { pointLights, renderOrigin, shadowSlots, lightCount, values, serial, buffers, uploadedSerial, readSerial }.
	/** @private @type { number } */ #recordLimit; // 기억할 장면 빛 수. (한 프레임에 쓰는 빛 묶음이 더 많으면 는다)
	/** @private @type { Set<number> } */ #droppedIds; // 자리가 모자라 버린 장면 빛 번호. (다시 읽으면 자리가 모자란 것이다)
	/** @private @type { number } */ #readSerial; // 칸을 읽을 때마다 오르는 번호.
	/** @private @type { object | null } */ #boundRecord; // 지금 바인딩 자리에 블록을 묶은 장면 빛의 칸.
	/** @private @type { number } */ #serial; // 칸을 다시 쓸 때마다 오르는 번호.
	/** @private @type { Float32Array | null } */ #blockValues; // 블록 하나를 올릴 칸. (처음 올릴 때 짓는다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#recordTable = new System.Map();
		this.#recordLimit = POINT_LIGHT_RECORD_LIMIT;
		this.#droppedIds = new System.Set();
		this.#readSerial = 0;
		this.#boundRecord = null;
		this.#serial = 0;
		this.#blockValues = null;
	}

	//==============================================================================
	// 지우기.
	//==============================================================================
	destroy() {
		for (const record of this.#recordTable.values()) {
			this.#deleteBuffers(record);
		}
		this.#recordTable.clear();
		this.#droppedIds.clear();
		this.#boundRecord = null;
	}

	//==============================================================================
	// 묶음 잊기. (프레임 시작과 단계 콜백 뒤, 다른 코드가 같은 자리에 묶었을 수 있다)
	//==============================================================================
	forgetBinding() {
		this.#boundRecord = null;
	}

	//==============================================================================
	// 장면 빛의 칸 읽기. (점광, 렌더 원점, 점광 그림자의 칸이 바뀌었으면 고르기에 쓸 값을 다시 쓴다)
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { Array<number> } renderOrigin - 렌더 원점.
	 * @param { Array<object> | null } shadowLights - 점광 그림자를 받는 빛. ({ lightIndex } 의 배열, 자리가 칸 번호, 없으면 null)
	 * @returns { object } 장면 빛의 칸. (serial 이 같으면 값도 같다)
	 */
	readRecord(lightEnvironment, renderOrigin, shadowLights) {
		let record = this.#recordTable.get(lightEnvironment.getId());
		if (record === undefined) {
			this.#reserveRecord(lightEnvironment.getId());
			record = { pointLights: null, renderOrigin: [0, 0, 0], shadowSlots: [], lightCount: 0, values: new System.Float64Array(0), serial: 0, buffers: [null, null], uploadedSerial: 0, readSerial: 0 };
			this.#recordTable.set(lightEnvironment.getId(), record);
		}
		this.#readSerial += 1;
		record.readSerial = this.#readSerial;
		const pointLights = lightEnvironment.getPointLights();
		const shadowSlotCount = shadowLights !== null ? shadowLights.length : 0;
		let isSame = record.pointLights === pointLights && record.shadowSlots.length === shadowSlotCount;
		for (let axis = 0; axis < 3; ++axis) {
			isSame = isSame && record.renderOrigin[axis] === renderOrigin[axis];
		}
		for (let slot = 0; slot < shadowSlotCount && isSame; ++slot) {
			isSame = record.shadowSlots[slot] === shadowLights[slot].lightIndex;
		}
		if (isSame) {
			return record;
		}
		record.pointLights = pointLights;
		record.shadowSlots.length = 0;
		for (let slot = 0; slot < shadowSlotCount; ++slot) {
			record.shadowSlots.push(shadowLights[slot].lightIndex);
		}
		for (let axis = 0; axis < 3; ++axis) {
			record.renderOrigin[axis] = renderOrigin[axis];
		}
		const lightCount = System.Math.min(pointLights.length, LIGHT_ENVIRONMENT_MAXIMUM_SCENE_POINT_LIGHTS);
		record.lightCount = lightCount;
		if (record.values.length < lightCount * LIGHT_VALUE_COUNT) {
			record.values = new System.Float64Array(lightCount * LIGHT_VALUE_COUNT);
		}
		const values = record.values;
		for (let lightIndex = 0; lightIndex < lightCount; ++lightIndex) {
			const pointLight = pointLights[lightIndex];
			const offset = lightIndex * LIGHT_VALUE_COUNT;
			const isSpot = pointLight.direction !== null;
			for (let axis = 0; axis < 3; ++axis) {
				values[offset + axis] = pointLight.position[axis] - renderOrigin[axis];
				values[offset + LIGHT_VALUE_DIRECTION + axis] = isSpot ? pointLight.direction[axis] : 0;
			}
			values[offset + LIGHT_VALUE_RANGE] = pointLight.range;
			values[offset + LIGHT_VALUE_STRENGTH] = (System.Math.abs(pointLight.color[0]) * 0.2126 + System.Math.abs(pointLight.color[1]) * 0.7152 + System.Math.abs(pointLight.color[2]) * 0.0722) * System.Math.abs(pointLight.intensity);
			values[offset + LIGHT_VALUE_DECAY] = pointLight.decay;
			values[offset + LIGHT_VALUE_RANGE_EXPONENT] = pointLight.rangeExponent;
			values[offset + LIGHT_VALUE_IS_SPOT] = isSpot && pointLight.outerConeAngle < System.Math.PI * 0.5 ? 1 : 0; // 반구보다 넓은 원뿔은 거르지 않는다.
			values[offset + LIGHT_VALUE_CONE_COSINE] = System.Math.cos(pointLight.outerConeAngle);
			values[offset + LIGHT_VALUE_CONE_SINE] = System.Math.sin(pointLight.outerConeAngle);
			values[offset + LIGHT_VALUE_IS_BAKED] = pointLight.bakeMode === LightBakeMode.baked ? 1 : 0;
		}
		this.#serial += 1;
		record.serial = this.#serial;
		return record;
	}

	//==============================================================================
	// 새 칸의 자리 비우기. (꽉 찼으면 가장 오래 읽지 않은 칸을 버린다)
	// - 버린 장면 빛이 다시 오면 번갈아 쓰는 빛 묶음이 자리보다 많은 것이라 자리를 늘린다. (재질마다 빛 묶음이 있는 모형, 늘리지 않으면 프레임마다 버리고 다시 짓는다)
	//==============================================================================
	/**
	 * @param { number } lightEnvironmentId - 새로 넣을 장면 빛 번호.
	 * @private
	 */
	#reserveRecord(lightEnvironmentId) {
		if (this.#droppedIds.delete(lightEnvironmentId)) {
			this.#recordLimit = System.Math.max(this.#recordLimit, this.#recordTable.size * 2);
		}
		if (this.#recordTable.size < this.#recordLimit) {
			return;
		}
		let oldestId = -1;
		let oldestRecord = null;
		for (const [id, record] of this.#recordTable) {
			if (oldestRecord === null || record.readSerial < oldestRecord.readSerial) {
				oldestId = id;
				oldestRecord = record;
			}
		}
		this.#deleteBuffers(oldestRecord);
		this.#recordTable.delete(oldestId);
		this.#droppedIds.add(oldestId);
		if (this.#droppedIds.size > POINT_LIGHT_DROPPED_MAXIMUM) {
			this.#droppedIds.delete(this.#droppedIds.values().next().value);
		}
	}

	//==============================================================================
	// 장면 빛의 블록 묶기. (값이 바뀌었으면 먼저 올린다, 빛이 한 블록에 다 들면 두 자리에 같은 버퍼를 묶는다)
	//==============================================================================
	/**
	 * @param { object } record - readRecord 의 칸.
	 */
	bind(record) {
		if (this.#boundRecord === record && record.uploadedSerial === record.serial) {
			return;
		}
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (record.uploadedSerial !== record.serial) {
			record.uploadedSerial = record.serial;
			this.#uploadPage(record, 0);
			if (record.lightCount > POINT_LIGHT_PAGE_SIZE) {
				this.#uploadPage(record, 1);
			}
		}
		webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, POINT_LIGHT_PAGE_BINDINGS[0], record.buffers[0]);
		webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, POINT_LIGHT_PAGE_BINDINGS[1], record.lightCount > POINT_LIGHT_PAGE_SIZE ? record.buffers[1] : record.buffers[0]);
		this.#boundRecord = record;
	}

	//==============================================================================
	// 블록 하나 올리기. (버퍼를 통째로 새 자료로 바꿔 GPU 가 읽는 값을 고치지 않는다)
	//==============================================================================
	/**
	 * @param { object } record - 장면 빛의 칸.
	 * @param { number } page - 블록 번호. (0 이나 1)
	 * @private
	 */
	#uploadPage(record, page) {
		const webGL2RenderingContext = this.#webGL2RenderingContext;
		if (this.#blockValues === null) {
			this.#blockValues = new System.Float32Array(POINT_LIGHT_PAGE_SIZE * POINT_LIGHT_FLOAT_COUNT);
		}
		const blockValues = this.#blockValues;
		blockValues.fill(0);
		const firstLight = page * POINT_LIGHT_PAGE_SIZE;
		const lightEnd = System.Math.min(record.lightCount, firstLight + POINT_LIGHT_PAGE_SIZE);
		for (let lightIndex = firstLight; lightIndex < lightEnd; ++lightIndex) {
			const pointLight = record.pointLights[lightIndex];
			const offset = (lightIndex - firstLight) * POINT_LIGHT_FLOAT_COUNT;
			for (let axis = 0; axis < 3; ++axis) {
				blockValues[offset + axis] = pointLight.position[axis] - record.renderOrigin[axis];
				blockValues[offset + 4 + axis] = pointLight.color[axis] * pointLight.intensity;
			}
			blockValues[offset + 3] = pointLight.range;
			blockValues[offset + 7] = pointLight.decay;
			blockValues[offset + 8] = pointLight.rangeExponent;
			blockValues[offset + 9] = pointLight.wrap;
			let spotValue = (record.shadowSlots.indexOf(lightIndex) + 1) * 2;
			if (pointLight.direction !== null) {
				const outerCosine = System.Math.cos(pointLight.outerConeAngle);
				const coneScale = 1 / System.Math.max(0.001, System.Math.cos(System.Math.min(pointLight.innerConeAngle, pointLight.outerConeAngle)) - outerCosine);
				blockValues[offset + 10] = coneScale;
				blockValues[offset + 11] = -outerCosine * coneScale;
				for (let axis = 0; axis < 3; ++axis) {
					blockValues[offset + 12 + axis] = pointLight.direction[axis];
				}
				spotValue += 1;
			}
			blockValues[offset + 15] = spotValue;
		}
		if (record.buffers[page] === null) {
			record.buffers[page] = webGL2RenderingContext.createBuffer();
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, record.buffers[page]);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.UNIFORM_BUFFER, blockValues, webGL2RenderingContext.DYNAMIC_DRAW);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, null);
	}

	//==============================================================================
	// 장면 빛 칸의 버퍼 지우기.
	//==============================================================================
	/**
	 * @param { object } record - 장면 빛의 칸.
	 * @private
	 */
	#deleteBuffers(record) {
		for (let page = 0; page < record.buffers.length; ++page) {
			if (record.buffers[page] !== null) {
				this.#webGL2RenderingContext.deleteBuffer(record.buffers[page]);
				record.buffers[page] = null;
			}
		}
		record.uploadedSerial = 0;
		if (this.#boundRecord === record) {
			this.#boundRecord = null;
		}
	}

	//==============================================================================
	// 지은 프로그램이 빛 번호 목록을 도는지 보고 블록 자리 묶기. (짓기를 끝낸 뒤 한 번)
	//==============================================================================
	/**
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
	 * @param { ShaderProgram } shaderProgram - 지은 프로그램.
	 * @returns { boolean } 빛 번호 목록을 도는 프로그램이면 true.
	 */
	static bindProgramBlocks(webGL2RenderingContext, shaderProgram) {
		if (shaderProgram.getUniformLocation(POINT_LIGHT_LIST_UNIFORM_NAME) === null) {
			return false;
		}
		for (let page = 0; page < POINT_LIGHT_PAGE_NAMES.length; ++page) {
			const blockIndex = webGL2RenderingContext.getUniformBlockIndex(shaderProgram.getProgram(), POINT_LIGHT_PAGE_NAMES[page]);
			if (blockIndex !== webGL2RenderingContext.INVALID_INDEX) {
				webGL2RenderingContext.uniformBlockBinding(shaderProgram.getProgram(), blockIndex, POINT_LIGHT_PAGE_BINDINGS[page]);
			}
		}
		return true;
	}

	//==============================================================================
	// 경계 구에 걸 빛 고르기. (점수가 큰 것부터 한도까지, 고른 번호는 readSelectedIndices 에 오름차순)
	//==============================================================================
	/**
	 * @param { object } record - readRecord 의 칸.
	 * @param { number } sphereX - 구의 가운데 x. (렌더 원점을 뺀 자리)
	 * @param { number } sphereY - 구의 가운데 y.
	 * @param { number } sphereZ - 구의 가운데 z.
	 * @param { number } sphereRadius - 구의 반지름.
	 * @param { number } limit - 고를 수의 한도. (0 ~ LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS)
	 * @param { boolean } isBoundsTrusted - 경계를 믿는지. (false 면 닿지 않아 보이는 빛도 남는 자리에 넣는다)
	 * @param { boolean } isBakedSkipped - 직접까지 구운 빛을 뺄지. (구운 것을 받는 그리기)
	 * @returns { number } 고른 수.
	 */
	static selectPointLights(record, sphereX, sphereY, sphereZ, sphereRadius, limit, isBoundsTrusted, isBakedSkipped) {
		const values = record.values;
		const valueEnd = record.lightCount * LIGHT_VALUE_COUNT;
		let selectedCount = 0;
		let weakestSlot = -1; // 자리가 다 찬 뒤 가장 약한 것의 자리.
		if (limit <= 0) {
			return 0;
		}
		for (let offset = 0; offset < valueEnd; offset += LIGHT_VALUE_COUNT) {
			const deltaX = sphereX - values[offset];
			const deltaY = sphereY - values[offset + 1];
			const deltaZ = sphereZ - values[offset + 2];
			const squaredDistance = deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ;
			const range = values[offset + LIGHT_VALUE_RANGE];
			let isReached = true;
			if (range > 0) {
				const reach = (range + sphereRadius) * POINT_LIGHT_REACH_SCALE + POINT_LIGHT_REACH_MARGIN;
				if (squaredDistance >= reach * reach) {
					if (isBoundsTrusted) {
						continue;
					}
					isReached = false;
				}
			}
			if (isBakedSkipped && values[offset + LIGHT_VALUE_IS_BAKED] !== 0) {
				continue;
			}
			const strength = values[offset + LIGHT_VALUE_STRENGTH];
			if (!(strength > 0)) {
				continue;
			}
			if (isReached && values[offset + LIGHT_VALUE_IS_SPOT] !== 0) {
				// 원뿔과 구. (원뿔 옆면까지의 거리가 반지름보다 크거나 빛의 뒤쪽이면 닿지 않는다)
				const along = deltaX * values[offset + LIGHT_VALUE_DIRECTION] + deltaY * values[offset + LIGHT_VALUE_DIRECTION + 1] + deltaZ * values[offset + LIGHT_VALUE_DIRECTION + 2];
				const across = System.Math.sqrt(System.Math.max(0, squaredDistance - along * along));
				const reach = sphereRadius * POINT_LIGHT_REACH_SCALE + POINT_LIGHT_REACH_MARGIN;
				if (along < -reach || across * values[offset + LIGHT_VALUE_CONE_COSINE] - along * values[offset + LIGHT_VALUE_CONE_SINE] > reach) {
					if (isBoundsTrusted) {
						continue;
					}
					isReached = false;
				}
			}
			let window = 1;
			if (range > 0) {
				const nearestRatio = System.Math.max(0, System.Math.sqrt(squaredDistance) - sphereRadius) / range;
				const exponent = values[offset + LIGHT_VALUE_RANGE_EXPONENT];
				const powered = exponent === 4 ? nearestRatio * nearestRatio * nearestRatio * nearestRatio : System.Math.pow(nearestRatio, exponent);
				window = System.Math.max(0, 1 - powered);
				window *= window;
			}
			if (!isReached) {
				window = POINT_LIGHT_UNREACHED_WINDOW * System.Math.min(1, window + POINT_LIGHT_UNREACHED_WINDOW);
			}
			const decay = values[offset + LIGHT_VALUE_DECAY];
			const squaredAverageDistance = squaredDistance + sphereRadius * sphereRadius;
			const attenuation = decay === 2 ? squaredAverageDistance : (decay > 0 ? System.Math.pow(squaredAverageDistance, decay * 0.5) : 1);
			const score = strength * window / System.Math.max(attenuation, 0.01);
			if (!(score >= 0)) {
				continue; // 자리나 값이 수가 아닌 빛은 고르지 않는다.
			}
			if (selectedCount < limit) {
				SELECTED_INDICES[selectedCount] = offset / LIGHT_VALUE_COUNT;
				SELECTED_SCORES[selectedCount] = score;
				selectedCount += 1;
			}
			else if (score > SELECTED_SCORES[weakestSlot]) {
				// 빠진 자리를 앞으로 당겨 번호 차례를 지킨다.
				for (let slot = weakestSlot; slot < selectedCount - 1; ++slot) {
					SELECTED_INDICES[slot] = SELECTED_INDICES[slot + 1];
					SELECTED_SCORES[slot] = SELECTED_SCORES[slot + 1];
				}
				SELECTED_INDICES[selectedCount - 1] = offset / LIGHT_VALUE_COUNT;
				SELECTED_SCORES[selectedCount - 1] = score;
			}
			else {
				continue;
			}
			if (selectedCount === limit) {
				weakestSlot = 0;
				for (let slot = 1; slot < selectedCount; ++slot) {
					if (SELECTED_SCORES[slot] <= SELECTED_SCORES[weakestSlot]) {
						weakestSlot = slot;
					}
				}
			}
		}
		return selectedCount;
	}

	//==============================================================================
	// 마지막으로 고른 빛 번호 읽기. (앞의 고른 수만, 다음 고르기가 덮어쓴다)
	//==============================================================================
	/**
	 * @returns { Int32Array } 고른 빛 번호. (오름차순)
	 */
	static readSelectedIndices() {
		return SELECTED_INDICES;
	}

	//==============================================================================
	// 마지막으로 고른 빛 번호를 vec4 하나에 담기. (번호 둘씩 float 하나, 빈 자리는 POINT_LIGHT_INDEX_NONE)
	//==============================================================================
	/**
	 * @param { Float32Array | Array<number> } target - 쓸 곳.
	 * @param { number } offset - 쓸 첫 칸.
	 * @param { number } selectedCount - 고른 수.
	 */
	static writeSelectedList(target, offset, selectedCount) {
		for (let pairIndex = 0; pairIndex < 4; ++pairIndex) {
			const first = pairIndex * 2 < selectedCount ? SELECTED_INDICES[pairIndex * 2] : POINT_LIGHT_INDEX_NONE;
			const second = pairIndex * 2 + 1 < selectedCount ? SELECTED_INDICES[pairIndex * 2 + 1] : POINT_LIGHT_INDEX_NONE;
			target[offset + pairIndex] = first + second * POINT_LIGHT_INDEX_SCALE;
		}
	}

	//==============================================================================
	// 마지막으로 고른 빛을 옛 유니폼 여덟 칸에 놓을 자리 정하기. (점광 그림자의 칸 번호를 유니폼 자리로 찾는 프로그램용)
	// - 그림자를 받는 빛은 제 번호의 자리에, 나머지는 그림자 칸이 없는 자리에 차례로 놓는다. 자리가 모자라면 뒤의 것을 뺀다.
	//==============================================================================
	/**
	 * @param { Int32Array } placedIndices - 쓸 곳. (자리마다 빛 번호, 빈 자리는 -1, 여덟 칸)
	 * @param { number } selectedCount - 고른 수.
	 * @param { Array<number> } shadowSlots - 그림자를 받는 빛 번호. (readRecord 의 shadowSlots)
	 */
	static writePlacedIndices(placedIndices, selectedCount, shadowSlots) {
		placedIndices.fill(-1);
		for (let slot = 0; slot < selectedCount; ++slot) {
			const lightIndex = SELECTED_INDICES[slot];
			if (lightIndex < placedIndices.length && shadowSlots.includes(lightIndex)) {
				placedIndices[lightIndex] = lightIndex;
			}
		}
		let place = 0;
		for (let slot = 0; slot < selectedCount; ++slot) {
			const lightIndex = SELECTED_INDICES[slot];
			if (lightIndex < placedIndices.length && shadowSlots.includes(lightIndex)) {
				continue;
			}
			while (place < placedIndices.length && shadowSlots.includes(place)) {
				place += 1;
			}
			if (place >= placedIndices.length) {
				return;
			}
			placedIndices[place] = lightIndex;
			place += 1;
		}
	}
}
