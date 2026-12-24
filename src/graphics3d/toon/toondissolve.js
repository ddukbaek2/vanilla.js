//==============================================================================
// 툰 디졸브. (안쪽용, 녹아 사라지거나 나타나는 그리기의 셰이더 조각과 유니폼 값, 몸, 바깥선 껍데기, 그림자 깊이, 선의 판 네 프로그램이 같은 글과 같은 값을 쓴다, 메시 꼴 Lit 과 Unlit 의 몸과 그림자 깊이도 같다)
// - 디졸브 값 v 는 그리기 꼴 dissolveMode 대로 읽는다. mask 는 컨트롤 텍스처 A, uv 는 dot(uv - 원점, 방향) / dot(방향, 방향), position 은 모형 자리로 같은 셈이다.
//   여기에 (값 잡음 - 0.5) x 잡음 세기를 더한다. 잡음 자리는 mask 와 uv 면 그 텍스처 좌표, position 이면 모형 자리에 잡음 배를 곱한 것이다.
// - 남김 k = smoothstep(진행 - 부드러움, 진행 + 부드러움, v). 불투명한 그리기와 그림자 깊이, 선의 판은 k < 0.5 면 버리고, 비치는 그리기의 몸과 바깥선은 불투명도에 k 를 곱한다. (k 가 0 인 화소는 버린다, 깊이 먼저 그리기가 녹은 자리에 깊이를 남기지 않게)
// - 경계 e = 1 - smoothstep(진행, 진행 + 경계 폭, v). 바탕색을 디졸브 색 쪽으로 e 만큼 섞고, 빛남에 디졸브 색 x 경계 빛남 x e 를 더한다. (몸만)
// - 진행 0 은 하나도 녹지 않는다. (갈래를 넣지 않은 프로그램으로 그린다) 진행 1 은 v 와 상관없이 모두 녹는다.
// - 모형 자리와 텍스처 좌표는 꼭짓점 어트리뷰트 그대로다. (모프, 머티리얼 정점 조각, 뼈대, 모형 행렬을 걸기 전의 처음 자리) 움직이는 모형에서도 무늬가 표면에 붙어 있고, 네 프로그램의 녹은 경계가 맞는다.
//   바깥선 껍데기의 어트리뷰트 자리도 밀기 전의 몸 자리다.
// - lilToon Dissolve (https://lilxyzw.github.io/lilToon/ja_JP/advanced/dissolve.html) "出現・退場アニメーションや変身エフェクト、部分的に溶ける表現"
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { ToonDissolveMode } from "./toonmaterial.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DISSOLVE_MODE_MASK = 1; // dissolveSettings.x 의 값. (컨트롤 텍스처 A)
const DISSOLVE_MODE_UV = 2; // 텍스처 좌표.
const DISSOLVE_MODE_POSITION = 3; // 모형 자리.
const DEFAULT_COLOR = System.Object.freeze([1, 1, 1]); // 경계 색 기본값. (sRGB)
const DEFAULT_ORIGIN = System.Object.freeze([0, 0, 0]); // 원점 기본값.
const DEFAULT_DIRECTION = System.Object.freeze([0, 1, 0]); // 방향 기본값. (길이가 v 0 에서 1 까지의 거리)
const IDENTITY_UV_TRANSFORM = System.Object.freeze([0, 0, 1, 1]);

// 디졸브 유니폼. (vec4 여섯, 값 자리는 writeDissolveUniformValues)
export const DISSOLVE_UNIFORM_NAMES = System.Object.freeze(["dissolveSettings", "dissolveColor", "dissolveOrigin", "dissolveDirection", "dissolveUvTransform", "dissolveOptions"]);
export const DISSOLVE_UNIFORM_FLOAT_COUNT = 24;
export const DISSOLVE_SHAPE_FLOAT_COUNT = 16; // 녹는 자리를 정하는 값의 수. (그림자 캐시가 견준다, writeDissolveShapeValues)

// 디졸브 정점 셰이더 글. (main 앞에 두는 선언과 main 안의 셈, 네 프로그램이 같다)
export const DISSOLVE_VERTEX_HEAD_GLSL = "// 디졸브가 읽는 모형의 처음 자리와 텍스처 좌표. (모프, 정점 조각, 뼈대를 걸기 전)\nout vec2 dissolveUv;\nout vec3 dissolvePosition;\n";
export const DISSOLVE_VERTEX_BODY_GLSL = "\tdissolveUv = vertexUv.xy;\n\tdissolvePosition = vertexPosition;\n";

// 디졸브 조각 셰이더 글. (controlTexture 샘플러 선언 뒤에 둔다, 몸은 이미 선언한 것을, 나머지 셋은 DISSOLVE_SAMPLER_GLSL 을 쓴다)
// - 값 잡음은 정수 해시를 격자 모서리마다 하나씩 읽어 섞은 것이다. (텍스처 좌표는 네 모서리, 모형 자리는 세 축이라 여덟 모서리)
export const DISSOLVE_SAMPLER_GLSL = "// 컨트롤 텍스처. (A 가 디졸브 마스크, 몸과 같은 유닛, 주지 않은 그리기는 흰 텍스처)\nuniform sampler2D controlTexture;\n";
export const DISSOLVE_FRAGMENT_GLSL = `in vec2 dissolveUv;
in vec3 dissolvePosition;
// 디졸브 꼴. (x 모드 1 마스크 2 텍스처 좌표 3 모형 자리, y 진행, z 경계 폭, w 부드러움)
uniform vec4 dissolveSettings;
// 디졸브 색. (rgb sRGB 경계 색, a 경계 빛남)
uniform vec4 dissolveColor;
// 디졸브 원점. (xyz 원점, w 잡음 세기)
uniform vec4 dissolveOrigin;
// 디졸브 방향. (xyz 방향, 길이가 0 에서 1 까지의 거리, w 잡음 배)
uniform vec4 dissolveDirection;
// 마스크의 텍스처 좌표 옮김. (몸의 uvTransform)
uniform vec4 dissolveUvTransform;
// 디졸브 고르기. (x 마스크의 상자 투영 배, 0 이면 끔, y 비치는 그리기면 1)
uniform vec4 dissolveOptions;
// 격자 모서리의 값. (0 ~ 1, 정수 해시)
float readDissolveHash(highp ivec3 cell) {
	highp uint hash = uint(cell.x) * 3331601891u ^ uint(cell.y) * 2163621203u ^ uint(cell.z) * 3527987513u;
	hash = (hash ^ (hash >> 16u)) * 2728278173u;
	hash = (hash ^ (hash >> 15u)) * 2845210691u;
	hash ^= hash >> 16u;
	return float(hash >> 8u) / 16777215.0;
}
// 값 잡음. (0 ~ 1, 격자 모서리의 값을 부드럽게 섞는다, 모형 자리만 셋째 축도 섞는다)
float readDissolveNoise(vec3 point) {
	vec3 cellPosition = floor(point);
	vec3 blend = point - cellPosition;
	blend = blend * blend * (3.0 - 2.0 * blend);
	highp ivec3 cell = ivec3(cellPosition);
	float value = mix(mix(readDissolveHash(cell), readDissolveHash(cell + ivec3(1, 0, 0)), blend.x), mix(readDissolveHash(cell + ivec3(0, 1, 0)), readDissolveHash(cell + ivec3(1, 1, 0)), blend.x), blend.y);
	if (dissolveSettings.x > 2.5) {
		float upperValue = mix(mix(readDissolveHash(cell + ivec3(0, 0, 1)), readDissolveHash(cell + ivec3(1, 0, 1)), blend.x), mix(readDissolveHash(cell + ivec3(0, 1, 1)), readDissolveHash(cell + ivec3(1, 1, 1)), blend.x), blend.y);
		value = mix(value, upperValue, blend.z);
	}
	return value;
}
// 디졸브 값. (작은 곳부터 녹는다)
float readDissolveValue() {
	vec3 point = dissolveSettings.x > 2.5 ? dissolvePosition : vec3(dissolveUv, 0.0);
	float value = 0.0;
	if (dissolveSettings.x < 1.5) {
		// 마스크: 컨트롤 텍스처의 다른 채널과 같은 텍스처 좌표로 A 를 읽는다. (상자 투영도 같은 셈, 시차는 보는 쪽에 따라 달라 넣지 않는다)
		vec2 maskUv = dissolveUv;
		if (dissolveOptions.x > 0.0) {
			vec3 localFace = abs(cross(dFdx(dissolvePosition), dFdy(dissolvePosition)));
			localFace += vec3(0.002, 0.001, 0.0) * (localFace.x + localFace.y + localFace.z);
			maskUv = (localFace.x >= localFace.y && localFace.x >= localFace.z ? dissolvePosition.zy : (localFace.y >= localFace.z ? dissolvePosition.xz : dissolvePosition.xy)) * dissolveOptions.x;
		}
		maskUv = maskUv * dissolveUvTransform.zw + dissolveUvTransform.xy;
		point = vec3(maskUv, 0.0);
		value = texture(controlTexture, maskUv).a;
	}
	else {
		value = dot(point - dissolveOrigin.xyz, dissolveDirection.xyz) / dot(dissolveDirection.xyz, dissolveDirection.xyz);
	}
	if (dissolveOrigin.w > 0.0) {
		value += (readDissolveNoise(point * dissolveDirection.w) - 0.5) * dissolveOrigin.w;
	}
	return value;
}
// 녹은 화소를 버리고 불투명도에 곱할 남김을 돌려준다. (불투명한 그리기는 남김 0.5 에서 끊어 1, 비치는 그리기는 남김 그대로, 진행 1 은 모두 녹는다)
float applyDissolve(float value) {
	float feather = max(dissolveSettings.w, 0.00001);
	float kept = dissolveSettings.y >= 1.0 ? 0.0 : smoothstep(dissolveSettings.y - feather, dissolveSettings.y + feather, value);
	// 문턱을 먼저 고른다. (유니폼으로 가른 조건 안의 버리기 문을 통째로 빠뜨리는 드라이버가 있다, 갤럭시 폴드3 의 Adreno 660)
	float discardLimit = dissolveOptions.y > 0.5 ? 0.0 : 0.5;
	if (kept <= 0.0 || kept < discardLimit) {
		discard;
	}
	return dissolveOptions.y > 0.5 ? kept : 1.0;
}
// 경계 몫. (진행에서 1, 진행 + 경계 폭에서 0)
float readDissolveEdge(float value) {
	return dissolveSettings.z > 0.0 ? 1.0 - smoothstep(dissolveSettings.y, dissolveSettings.y + dissolveSettings.z, value) : 0.0;
}
`;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 유한한 수면 그 값, 아니면 기본값.
//==============================================================================
/**
 * @param { any } value - 그리기 꼴의 값.
 * @param { number } defaultValue - 기본값.
 * @returns { number } 쓸 값.
 */
function readFiniteNumber(value, defaultValue) {
	return typeof value === "number" && System.Number.isFinite(value) ? value : defaultValue;
}

//==============================================================================
// 앞 count 칸이 모두 유한한 수인 목록이면 그것, 아니면 기본값.
//==============================================================================
/**
 * @param { ArrayLike<number> | undefined | null } list - 그리기 꼴의 목록.
 * @param { number } count - 읽을 칸 수.
 * @param { ArrayLike<number> } defaultList - 기본값.
 * @returns { ArrayLike<number> } 쓸 목록.
 */
function readFiniteNumbers(list, count, defaultList) {
	if (list === undefined || list === null || typeof list.length !== "number" || list.length < count) {
		return defaultList;
	}
	for (let index = 0; index < count; ++index) {
		if (typeof list[index] !== "number" || !System.Number.isFinite(list[index])) {
			return defaultList;
		}
	}
	return list;
}

//==============================================================================
// 디졸브를 받는 재질인지. (툰 재질과 재질 없는 그리기는 늘, 셰이더를 든 재질은 그 셰이더가 재질 키워드 dissolve 를 갖췄을 때, LitMaterial 과 UnlitMaterial 이 갖췄다)
//==============================================================================
/**
 * @param { MaterialBase | null | undefined } material - 재질.
 * @returns { boolean } 받으면 true.
 */
export function isDissolvableMaterial(material) {
	const shader = material !== undefined && material !== null ? material.getShader() : null;
	return shader === null || shader.readMaterialKeywordBit("dissolve") !== 0;
}

//==============================================================================
// 디졸브 모드 번호. (끔 0, 마스크 1, 텍스처 좌표 2, 모형 자리 3, 디졸브를 갖추지 않은 셰이더의 재질이면 0)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 모드 번호.
 */
export function readDissolveModeIndex(options) {
	const dissolveMode = options.dissolveMode;
	if (dissolveMode === undefined || dissolveMode === null || dissolveMode === ToonDissolveMode.none || !isDissolvableMaterial(options.material)) {
		return 0;
	}
	switch (dissolveMode) {
		case ToonDissolveMode.mask: {
			return DISSOLVE_MODE_MASK;
		}
		case ToonDissolveMode.uv: {
			return DISSOLVE_MODE_UV;
		}
		case ToonDissolveMode.position: {
			return DISSOLVE_MODE_POSITION;
		}
		default: {
			return 0;
		}
	}
}

//==============================================================================
// 디졸브 진행. (0 ~ 1 로 자름, 모드를 껐거나 수가 아니면 0, 0 보다 크면 디졸브 갈래로 그린다)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { number } 0 ~ 1 의 진행.
 */
export function readDissolveAmount(options) {
	return readDissolveModeIndex(options) !== 0 ? System.Math.max(0, System.Math.min(1, readFiniteNumber(options.dissolveAmount, 0))) : 0;
}

//==============================================================================
// 디졸브 마스크가 읽을 컨트롤 텍스처. (mask 모드에 controlTexture 를 준 그리기만, 아니면 null 이라 흰 텍스처)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { WebGLTexture | null } 컨트롤 텍스처.
 */
export function readDissolveMaskTexture(options) {
	return readDissolveModeIndex(options) === DISSOLVE_MODE_MASK && options.controlTexture !== undefined && options.controlTexture !== null ? options.controlTexture : null;
}

//==============================================================================
// 디졸브 유니폼 값 쓰기. (DISSOLVE_UNIFORM_NAMES 차례의 vec4 여섯, 디졸브를 켠 그리기만 부른다)
// - 방향의 길이가 0 이면 기본 방향이다. uv 모드는 원점과 방향의 x, y 만 쓴다. (z 는 0)
// - 마스크의 텍스처 좌표 옮김과 상자 투영 배는 mask 모드만 그 값이다. (아니면 기본값이라 바뀌어도 그림자를 다시 그리지 않는다)
//==============================================================================
/**
 * @param { Float64Array | Float32Array | Array<number> } values - 쓸 칸. (DISSOLVE_UNIFORM_FLOAT_COUNT)
 * @param { object } options - 그리기 꼴.
 * @param { boolean } isTransparent - 비치는 그리기인지. (몸과 바깥선의 불투명도에 남김을 곱한다)
 */
export function writeDissolveUniformValues(values, options, isTransparent) {
	const modeIndex = readDissolveModeIndex(options);
	const color = readFiniteNumbers(options.dissolveColor, 3, DEFAULT_COLOR);
	const isPlanar = modeIndex !== DISSOLVE_MODE_POSITION;
	const isMasked = modeIndex === DISSOLVE_MODE_MASK;
	const origin = readFiniteNumbers(options.dissolveOrigin, isPlanar ? 2 : 3, DEFAULT_ORIGIN);
	let direction = readFiniteNumbers(options.dissolveDirection, isPlanar ? 2 : 3, DEFAULT_DIRECTION);
	if (direction[0] === 0 && direction[1] === 0 && (isPlanar || direction[2] === 0)) {
		direction = DEFAULT_DIRECTION;
	}
	const uvTransform = isMasked && options.uvTransform !== undefined && options.uvTransform !== null ? options.uvTransform : IDENTITY_UV_TRANSFORM;
	values[0] = modeIndex;
	values[1] = readDissolveAmount(options);
	values[2] = System.Math.max(0, readFiniteNumber(options.dissolveEdgeWidth, 0.05));
	values[3] = System.Math.max(0, readFiniteNumber(options.dissolveFeather, 0.01));
	values[4] = color[0];
	values[5] = color[1];
	values[6] = color[2];
	values[7] = System.Math.max(0, readFiniteNumber(options.dissolveEmission, 1));
	values[8] = origin[0];
	values[9] = origin[1];
	values[10] = isPlanar ? 0 : origin[2];
	values[11] = System.Math.max(0, readFiniteNumber(options.dissolveNoiseStrength, 0));
	values[12] = direction[0];
	values[13] = direction[1];
	values[14] = isPlanar ? 0 : direction[2];
	values[15] = readFiniteNumber(options.dissolveNoiseScale, 8);
	values[16] = uvTransform[0];
	values[17] = uvTransform[1];
	values[18] = uvTransform[2];
	values[19] = uvTransform[3];
	values[20] = isMasked ? System.Math.max(0, readFiniteNumber(options.boxProjectionScale, 0)) : 0;
	values[21] = isTransparent ? 1 : 0;
	values[22] = 0;
	values[23] = 0;
}

const SHAPE_VALUES = new System.Float64Array(DISSOLVE_UNIFORM_FLOAT_COUNT); // 다시 쓰는 칸. (writeDissolveShapeValues)

//==============================================================================
// 녹는 자리를 정하는 값 쓰기. (그림자 캐시가 드리우개의 모양이 바뀌었는지 견준다, 경계 폭과 색, 빛남은 그림자 모양에 닿지 않아 뺀다)
//==============================================================================
/**
 * @param { Float32Array | Float64Array | Array<number> } values - 쓸 칸. (DISSOLVE_SHAPE_FLOAT_COUNT)
 * @param { object } options - 그리기 꼴.
 */
export function writeDissolveShapeValues(values, options) {
	writeDissolveUniformValues(SHAPE_VALUES, options, false);
	values[0] = SHAPE_VALUES[0];
	values[1] = SHAPE_VALUES[1];
	values[2] = SHAPE_VALUES[3];
	values[3] = SHAPE_VALUES[20];
	for (let index = 0; index < 12; ++index) {
		values[4 + index] = SHAPE_VALUES[8 + index];
	}
}
