//==============================================================================
// 툰 텍스처 좌표의 움직임. (안쪽용, 그리기 꼴 uvMotion 의 셰이더 조각과 유니폼 값, 몸, 바깥선 껍데기, 알파 시험 그림자 깊이, 알파 시험 선의 판이 같은 글과 같은 값을 쓴다)
// - 배만 건 좌표 uv 에 돌림과 옮김을 건다: 중심 + cos(각 x m) x (uv - 중심) + sin(각 x m) x B (uv - 중심) + 옮김 x m. 옮김은 uvTransform 의 것이고 m 은 움직이기 앞의 좌표로 읽은 마스크의 R 이다. (주지 않으면 1)
// - B 는 두 축을 하나를 다른 하나로 돌리는 행렬이다. 축이 [1, 0, 0, 1] 이면 u' = cos u + sin v, v' = -sin u + cos v 다.
//   꼭짓점 좌표에 KHR_texture_transform 이 구워진 모형은 축에 그 옮김의 두 축을 주어 옮기기 앞의 좌표에서 돈 것과 같게 한다.
// - VRMC_materials_mtoon (https://github.com/vrm-c/vrm-specification/tree/master/specification/VRMC_materials_mtoon-1.0) "UV Animation": 마스크가 옮김과 돌림에 곱해지고, 중심은 (0.5, 0.5), 돌림 다음에 옮김이다.
//==============================================================================


//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const DEFAULT_PIVOT = System.Object.freeze([0.5, 0.5]); // 돌림의 중심 기본값.
const DEFAULT_AXES = System.Object.freeze([1, 0, 0, 1]); // 두 축 기본값. (U 축, V 축)

export const UV_MOTION_FLOAT_COUNT = 7; // 유니폼 값의 수. (uvMotion 셋, uvMotionBasis 넷)

// 텍스처 좌표를 움직이는 셰이더 글. (조각 셰이더, 정점 셰이더는 UV_MOTION_VERTEX_GLSL)
export const UV_MOTION_GLSL = `// 텍스처 좌표의 움직임. (x 돌림 라디안, yz 중심)
uniform vec3 uvMotion;
// 돌림이 쓰는 행렬의 두 줄. (xy 첫 줄, zw 둘째 줄)
uniform vec4 uvMotionBasis;
// 움직임의 마스크. (R 을 돌림과 옮김에 곱한다, 주지 않은 그리기는 흰 텍스처)
uniform sampler2D uvMotionMaskTexture;
vec2 applyUvMotion(vec2 uv, vec2 offset) {
	float amount = texture(uvMotionMaskTexture, uv).r;
	float angle = uvMotion.x * amount;
	vec2 centered = uv - uvMotion.yz;
	vec2 turned = vec2(dot(uvMotionBasis.xy, centered), dot(uvMotionBasis.zw, centered));
	return uvMotion.yz + centered * cos(angle) + turned * sin(angle) + offset * amount;
}
`;
export const UV_MOTION_VERTEX_GLSL = UV_MOTION_GLSL.replace("texture(uvMotionMaskTexture, uv).r", "textureLod(uvMotionMaskTexture, uv, 0.0).r");


//==============================================================================
// 유한한 수의 배열이면 그것, 아니면 기본값.
//==============================================================================
/**
 * @param { any } values - 꼴의 값.
 * @param { number } count - 있어야 하는 수.
 * @param { ReadonlyArray<number> } defaultValues - 기본값.
 * @returns { ReadonlyArray<number> } 값.
 */
function readFiniteValues(values, count, defaultValues) {
	if (values === undefined || values === null || !(values.length >= count)) {
		return defaultValues;
	}
	for (let index = 0; index < count; ++index) {
		if (!System.Number.isFinite(values[index])) {
			return defaultValues;
		}
	}
	return values;
}

//==============================================================================
// 그리기 꼴의 텍스처 좌표 움직임. (주지 않았거나 셰이더를 든 재질이면 null, 준 그리기만 그 갈래로 그린다)
//==============================================================================
/**
 * @param { object } options - 그리기 꼴.
 * @returns { object | null } { rotation, pivot, axes, maskTexture } (칸은 없을 수 있다)
 */
export function readUvMotion(options) {
	const uvMotion = options.uvMotion;
	const material = options.material;
	if (uvMotion === undefined || uvMotion === null || (material !== undefined && material !== null && material.getShader() !== null)) {
		return null;
	}
	return uvMotion;
}

//==============================================================================
// 움직임의 마스크 텍스처. (주지 않으면 null 이라 흰 텍스처)
//==============================================================================
/**
 * @param { object } uvMotion - readUvMotion 의 것.
 * @returns { WebGLTexture | null } 텍스처.
 */
export function readUvMotionMaskTexture(uvMotion) {
	return uvMotion.maskTexture !== undefined ? uvMotion.maskTexture : null;
}

//==============================================================================
// 유니폼 값 쓰기. (각, 중심 둘, 돌림이 쓰는 행렬 넷)
// - 두 축을 열로 둔 행렬 L 로 L x [[0, 1], [-1, 0]] x L 의 역행렬이다. 두 축이 나란해 역행렬이 없으면 기본 축이다.
//==============================================================================
/**
 * @param { Float64Array | Float32Array | Array<number> } values - 쓸 칸. (UV_MOTION_FLOAT_COUNT)
 * @param { object } uvMotion - readUvMotion 의 것.
 */
export function writeUvMotionUniformValues(values, uvMotion) {
	const pivot = readFiniteValues(uvMotion.pivot, 2, DEFAULT_PIVOT);
	let axes = readFiniteValues(uvMotion.axes, 4, DEFAULT_AXES);
	let determinant = axes[0] * axes[3] - axes[1] * axes[2];
	if (determinant === 0) {
		axes = DEFAULT_AXES;
		determinant = 1;
	}
	const mixed = (axes[0] * axes[1] + axes[2] * axes[3]) / determinant;
	values[0] = System.Number.isFinite(uvMotion.rotation) ? uvMotion.rotation : 0;
	values[1] = pivot[0];
	values[2] = pivot[1];
	values[3] = 0 - mixed;
	values[4] = (axes[0] * axes[0] + axes[2] * axes[2]) / determinant;
	values[5] = 0 - (axes[1] * axes[1] + axes[3] * axes[3]) / determinant;
	values[6] = mixed;
}
