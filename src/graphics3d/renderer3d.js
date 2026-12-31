//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { Vector3 } from "../base/vector3.js";
import { decodeStraightImage, isFileColorElement, runWithFileColors } from "../core/graphic/browsergraphiclimit.js";
import { WebGLStateCache } from "../core/graphic/webglstatecache.js";
import { CompressedTexture } from "../core/graphic/compressedtexture.js";
import { ColorSpace, readColorSpace, readEngineColorSpace } from "../core/graphic/colorspace.js";
import { isResponseSuccess } from "../resource/responsecheck.js";
import { JointBlockBuffer, JointBlockBufferPool } from "./jointblock.js";
import { SkinnedModel, MORPH_TARGET_MAXIMUM } from "./skinnedmodel.js";
import { TextureStreaming } from "./texturestreaming.js";
import { TextureQualityTracker, applyBoundTextureQuality, readTextureLevelCount, readTextureQuality, readRequestedTextureAnisotropy } from "./texturequality.js";
import { VERTEX_FLOAT_COUNT, SKIN_FLOAT_COUNT } from "./toon/meshbuilder.js";
import { ToonBufferUsage } from "./toon/toonmaterial.js";
import { BAKED_FILL_BIT, BAKED_SUN_BIT, LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS } from "./lightenvironment.js";
import { COMPARE_FUNCTION_LESS_EQUAL_INDEX } from "./stencilstate.js";
import { DrawRenderState } from "./drawrenderstate.js";


/**
 * @example <caption>카메라 상대로 프레임을 열고 이번 프레임의 카메라와 렌더 원점 읽기</caption>
 * import { Renderer3D, Camera3D, Vector3 } from "./vanilla.js";
 * const renderer = new Renderer3D(document.createElement("canvas").getContext("webgl2"));
 * const camera = new Camera3D();
 * camera.setPerspective(0.8, 0.1, 100);
 * camera.lookAt(Vector3.create(1000000, 2, 1000004), Vector3.create(1000000, 0, 1000000));
 * renderer.setCameraRelativeRendering(true);
 * renderer.beginFrameWithCamera(camera);
 * const frameCamera = renderer.getFrameCamera();
 * renderer.endFrame();
 * if (renderer.getRenderOrigin()[0] !== 1000000 || frameCamera.position[3] !== 1) {
 * 	throw new Error("unexpected render origin");
 * }
 */


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 프레임 블록의 바인딩 자리와 float 수. (모든 3D 프로그램이 같은 블록 하나를 읽는다, 지금 블록 꼴은 툰 셰이더의 ToonFrame, std140)
export const FRAME_BLOCK_BINDING = 2;
export const FRAME_BLOCK_FLOAT_COUNT = 176;
const FRAME_RING_SLOT_COUNT = 1; // 프레임 블록 장(유니폼 버퍼 하나)마다 칸 수. (하나면 장을 통째 bindBufferBase 로 묶어 멈춘 장면의 GL 호출이 값마다 버퍼를 짓던 꼴과 같다, 여럿이면 칸을 bindBufferRange 로 고른다)
// - 칸 여덟(UNIFORM_BUFFER_OFFSET_ALIGNMENT 맞춤, 패스마다 다른 자리를 bindBufferRange)으로 재 보니 멈춘 로비와 인스턴스 버퍼 장면의 GPU 프로세스 가운데가 0.1 ~ 0.4 ms 늘어 하나로 둔다. (헤드리스 크롬, 맥미니, 2026-11-28)
const FRAME_RING_LATENCY = 8; // 장을 다시 쓰기 전에 아무 칸도 안 쓰고 지나야 할 beginFrame 수. (GPU 가 아직 읽는 장을 고치지 않는다, 그림자와 선의 판까지 화면 한 장에 beginFrame 이 둘셋이라 화면 세 장 남짓)
export const ZERO_RENDER_ORIGIN = System.Object.freeze([0, 0, 0]); // 카메라 상대가 아닌 패스의 렌더 원점. (월드 원점)

// 어트리뷰트 자리. (모든 3D 프로그램이 같은 자리를 쓴다, 인스턴스 꼴의 사용자 어트리뷰트는 13 부터, 옛 이름 TOON_ATTRIBUTE_LOCATIONS 는 같은 객체)
export const ATTRIBUTE_LOCATIONS_3D = System.Object.freeze({
	vertexPosition: 0,
	vertexNormal: 1,
	vertexColor: 2,
	vertexMaterial: 3,
	vertexDetail: 4,
	vertexJoints: 5,
	vertexWeights: 6,
	instanceMatrix0: 7,
	instanceMatrix1: 8,
	instanceMatrix2: 9,
	instanceMatrix3: 10,
	instanceTint: 11,
	vertexUv: 12,
});

// 기본 인스턴스 하나의 수 개수. (행렬 16, 틴트 4, 모형마다 두는 한 인스턴스 버퍼의 꼴, ToonRenderer 의 TOON_INSTANCE_FLOAT_COUNT 와 같다)
const DEFAULT_INSTANCE_FLOAT_COUNT = 20;

// 모형 하나가 껍데기 꼭짓점 색을 붙였다고 기억할 버텍스 어레이 수. (넘으면 비우고 다시 붙인다)
const OUTLINE_COLOR_VERTEX_ARRAY_LIMIT = 64;

// 인스턴스 꼴에 넣을 수 있는 사용자 어트리뷰트 수의 상한. (어트리뷰트 자리 13, 14, 15)
export const TOON_MAXIMUM_INSTANCE_ATTRIBUTES = 3;

// 사용자 인스턴스 어트리뷰트의 첫 자리.
export const TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION = 13;

// 인스턴스 꼴에서 엔진이 모형 행렬로 읽는 이름. (수 16)
export const TOON_INSTANCE_MATRIX_NAME = "instanceMatrix";

// 인스턴스 꼴에서 엔진이 곱하는 색으로 읽는 이름. (수 4)
export const TOON_INSTANCE_TINT_NAME = "instanceTint";

// 인스턴스 꼴에서 화면 공간 바깥선이 인스턴스마다의 선 번호로 읽는 이름. (수 1, 1 ~ SCREEN_OUTLINE_MAXIMUM_LINE_ID)
export const TOON_INSTANCE_LINE_ID_NAME = "instanceLineId";

// 선 번호 어트리뷰트의 자리. (사용자 어트리뷰트의 마지막 자리, 선의 판 셰이더가 이 자리에서 읽는다)
export const TOON_INSTANCE_LINE_ID_LOCATION = TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION + TOON_MAXIMUM_INSTANCE_ATTRIBUTES - 1;

// 텍스처를 올릴 때 잠깐 묶는 유닛. (올린 뒤 풀고 유닛 0 을 고른다, ToonRenderer 의 바탕색 유닛과 같은 4)
const TEXTURE_UPLOAD_UNIT = 4;
// 모프 타깃 텍스처 유닛. (정점 셰이더가 읽는 샘플러 하나, 조각 셰이더 유닛 0 ~ 21 뒤, WebGL2 가 보장하는 합친 유닛 32 안, 모프를 쓰는 그리기만 묶는다)
export const MORPH_TEXTURE_UNIT = 22;
// createTextureAsync 가 한 프레임에 올리는 바이트. (넘는 그림은 줄 띠로 나눠 프레임마다 올린다, 4 MiB 는 1024 x 1024 RGBA 한 장)
const ASYNC_TEXTURE_UPLOAD_BYTES_PER_FRAME = 4 * 1024 * 1024;
// createTextureAsync 가 그림을 풀 때의 옵션. (GLB 그림과 Material 의 바이트 서술과 같은 3D 텍스처 관례: 곧은 알파, 박힌 색 프로필은 바꾸지 않음, EXIF 방향은 따름)
const ASYNC_TEXTURE_BITMAP_OPTIONS = { premultiplyAlpha: "none", colorSpaceConversion: "none", imageOrientation: "from-image" };

// 인스턴스 꼴마다 다른 번호를 주는 셈. (렌더러의 프로그램 캐시 열쇠, 머티리얼 번호는 MaterialBase 가 준다)
let nextInstanceLayoutId = 1;

// 인스턴스 버퍼의 구역을 다시 나눌 때마다 다른 번호를 주는 셈. (구역의 크기를 바꾸거나 껐다 켜도 앞의 번호와 겹치지 않는다)
let nextInstancePointLightGeneration = 1;
const INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT = 5; // 구역 하나의 수 개수. (구의 가운데 셋, 반지름, 인스턴스 수)
const INSTANCE_POINT_LIGHT_CELL_LIMIT = 65535; // 축마다 원점에서 셀 구역 수의 한도. (넘는 자리는 끝 구역에 든다)
const INSTANCE_POINT_LIGHT_CELL_STRIDE = 131072; // 구역 번호 셋을 수 하나에 담을 때 곱할 수. (17 비트씩 51 비트, double 이 정확히 담는다)

// 셰이더 이름으로 쓸 수 있는 글자.
const SHADER_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]*$/;


//==============================================================================
// 보기와 투영 행렬에서 절두체의 면 여섯. (ax + by + cz + d >= 0 이 안쪽, 정규화)
//==============================================================================
/**
 * @param { Matrix4 } matrix - 보기와 투영 행렬. (투영 x 보기)
 * @returns { Array<Array<number>> } 면 여섯의 [a, b, c, d]. (왼쪽, 오른쪽, 아래, 위, 가까운 면, 먼 면)
 * @example <caption>구가 절두체 안에 드는지 보기</caption>
 * import { extractFrustumPlanes, Matrix4, Vector3 } from "./vanilla.js";
 * const viewProjectionMatrix = Matrix4.createPerspective(0.8, 16 / 9, 0.1, 50);
 * viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(0, 2, 6), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
 * const planes = extractFrustumPlanes(viewProjectionMatrix);
 * const isSphereVisible = (center, radius) => planes.every((plane) => plane[0] * center[0] + plane[1] * center[1] + plane[2] * center[2] + plane[3] >= -radius);
 * if (!isSphereVisible([0, 0, 0], 1) || isSphereVisible([0, 0, 80], 1)) {
 * 	throw new Error("unexpected culling");
 * }
 */
export function extractFrustumPlanes(matrix) {
	return readElementsFrustumPlanes(matrix.getElements());
}

//==============================================================================
// 행렬의 수에서 절두체의 면 여섯. (extractFrustumPlanes 와 같다)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements - 보기와 투영 행렬의 수 16. (열 차례)
 * @returns { Array<Array<number>> } 면 여섯의 [a, b, c, d].
 */
function readElementsFrustumPlanes(elements) {
	const readRow = (rowIndex) => {
		return [elements[rowIndex], elements[4 + rowIndex], elements[8 + rowIndex], elements[12 + rowIndex]];
	};
	const row0 = readRow(0);
	const row1 = readRow(1);
	const row2 = readRow(2);
	const row3 = readRow(3);
	const combine = (first, second, sign) => {
		return [first[0] + second[0] * sign, first[1] + second[1] * sign, first[2] + second[2] * sign, first[3] + second[3] * sign];
	};
	const planes = [combine(row3, row0, 1), combine(row3, row0, -1), combine(row3, row1, 1), combine(row3, row1, -1), combine(row3, row2, 1), combine(row3, row2, -1)];
	for (const plane of planes) {
		const length = readHypot(plane[0], plane[1], plane[2]);
		if (length > 0) {
			plane[0] /= length;
			plane[1] /= length;
			plane[2] /= length;
			plane[3] /= length;
		}
	}
	return planes;
}


//==============================================================================
// 세 벡터를 행으로 둔 3x3 의 행렬식.
//==============================================================================
/**
 * @param { ArrayLike<number> } first - 첫 행. ([x, y, z] 이 앞 셋)
 * @param { ArrayLike<number> } second - 둘째 행.
 * @param { ArrayLike<number> } third - 셋째 행.
 * @returns { number } 행렬식.
 */
function readDeterminant(first, second, third) {
	return first[0] * (second[1] * third[2] - second[2] * third[1]) - first[1] * (second[0] * third[2] - second[2] * third[0]) + first[2] * (second[0] * third[1] - second[1] * third[0]);
}



//==============================================================================
// 세 수의 Math.hypot. (V8 의 Math.hypot 과 같은 셈과 차례라 비트가 같다, 인자 배열을 짓지 않는다)
// - V8 은 인자마다 절댓값 배열을 지어 큰 값으로 나눈 제곱을 카핸 합으로 더하고 sqrt 에 큰 값을 곱한다. (Infinity 가 있으면 Infinity, NaN 이 있으면 NaN, 모두 0 이면 0)
//   그리기마다 부르는 거르기와 바깥선 굵기에서 Math.hypot 이 부를 때마다 메모리를 잡아 이것으로 바꾼다. (노드 25 에서 5 백만 쌍 비트 같음)
//==============================================================================
/**
 * @param { number } x - 첫 수.
 * @param { number } y - 둘째 수.
 * @param { number } z - 셋째 수.
 * @returns { number } Math.hypot(x, y, z) 와 같은 값.
 */
export function readHypot(x, y, z) {
	const absoluteX = System.Math.abs(x);
	const absoluteY = System.Math.abs(y);
	const absoluteZ = System.Math.abs(z);
	if (absoluteX === System.Infinity || absoluteY === System.Infinity || absoluteZ === System.Infinity) {
		return System.Infinity;
	}
	if (absoluteX !== absoluteX || absoluteY !== absoluteY || absoluteZ !== absoluteZ) {
		return System.NaN;
	}
	let maximum = absoluteX;
	if (absoluteY > maximum) {
		maximum = absoluteY;
	}
	if (absoluteZ > maximum) {
		maximum = absoluteZ;
	}
	if (maximum === 0) {
		return 0;
	}
	let sum = 0;
	let compensation = 0;
	let normalized = absoluteX / maximum;
	let summand = normalized * normalized - compensation;
	let preliminary = sum + summand;
	compensation = (preliminary - sum) - summand;
	sum = preliminary;
	normalized = absoluteY / maximum;
	summand = normalized * normalized - compensation;
	preliminary = sum + summand;
	compensation = (preliminary - sum) - summand;
	sum = preliminary;
	normalized = absoluteZ / maximum;
	summand = normalized * normalized - compensation;
	preliminary = sum + summand;
	sum = preliminary;
	return System.Math.sqrt(sum) * maximum;
}

//==============================================================================
// 모형 행렬 왼쪽 위 3x3 의 행렬식. (음수면 거울에 비친 행렬, 감기가 뒤집힌다)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements - Matrix4 의 수. (열 차례)
 * @returns { number } 왼쪽 위 3x3 의 행렬식. (음수면 거울에 비친 행렬)
 * @example <caption>음수 크기로 뒤집힌 모형 행렬 가리기</caption>
 * import { readMatrixDeterminant, Matrix4 } from "./vanilla.js";
 * const modelMatrix = Matrix4.createTranslation(1, 0, 0);
 * modelMatrix.multiply(Matrix4.createScale(-1, 1, 1));
 * const isMirrored = readMatrixDeterminant(modelMatrix.getElements()) < 0;
 * if (!isMirrored) {
 * 	throw new Error("expected a mirrored matrix");
 * }
 */
export function readMatrixDeterminant(elements) {
	// readDeterminant(열 0, 열 1, 열 2) 와 같은 셈, 같은 차례. (배열을 짓지 않는다)
	return elements[0] * (elements[5] * elements[10] - elements[6] * elements[9]) - elements[1] * (elements[4] * elements[10] - elements[6] * elements[8]) + elements[2] * (elements[4] * elements[9] - elements[5] * elements[8]);
}

//==============================================================================
// 모형을 감기를 뒤집어 그릴지. (모형 행렬이나 스킨 모형의 지금 자세 가운데 하나만 거울이면 true, 그리기 꼴이 isMirrored 를 주지 않았을 때)
// - glTF 2.0: 노드의 전역 변환의 행렬식이 음수면 감기가 뒤집힌다. 스킨 모형은 노드의 변환이 관절 행렬에 들어 있어 모형이 따로 알린다. (writePoseBounds 의 isPoseMirrored)
//==============================================================================
/**
 * @param { object } mesh - 그릴 모형.
 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16.
 * @returns { boolean } 뒤집어 그리면 true.
 * @private
 */
export function isMirroredMesh(mesh, modelElements) {
	return (readMatrixDeterminant(modelElements) < 0) !== (mesh.isPoseMirrored === true);
}


//==============================================================================
// 보기와 투영 행렬에서 카메라 읽기. (원근이면 눈의 자리, 직교면 보는 방향, 행렬이 거울에 비친 것인지)
// - 원근: 클립 x, y, w 가 모두 0 이 되는 점이 눈이다. (행 0, 1, 3 의 연립 방정식)
// - 직교: 행 3 의 xyz 가 0 이라 눈이 무한히 멀다. 보는 방향은 행 0, 1 의 외적을 깊이가 느는 쪽으로 둔다.
// - 보통의 투영(가까운 면 < 먼 면)은 왼쪽 위 3x3 의 행렬식이 음수다. 양수면 보기 행렬이 거울에 비친 것이다.
//==============================================================================
/**
 * @param { ArrayLike<number> } elements - 보기와 투영 행렬의 수 16. (열 차례)
 * @returns { object } 읽은 카메라. ({ position [x, y, z, w(1 원근, 0 직교)], forward [x, y, z], isMirrored })
 * @example <caption>보기와 투영 행렬에서 눈의 자리와 보는 방향 읽기</caption>
 * import { readFrameCamera, Matrix4, Vector3 } from "./vanilla.js";
 * const viewProjectionMatrix = Matrix4.createPerspective(0.8, 16 / 9, 0.1, 100);
 * viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(0, 2, 5), Vector3.create(0, 2, 0), Vector3.create(0, 1, 0)));
 * const frameCamera = readFrameCamera(viewProjectionMatrix.getElements());
 * const isPerspective = frameCamera.position[3] === 1;
 * if (!isPerspective || Math.abs(frameCamera.position[2] - 5) > 0.001 || frameCamera.forward[2] > -0.999 || frameCamera.isMirrored) {
 * 	throw new Error("unexpected camera");
 * }
 */
export function readFrameCamera(elements) {
	const readRow = (rowIndex) => {
		return [elements[rowIndex], elements[4 + rowIndex], elements[8 + rowIndex], elements[12 + rowIndex]];
	};
	const row0 = readRow(0);
	const row1 = readRow(1);
	const row2 = readRow(2);
	const row3 = readRow(3);
	const isMirrored = readDeterminant(row0, row1, row2) > 0;
	let forward = [row0[1] * row1[2] - row0[2] * row1[1], row0[2] * row1[0] - row0[0] * row1[2], row0[0] * row1[1] - row0[1] * row1[0]];
	const forwardLength = readHypot(forward[0], forward[1], forward[2]);
	if (forwardLength > 0) {
		forward = [forward[0] / forwardLength, forward[1] / forwardLength, forward[2] / forwardLength];
	}
	if (forward[0] * row2[0] + forward[1] * row2[1] + forward[2] * row2[2] < 0) {
		forward = [-forward[0], -forward[1], -forward[2]];
	}
	const determinant = readDeterminant(row0, row1, row3);
	if (System.Math.abs(determinant) < 1e-12) {
		return { position: [0, 0, 0, 0], forward: forward, isMirrored: isMirrored };
	}
	const constant = [-row0[3], -row1[3], -row3[3]];
	const positionX = readDeterminant([constant[0], row0[1], row0[2]], [constant[1], row1[1], row1[2]], [constant[2], row3[1], row3[2]]) / determinant;
	const positionY = readDeterminant([row0[0], constant[0], row0[2]], [row1[0], constant[1], row1[2]], [row3[0], constant[2], row3[2]]) / determinant;
	const positionZ = readDeterminant([row0[0], row0[1], constant[0]], [row1[0], row1[1], constant[1]], [row3[0], row3[1], constant[2]]) / determinant;
	return { position: [positionX, positionY, positionZ, 1], forward: forward, isMirrored: isMirrored };
}


//==============================================================================
// 보기와 투영 행렬에서 보기 돌림 3x3 읽기. (열 차례, 행이 오른쪽, 위, 뒤, 매트캡의 보기 공간 노멀을 셀 때)
// - 오른쪽은 행 0 의 xyz 에서 보는 방향 몫을 뺀 것이다. (대칭 원근과 직교, 화면 사각형으로 옮긴 투영 모두)
//==============================================================================
/**
 * @param { ArrayLike<number> } elements - 보기와 투영 행렬의 수 16.
 * @param { Array<number> } forward - 보는 방향. (readFrameCamera 의 forward)
 * @returns { Array<number> } mat3 의 수 9. (열 차례)
 * @example <caption>월드 노멀을 보기 공간으로 옮기기</caption>
 * import { readFrameCamera, readViewRotation, Matrix4, Vector3 } from "./vanilla.js";
 * const viewProjectionMatrix = Matrix4.createPerspective(0.8, 1, 0.1, 100);
 * viewProjectionMatrix.multiply(Matrix4.createLookAt(Vector3.create(3, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)));
 * const elements = viewProjectionMatrix.getElements();
 * const rotation = readViewRotation(elements, readFrameCamera(elements).forward);
 * const normal = [0, 1, 0];
 * const viewNormal = [0, 1, 2].map((row) => rotation[row] * normal[0] + rotation[3 + row] * normal[1] + rotation[6 + row] * normal[2]);
 * const matcapUv = [viewNormal[0] * 0.5 + 0.5, viewNormal[1] * 0.5 + 0.5];
 */
export function readViewRotation(elements, forward) {
	const rowX = [elements[0], elements[4], elements[8]];
	const along = rowX[0] * forward[0] + rowX[1] * forward[1] + rowX[2] * forward[2];
	let right = [rowX[0] - forward[0] * along, rowX[1] - forward[1] * along, rowX[2] - forward[2] * along];
	const rightLength = readHypot(right[0], right[1], right[2]);
	right = rightLength > 0.000001 ? [right[0] / rightLength, right[1] / rightLength, right[2] / rightLength] : [1, 0, 0];
	const up = [right[1] * forward[2] - right[2] * forward[1], right[2] * forward[0] - right[0] * forward[2], right[0] * forward[1] - right[1] * forward[0]];
	return [right[0], up[0], -forward[0], right[1], up[1], -forward[1], right[2], up[2], -forward[2]];
}

//==============================================================================
// 카메라 기울임을 되돌리는 각 읽기. (유니티 툰 셰이더의 천사 고리 Camera Rolling Stabilizer 와 같은 셈)
// - 카메라 오른쪽(보기 돌림의 행 0)과 수평 오른쪽 축이 이루는 각 roll, 오른쪽의 y 가 음수면 쪽 dir 이 -1, 돌려주는 각은 -(dir x roll) 이다.
// - 유니티는 왼손 좌표라 수평 오른쪽 축이 cross(뒤, 위) 이고, 엔진은 오른손 좌표라 같은 쪽이 cross(앞, 위) 다. 거울에 비친 프레임이면 축을 뒤집는다. (유니티 툰 셰이더의 mirrorFlag)
// - 바로 위나 아래를 보면 수평 축이 없어 0 이다.
//==============================================================================
/**
 * @param { Float32Array | Array<number> } viewRotationElements - mat3 의 수 9. (readViewRotation 의 결과, 열 차례)
 * @param { boolean } isMirrored - 보기 행렬이 거울에 비쳤는지. (readFrameCamera 의 isMirrored)
 * @returns { number } 천사 고리 UV 를 (0.5, 0.5) 둘레로 돌릴 각. (라디안)
 * @example <caption>오른쪽으로 0.3 라디안 기운 카메라의 되돌림 각</caption>
 * import { readCameraRoll } from "./vanilla.js";
 * const roll = 0.3;
 * const rotation = [Math.cos(roll), -Math.sin(roll), 0, Math.sin(roll), Math.cos(roll), 0, 0, 0, 1];
 * const angle = readCameraRoll(rotation, false);
 * if (Math.abs(angle + roll) > 0.0001) {
 * 	throw new Error("unexpected camera roll");
 * }
 */
export function readCameraRoll(viewRotationElements, isMirrored) {
	const right = [viewRotationElements[0], viewRotationElements[3], viewRotationElements[6]];
	const forward = [-viewRotationElements[2], -viewRotationElements[5], -viewRotationElements[8]];
	const axisSign = isMirrored ? -1 : 1;
	const rightAxis = [-forward[2] * axisSign, 0, forward[0] * axisSign];
	const axisLength = readHypot(rightAxis[0], rightAxis[1], rightAxis[2]);
	const rightLength = readHypot(right[0], right[1], right[2]);
	if (axisLength < 0.000001 || rightLength < 0.000001) {
		return 0;
	}
	const cosine = (rightAxis[0] * right[0] + rightAxis[1] * right[1] + rightAxis[2] * right[2]) / (axisLength * rightLength);
	const roll = System.Math.acos(System.Math.max(-1, System.Math.min(1, cosine)));
	const direction = right[1] < 0 ? -1 : 1;
	return -(direction * roll);
}

//==============================================================================
// 모형 행렬 수를 옮겨 쓰기. (월드에서 (shiftX, shiftY, shiftZ) 만큼 옮긴 행렬, 64 비트 수로 셈한 뒤 target 에 담는다)
// - 옮김 x 모형 행렬이다. 아핀 행렬이면 이동 칸만 바뀐다. (아래 줄 w 를 곱해 더하므로 다른 칸은 0 을 더한 그대로)
//==============================================================================
/**
 * @param { Float32Array } target - 쓸 칸. (16)
 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16.
 * @param { number } shiftX - 월드 옮김 x.
 * @param { number } shiftY - 월드 옮김 y.
 * @param { number } shiftZ - 월드 옮김 z.
 * @returns { Float32Array } target.
 */
export function writeShiftedModelElements(target, modelElements, shiftX, shiftY, shiftZ) {
	for (let column = 0; column < 4; ++column) {
		const offset = column * 4;
		const w = modelElements[offset + 3];
		target[offset] = modelElements[offset] + shiftX * w;
		target[offset + 1] = modelElements[offset + 1] + shiftY * w;
		target[offset + 2] = modelElements[offset + 2] + shiftZ * w;
		target[offset + 3] = w;
	}
	return target;
}

//==============================================================================
// 보기 행렬의 카메라 상대 꼴 읽기. (눈을 원점에 둔 보기와 눈의 자리, 원 행렬 길)
// - 눈은 보기 행렬의 이동과 돌림으로 셈한다. (Camera3D.setMatrices 와 같은 셈, 32 비트 행렬이라 이동 칸의 걸음만큼 정밀하다)
//   상대 보기는 받은 행렬의 이동 칸을 0 으로 둔 것이다.
//==============================================================================
/**
 * @param { Matrix4 } viewMatrix - 보기 행렬. (월드 → 카메라 강체 변환)
 * @returns { object } { viewMatrix (새 Matrix4, 눈을 원점에 둔 보기), origin ([x, y, z] 눈의 자리) }
 */
export function readRelativeView(viewMatrix) {
	const viewElements = viewMatrix.getElements();
	const translationX = viewElements[12];
	const translationY = viewElements[13];
	const translationZ = viewElements[14];
	const eyeX = -(viewElements[0] * translationX + viewElements[1] * translationY + viewElements[2] * translationZ);
	const eyeY = -(viewElements[4] * translationX + viewElements[5] * translationY + viewElements[6] * translationZ);
	const eyeZ = -(viewElements[8] * translationX + viewElements[9] * translationY + viewElements[10] * translationZ);
	const relativeViewMatrix = viewMatrix.clone();
	const relativeElements = relativeViewMatrix.getElements();
	relativeElements[12] = 0;
	relativeElements[13] = 0;
	relativeElements[14] = 0;
	return { viewMatrix: relativeViewMatrix, origin: [eyeX, eyeY, eyeZ] };
}

//==============================================================================
// 유니폼 블록 값의 해시. (FNV-1a, float 의 비트로, 프레임 블록과 재질 블록이 같이 쓴다)
//==============================================================================
/**
 * @param { Uint32Array } bits - 블록 값의 비트.
 * @returns { number } 해시.
 */
export function readBlockHash(bits) {
	let hash = 2166136261;
	for (let index = 0; index < bits.length; ++index) {
		hash = System.Math.imul(hash ^ bits[index], 16777619);
	}
	return hash >>> 0;
}

//==============================================================================
// 프레임 블록 고리 짓기. (프레임 블록을 장(유니폼 버퍼)마다 FRAME_RING_SLOT_COUNT 칸에 쓰고 패스마다 고른다)
// - 칸이 여럿이면 칸 자리는 UNIFORM_BUFFER_OFFSET_ALIGNMENT 에 맞춘다. 값이 같은 칸이 있으면 다시 쓰고(올림 없음), 새 값은 이 프레임에 고른 장의 다음 칸에 bufferSubData 로 쓴다.
// - 장은 FRAME_RING_LATENCY 프레임 동안 아무 칸도 쓰지 않은 것만 다시 쓴다. (모자라면 새 장을 짓는다, 값마다 버퍼를 짓고 한꺼번에 지우지 않는다)
//==============================================================================
/**
 * @param { number } alignment - UNIFORM_BUFFER_OFFSET_ALIGNMENT. (바이트)
 * @returns { object } { values Float32Array, bits Uint32Array, stride (칸 사이 바이트), pages Array<{ buffer, bits, hashes, count, useFrame, writeFrame }>, writePage, boundBuffer, boundOffset }
 */
function createFrameRing(alignment) {
	const values = new System.Float32Array(FRAME_BLOCK_FLOAT_COUNT);
	const stride = System.Math.ceil(FRAME_BLOCK_FLOAT_COUNT * 4 / alignment) * alignment;
	return { values: values, bits: new System.Uint32Array(values.buffer), stride: stride, pages: [], writePage: null, boundBuffer: null, boundOffset: -1 };
}

//==============================================================================
// 장의 한 칸이 값과 같은 비트인지.
//==============================================================================
/**
 * @param { Uint32Array } pageBits - 장의 칸 값 사본. (칸마다 FRAME_BLOCK_FLOAT_COUNT)
 * @param { number } start - 칸의 첫 자리.
 * @param { Uint32Array } bits - 견줄 값.
 * @returns { boolean } 같으면 참.
 */
function isSameBitsAt(pageBits, start, bits) {
	for (let index = 0; index < bits.length; ++index) {
		if (pageBits[start + index] !== bits[index]) {
			return false;
		}
	}
	return true;
}



//==============================================================================
// 다음 화면 프레임까지 기다리기. (requestAnimationFrame, 없는 곳에서는 setTimeout 0)
//==============================================================================
/**
 * @returns { Promise<void> } 다음 프레임에 풀리는 프로미스.
 */
function waitForNextAnimationFrame() {
	return new System.Promise((resolve) => {
		if (typeof System.requestAnimationFrame === "function") {
			System.requestAnimationFrame(() => {
				resolve();
			});
		}
		else {
			System.setTimeout(resolve, 0);
		}
	});
}


//==============================================================================
// 행렬의 가장 큰 크기. (세 축 길이 가운데 큰 것)
//==============================================================================
/**
 * @param { Float32Array } elements - 모형 행렬의 수 16.
 * @returns { number } 세 축 길이 가운데 가장 큰 것.
 */
export function readMaximumScale(elements) {
	const scaleX = readHypot(elements[0], elements[1], elements[2]);
	const scaleY = readHypot(elements[4], elements[5], elements[6]);
	const scaleZ = readHypot(elements[8], elements[9], elements[10]);
	return System.Math.max(scaleX, scaleY, scaleZ);
}



//==============================================================================
// 전역 상수 목록. (재질 블록, 그리기 기억 칸, 장면 빛 올리기, 물체별 빛 목록)
// - 재질 블록: 몸 프로그램의 재질 값은 std140 유니폼 블록 하나(바인딩 MATERIAL_BLOCK_BINDING, vec4 MATERIAL_BLOCK_ROW_COUNT 칸)에 담는다. (유니티 SRP Batcher 의 UnityPerMaterial 꼴)
//   값이 같은 블록은 하나만 지어 두고 그리기마다 bindBufferBase 하나로 고른다. 칸의 뜻은 셰이딩 모형의 렌더러가 정한다. (툰은 ToonDrawMaterial)
//==============================================================================
export const MATERIAL_BLOCK_BINDING = 0; // 재질 블록의 바인딩 자리.
export const MATERIAL_BLOCK_ROW_COUNT = 19; // 재질 블록의 vec4 칸 수.
export const MATERIAL_BLOCK_FLOAT_COUNT = MATERIAL_BLOCK_ROW_COUNT * 4;
const MATERIAL_BLOCK_LIMIT = 1024; // 블록 갈래마다 기억할 블록 수. (넘으면 오래 안 쓴 블록 하나를 내보내고 그 버퍼에 새 값을 bufferSubData 로 쓴다, 갈래를 통째 지우지 않는다)
const DRAW_STATE_MATERIAL_INDEX = 0; // 그리기 기억 칸의 푼 칸에서 재질 자리. (셰이딩 모형의 렌더러도 같은 자리에 둔다)
export const DRAW_BOUNDS_UNKNOWN = 0; // 물체별 빛 목록에 쓸 경계: 모름. (모든 점광을 돈다)
export const DRAW_BOUNDS_MODEL = 1; // 모형의 경계 구를 모형 행렬로 옮긴 것.
export const DRAW_BOUNDS_INSTANCE_DATA = 2; // 인스턴스 올리기 칸의 앞 instanceCount 개 행렬마다 모형의 경계 구.
export const DRAW_BOUNDS_INSTANCE_BUFFER = 3; // 영구 인스턴스 버퍼 전체의 경계 구. (writeInstanceBufferSphere, 꼴에 행렬이 없으면 모름)
export const LIGHT_UPLOAD_NO_POINT_LIGHTS = 1; // 장면 빛 올리기에서 뺄 점광 갈래: 점광 고리. (점광 수를 0 으로)
export const LIGHT_UPLOAD_NO_POINT_SPOT = 2; // 스포트라이트 원뿔. (방향의 w 를 0 으로)
export const LIGHT_UPLOAD_NO_POINT_DECAY = 4; // 거리 줄어듦. (꼴의 x 를 0 으로)
export const LIGHT_UPLOAD_NO_POINT_RANGE = 8; // 반지름 창. (자리의 w 를 0 으로)
const POINT_LIGHT_CULL_SCALE = 1.001; // 물체별 빛 목록이 빛을 거를 때 반지름과 경계 구 반지름의 합에 곱할 여유. (float32 로 셈한 화소 자리의 오차를 덮는다)
const POINT_LIGHT_CULL_MARGIN = 0.001; // 더할 여유. (월드 단위)
const DRAW_LIGHT_SPHERE = [0, 0, 0, 0]; // 물체별 빛 목록의 경계 구 칸. (다시 쓴다)
const POINT_POSITION_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 4); // 점광 유니폼 올리기 칸. (uploadLightEnvironment 가 다시 쓴다)
const POINT_COLOR_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 3);
const POINT_SHAPE_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 3);
const POINT_SPOT_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 4);
const POINT_CONE_VALUES = new System.Float32Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 2);

//==============================================================================
// 기억 칸의 재질이 든 바뀜 차례 번호. (재질 값이 푼 칸(툰도 스텐실과 깊이 비교)과 재질 블록에 들어 있어 바뀌면 다시 푼다, 재질 없는 그리기는 0)
//==============================================================================
/**
 * @param { object } entry - 기억 칸.
 * @returns { number } 바뀜 차례 번호.
 */
function readEntryMaterialVersion(entry) {
	const material = entry.state[DRAW_STATE_MATERIAL_INDEX];
	return material !== undefined && material !== null ? material.getVersion() : 0;
}

//==============================================================================
// 기억 칸을 푼 뒤로 재질 값이 그대로인지.
//==============================================================================
/**
 * @param { object } entry - 기억 칸.
 * @returns { boolean } 그대로면 true.
 */
function isEntryMaterialCurrent(entry) {
	return entry.materialVersion === readEntryMaterialVersion(entry);
}

//==============================================================================
// 장면 빛 올리기. (해, 반구 바탕빛, 채움 빛, 점광과 스포트라이트를 지금 쓰는 프로그램의 유니폼으로, 점광 자리는 렌더 원점을 뺀 값)
// - Renderer3D.uploadLightEnvironmentUniforms 와 SkinnedModelRenderer 가 같이 쓴다. (같은 이름의 유니폼, 셰이더가 쓰지 않는 것은 자리가 없어 넘어간다)
// - removedPointParts 는 품질 덜기로 셰이더에서 뺀 점광 갈래를, 그 갈래를 지우지 않은 프로그램에서도 기여가 없게 올린다. (LIGHT_UPLOAD_NO_POINT_*)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { ShaderProgram } shaderProgram - 올릴 프로그램. (지금 쓰는 것)
 * @param { LightEnvironment } lightEnvironment - 장면 빛.
 * @param { Array<number> } renderOrigin - 렌더 원점. ([x, y, z], 카메라 상대가 아니면 0)
 * @param { number } [removedPointParts] - 뺄 점광 갈래. (LIGHT_UPLOAD_NO_POINT_* 비트, 기본 0)
 */
export function uploadLightEnvironment(webGL2RenderingContext, shaderProgram, lightEnvironment, renderOrigin, removedPointParts = 0) {
	const sunDirection = lightEnvironment.getSunDirection();
	const sunColor = lightEnvironment.getSunColor();
	const skyColor = lightEnvironment.getSkyColor();
	const groundColor = lightEnvironment.getGroundColor();
	const fillLight = lightEnvironment.getFillLight();
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("sunDirection"), sunDirection[0], sunDirection[1], sunDirection[2]);
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("sunColor"), sunColor[0], sunColor[1], sunColor[2]);
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("skyColor"), skyColor[0], skyColor[1], skyColor[2]);
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("groundColor"), groundColor[0], groundColor[1], groundColor[2]);
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("fillDirection"), fillLight.direction[0], fillLight.direction[1], fillLight.direction[2]);
	webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("fillColor"), fillLight.color[0], fillLight.color[1], fillLight.color[2]);
	uploadPointLights(webGL2RenderingContext, shaderProgram, lightEnvironment.getPointLights(), null, lightEnvironment.getPointLightCount(), renderOrigin, removedPointParts);
}

//==============================================================================
// 점광과 스포트라이트를 여덟 칸 유니폼에 올리기. (앞의 pointLightCount 개, placedIndices 를 주면 칸마다 그 번호의 빛)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { ShaderProgram } shaderProgram - 올릴 프로그램. (지금 쓰는 것)
 * @param { Array<object> } pointLights - LightEnvironment.getPointLights 의 결과.
 * @param { Int32Array | null } placedIndices - 칸마다 놓을 빛 번호. (빈 칸은 -1, null 이면 칸 번호와 같은 빛)
 * @param { number } pointLightCount - 셰이더가 볼 칸 수.
 * @param { Array<number> } renderOrigin - 렌더 원점.
 * @param { number } removedPointParts - 기여를 없앨 점광 갈래. (LIGHT_UPLOAD_NO_POINT_* 의 합)
 */
export function uploadPointLights(webGL2RenderingContext, shaderProgram, pointLights, placedIndices, pointLightCount, renderOrigin, removedPointParts) {
	const positionValues = POINT_POSITION_VALUES;
	const colorValues = POINT_COLOR_VALUES;
	const shapeValues = POINT_SHAPE_VALUES;
	const spotValues = POINT_SPOT_VALUES;
	const coneValues = POINT_CONE_VALUES;
	positionValues.fill(0);
	colorValues.fill(0);
	shapeValues.fill(0);
	spotValues.fill(0);
	coneValues.fill(0);
	const isRangeRemoved = (removedPointParts & LIGHT_UPLOAD_NO_POINT_RANGE) !== 0;
	const isDecayRemoved = (removedPointParts & LIGHT_UPLOAD_NO_POINT_DECAY) !== 0;
	const isSpotRemoved = (removedPointParts & LIGHT_UPLOAD_NO_POINT_SPOT) !== 0;
	for (let lightIndex = 0; lightIndex < pointLightCount; ++lightIndex) {
		if (placedIndices !== null && placedIndices[lightIndex] < 0) {
			continue;
		}
		const pointLight = pointLights[placedIndices !== null ? placedIndices[lightIndex] : lightIndex];
		positionValues.set([pointLight.position[0] - renderOrigin[0], pointLight.position[1] - renderOrigin[1], pointLight.position[2] - renderOrigin[2], isRangeRemoved ? 0 : pointLight.range], lightIndex * 4);
		colorValues.set([pointLight.color[0] * pointLight.intensity, pointLight.color[1] * pointLight.intensity, pointLight.color[2] * pointLight.intensity], lightIndex * 3);
		shapeValues.set([isDecayRemoved ? 0 : pointLight.decay, pointLight.rangeExponent, pointLight.wrap], lightIndex * 3);
		if (pointLight.direction !== null && !isSpotRemoved) {
			const outerCosine = System.Math.cos(pointLight.outerConeAngle);
			const coneScale = 1 / System.Math.max(0.001, System.Math.cos(System.Math.min(pointLight.innerConeAngle, pointLight.outerConeAngle)) - outerCosine);
			spotValues.set([pointLight.direction[0], pointLight.direction[1], pointLight.direction[2], 1], lightIndex * 4);
			coneValues.set([coneScale, -outerCosine * coneScale], lightIndex * 2);
		}
	}
	webGL2RenderingContext.uniform1i(shaderProgram.getUniformLocation("pointLightCount"), (removedPointParts & LIGHT_UPLOAD_NO_POINT_LIGHTS) !== 0 ? 0 : pointLightCount);
	webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("pointLightPositions"), positionValues);
	webGL2RenderingContext.uniform3fv(shaderProgram.getUniformLocation("pointLightColors"), colorValues);
	webGL2RenderingContext.uniform3fv(shaderProgram.getUniformLocation("pointLightShapes"), shapeValues);
	webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("pointLightSpots"), spotValues);
	webGL2RenderingContext.uniform2fv(shaderProgram.getUniformLocation("pointLightCones"), coneValues);
}

//==============================================================================
// 직접까지 구운 해와 채움 빛의 색을 0 으로 올리기. (구운 것을 받는 그리기가 같은 빛을 실시간으로 또 더하지 않게, uploadLightEnvironment 뒤에 부른다)
// - 점광은 그리기마다의 빛 목록(pointLightCulledMask)에서 뺀다.
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - 렌더링 컨텍스트.
 * @param { ShaderProgram } shaderProgram - 올릴 프로그램. (지금 쓰는 것)
 * @param { number } bakedLightMask - 구운 빛의 비트. (LightEnvironment.readBakedLightMask, 0 이면 아무것도 하지 않는다)
 */
export function clearBakedLightUniforms(webGL2RenderingContext, shaderProgram, bakedLightMask) {
	if ((bakedLightMask & BAKED_SUN_BIT) !== 0) {
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("sunColor"), 0, 0, 0);
	}
	if ((bakedLightMask & BAKED_FILL_BIT) !== 0) {
		webGL2RenderingContext.uniform3f(shaderProgram.getUniformLocation("fillColor"), 0, 0, 0);
	}
}

//==============================================================================
// 두 수가 GL 에 같은 값으로 올라가는지. (0 과 -0 을 가르고, NaN 은 늘 다르다고 본다)
//==============================================================================
/**
 * @param { number } value - 기억한 값.
 * @param { number } other - 새 값.
 * @returns { boolean } 같으면 참.
 */
export function isSameNumber(value, other) {
	return value === other && (value !== 0 || 1 / value === 1 / other);
}

//==============================================================================
// 같은 비트인지. (재질 블록 값 둘, NaN 과 -0 도 비트로 가른다)
//==============================================================================
/**
 * @param { Uint32Array } bits - 앞의 값.
 * @param { Uint32Array } other - 지금 값.
 * @returns { boolean } 모두 같으면 참.
 */
function isSameBits(bits, other) {
	for (let index = 0; index < bits.length; ++index) {
		if (bits[index] !== other[index]) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 블록 갈래 짓기. (값이 같은 유니폼 블록을 하나씩 기억하는 칸)
//==============================================================================
/**
 * @param { number } binding - 블록의 바인딩 자리.
 * @param { number } floatCount - 블록의 float 수.
 * @returns { object } { binding, values Float32Array, bits Uint32Array, table Map<해시, Array<{ buffer, bits, hash, isUsed }>>, count, boundBlock, blocks (지은 차례, 내보낼 것을 고르는 고리), hand }
 */
export function createBlockCache(binding, floatCount) {
	const values = new System.Float32Array(floatCount);
	return { binding: binding, values: values, bits: new System.Uint32Array(values.buffer), table: new System.Map(), count: 0, boundBlock: null, blocks: [], hand: 0 };
}

//==============================================================================
// 수 배열인지. (틴트 같은 칸, 값의 내용까지 견줄 것)
//==============================================================================
/**
 * @param { any } value - 꼴의 칸 값.
 * @returns { boolean } 배열이나 Float32Array, Float64Array 면 참.
 */
function isNumberArray(value) {
	return value instanceof System.Array || value instanceof System.Float32Array || value instanceof System.Float64Array;
}

//==============================================================================
// 꼴 객체의 얕은 사본 쓰기. (칸 이름, 값, 넷 이하의 수 배열(색, 무늬 옮김)의 내용을 for-in 차례로, 이름으로 칸을 찾아 읽지 않는다)
// - 본 행렬 같은 긴 배열은 참조만 견준다. (그 내용은 그리기마다 올리며 견준다)
//==============================================================================
/**
 * @param { object } entry - 블록 기억 칸. ({ keys, values, numbers })
 * @param { object } options - 그리기 꼴.
 */
function writeOptionsSnapshot(entry, options) {
	const keys = entry.keys;
	const values = entry.values;
	const numbers = entry.numbers;
	keys.length = 0;
	values.length = 0;
	numbers.length = 0;
	for (const key in options) {
		const value = options[key];
		keys.push(key);
		values.push(value);
		if (isNumberArray(value) && value.length <= 4) {
			numbers.push(value.length);
			for (let index = 0; index < value.length; ++index) {
				numbers.push(value[index]);
			}
		}
	}
}

//==============================================================================
// 꼴 객체가 얕은 사본과 같은지. (칸 이름과 차례, 값의 참조, 수 배열의 내용이 모두 같으면 참, 그 자리에서 고친 틴트 배열도 가린다)
//==============================================================================
/**
 * @param { object } entry - 블록 기억 칸.
 * @param { object } options - 그리기 꼴.
 * @returns { boolean } 같으면 참.
 */
function isSameOptionsSnapshot(entry, options) {
	const keys = entry.keys;
	const values = entry.values;
	const numbers = entry.numbers;
	let index = 0;
	let numberIndex = 0;
	for (const key in options) {
		if (index >= keys.length || keys[index] !== key) {
			return false;
		}
		const value = options[key];
		if (value !== values[index]) {
			return false;
		}
		if (isNumberArray(value) && value.length <= 4) {
			if (numbers[numberIndex] !== value.length) {
				return false;
			}
			numberIndex += 1;
			for (let elementIndex = 0; elementIndex < value.length; ++elementIndex) {
				if (!isSameNumber(numbers[numberIndex], value[elementIndex])) {
					return false;
				}
				numberIndex += 1;
			}
		}
		index += 1;
	}
	return index === keys.length;
}

//==============================================================================
// 모형 좌표의 경계 구를 아핀 행렬로 옮겨 쓰기. (가운데는 행렬로, 반지름은 가장 큰 크기를 곱한다, isVisible 과 같은 셈)
//==============================================================================
/**
 * @param { Array<number> } sphere - 쓸 칸. ([x, y, z, 반지름])
 * @param { Array<number> } center - 모형 좌표의 가운데.
 * @param { number } radius - 모형 좌표의 반지름.
 * @param { ArrayLike<number> } elements - 행렬의 수를 담은 배열. (열 우선 16 개, 맨 아래 줄은 읽지 않는다)
 * @param { number } offset - elements 안의 행렬 자리.
 */
export function writeTransformedSphere(sphere, center, radius, elements, offset) {
	sphere[0] = elements[offset] * center[0] + elements[offset + 4] * center[1] + elements[offset + 8] * center[2] + elements[offset + 12];
	sphere[1] = elements[offset + 1] * center[0] + elements[offset + 5] * center[1] + elements[offset + 9] * center[2] + elements[offset + 13];
	sphere[2] = elements[offset + 2] * center[0] + elements[offset + 6] * center[1] + elements[offset + 10] * center[2] + elements[offset + 14];
	const scaleX = readHypot(elements[offset], elements[offset + 1], elements[offset + 2]);
	const scaleY = readHypot(elements[offset + 4], elements[offset + 5], elements[offset + 6]);
	const scaleZ = readHypot(elements[offset + 8], elements[offset + 9], elements[offset + 10]);
	sphere[3] = radius * System.Math.max(scaleX, scaleY, scaleZ);
}

//==============================================================================
// 모형을 인스턴스 버퍼로 그릴 때의 월드 경계 구. (버퍼의 경계에 모형의 경계 구를 가장 큰 크기로 더한 것, 걸러도 빠지는 화소가 없다)
//==============================================================================
/**
 * @param { object } mesh - ToonRenderer.createMesh 의 결과.
 * @param { object } instanceBuffer - ToonRenderer.createInstanceBuffer 의 결과.
 * @returns { Array<number> | null } [x, y, z, 반지름]. (꼴에 행렬이 없어 경계를 모르면 null)
 * @example <caption>나무 버퍼 전체가 화면에 드는지 보기</caption>
 * import { ToonRenderer, MeshBuilder, createCylinderGeometry, readInstanceBufferSphere, Matrix4 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createCylinderGeometry(0.02, 0.4, 1, 8), Matrix4.createTranslation(0, 0.5, 0), "#4a8040");
 * const treeMesh = renderer.createMesh(builder.readArrays());
 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
 * const data = new Float32Array(16 * 2);
 * data.set(Matrix4.createTranslation(-3, 0, 0).getElements(), 0);
 * data.set(Matrix4.createTranslation(3, 0, 0).getElements(), 16);
 * const sphere = readInstanceBufferSphere(treeMesh, renderer.createInstanceBuffer(instanceLayout, data));
 * if (sphere === null || sphere[0] !== 0 || sphere[3] < 3) {
 * 	throw new Error("bounds failed");
 * }
 */
export function readInstanceBufferSphere(mesh, instanceBuffer) {
	const sphere = [0, 0, 0, 0];
	return writeInstanceBufferSphere(sphere, mesh, instanceBuffer) ? sphere : null;
}

//==============================================================================
// 인스턴스 버퍼를 모형으로 그릴 때의 경계 구를 주어진 배열에 쓰기. (readInstanceBufferSphere 와 같은 값, 새 배열을 짓지 않는다)
//==============================================================================
/**
 * @param { Array<number> | Float32Array | Float64Array } sphere - 쓸 칸. ([x, y, z, 반지름], 넷 이상)
 * @param { object } mesh - createMesh 의 결과.
 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
 * @returns { boolean } 행렬이 없어 경계가 없으면 false. (그때는 sphere 를 고치지 않는다)
 * @example <caption>프레임마다 같은 칸에 경계 구 쓰기</caption>
 * import { ToonRenderer, MeshBuilder, createBoxGeometry, writeInstanceBufferSphere, Matrix4 } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#808080");
 * const boxMesh = renderer.createMesh(builder.readArrays());
 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
 * const data = new Float32Array(16 * 2);
 * data.set(Matrix4.createTranslation(-2, 0, 0).getElements(), 0);
 * data.set(Matrix4.createTranslation(2, 0, 0).getElements(), 16);
 * const sphere = [0, 0, 0, 0];
 * if (!writeInstanceBufferSphere(sphere, boxMesh, renderer.createInstanceBuffer(instanceLayout, data)) || sphere[3] < 2) {
 * 	throw new Error("bounds failed");
 * }
 */
export function writeInstanceBufferSphere(sphere, mesh, instanceBuffer) {
	const bounds = instanceBuffer.bounds;
	if (bounds === null) {
		return false;
	}
	const center = mesh.boundingCenter;
	const meshReach = readHypot(center[0], center[1], center[2]) + mesh.boundingRadius;
	sphere[0] = bounds.center[0];
	sphere[1] = bounds.center[1];
	sphere[2] = bounds.center[2];
	sphere[3] = bounds.radius + bounds.scale * meshReach;
	return true;
}


//==============================================================================
// 인스턴스 버퍼 전체의 경계. (꼴에 행렬이 있을 때만, 자리들의 상자 가운데와 가장 먼 자리까지의 거리, 가장 큰 크기)
// - 어느 모형으로 그려도 쓰도록 모형의 경계 구는 그릴 때 더한다. (readInstanceBufferSphere)
//==============================================================================
/**
 * @param { InstanceLayout3D } instanceLayout - 버퍼의 인스턴스 꼴.
 * @param { Float32Array } data - 꼴의 수 개수씩 인스턴스를 이어 담은 수.
 * @returns { object | null } { center: [x, y, z], radius, scale }. (행렬이 없거나 인스턴스가 없으면 null)
 */
function readInstanceBounds(instanceLayout, data) {
	if (!instanceLayout.hasMatrix()) {
		return null;
	}
	const floatCount = instanceLayout.getFloatCount();
	const instanceCount = System.Math.floor(data.length / floatCount);
	if (instanceCount <= 0) {
		return null;
	}
	const matrixOffset = readInstanceMatrixOffset(instanceLayout);
	const minimum = [System.Infinity, System.Infinity, System.Infinity];
	const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
	let scale = 0;
	for (let instanceIndex = 0; instanceIndex < instanceCount; ++instanceIndex) {
		const offset = instanceIndex * floatCount + matrixOffset;
		for (let axis = 0; axis < 3; ++axis) {
			const value = data[offset + 12 + axis];
			minimum[axis] = System.Math.min(minimum[axis], value);
			maximum[axis] = System.Math.max(maximum[axis], value);
		}
		scale = System.Math.max(scale, readMaximumScale(data.subarray(offset, offset + 16)));
	}
	const center = [(minimum[0] + maximum[0]) * 0.5, (minimum[1] + maximum[1]) * 0.5, (minimum[2] + maximum[2]) * 0.5];
	let radius = 0;
	for (let instanceIndex = 0; instanceIndex < instanceCount; ++instanceIndex) {
		const offset = instanceIndex * floatCount + matrixOffset;
		radius = System.Math.max(radius, readHypot(data[offset + 12] - center[0], data[offset + 13] - center[1], data[offset + 14] - center[2]));
	}
	return { center: center, radius: radius, scale: scale };
}


//==============================================================================
// 인스턴스 꼴에서 모형 행렬이 시작하는 자리. (행렬이 없으면 0)
//==============================================================================
/**
 * @param { InstanceLayout3D } instanceLayout - 버퍼의 인스턴스 꼴.
 * @returns { number } 수 단위의 자리.
 */
function readInstanceMatrixOffset(instanceLayout) {
	const attribute = instanceLayout.getAttributes().find((entry) => entry.name === TOON_INSTANCE_MATRIX_NAME);
	return attribute !== undefined ? attribute.offset : 0;
}


//==============================================================================
// 점광을 고를 구역들을 버퍼에 맞추기. (Renderer3D.setInstanceBufferPointLightCellSize 를 부른 버퍼만, 그릴 때 부른다)
// - 버퍼를 고쳤으면 인스턴스를 자리로 다시 나눈다. 구역의 차례는 처음 나온 인스턴스의 차례다.
// - 구역의 구는 자리들을 두르고 모형이 닿는 거리를 더한 것이다. 버퍼 하나를 여러 모형(줄기와 잎)이 같이 쓰면 지금까지 그린 것 가운데 가장 큰 거리를 써서 같은 빛을 고른다.
//==============================================================================
/**
 * @param { object } instanceBuffer - createInstanceBuffer 의 결과. (pointLightCells 의 cellSize 가 있는 것)
 * @param { object } mesh - 그리는 모형.
 * @private
 */
export function updateInstancePointLightCells(instanceBuffer, mesh) {
	const cells = instanceBuffer.pointLightCells;
	const center = mesh.boundingCenter;
	const reach = System.Math.max(cells.reach, readHypot(center[0], center[1], center[2]) + mesh.boundingRadius);
	const isMoved = cells.sourceGeneration !== instanceBuffer.generation;
	if (!isMoved && reach === cells.reach) {
		return;
	}
	if (isMoved) {
		cells.sourceGeneration = instanceBuffer.generation;
		writeInstancePointLightCells(cells, instanceBuffer);
		cells.mapGeneration = nextInstancePointLightGeneration;
		nextInstancePointLightGeneration += 1;
	}
	cells.reach = reach;
	for (let index = 0; index < cells.count; ++index) {
		const offset = index * INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT;
		cells.values[offset + 3] = cells.placementValues[index * 2] + cells.placementValues[index * 2 + 1] * reach;
	}
	cells.generation = nextInstancePointLightGeneration;
	nextInstancePointLightGeneration += 1;
}

//==============================================================================
// 인스턴스를 자리로 나눠 구역마다의 가운데, 자리들의 반지름, 가장 큰 크기 적기.
//==============================================================================
/**
 * @param { object } cells - 인스턴스 버퍼의 pointLightCells.
 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
 * @private
 */
function writeInstancePointLightCells(cells, instanceBuffer) {
	const data = instanceBuffer.data;
	const floatCount = instanceBuffer.layout.getFloatCount();
	const matrixOffset = readInstanceMatrixOffset(instanceBuffer.layout);
	const instanceCount = System.Math.floor(data.length / floatCount);
	if (cells.instanceCells.length < instanceCount) {
		cells.instanceCells = new System.Int32Array(instanceCount);
	}
	cells.instanceCount = instanceCount;
	const instanceCells = cells.instanceCells;
	const readCellIndex = (value) => {
		return System.Math.max(-INSTANCE_POINT_LIGHT_CELL_LIMIT, System.Math.min(INSTANCE_POINT_LIGHT_CELL_LIMIT, System.Math.floor(value / cells.cellSize) || 0)) + INSTANCE_POINT_LIGHT_CELL_LIMIT;
	};
	const cellTable = new System.Map(); // 구역의 열쇠 → 구역 번호.
	const boundsList = []; // 구역마다 { minimum, maximum, count, scale }.
	for (let instanceIndex = 0; instanceIndex < instanceCount; ++instanceIndex) {
		const offset = instanceIndex * floatCount + matrixOffset;
		const key = (readCellIndex(data[offset + 12]) * INSTANCE_POINT_LIGHT_CELL_STRIDE + readCellIndex(data[offset + 13])) * INSTANCE_POINT_LIGHT_CELL_STRIDE + readCellIndex(data[offset + 14]);
		let cellIndex = cellTable.get(key);
		if (cellIndex === undefined) {
			cellIndex = boundsList.length;
			cellTable.set(key, cellIndex);
			boundsList.push({ minimum: [System.Infinity, System.Infinity, System.Infinity], maximum: [-System.Infinity, -System.Infinity, -System.Infinity], count: 0, scale: 0 });
		}
		const bounds = boundsList[cellIndex];
		for (let axis = 0; axis < 3; ++axis) {
			bounds.minimum[axis] = System.Math.min(bounds.minimum[axis], data[offset + 12 + axis]);
			bounds.maximum[axis] = System.Math.max(bounds.maximum[axis], data[offset + 12 + axis]);
		}
		bounds.count += 1;
		bounds.scale = System.Math.max(bounds.scale, readMaximumScale(data.subarray(offset, offset + 16)));
		instanceCells[instanceIndex] = cellIndex;
	}
	cells.count = boundsList.length;
	if (cells.values.length < cells.count * INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT) {
		cells.values = new System.Float64Array(cells.count * INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT * 2);
		cells.placementValues = new System.Float64Array(cells.count * 4);
	}
	const values = cells.values;
	const placementValues = cells.placementValues;
	for (let cellIndex = 0; cellIndex < cells.count; ++cellIndex) {
		const bounds = boundsList[cellIndex];
		const offset = cellIndex * INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT;
		for (let axis = 0; axis < 3; ++axis) {
			values[offset + axis] = (bounds.minimum[axis] + bounds.maximum[axis]) * 0.5;
		}
		values[offset + 4] = bounds.count;
		placementValues[cellIndex * 2] = 0;
		placementValues[cellIndex * 2 + 1] = bounds.scale;
	}
	for (let instanceIndex = 0; instanceIndex < instanceCount; ++instanceIndex) {
		const position = instanceIndex * floatCount + matrixOffset + 12;
		const cellIndex = instanceCells[instanceIndex];
		const offset = cellIndex * INSTANCE_POINT_LIGHT_CELL_FLOAT_COUNT;
		placementValues[cellIndex * 2] = System.Math.max(placementValues[cellIndex * 2], readHypot(data[position] - values[offset], data[position + 1] - values[offset + 1], data[position + 2] - values[offset + 2]));
	}
}


//==============================================================================
// 꼭짓점 배열의 경계 구. (stride 마다 앞 셋이 자리, 가운데는 상자의 가운데)
//==============================================================================
/**
 * @param { Float32Array } positions - 꼭짓점 배열.
 * @param { number } stride - 꼭짓점 하나의 수 개수.
 * @returns { object } 경계 구. ({ center, radius })
 */
function readBoundingSphere(positions, stride) {
	const minimum = [System.Infinity, System.Infinity, System.Infinity];
	const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
	for (let offset = 0; offset + 3 <= positions.length; offset += stride) {
		for (let axis = 0; axis < 3; ++axis) {
			minimum[axis] = System.Math.min(minimum[axis], positions[offset + axis]);
			maximum[axis] = System.Math.max(maximum[axis], positions[offset + axis]);
		}
	}
	if (minimum[0] > maximum[0]) {
		return { center: [0, 0, 0], radius: 0 };
	}
	const center = [(minimum[0] + maximum[0]) * 0.5, (minimum[1] + maximum[1]) * 0.5, (minimum[2] + maximum[2]) * 0.5];
	let radius = 0;
	for (let offset = 0; offset + 3 <= positions.length; offset += stride) {
		radius = System.Math.max(radius, readHypot(positions[offset] - center[0], positions[offset + 1] - center[1], positions[offset + 2] - center[2]));
	}
	return { center: center, radius: radius };
}


//==============================================================================
// 모프 타깃이 꼭짓점을 옮길 수 있는 가장 긴 길이. (타깃마다 가장 긴 위치 델타의 합, 가중치를 1 까지로 보고 경계 구에 더한다, 타깃이 없으면 0)
//==============================================================================
/**
 * @param { Array<object> | undefined } morphTargets - [{ positionDeltas }] (없으면 undefined)
 * @returns { number } 길이. (모형 좌표)
 */
function readMorphExtent(morphTargets) {
	if (morphTargets === undefined || morphTargets === null) {
		return 0;
	}
	let extent = 0;
	for (const morphTarget of morphTargets) {
		const positionDeltas = morphTarget.positionDeltas;
		let longestSquare = 0;
		for (let index = 0; index + 2 < positionDeltas.length; index += 3) {
			longestSquare = System.Math.max(longestSquare, positionDeltas[index] * positionDeltas[index] + positionDeltas[index + 1] * positionDeltas[index + 1] + positionDeltas[index + 2] * positionDeltas[index + 2]);
		}
		extent += System.Math.sqrt(longestSquare);
	}
	return extent;
}


//==============================================================================
// 바깥선 껍데기의 꼭짓점 색을 올리기 전까지 들고 있을 꼴로 줄이기. (안쪽용)
// - 부품 색은 껍데기 하나의 모든 점에 같아서, 같은 색이 이어진 묶음마다 색 하나와 점 수로 담는다. (묶음마다 16 바이트)
// - 점마다 색이 달라 묶음이 더 크면 색을 그대로 베낀다. (점마다 12 바이트, vertexCounts 는 null)
// - 받은 배열은 붙들지 않는다. (부른 쪽이 나중에 고쳐도 걸리지 않는다)
//==============================================================================
/**
 * @param { Float32Array } outlineColorData - 껍데기 점마다 sRGB 색 셋.
 * @param { number } vertexCount - 껍데기 점 수. (1 이상)
 * @returns { object } { vertexCount, colors, vertexCounts } (colors 는 묶음마다 셋, vertexCounts 는 묶음마다 점 수나 null)
 */
function packOutlineColors(outlineColorData, vertexCount) {
	const floatCount = vertexCount * 3;
	const isRunStart = (offset) => {
		return offset === 0 || outlineColorData[offset] !== outlineColorData[offset - 3] || outlineColorData[offset + 1] !== outlineColorData[offset - 2] || outlineColorData[offset + 2] !== outlineColorData[offset - 1];
	};
	let runCount = 0;
	for (let offset = 0; offset < floatCount; offset += 3) {
		runCount += isRunStart(offset) ? 1 : 0;
	}
	if (runCount * 4 >= floatCount) {
		return { vertexCount: vertexCount, colors: outlineColorData.slice(0, floatCount), vertexCounts: null };
	}
	const colors = new System.Float32Array(runCount * 3);
	const vertexCounts = new System.Uint32Array(runCount);
	let runIndex = -1;
	for (let offset = 0; offset < floatCount; offset += 3) {
		if (isRunStart(offset)) {
			++runIndex;
			colors[runIndex * 3] = outlineColorData[offset];
			colors[runIndex * 3 + 1] = outlineColorData[offset + 1];
			colors[runIndex * 3 + 2] = outlineColorData[offset + 2];
		}
		++vertexCounts[runIndex];
	}
	return { vertexCount: vertexCount, colors: colors, vertexCounts: vertexCounts };
}


//==============================================================================
// 줄여 둔 껍데기 꼭짓점 색을 점마다 셋으로 풀기. (안쪽용, packOutlineColors 에 준 값과 비트까지 같다)
//==============================================================================
/**
 * @param { object } outlineColorSource - packOutlineColors 의 결과.
 * @returns { Float32Array } 껍데기 점마다 sRGB 색 셋.
 */
function unpackOutlineColors(outlineColorSource) {
	const colors = outlineColorSource.colors;
	const vertexCounts = outlineColorSource.vertexCounts;
	if (vertexCounts === null) {
		return colors;
	}
	const outlineColorData = new System.Float32Array(outlineColorSource.vertexCount * 3);
	let offset = 0;
	for (let runIndex = 0; runIndex < vertexCounts.length; ++runIndex) {
		for (let vertexIndex = 0; vertexIndex < vertexCounts[runIndex]; ++vertexIndex) {
			outlineColorData[offset] = colors[runIndex * 3];
			outlineColorData[offset + 1] = colors[runIndex * 3 + 1];
			outlineColorData[offset + 2] = colors[runIndex * 3 + 2];
			offset += 3;
		}
	}
	return outlineColorData;
}


//==============================================================================
// UV 꼭짓점 배열 짓기. (2 번 UV 가 없으면 점마다 UV 2, 있으면 UV 와 2 번 UV 를 섞어 4)
// - 셰이더의 vertexUv 는 vec4 다. 2 개만 올리면 zw 는 (0, 1) 로 읽힌다.
//==============================================================================
/**
 * @param { Float32Array } uvData - UV. (점마다 2)
 * @param { Float32Array | null } uv1Data - 2 번 UV. (점마다 2, 없으면 null)
 * @param { number } vertexCount - 점 수.
 * @returns { Float32Array } 점마다 2 나 4.
 * @example <caption>UV 와 2 번 UV 를 한 배열로 섞기</caption>
 * import { readUvData } from "./vanilla.js";
 * const uvData = new Float32Array([0, 0, 1, 0, 1, 1]);
 * const uv1Data = new Float32Array([0.5, 0.5, 0.6, 0.5, 0.6, 0.6]);
 * const data = readUvData(uvData, uv1Data, 3);
 * if (data.length !== 12 || data[2] !== 0.5 || data[7] !== 0.5) {
 * 	throw new Error("unexpected uv data");
 * }
 */
export function readUvData(uvData, uv1Data, vertexCount) {
	if (uv1Data === null) {
		return uvData.length === vertexCount * 2 ? uvData : uvData.subarray(0, vertexCount * 2);
	}
	const data = new System.Float32Array(vertexCount * 4);
	for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
		data[vertexIndex * 4] = uvData[vertexIndex * 2];
		data[vertexIndex * 4 + 1] = uvData[vertexIndex * 2 + 1];
		data[vertexIndex * 4 + 2] = uv1Data[vertexIndex * 2];
		data[vertexIndex * 4 + 3] = uv1Data[vertexIndex * 2 + 1];
	}
	return data;
}


//==============================================================================
// 껍데기 꼭짓점 배열 짓기. (점마다 바탕 자리 3 과 미는 쪽 3, 미는 쪽은 사본 자리 - 바탕 자리)
// - 바탕 자리가 없거나 길이가 다르면(GLB 에 지어 둔 껍데기) 사본 자리를 바탕으로 두고 미는 쪽은 0 이다. (굵기 배를 걸지 않는다)
//==============================================================================
/**
 * @param { Float32Array } outlineVertexData - 지은 굵기로 민 사본 자리. (3 씩)
 * @param { Float32Array | undefined | null } outlineBaseData - 밀기 전 바탕 자리. (3 씩)
 * @returns { Float32Array } 점마다 6 개.
 * @example <caption>MeshBuilder 의 껍데기를 바탕 자리와 미는 쪽으로 풀기</caption>
 * import { readOutlineVertexData, MeshBuilder, createBoxGeometry, Matrix4 } from "./vanilla.js";
 * const builder = new MeshBuilder();
 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#a0a0a0", { outlineWidth: 0.02 });
 * const arrays = builder.readArrays();
 * const outlineData = readOutlineVertexData(arrays.outlineVertexData, arrays.outlineBaseData);
 * const firstPush = Math.hypot(outlineData[3], outlineData[4], outlineData[5]);
 * if (outlineData.length !== arrays.outlineVertexData.length * 2 || firstPush <= 0) {
 * 	throw new Error("unexpected outline data");
 * }
 */
export function readOutlineVertexData(outlineVertexData, outlineBaseData) {
	const pointCount = System.Math.floor(outlineVertexData.length / 3);
	const hasBase = outlineBaseData !== undefined && outlineBaseData !== null && outlineBaseData.length === outlineVertexData.length;
	const data = new System.Float32Array(pointCount * 6);
	for (let pointIndex = 0; pointIndex < pointCount; ++pointIndex) {
		for (let axis = 0; axis < 3; ++axis) {
			const outlineValue = outlineVertexData[pointIndex * 3 + axis];
			const baseValue = hasBase ? outlineBaseData[pointIndex * 3 + axis] : outlineValue;
			data[pointIndex * 6 + axis] = baseValue;
			data[pointIndex * 6 + 3 + axis] = outlineValue - baseValue;
		}
	}
	return data;
}


//==============================================================================
// 묶인 버텍스 어레이의 삼각형 범위 그리기. (번호의 형식대로, 형식이 0 이면 번호 없이 꼭짓점 차례로, 렌더러의 그리기와 선의 판이 같이 쓴다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { number } componentType - 번호의 형식. (UNSIGNED_INT, UNSIGNED_SHORT, 0 이면 번호 없음)
 * @param { number } start - 첫 번호나 꼭짓점의 자리.
 * @param { number } count - 번호나 꼭짓점의 수.
 * @param { number } instanceCount - 인스턴스 수. (0 이면 보통 그리기)
 */
export function drawTriangleRange(webGL2RenderingContext, componentType, start, count, instanceCount) {
	if (componentType === 0) {
		if (instanceCount > 0) {
			webGL2RenderingContext.drawArraysInstanced(webGL2RenderingContext.TRIANGLES, start, count, instanceCount);
		}
		else {
			webGL2RenderingContext.drawArrays(webGL2RenderingContext.TRIANGLES, start, count);
		}
		return;
	}
	const byteOffset = start * (componentType === webGL2RenderingContext.UNSIGNED_SHORT ? 2 : 4);
	if (instanceCount > 0) {
		webGL2RenderingContext.drawElementsInstanced(webGL2RenderingContext.TRIANGLES, count, componentType, byteOffset, instanceCount);
	}
	else {
		webGL2RenderingContext.drawElements(webGL2RenderingContext.TRIANGLES, count, componentType, byteOffset);
	}
}


//==============================================================================
// 몸의 뼈대 어트리뷰트를 지금 묶인 버텍스 어레이에 붙이기. (렌더러 메서드와 선의 판이 같이 쓴다)
//==============================================================================
function attachSkinAttributes(webGL2RenderingContext, skinBuffer) {
	const stride = SKIN_FLOAT_COUNT * 4;
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, skinBuffer);
	webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexJoints);
	webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexJoints, 4, webGL2RenderingContext.FLOAT, false, stride, 0);
	webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexWeights);
	webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexWeights, 4, webGL2RenderingContext.FLOAT, false, stride, 16);
}


//==============================================================================
// 몸의 꼭짓점, 뼈대, UV 어트리뷰트와 번호 버퍼를 지금 묶인 버텍스 어레이에 붙이기. (스킨 모형의 드로어블은 그 버퍼들을 스스로 붙인다)
//==============================================================================
function attachBodyAttributes(webGL2RenderingContext, mesh) {
	if (mesh.vertexBuffer === null) {
		mesh.attachBody(webGL2RenderingContext);
		return;
	}
	const stride = VERTEX_FLOAT_COUNT * 4;
	const attributeLayouts = [
		[ATTRIBUTE_LOCATIONS_3D.vertexPosition, 3, 0],
		[ATTRIBUTE_LOCATIONS_3D.vertexNormal, 3, 12],
		[ATTRIBUTE_LOCATIONS_3D.vertexColor, 3, 24],
		[ATTRIBUTE_LOCATIONS_3D.vertexMaterial, 2, 36],
		[ATTRIBUTE_LOCATIONS_3D.vertexDetail, 4, 44],
	];
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.vertexBuffer);
	for (const attributeLayout of attributeLayouts) {
		webGL2RenderingContext.enableVertexAttribArray(attributeLayout[0]);
		webGL2RenderingContext.vertexAttribPointer(attributeLayout[0], attributeLayout[1], webGL2RenderingContext.FLOAT, false, stride, attributeLayout[2]);
	}
	if (mesh.skinBuffer !== null) {
		attachSkinAttributes(webGL2RenderingContext, mesh.skinBuffer);
	}
	if (mesh.uvBuffer !== null) {
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.uvBuffer);
		webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexUv);
		webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexUv, mesh.hasSecondUv ? 4 : 2, webGL2RenderingContext.FLOAT, false, mesh.hasSecondUv ? 16 : 8, 0);
	}
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, mesh.bodyIndexBuffer);
}


//==============================================================================
// 인스턴스 버퍼를 지금 묶인 버텍스 어레이의 인스턴스 어트리뷰트로. (행렬 네 줄, 틴트, 인스턴스마다 하나씩)
//==============================================================================
function attachInstanceAttributes(webGL2RenderingContext, instanceBuffer) {
	const stride = DEFAULT_INSTANCE_FLOAT_COUNT * 4;
	webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, instanceBuffer);
	for (let columnIndex = 0; columnIndex < 5; ++columnIndex) {
		const location = ATTRIBUTE_LOCATIONS_3D.instanceMatrix0 + columnIndex;
		webGL2RenderingContext.enableVertexAttribArray(location);
		webGL2RenderingContext.vertexAttribPointer(location, 4, webGL2RenderingContext.FLOAT, false, stride, columnIndex * 16);
		webGL2RenderingContext.vertexAttribDivisor(location, 1);
	}
}


//==============================================================================
// 모형의 몸과 인스턴스 버퍼 하나를 묶은 버텍스 어레이 짓기. (선의 판이 몸 묶음 자리와 따로 쓰는 인스턴스 버퍼용, 드로우 호출을 몸과 같이 묶음 자리로 둔다)
//==============================================================================
export function createMeshInstanceVertexArray(webGL2RenderingContext, mesh, instanceBuffer) {
	const vertexArray = webGL2RenderingContext.createVertexArray();
	webGL2RenderingContext.bindVertexArray(vertexArray);
	attachBodyAttributes(webGL2RenderingContext, mesh);
	attachInstanceAttributes(webGL2RenderingContext, instanceBuffer);
	webGL2RenderingContext.bindVertexArray(null);
	return vertexArray;
}


//==============================================================================
// 인스턴스 꼴. (인스턴스 하나의 어트리뷰트 차례, Renderer3D.createInstanceBuffer 와 ToonRenderer.drawMeshInstanceBuffer 가 쓴다)
// - 옛 이름 ToonInstanceLayout 은 이 클래스와 같다. (vanilla.js 가 같은 클래스를 두 이름으로 낸다)
// - 어트리뷰트마다 { name, size }. 이름이 instanceMatrix(16) 면 모형 행렬, instanceTint(4) 면 곱하는 색으로 엔진이 읽는다.
//   instanceMatrix 는 아핀 3x4 로 읽고 아래 줄 네 칸(원소 3, 7, 11, 15)은 그 인스턴스의 빛남(sRGB r, g, b 와 선형 세기, vertex.emissive)이다. Matrix4 원소를 그대로 담으면 빛남이 없다.
// - instanceLineId(1) 는 화면 공간 바깥선의 인스턴스마다 선 번호다. (ScreenOutline.drawMeshInstanceBuffer, ToonDrawQueue.addMeshInstanceBuffer)
//   사용자 어트리뷰트의 마지막 자리(TOON_INSTANCE_LINE_ID_LOCATION)를 쓰므로 이것이 있으면 사용자 어트리뷰트는 하나 적게 넣는다. 정점 조각도 그 이름으로 읽을 수 있다.
// - 그 밖의 이름은 사용자 어트리뷰트다. TOON_MAXIMUM_INSTANCE_ATTRIBUTES 개까지, 크기 1 ~ 4. 정점 조각이 그 이름의 in 으로 읽는다. (자리 13 부터)
// - instanceMatrix 가 없으면 모형 행렬은 단위 행렬이다. 정점 조각이 vertex.modelMatrix 를 지어 넣는다. (자리, 돌림, 크기를 몇 수로만 담을 때)
// - instanceTint 가 없으면 틴트는 1 이다.
//==============================================================================
/**
 * @example <caption>행렬 없이 자리와 크기만 담는 꼴</caption>
 * import { ToonRenderer, InstanceLayout3D, ToonMaterial } from "./vanilla.js";
 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
 * const instanceLayout = new InstanceLayout3D([{ name: "instanceOffset", size: 3 }, { name: "instanceScale", size: 1 }, { name: "instanceTint", size: 4 }]);
 * const material = new ToonMaterial({
 * 	name: "scatter",
 * 	vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.localPosition = vertex.localPosition * instanceScale + instanceOffset; }",
 * });
 * renderer.prepareMaterial(material, instanceLayout);
 * const data = new Float32Array(instanceLayout.getFloatCount() * 2);
 * data.set([0, 0, 0, 1, 1, 1, 1, 1, 2, 0, 0, 0.5, 1, 0.6, 0.6, 1]);
 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
 */
export class InstanceLayout3D {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #id;
	/** @private @type { Array<object> } */ #attributes; // { name, size, offset (수 단위), location (사용자 어트리뷰트와 선 번호만, 아니면 -1) }
	/** @private @type { number } */ #floatCount;
	/** @private @type { boolean } */ #hasMatrix;
	/** @private @type { boolean } */ #hasTint;
	/** @private @type { boolean } */ #hasLineId;
	/** @private @type { string } */ #matrixChunk; // 인스턴스마다 모형 행렬을 짓는 정점 조각. (엔진의 뿌리기만 쓴다, 없으면 빈 글)

	//==============================================================================
	// 생성. (이름이 겹치거나, 크기가 맞지 않거나, 사용자 어트리뷰트가 너무 많으면 던진다)
	// - matrixChunk 는 엔진 안에서만 쓴다: mat4 readInstanceMatrix(mat4 objectMatrix, vec3 localPosition) 을 내는 GLSL. (insertInstanceMatrix 머리말)
	//==============================================================================
	/**
	 * @constructor
	 * @param { Array<object> } attributes - { name, size } 의 배열.
	 * @param { string } [matrixChunk] - 인스턴스의 모형 행렬을 짓는 GLSL. (엔진 안에서만 쓴다, 기본 빈 글)
	 */
	constructor(attributes, matrixChunk = "") {
		this.#matrixChunk = matrixChunk;
		this.#id = nextInstanceLayoutId;
		nextInstanceLayoutId += 1;
		this.#attributes = [];
		this.#floatCount = 0;
		this.#hasMatrix = false;
		this.#hasTint = false;
		this.#hasLineId = false;
		const names = new System.Set();
		let customCount = 0;
		const hasLineId = attributes.some((attribute) => {
			return attribute.name === TOON_INSTANCE_LINE_ID_NAME;
		});
		const maximumCustomCount = hasLineId ? TOON_MAXIMUM_INSTANCE_ATTRIBUTES - 1 : TOON_MAXIMUM_INSTANCE_ATTRIBUTES;
		this.#hasLineId = hasLineId;
		for (const attribute of attributes) {
			const name = attribute.name;
			const size = attribute.size;
			if (typeof name !== "string" || !SHADER_NAME_PATTERN.test(name) || names.has(name)) {
				throw new System.Error(`인스턴스 어트리뷰트 이름이 맞지 않습니다: ${name}`);
			}
			names.add(name);
			let location = -1;
			if (name === TOON_INSTANCE_MATRIX_NAME) {
				if (size !== 16) {
					throw new System.Error("instanceMatrix 의 크기는 16 입니다.");
				}
				this.#hasMatrix = true;
			}
			else if (name === TOON_INSTANCE_TINT_NAME) {
				if (size !== 4) {
					throw new System.Error("instanceTint 의 크기는 4 입니다.");
				}
				this.#hasTint = true;
			}
			else if (name === TOON_INSTANCE_LINE_ID_NAME) {
				if (size !== 1) {
					throw new System.Error("instanceLineId 의 크기는 1 입니다.");
				}
				location = TOON_INSTANCE_LINE_ID_LOCATION;
			}
			else {
				if (!System.Number.isInteger(size) || size < 1 || size > 4) {
					throw new System.Error(`인스턴스 어트리뷰트 ${name} 의 크기는 1 ~ 4 입니다.`);
				}
				if (customCount >= maximumCustomCount) {
					throw new System.Error(`사용자 인스턴스 어트리뷰트는 ${maximumCustomCount} 개까지입니다. (instanceLineId 가 있으면 하나 적다)`);
				}
				location = TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION + customCount;
				customCount += 1;
			}
			this.#attributes.push({ name: name, size: size, offset: this.#floatCount, location: location });
			this.#floatCount += size;
		}
	}

	//==============================================================================
	// 번호 반환. (꼴마다 다르다)
	//==============================================================================
	/**
	 * @returns { number } 꼴 번호.
	 */
	getId() {
		return this.#id;
	}

	//==============================================================================
	// 어트리뷰트 목록 반환.
	//==============================================================================
	/**
	 * @returns { Array<object> } { name, size, offset, location } 의 배열. (offset 은 수 단위, location 은 사용자 어트리뷰트와 instanceLineId 만, 아니면 -1)
	 */
	getAttributes() {
		return this.#attributes;
	}

	//==============================================================================
	// 인스턴스 하나의 수 개수.
	//==============================================================================
	/**
	 * @returns { number } 인스턴스 하나의 수 개수.
	 */
	getFloatCount() {
		return this.#floatCount;
	}

	//==============================================================================
	// 모형 행렬이 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceMatrix 가 있으면 true.
	 */
	hasMatrix() {
		return this.#hasMatrix;
	}

	//==============================================================================
	// 틴트가 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceTint 가 있으면 true.
	 */
	hasTint() {
		return this.#hasTint;
	}

	//==============================================================================
	// 인스턴스마다의 선 번호가 있는지.
	//==============================================================================
	/**
	 * @returns { boolean } instanceLineId 가 있으면 true.
	 * @example <caption>행렬, 틴트, 선 번호를 담는 꼴</caption>
	 * import { InstanceLayout3D } from "./vanilla.js";
	 * const instanceLayout = new InstanceLayout3D([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }, { name: "instanceLineId", size: 1 }]);
	 * if (!instanceLayout.hasLineId() || instanceLayout.getFloatCount() !== 21) {
	 * 	throw new Error("line id layout failed");
	 * }
	 */
	hasLineId() {
		return this.#hasLineId;
	}

	//==============================================================================
	// 사용자 어트리뷰트의 셰이더 선언. (in float / vec2 / vec3 / vec4 이름;)
	//==============================================================================
	/**
	 * @returns { string } 사용자 어트리뷰트마다 한 줄인 in 선언. (없으면 빈 글)
	 */
	readDeclarationSource() {
		const typeNames = ["", "float", "vec2", "vec3", "vec4"];
		let source = "";
		for (const attribute of this.#attributes) {
			if (attribute.location < 0) {
				continue;
			}
			source += `in ${typeNames[attribute.size]} ${attribute.name};\n`;
		}
		return source;
	}

	//==============================================================================
	// 인스턴스마다 모형 행렬을 짓는 정점 조각 반환. (엔진의 뿌리기만 쓴다)
	//==============================================================================
	/**
	 * @returns { string } GLSL. (없으면 빈 글)
	 * @private
	 */
	getMatrixChunk() {
		return this.#matrixChunk;
	}

	//==============================================================================
	// 인스턴스마다의 점광 번호 어트리뷰트 자리 반환. (버퍼의 pointLightCells 로 고른 번호를 이 자리에 붙인다)
	// - 사용자 어트리뷰트 자리 가운데 비어 있는 마지막 자리다. (사용자 어트리뷰트와 선 번호를 더해 셋이면 빈 자리가 없다)
	//==============================================================================
	/**
	 * @returns { number } 자리. (받지 않는 꼴이면 -1, 버퍼 전체가 같은 번호를 유니폼으로 받는다)
	 * @private
	 */
	getPointLightLocation() {
		if (this.#matrixChunk === "" && !this.#hasMatrix) {
			return -1;
		}
		let location = TOON_INSTANCE_LINE_ID_LOCATION;
		while (location >= TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION && this.#attributes.some((attribute) => attribute.location === location)) {
			location -= 1;
		}
		return location >= TOON_FIRST_INSTANCE_ATTRIBUTE_LOCATION ? location : -1;
	}
}


//==============================================================================
// 정점 셰이더에 인스턴스 행렬 조각 넣기. (꼴에 조각이 없으면 글이 그대로다)
// - 조각은 mat4 readInstanceMatrix(mat4 objectMatrix, vec3 localPosition) 하나를 낸다. objectMatrix 는 버퍼 전체의 옮김(카메라 상대, worldOffset)이고, 돌려준 행렬이 그 꼭짓점의 모형 행렬이다.
//   모프 뒤, 재질의 정점 조각과 뼈대 앞에 돈다. 몸, 바깥선 껍데기, 그림자 깊이, 선의 판이 같은 조각을 쓰니 어긋나지 않는다.
// - 조각은 instanceFade 도 쓴다. (flat varying, lodFade 와 같은 뜻, 1 이상이면 버리지 않는다) 조각 셰이더에는 insertInstanceFade 가 디더를 넣는다.
//==============================================================================
/**
 * @param { string } source - 정점 셰이더나 그 조각.
 * @param { InstanceLayout3D | null } instanceLayout - 인스턴스 꼴.
 * @param { string } headAnchor - 조각을 그 앞에 넣을 글.
 * @param { string } matrixText - 모형 행렬을 짓는 셈. (이것을 readInstanceMatrix 로 싼다)
 * @param { string } positionText - 모형 안 자리의 이름.
 * @returns { string } 넣은 글.
 * @private
 */
export function insertInstanceMatrix(source, instanceLayout, headAnchor, matrixText, positionText) {
	const matrixChunk = instanceLayout !== null ? instanceLayout.getMatrixChunk() : "";
	if (matrixChunk === "") {
		return source;
	}
	const headIndex = source.lastIndexOf(headAnchor);
	const matrixIndex = source.indexOf(matrixText, headIndex);
	if (headIndex < 0 || matrixIndex < 0) {
		throw new System.Error("vertex shader has no place for the instance matrix");
	}
	return source.slice(0, headIndex) + "flat out highp float instanceFade;\n" + matrixChunk + source.slice(headIndex, matrixIndex) + `readInstanceMatrix(modelMatrix, ${positionText})` + source.slice(matrixIndex + matrixText.length);
}


//==============================================================================
// 3D 렌더러가 쓰는 인스턴스 값 올리기. (행렬 조각이 읽는 유니폼 배열 instanceValues, 인스턴스 버퍼마다)
//==============================================================================
/**
 * @param { WebGL2RenderingContext } webGL2RenderingContext - GL 컨텍스트.
 * @param { ShaderProgram } shaderProgram - 지금 쓰는 프로그램.
 * @param { Float32Array } values - vec4 를 이어 담은 수.
 * @private
 */
export function uploadInstanceValues(webGL2RenderingContext, shaderProgram, values) {
	webGL2RenderingContext.uniform4fv(shaderProgram.getUniformLocation("instanceValues[0]"), values);
}


//==============================================================================
// 3D 렌더러 바탕. (재질 종류와 상관없이 모든 3D 렌더러가 같이 쓰는 프레임 체계)
// - 프레임 시작과 끝: 보기와 투영, 절두체, 이번 프레임의 카메라(눈의 자리, 보는 방향, 거울), 보기 돌림과 카메라 기울임을 정하고,
//   앞의 GL 상태를 적어 두었다가 끝에서 돌린다. (깊이를 비우는 것은 부르는 쪽이 정한다)
// - 화면 사각형: 뷰포트 안의 사각형에만 그린다. (투영을 사각형으로 옮기고 가위를 켠다, 노드 안에 그리는 3D 뷰)
// - 카메라 상대: 켜면 렌더 원점(눈의 자리)을 뺀 값으로 GPU 에 올린다. (언리얼 5 의 큰 세계 좌표, 유니티 HDRP 의 카메라 상대 렌더링과 같은 꼴)
// - 그림자 깊이 패스: ShadowMap 과 그 캐릭터 칸, ShadowAtlas 의 칸마다 빛의 보기와 투영으로 같은 프레임 체계를 돈다.
// - 프레임 블록: 패스마다 값을 한 번 써서 유니폼 블록 고리의 칸에 올린다. (값이 같은 칸은 다시 쓴다) 바탕은 보기와 투영, 카메라, 보기 돌림, 카메라 기울임을 쓰고,
//   셰이딩 모형의 렌더러가 writeFrameBlockValues 를 덮어써 나머지 칸(그림자, 모서리 어둠, 바깥선 같은)을 더 쓴다.
// - 프레임 통계: 그린 수, 거른 수, 드로우콜을 프레임마다 센다.
// - 메시 짓기: 꼭짓점 꼴 하나(MeshBuilder.readArrays), 바깥선 껍데기, 모프 타깃 텍스처, 모형마다 한 인스턴스 버퍼를 올리고 지운다.
// - 인스턴싱: 인스턴스 꼴(InstanceLayout3D)과 영구 인스턴스 버퍼를 짓고 고치고 지운다. 모형과 인스턴스 버퍼를 묶은 버텍스 어레이를 처음 그릴 때 짓는다.
// - 뼈대: 뼈 행렬을 유니폼 블록(JointBlock)으로 올린다. (셰이딩 모형의 렌더러가 그릴 때 부른다)
// - 텍스처 짓기: 색 공간(생성 때 정함)으로 형식을 가르고, 밉맵 텍스처의 품질(이방성, 해상도 한계)을 걸고 품질이 바뀌면 프레임 입구에서 다시 건다.
// - ToonRenderer 가 이것을 상속한다. 재질과 그리기 길은 아직 셰이딩 모형의 렌더러가 쥔다.
//==============================================================================
/**
 * @class
 * @example <caption>오른쪽 위 사각형에만 그리는 프레임 열고 닫기</caption>
 * import { Renderer3D, Matrix4, Vector3 } from "./vanilla.js";
 * const canvas = document.createElement("canvas");
 * canvas.width = 320;
 * canvas.height = 240;
 * const renderer = new Renderer3D(canvas.getContext("webgl2"));
 * renderer.setScreenRect(200, 16, 104, 78);
 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 104 / 78, 0.1, 20));
 * const isShadowPass = renderer.isShadowPass();
 * renderer.endFrame();
 * renderer.clearScreenRect();
 * if (isShadowPass || renderer.getFrameStatistics().drawCallCount !== 0) {
 * 	throw new Error("unexpected frame");
 * }
 */
export class Renderer3D extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { WebGL2RenderingContext } */ #webGL2RenderingContext;
	/** @private @type { WebGLStateCache } */ #stateCache; // 컨텍스트의 GL 상태 기억. (같은 텍스처 묶음과 고른 유닛을 다시 걸지 않을 때 묻는다)
	/** @private @type { Float32Array } */ #viewProjectionElements; // 이번 패스의 보기와 투영. (화면 사각형을 걸면 그 사각형으로 옮긴 것)
	/** @private @type { Float32Array } */ #unshiftedViewProjectionElements = new System.Float32Array(16); // applyClipShift 가 옮기기 전의 것. (releaseClipShift 가 되돌린다)
	/** @private @type { Array<Array<number>> } */ #frustumPlanes; // 절두체의 면 여섯.
	/** @private @type { Array<number> } */ #cameraPosition; // 눈의 자리. ([x, y, z, 1] 원근, [0, 0, 0, 0] 직교)
	/** @private @type { Array<number> } */ #cameraForward; // 보는 방향.
	/** @private @type { boolean } */ #isFrameMirrored; // 보기 행렬이 거울에 비쳤는지.
	/** @private @type { Float32Array } */ #viewRotationElements; // 이번 프레임의 보기 돌림 3x3. (매트캡의 보기 공간 노멀)
	/** @private @type { number } */ #cameraRoll; // 이번 프레임의 카메라 기울임을 되돌리는 각. (라디안, 천사 고리)
	/** @private @type { boolean } */ #isShadowPass; // 그림자 깊이 패스 중인지.
	/** @private @type { boolean } */ #isDirectPass = false; // 부르는 쪽이 건 GL 상태 그대로 그리는 패스인지. (beginDirectPass)
	/** @private @type { Float32Array | null } */ #directJointMatrices = null; // 부르는 쪽의 상태로 그리는 패스에서 마지막으로 올리고 묶은 뼈 행렬. (같은 뼈대의 드로어블이 이어지면 다시 견주지 않는다)
	/** @private @type { number } */ #frameSerial; // 프레임 값이 바뀔 때마다 오르는 번호. (프레임 블록을 다시 쓸지 가른다)
	/** @private @type { number } */ #frameNumber; // beginFrame 마다 오르는 번호. (프레임 블록 장을 다시 쓸 수 있는지 가른다)
	/** @private @type { object | null } */ #savedState; // 앞의 그리기 상태. (끝이 돌린다)
	/** @private @type { object } */ #frameStatistics; // 한 프레임의 그린 수와 거른 수와 드로우콜.
	/** @private @type { object | null } */ #screenRect; // 그릴 화면 사각형. ({ x, y, width, height } 뷰포트 픽셀, 왼쪽 위 원점, null 이면 뷰포트 전체)
	/** @private @type { boolean } */ #isScissorApplied; // beginFrame 이 가위를 켰는지.
	/** @private @type { object } */ #frameBlocks; // 프레임 블록 고리. (createFrameRing, 장의 칸마다 한 패스의 값, GPU 가 읽는 장은 고치지 않는다)
	/** @private @type { object | null } */ #frameBlock; // 지금 frameSerial 의 프레임 블록이 든 장.
	/** @private @type { number } */ #frameBlockOffset; // 그 장 안의 칸 자리. (바이트)
	/** @private @type { number } */ #frameBlockSerial; // #frameBlock 을 고른 frameSerial. (같으면 다시 고르지 않는다)
	/** @private @type { number } */ #frameTime = 0; // 셰이더 시간 애니메이션이 읽는 프레임 시각. (초, setFrameTime, 프레임 블록의 frameTime)
	/** @private @type { boolean } */ #isCameraRelativeRendering = false; // 카메라 상대 렌더링을 켰는지. (setCameraRelativeRendering)
	/** @private @type { boolean } */ #isRelativePass = false; // 지금 패스가 렌더 원점을 뺀 값으로 그리는지.
	/** @private @type { Array<number> } */ #renderOrigin = ZERO_RENDER_ORIGIN; // 지금 패스의 렌더 원점. ([x, y, z] 64 비트 수, 카메라 상대가 아니면 원점)
	/** @private @type { string } */ #colorSpace; // 색 공간. (ColorSpace, 생성 때 정함, 색 텍스처 형식을 가른다, 셰이딩 모형의 렌더러는 프로그램의 정의도 이것으로 가른다)
	/** @private @type { TextureQualityTracker } */ #textureQualityTracker; // createTexture 로 지은 밉맵 텍스처의 품질(이방성, 해상도 한계) 다시 걸기. (deleteTexture 가 뺀다)
	/** @private @type { TextureStreaming | null } */ #textureStreaming; // 텍스처 스트리밍. (처음 쓸 때 짓는다, null 이면 아무 일도 하지 않는다)
	/** @private @type { JointBlockBuffer } */ #jointBlockBuffer; // 뼈 행렬 유니폼 블록의 버퍼. (뼈 행렬 96 개는 기본 블록 정점 유니폼 한도를 넘어 블록으로 올린다)
	/** @private @type { JointBlockBufferPool } */ #jointBlockBufferPool; // 스킨 모형의 뼈 행렬 블록 버퍼 모음. (모형마다 하나, uploadDrawableJointMatrices)
	/** @private @type { object } */ #materialBlocks; // 재질 블록 갈래. (createBlockCache, 바인딩 MATERIAL_BLOCK_BINDING, 값이 같은 블록은 하나)
	/** @private @type { WeakMap<object, object> } */ #drawEntryOfOptions = new System.WeakMap(); // 그리기 꼴 객체 → 기억 칸. ({ keys, values, numbers (얕은 사본), state (푼 칸), materialBlock, outlineBlock, ... })
	/** @private @type { number } */ #drawEntryGeneration = 1; // 블록 갈래를 지운 판 번호. (그리기 줄의 칸과 그리기 항목이 쥔 기억 칸의 블록이 지운 것을 가리키지 않게, clearBlockCache 마다 오른다)
	/** @private @type { object | null } */ #hintOptions = null; // 그리기 줄이 지금 그리는 담은 칸의 꼴 객체. (readDrawEntry 가 #hintEntry 를 바로 쓴다, 맡긴 판에서만)
	/** @private @type { object | null } */ #hintEntry = null; // 그 칸이 푼 기억 칸.
	/** @private @type { number } */ #trustSerial = 1; // 그리기 줄이 꼴을 고치지 않는다고 맡긴 판 번호. (beginTrustedOptions 마다 오른다)
	/** @private @type { boolean } */ #isTrusting = false; // 지금 맡긴 판인지. (맡긴 판에서 한 번 견준 꼴은 다시 견주지 않는다)
	/** @private @type { LightEnvironment | null } */ #cullLightEnvironment = null; // 물체별 빛 목록에 쓸 점광 자리를 담은 장면 빛과 판 번호. (readPointLightCulledMask)
	/** @private @type { number } */ #cullLightVersion = -1;
	/** @private @type { boolean } */ #isDepthPrepass = false; // 그리기 줄의 깊이 먼저 그리기 중인지. (스텐실은 견주기만 하고 깊이 쓰기는 그리기 줄이 정한다)
	/** @private @type { DrawRenderState } */ #drawRenderState; // 그리기마다의 스텐실, 깊이 비교, 깊이 쓰기.
	/** @private @type { Array<number> } */ #cullLightOrigin = ZERO_RENDER_ORIGIN; // 물체별 빛 목록의 점광 자리를 셈한 렌더 원점.
	/** @private @type { number } */ #cullLightBits = 0; // 반지름이 있어 거를 수 있는 점광의 비트.
	/** @private @type { Float64Array } */ #cullLightValues = new System.Float64Array(LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS * 4); // 점광마다 [x, y, z, 반지름]. (반지름이 있는 빛만 채운다)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 WebGL2 렌더링 컨텍스트.
	 * @param { object | null } [options] - { colorSpace (ColorSpace, 기본은 엔진의 색 공간 EngineConfiguration.colorSpace, 엔진이 없으면 gamma), ownerName (알림 글의 앞에 붙일 이름, 기본 "Renderer3D") }
	 */
	constructor(webGL2RenderingContext, options = null) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#stateCache = WebGLStateCache.attach(webGL2RenderingContext);
		this.#drawRenderState = new DrawRenderState(webGL2RenderingContext, options !== null && options.ownerName !== undefined ? options.ownerName : "Renderer3D");
		const identityMatrix = Matrix4.createIdentity();
		this.#viewProjectionElements = new System.Float32Array(identityMatrix.getElements());
		this.#frustumPlanes = extractFrustumPlanes(identityMatrix);
		this.#cameraPosition = [0, 0, 0, 0];
		this.#cameraForward = [0, 0, -1];
		this.#isFrameMirrored = false;
		this.#viewRotationElements = new System.Float32Array([1, 0, 0, 0, 1, 0, 0, 0, 1]);
		this.#cameraRoll = 0;
		this.#isShadowPass = false;
		this.#frameSerial = 1;
		this.#frameNumber = 0;
		this.#savedState = null;
		this.#frameStatistics = { drawCallCount: 0, drawnObjectCount: 0, culledObjectCount: 0, culledPointLightCount: 0, ambientOcclusionSkippedDrawCount: 0 };
		this.#screenRect = null;
		this.#isScissorApplied = false;
		const offsetAlignment = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNIFORM_BUFFER_OFFSET_ALIGNMENT);
		this.#frameBlocks = createFrameRing(typeof offsetAlignment === "number" && offsetAlignment > 0 ? offsetAlignment : 256);
		this.#frameBlock = null;
		this.#frameBlockOffset = 0;
		this.#frameBlockSerial = 0;
		this.#colorSpace = options !== null && options.colorSpace !== undefined ? readColorSpace(options.colorSpace) : readEngineColorSpace();
		this.#textureQualityTracker = new TextureQualityTracker();
		this.#textureStreaming = null;
		this.#jointBlockBuffer = new JointBlockBuffer(webGL2RenderingContext);
		this.#jointBlockBufferPool = new JointBlockBufferPool(webGL2RenderingContext);
		this.#materialBlocks = createBlockCache(MATERIAL_BLOCK_BINDING, MATERIAL_BLOCK_FLOAT_COUNT);
	}

	//==============================================================================
	// 렌더러 지우기. (프레임 블록 버퍼와 뼈 행렬 블록 버퍼와 재질 블록, 모형과 인스턴스 버퍼와 텍스처는 따로)
	//==============================================================================
	destroy() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (const page of this.#frameBlocks.pages) {
			webGL2RenderingContext.deleteBuffer(page.buffer);
		}
		this.#frameBlocks.pages.length = 0;
		this.#frameBlocks.writePage = null;
		this.#frameBlocks.boundBuffer = null;
		this.#frameBlock = null;
		this.clearBlockCache(this.#materialBlocks);
		this.#jointBlockBuffer.destroy();
		this.#jointBlockBufferPool.destroy();
		if (this.#textureStreaming !== null) {
			this.#textureStreaming.destroy();
			this.#textureStreaming = null;
		}
		super.destroy();
	}

	//==============================================================================
	// 그리기 전의 상태 적어 두기.
	//==============================================================================
	saveState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.#savedState = {
			isBlendEnabled: webGL2RenderingContext.isEnabled(webGL2RenderingContext.BLEND),
			isDepthTestEnabled: webGL2RenderingContext.isEnabled(webGL2RenderingContext.DEPTH_TEST),
			isCullFaceEnabled: webGL2RenderingContext.isEnabled(webGL2RenderingContext.CULL_FACE),
			depthMask: webGL2RenderingContext.getParameter(webGL2RenderingContext.DEPTH_WRITEMASK),
			blendSourceRGB: webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_RGB),
			blendDestinationRGB: webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_RGB),
			blendSourceAlpha: webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_SRC_ALPHA),
			blendDestinationAlpha: webGL2RenderingContext.getParameter(webGL2RenderingContext.BLEND_DST_ALPHA),
			program: webGL2RenderingContext.getParameter(webGL2RenderingContext.CURRENT_PROGRAM),
			vertexArray: webGL2RenderingContext.getParameter(webGL2RenderingContext.VERTEX_ARRAY_BINDING),
			viewport: webGL2RenderingContext.getParameter(webGL2RenderingContext.VIEWPORT),
			framebuffer: webGL2RenderingContext.getParameter(webGL2RenderingContext.FRAMEBUFFER_BINDING),
			activeTexture: webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE),
			firstUnitTexture: this.readFirstUnitTexture(),
		};
	}

	//==============================================================================
	// 유닛 0 에 묶인 텍스처 읽기. (지금 고른 유닛은 그대로 둔다, 이미 유닛 0 이면 고르지 않는다)
	//==============================================================================
	/**
	 * @returns { WebGLTexture | null } 유닛 0 의 텍스처. (없으면 null)
	 * @private
	 */
	readFirstUnitTexture() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const activeTexture = webGL2RenderingContext.getParameter(webGL2RenderingContext.ACTIVE_TEXTURE);
		if (activeTexture === webGL2RenderingContext.TEXTURE0) {
			return webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
		}
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		const texture = webGL2RenderingContext.getParameter(webGL2RenderingContext.TEXTURE_BINDING_2D);
		webGL2RenderingContext.activeTexture(activeTexture);
		return texture;
	}

	//==============================================================================
	// 적어 둔 상태로 돌리기.
	//==============================================================================
	/**
	 * @param { boolean } isFramebufferRestored - 프레임버퍼와 뷰포트도 돌릴지.
	 */
	restoreState(isFramebufferRestored) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const savedState = this.#savedState;
		this.forgetAllUniformValues();
		webGL2RenderingContext.cullFace(webGL2RenderingContext.BACK);
		webGL2RenderingContext.frontFace(webGL2RenderingContext.CCW);
		webGL2RenderingContext.colorMask(true, true, true, true);
		if (savedState === null) {
			return;
		}
		if (isFramebufferRestored) {
			const viewport = savedState.viewport;
			webGL2RenderingContext.bindFramebuffer(webGL2RenderingContext.FRAMEBUFFER, savedState.framebuffer);
			webGL2RenderingContext.viewport(viewport[0], viewport[1], viewport[2], viewport[3]);
		}
		webGL2RenderingContext.bindVertexArray(savedState.vertexArray);
		webGL2RenderingContext.useProgram(savedState.program);
		webGL2RenderingContext.depthMask(savedState.depthMask);
		webGL2RenderingContext.blendFuncSeparate(savedState.blendSourceRGB, savedState.blendDestinationRGB, savedState.blendSourceAlpha, savedState.blendDestinationAlpha);
		this.applyCapability(webGL2RenderingContext.BLEND, savedState.isBlendEnabled);
		this.applyCapability(webGL2RenderingContext.DEPTH_TEST, savedState.isDepthTestEnabled);
		this.applyCapability(webGL2RenderingContext.CULL_FACE, savedState.isCullFaceEnabled);
		// 유닛 0 의 묶음과 고른 유닛. (상태 캐시가 이미 그렇다고 기억하면 건너뛴다)
		this.bindTexture2D(0, savedState.firstUnitTexture);
		this.applyActiveTexture(savedState.activeTexture);
		this.#savedState = null;
	}

	//==============================================================================
	// 그리기 기능 켜고 끄기.
	//==============================================================================
	/**
	 * @param { GLenum } capability - WebGL 기능. (BLEND, DEPTH_TEST 같은)
	 * @param { boolean } isEnabled - 켤지.
	 * @private
	 */
	applyCapability(capability, isEnabled) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (isEnabled) {
			webGL2RenderingContext.enable(capability);
		}
		else {
			webGL2RenderingContext.disable(capability);
		}
	}

	//==============================================================================
	// 프레임의 그리기 상태 걸기. (섞기 끔, 깊이 시험 LEQUAL 과 쓰기, 뒷면 가리기, 앞면 CCW, ToonDrawQueue 가 단계 콜백 뒤에 다시 건다)
	//==============================================================================
	applyFrameState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.forgetAllUniformValues();
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.enable(webGL2RenderingContext.DEPTH_TEST);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.depthMask(true);
		webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.cullFace(webGL2RenderingContext.BACK);
		webGL2RenderingContext.frontFace(webGL2RenderingContext.CCW);
		webGL2RenderingContext.colorMask(true, true, true, true);
	}

	//==============================================================================
	// 그리기 하나의 스텐실, 깊이 비교, 깊이 쓰기 걸기. (그리기 바로 앞에 부르고, 그린 뒤 releaseDrawRenderState 로 푼다)
	// - 상태 캐시가 이미 그렇다고 기억하는 것은 다시 걸지 않는다. 모두 처음 값인 그리기는 GL 을 부르지 않는다.
	// - 깊이 먼저 그리기(setDepthPrepass) 동안은 스텐실을 견주기만 하고(쓰기 마스크 0) 깊이 쓰기는 건드리지 않는다. 색을 칠하는 그리기가 스텐실을 한 번만 바꾸게.
	// - 스텐실이 없는 판이나 2D 스텐실 자르기 안이면 스텐실을 걸지 않고 한 번 알린다.
	//==============================================================================
	/**
	 * @param { number } stencilOperationBits - 스텐실 견주기와 연산. (readStencilOperationBits, -1 이면 스텐실을 켜지 않음)
	 * @param { number } stencilValueBits - 스텐실 기준값과 두 마스크. (readStencilValueBits)
	 * @param { number } depthCompareIndex - 깊이 비교 번호. (readCompareFunctionIndex)
	 * @param { number } depthWrite - 깊이 쓰기. (1 켬, 0 끔, -1 이면 지금 그대로)
	 * @returns { number } 건 것의 비트. (releaseDrawRenderState 에 그대로 넘긴다, 0 이면 건 것이 없다)
	 * @private
	 */
	applyDrawRenderState(stencilOperationBits, stencilValueBits, depthCompareIndex, depthWrite) {
		if (stencilOperationBits < 0 && depthCompareIndex === COMPARE_FUNCTION_LESS_EQUAL_INDEX && depthWrite < 0) {
			return 0;
		}
		return this.#drawRenderState.apply(stencilOperationBits, stencilValueBits, depthCompareIndex, depthWrite, this.#isDepthPrepass);
	}

	//==============================================================================
	// 그리기 하나의 렌더 상태 풀기. (프레임의 그리기 상태로, 스텐실은 끄고 쓰기 마스크를 모두 켠다, 비우기가 마스크를 따른다)
	//==============================================================================
	/**
	 * @param { number } appliedBits - applyDrawRenderState 가 돌려준 비트.
	 * @private
	 */
	releaseDrawRenderState(appliedBits) {
		this.#drawRenderState.release(appliedBits);
	}

	//==============================================================================
	// 깊이 먼저 그리기 알리기. (그리기 줄이 깊이만 먼저 그리는 동안 켠다, applyDrawRenderState 머리말)
	//==============================================================================
	/**
	 * @param { boolean } isDepthPrepass - 깊이 먼저 그리기 중인지.
	 * @private
	 */
	setDepthPrepass(isDepthPrepass) {
		this.#isDepthPrepass = isDepthPrepass;
	}

	//==============================================================================
	// 프레임 시작. (보기와 투영과 절두체를 정하고, 앞의 상태를 적어 둔 뒤 깊이 시험과 면 가리기를 켠다, 깊이를 비우는 것은 부르는 쪽이 정한다)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewProjectionMatrix - 보기와 투영 행렬. (투영 x 보기, renderOrigin 을 주면 월드 자리에서 그것을 뺀 점을 받는 행렬)
	 * @param { Array<number> | null } [renderOrigin] - 렌더 원점. ([x, y, z] 64 비트 수, 기본 null 이면 월드 원점이고 카메라 상대가 아니다)
	 */
	beginFrame(viewProjectionMatrix, renderOrigin = null) {
		this.applyTextureQuality();
		if (this.#textureStreaming !== null) {
			this.#textureStreaming.update();
		}
		this.applyRenderOrigin(renderOrigin);
		const elements = viewProjectionMatrix.getElements();
		this.#viewProjectionElements.set(elements);
		this.#frustumPlanes = extractFrustumPlanes(viewProjectionMatrix);
		const frameCamera = readFrameCamera(elements);
		this.#cameraPosition = frameCamera.position;
		this.#cameraForward = frameCamera.forward;
		this.#isFrameMirrored = frameCamera.isMirrored;
		this.#viewRotationElements.set(readViewRotation(elements, frameCamera.forward));
		this.#cameraRoll = readCameraRoll(this.#viewRotationElements, frameCamera.isMirrored);
		this.#frameStatistics = { drawCallCount: 0, drawnObjectCount: 0, culledObjectCount: 0, culledPointLightCount: 0, ambientOcclusionSkippedDrawCount: 0 };
		this.#isShadowPass = false;
		this.#frameSerial += 1;
		this.#frameNumber += 1;
		this.saveState();
		this.applyScreenRect();
		if (this.#textureStreaming !== null) {
			this.#textureStreaming.setFrameView(this.#viewProjectionElements, this.#savedState.viewport[3]);
		}
		this.applyFrameState();
	}

	//==============================================================================
	// 프레임 끝. (적어 둔 상태로 돌린다)
	//==============================================================================
	endFrame() {
		this.releaseScreenRect();
		this.restoreState(false);
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스 시작. (SkinnedModelRenderer 가 제 그리기마다 연다, 끝은 endDirectPass)
	// - 프레임버퍼, 뷰포트, 섞기, 깊이, 면 버리기와 감기는 부르는 쪽이 건 대로 두고 적어 두지도 되돌리지도 않는다. 그리기마다의 스텐실과 깊이 비교와 깊이 쓰기는 걸고 앞의 것으로 돌린다.
	// - 보기와 투영과 눈의 자리는 받은 값 그대로다. (행렬에서 눈을 되풀지 않는다, 늘 원근으로 본다) 앞의 패스와 값이 같으면 프레임 블록도 그대로 쓴다.
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } viewProjectionElements - 보기와 투영 행렬의 수 16. (그림자 깊이면 빛의 보기와 투영, 렌더 원점을 주면 그것을 뺀 점을 받는 것)
	 * @param { object } directPass - 패스의 값. ({ cameraPosition 눈의 자리 [x, y, z] (렌더 원점을 뺀 것), renderOrigin 렌더 원점(얼린 [x, y, z], 카메라 상대가 아니면 null), isDepthOnly 그림자 깊이만 그리는지 })
	 * @private
	 */
	beginDirectPass(viewProjectionElements, directPass) {
		const { cameraPosition, renderOrigin, isDepthOnly } = directPass;
		const elements = this.#viewProjectionElements;
		const framePosition = this.#cameraPosition;
		const passOrigin = renderOrigin !== null ? renderOrigin : ZERO_RENDER_ORIGIN;
		let isSame = this.#renderOrigin === passOrigin && this.#isRelativePass === (renderOrigin !== null);
		isSame = isSame && framePosition[0] === cameraPosition[0] && framePosition[1] === cameraPosition[1] && framePosition[2] === cameraPosition[2] && framePosition[3] === 1;
		for (let index = 0; isSame && index < 16; ++index) {
			isSame = elements[index] === System.Math.fround(viewProjectionElements[index]);
		}
		if (!isSame) {
			elements.set(viewProjectionElements);
			const frameCamera = readFrameCamera(elements);
			this.#frustumPlanes = readElementsFrustumPlanes(elements);
			this.#cameraPosition = [cameraPosition[0], cameraPosition[1], cameraPosition[2], 1];
			this.#cameraForward = frameCamera.forward;
			this.#isFrameMirrored = frameCamera.isMirrored;
			this.#viewRotationElements.set(readViewRotation(elements, frameCamera.forward));
			this.#cameraRoll = readCameraRoll(this.#viewRotationElements, frameCamera.isMirrored);
			this.#isRelativePass = renderOrigin !== null;
			this.#renderOrigin = passOrigin;
			this.#frameSerial += 1;
			this.#frameNumber += 1;
		}
		this.#isShadowPass = isDepthOnly; // 프레임 블록의 값은 깊이만 그리는지와 상관없다.
		this.#isDirectPass = true;
		this.#directJointMatrices = null;
		this.forgetBlockBindings();
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스 끝. (버텍스 어레이를 풀고 텍스처 유닛 0 을 고른다)
	//==============================================================================
	/**
	 * @private
	 */
	endDirectPass() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.#isDirectPass = false;
		this.#directJointMatrices = null;
		this.#isShadowPass = false;
		webGL2RenderingContext.bindVertexArray(null);
		this.applyActiveTexture(webGL2RenderingContext.TEXTURE0);
	}

	//==============================================================================
	// 부르는 쪽의 상태로 그리는 패스 중인지.
	//==============================================================================
	/**
	 * @returns { boolean } 중이면 true.
	 * @private
	 */
	isDirectPass() {
		return this.#isDirectPass;
	}

	//==============================================================================
	// 카메라로 프레임 시작. (Camera3D 의 보기와 투영으로 beginFrame)
	//==============================================================================
	/**
	 * @param { object } camera - Camera3D. (보기와 투영을 읽는다)
	 * @example <caption>Camera3D 로 프레임 시작하기</caption>
	 * import { ToonRenderer, MeshBuilder, createCylinderGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createCylinderGeometry(0.4, 0.4, 1, 24), Matrix4.createIdentity(), "#c0a0e0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 100);
	 * camera.lookAt(Vector3.create(0, 1.5, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0));
	 * renderer.beginFrameWithCamera(camera);
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 */
	beginFrameWithCamera(camera) {
		if (this.#isCameraRelativeRendering) {
			const eyePosition = camera.getEyePosition();
			const relativeViewProjectionMatrix = camera.getRelativeViewProjectionMatrix();
			this.beginFrame(relativeViewProjectionMatrix, [eyePosition.x, eyePosition.y, eyePosition.z]);
			return;
		}
		const viewProjectionMatrix = camera.getViewProjectionMatrix();
		this.beginFrame(viewProjectionMatrix);
	}

	//==============================================================================
	// 보기와 투영 행렬로 프레임 시작. (Camera3D 없이, 투영 x 보기로 beginFrame)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewMatrix - 보기 행렬.
	 * @param { Matrix4 } projectionMatrix - 투영 행렬.
	 */
	beginFrameWithMatrices(viewMatrix, projectionMatrix) {
		if (this.#isCameraRelativeRendering) {
			const relativeView = readRelativeView(viewMatrix);
			const relativeViewProjectionMatrix = projectionMatrix.clone();
			relativeViewProjectionMatrix.multiply(relativeView.viewMatrix);
			this.beginFrame(relativeViewProjectionMatrix, relativeView.origin);
			return;
		}
		const viewProjectionMatrix = projectionMatrix.clone();
		viewProjectionMatrix.multiply(viewMatrix);
		this.beginFrame(viewProjectionMatrix);
	}

	//==============================================================================
	// 카메라 상대 렌더링 켜고 끄기. (다음 beginFrameWithCamera, beginFrameWithMatrices, 그림자 패스부터, 기본 끔)
	//==============================================================================
	/**
	 * @param { boolean } isEnabled - 켤지.
	 * @example <caption>원점에서 백만 떨어진 곳의 모형을 카메라 상대로 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, Camera3D, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#c08060", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const camera = new Camera3D();
	 * camera.setPerspective(0.8, 0.1, 100);
	 * camera.lookAt(Vector3.create(1000000, 2, 1000004), Vector3.create(1000000, 0, 1000000));
	 * renderer.setCameraRelativeRendering(true);
	 * renderer.beginFrameWithCamera(camera);
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(0.25, 0.5, 0), { worldOffset: [1000000, 0, 1000000] });
	 * renderer.endFrame();
	 * console.log(renderer.getRenderOrigin());
	 */
	setCameraRelativeRendering(isEnabled) {
		this.#isCameraRelativeRendering = isEnabled === true;
	}

	//==============================================================================
	// 카메라 상대 렌더링을 켰는지.
	//==============================================================================
	/**
	 * @returns { boolean } 켰으면 true.
	 */
	isCameraRelativeRendering() {
		return this.#isCameraRelativeRendering;
	}

	//==============================================================================
	// 지금 패스의 렌더 원점 반환. (GPU 에 올리는 월드 자리에서 뺀 자리, 카메라 상대가 아닌 패스면 [0, 0, 0])
	//==============================================================================
	/**
	 * @returns { Array<number> } [x, y, z] (64 비트 수, 담아 둔 배열, 고치지 않는다)
	 */
	getRenderOrigin() {
		return this.#renderOrigin;
	}

	//==============================================================================
	// 패스의 렌더 원점 정하기. (null 이면 월드 원점이고 카메라 상대가 아니다)
	//==============================================================================
	/**
	 * @param { Array<number> | null } renderOrigin - [x, y, z] 나 null.
	 * @private
	 */
	applyRenderOrigin(renderOrigin) {
		if (renderOrigin === null) {
			this.#isRelativePass = false;
			this.#renderOrigin = ZERO_RENDER_ORIGIN;
			return;
		}
		this.#isRelativePass = true;
		this.#renderOrigin = System.Object.freeze([renderOrigin[0], renderOrigin[1], renderOrigin[2]]);
	}

	//==============================================================================
	// 그리기의 모형 행렬 수 읽기. (카메라 상대 패스면 렌더 원점을 빼고, worldOffset 이 있으면 더해 target 에 담는다)
	// - 둘 다 없으면 modelElements 를 그대로 돌려준다. (예전과 같은 길) 빼기와 더하기는 64 비트 수로 먼저 셈해 32 비트 행렬 칸에 한 번만 줄인다.
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16.
	 * @param { Array<number> | null | undefined } worldOffset - 그리기의 월드 옮김. ([x, y, z] 나 없음)
	 * @param { Float32Array } target - 옮긴 행렬을 쓸 칸. (16)
	 * @returns { ArrayLike<number> } 그릴 모형 행렬의 수. (modelElements 나 target)
	 * @private
	 */
	readShiftedModelElements(modelElements, worldOffset, target) {
		const hasWorldOffset = worldOffset !== undefined && worldOffset !== null;
		if (!this.#isRelativePass && !hasWorldOffset) {
			return modelElements;
		}
		const renderOrigin = this.#renderOrigin;
		const shiftX = (hasWorldOffset ? worldOffset[0] : 0) - renderOrigin[0];
		const shiftY = (hasWorldOffset ? worldOffset[1] : 0) - renderOrigin[1];
		const shiftZ = (hasWorldOffset ? worldOffset[2] : 0) - renderOrigin[2];
		return writeShiftedModelElements(target, modelElements, shiftX, shiftY, shiftZ);
	}

	//==============================================================================
	// 지금 패스가 렌더 원점을 뺀 값으로 그리는지. (카메라 상대 렌더링을 켠 프레임과 그림자 패스)
	//==============================================================================
	/**
	 * @returns { boolean } 렌더 원점을 빼면 true.
	 * @private
	 */
	isRelativePass() {
		return this.#isRelativePass;
	}

	//==============================================================================
	// 이번 프레임의 카메라 반환. (보기와 투영에서 읽은 것)
	//==============================================================================
	/**
	 * @returns { object } 이번 프레임의 카메라. ({ position [x, y, z, w(1 원근, 0 직교)], forward, isMirrored })
	 */
	getFrameCamera() {
		return { position: this.#cameraPosition, forward: this.#cameraForward, isMirrored: this.#isFrameMirrored };
	}

	//==============================================================================
	// 이번 프레임의 보기 돌림 3x3 반환. (readViewRotation 의 결과, 열 차례, 행이 오른쪽, 위, 뒤, 고치지 않는다)
	//==============================================================================
	/**
	 * @returns { Float32Array } mat3 의 수 9.
	 * @private
	 */
	readViewRotationElements() {
		return this.#viewRotationElements;
	}

	//==============================================================================
	// 그릴 화면 사각형 설정. (뷰포트 픽셀, 왼쪽 위 원점, 다음 beginFrame 부터)
	//==============================================================================
	/**
	 * @param { number } x - 왼쪽 끝. (뷰포트 픽셀)
	 * @param { number } y - 위쪽 끝. (뷰포트 픽셀, 위가 0)
	 * @param { number } width - 너비. (픽셀)
	 * @param { number } height - 높이. (픽셀)
	 * @example <caption>드로잉 버퍼 오른쪽 위 사각형에만 미리보기 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createOctahedronGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const canvas = document.createElement("canvas");
	 * canvas.width = 320;
	 * canvas.height = 240;
	 * const renderer = new ToonRenderer(canvas.getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createOctahedronGeometry(0.6), Matrix4.createIdentity(), "#60c0a0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setScreenRect(200, 16, 104, 78);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 104 / 78, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * renderer.clearScreenRect();
	 */
	setScreenRect(x, y, width, height) {
		this.#screenRect = { x: x, y: y, width: System.Math.max(0, width), height: System.Math.max(0, height) };
	}

	//==============================================================================
	// 그릴 화면 사각형 풀기. (뷰포트 전체에 그림)
	//==============================================================================
	clearScreenRect() {
		this.#screenRect = null;
	}

	//==============================================================================
	// 그릴 화면 사각형 반환. (없으면 null)
	//==============================================================================
	/**
	 * @returns { object | null } 그릴 화면 사각형. ({ x, y, width, height }, 없으면 null)
	 */
	getScreenRect() {
		return this.#screenRect;
	}

	//==============================================================================
	// 화면 사각형 걸기. (beginFrame 이 상태를 적은 뒤, 클립 x, y 에 사각형의 비를 곱하고 자리를 더한 뒤 가위를 켠다)
	//==============================================================================
	/** @private */
	applyScreenRect() {
		const screenRect = this.#screenRect;
		const savedState = this.#savedState;
		if (screenRect === null || savedState === null) {
			return;
		}
		const viewport = savedState.viewport;
		const viewportWidth = System.Math.max(1, viewport[2]);
		const viewportHeight = System.Math.max(1, viewport[3]);
		const scaleX = screenRect.width / viewportWidth;
		const scaleY = screenRect.height / viewportHeight;
		const offsetX = (screenRect.x * 2 + screenRect.width) / viewportWidth - 1;
		const offsetY = 1 - (screenRect.y * 2 + screenRect.height) / viewportHeight;
		const elements = this.#viewProjectionElements;
		for (let columnIndex = 0; columnIndex < 4; ++columnIndex) {
			const clipW = elements[columnIndex * 4 + 3];
			elements[columnIndex * 4] = elements[columnIndex * 4] * scaleX + clipW * offsetX;
			elements[columnIndex * 4 + 1] = elements[columnIndex * 4 + 1] * scaleY + clipW * offsetY;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const scissorLeft = System.Math.floor(screenRect.x);
		const scissorBottom = System.Math.floor(viewportHeight - screenRect.y - screenRect.height);
		const scissorRight = System.Math.ceil(screenRect.x + screenRect.width);
		const scissorTop = System.Math.ceil(viewportHeight - screenRect.y);
		webGL2RenderingContext.enable(webGL2RenderingContext.SCISSOR_TEST);
		webGL2RenderingContext.scissor(viewport[0] + scissorLeft, viewport[1] + scissorBottom, scissorRight - scissorLeft, scissorTop - scissorBottom);
		this.#isScissorApplied = true;
	}

	//==============================================================================
	// 화면 사각형의 가위 풀기. (applyScreenRect 가 켰을 때만)
	//==============================================================================
	/** @private */
	releaseScreenRect() {
		if (!this.#isScissorApplied) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.disable(webGL2RenderingContext.SCISSOR_TEST);
		this.#isScissorApplied = false;
	}

	//==============================================================================
	// 그림자 깊이 패스 시작. (ShadowMap 의 프레임버퍼에 빛의 보기와 투영으로, 앞의 프레임버퍼와 뷰포트는 endShadowPass 가 돌린다)
	//==============================================================================
	/**
	 * @param { object } shadowMap - ShadowMap. (깊이를 그릴 곳, updateLightMatrix 로 빛 행렬을 정해 둔다)
	 * @example <caption>해의 그림자를 ShadowMap 에 드리우고 받기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, ShadowMap, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(0.6, 0.6, 0.6), Matrix4.createTranslation(0, 0.6, 0), "#e0b080", { hasOutline: true });
	 * builder.addPart(createBoxGeometry(4, 0.1, 4), Matrix4.createTranslation(0, -0.05, 0), "#a0b0a0", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * const sunDirection = renderer.getSunDirection();
	 * shadowMap.updateLightMatrix(Vector3.create(0, 0, 0), Vector3.create(sunDirection[0], sunDirection[1], sunDirection[2]), 3, 0.5, 20);
	 * renderer.beginShadowPass(shadowMap);
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endShadowPass();
	 * renderer.setShadow(shadowMap, 0.7);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 3, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 */
	beginShadowPass(shadowMap) {
		this.beginSunShadowPass(shadowMap, false);
	}

	//==============================================================================
	// 캐릭터 그림자 칸의 깊이 패스 시작. (beginShadowPass 와 같은 일을 캐릭터 칸에만, 장면 칸의 깊이는 그대로, 끝은 endShadowPass)
	// - 이 패스에서 drawMesh 로 그린 것만 캐릭터 칸에 드리운다. 그리기 줄은 DrawQueue3D.drawShadows 가 castsCharacterShadow 를 켠 것으로 이 패스를 부른다.
	//==============================================================================
	/**
	 * @param { object } shadowMap - ShadowMap. (setCharacterShadowEnabled 로 칸을 켜고 updateCharacterLightMatrix 나 fitCharacterLightMatrix 로 빛 행렬을 정해 둔다)
	 * @returns { boolean } 시작했으면 true. (캐릭터 칸이 없으면 아무것도 하지 않고 false, 그때는 endShadowPass 를 부르지 않는다)
	 * @example <caption>줄 없이 캐릭터 칸에 드리우고 받기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, ShadowMap, Matrix4, Vector3 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.5, 24, 16), Matrix4.createTranslation(0, 0.5, 0), "#e0b080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const shadowMap = new ShadowMap(webGL2RenderingContext, 1024);
	 * shadowMap.setCharacterShadowEnabled(true);
	 * shadowMap.setCharacterResolution(512);
	 * const sunDirection = renderer.getSunDirection();
	 * shadowMap.fitCharacterLightMatrix([{ center: [0, 0.5, 0], radius: 0.5 }], Vector3.create(sunDirection[0], sunDirection[1], sunDirection[2]));
	 * if (renderer.beginCharacterShadowPass(shadowMap)) {
	 * 	renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * 	renderer.endShadowPass();
	 * }
	 * renderer.setShadow(shadowMap, 0.7);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0.5, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { receivesCharacterShadow: true });
	 * renderer.endFrame();
	 * shadowMap.destroy();
	 */
	beginCharacterShadowPass(shadowMap) {
		shadowMap.followQualitySettings();
		if (shadowMap.getCharacterResolution() <= 0) {
			return false;
		}
		this.beginSunShadowPass(shadowMap, true);
		return true;
	}

	//==============================================================================
	// 해 그림자 판의 칸 하나의 깊이 패스 시작. (beginShadowPass 와 beginCharacterShadowPass 가 같이 쓴다)
	//==============================================================================
	/**
	 * @param { object } shadowMap - ShadowMap.
	 * @param { boolean } isCharacter - 캐릭터 칸이면 true, 장면 칸이면 false.
	 * @private
	 */
	beginSunShadowPass(shadowMap, isCharacter) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.saveState();
		let lightViewProjectionMatrix = isCharacter ? shadowMap.getCharacterLightViewProjectionMatrix() : shadowMap.getLightViewProjectionMatrix();
		if (this.#isCameraRelativeRendering) {
			const focusPosition = isCharacter ? shadowMap.getCharacterFocusPosition() : shadowMap.getFocusPosition();
			lightViewProjectionMatrix = isCharacter ? shadowMap.getRelativeCharacterLightViewProjectionMatrix(focusPosition) : shadowMap.getRelativeLightViewProjectionMatrix(focusPosition);
			this.applyRenderOrigin(focusPosition);
		}
		else {
			this.applyRenderOrigin(null);
		}
		this.#viewProjectionElements.set(lightViewProjectionMatrix.getElements());
		this.#frustumPlanes = extractFrustumPlanes(lightViewProjectionMatrix);
		this.#isShadowPass = true;
		this.#isFrameMirrored = false;
		this.#frameSerial += 1;
		this.forgetAllUniformValues();
		if (isCharacter) {
			shadowMap.beginCharacterRender();
		}
		else {
			shadowMap.beginRender();
		}
		this.applyShadowPassState();
	}

	//==============================================================================
	// 그림자 아틀라스 깊이 패스 시작. (아틀라스를 묶어 비우고 앞의 상태를 적어 둔다, 칸마다 setShadowAtlasTile 뒤에 drawMesh 가 깊이만 그린다, 끝은 endShadowPass)
	//==============================================================================
	/**
	 * @param { object } shadowAtlas - ShadowAtlas.
	 * @example <caption>점광 그림자 아틀라스의 칸마다 깊이 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, ShadowAtlas, Matrix4 } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createTranslation(0, 0.5, 0), "#c0a080", { hasOutline: false });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setPointLights([{ position: [0, 2.5, 1], color: [1, 0.8, 0.6], intensity: 3, range: 8, castsShadow: true }]);
	 * const shadowAtlas = new ShadowAtlas(webGL2RenderingContext, 1024);
	 * shadowAtlas.updateLights(renderer.getLightSet().getPointLights());
	 * renderer.beginShadowAtlasPass(shadowAtlas);
	 * for (let tileIndex = 0; tileIndex < shadowAtlas.getTileCount(); ++tileIndex) {
	 * 	renderer.setShadowAtlasTile(shadowAtlas, tileIndex);
	 * 	renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * }
	 * renderer.endShadowPass();
	 * renderer.setLocalShadows(shadowAtlas, 1);
	 */
	beginShadowAtlasPass(shadowAtlas) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.saveState();
		this.#isShadowPass = true;
		this.#isFrameMirrored = false;
		this.#frameSerial += 1;
		this.forgetAllUniformValues();
		shadowAtlas.beginRender();
		this.applyShadowPassState();
	}

	//==============================================================================
	// 그림자 깊이 패스의 그리기 상태 걸기. (섞기 끔, 깊이 비교 LEQUAL, 뒷면 가리기, 깊이 시험과 쓰기는 판을 묶을 때 켠다)
	//==============================================================================
	/**
	 * @private
	 */
	applyShadowPassState() {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.cullFace(webGL2RenderingContext.BACK);
	}

	//==============================================================================
	// 이번 패스의 보기와 투영 행렬 칸 반환. (카메라 상대 패스면 렌더 원점을 뺀 점을 받는 것)
	//==============================================================================
	/**
	 * @returns { Float32Array } 행렬 칸 16. (담아 둔 배열, 고치지 않는다)
	 * @private
	 */
	getPassViewProjectionElements() {
		return this.#viewProjectionElements;
	}

	//==============================================================================
	// 그림자 아틀라스의 칸 고르기. (그 칸의 보기와 투영과 절두체, 뷰포트를 건다, beginShadowAtlasPass 와 endShadowPass 사이)
	//==============================================================================
	/**
	 * @param { object } shadowAtlas - ShadowAtlas.
	 * @param { number } tileIndex - 칸 번호.
	 */
	setShadowAtlasTile(shadowAtlas, tileIndex) {
		const tile = shadowAtlas.getTile(tileIndex);
		let viewProjectionMatrix = tile.viewProjectionMatrix;
		if (this.#isCameraRelativeRendering) {
			viewProjectionMatrix = tile.relativeViewProjectionMatrix;
			this.applyRenderOrigin(tile.position);
		}
		else {
			this.applyRenderOrigin(null);
		}
		this.#viewProjectionElements.set(viewProjectionMatrix.getElements());
		this.#frustumPlanes = extractFrustumPlanes(viewProjectionMatrix);
		this.#frameSerial += 1;
		shadowAtlas.beginTile(tileIndex);
	}

	//==============================================================================
	// 화면 보기의 깊이 패스 시작. (그리기 줄이 앞머리 그림자의 깊이 판을 그릴 때, drawMesh 가 그림자 판처럼 깊이만 그린다, 끝은 endShadowPass)
	// - 보기와 렌더 원점은 이어질 beginFrame 과 같은 것을 준다. 거울에 비친 보기면 감기를 뒤집는 것도 같다.
	//==============================================================================
	/**
	 * @param { HairShadowTarget } depthTarget - 깊이를 그릴 판. (크기를 맞춘 것)
	 * @param { Matrix4 } viewProjectionMatrix - 투영 x 보기.
	 * @param { Array<number> | null } renderOrigin - 카메라 상대 렌더링의 렌더 원점. (아니면 null)
	 * @private
	 */
	beginViewDepthPass(depthTarget, viewProjectionMatrix, renderOrigin) {
		this.saveState();
		this.applyRenderOrigin(renderOrigin);
		const elements = viewProjectionMatrix.getElements();
		this.#viewProjectionElements.set(elements);
		this.#frustumPlanes = extractFrustumPlanes(viewProjectionMatrix);
		this.#isShadowPass = true;
		this.#isFrameMirrored = readFrameCamera(elements).isMirrored;
		this.#frameSerial += 1;
		this.forgetAllUniformValues();
		depthTarget.beginRender();
		this.applyShadowPassState();
	}

	//==============================================================================
	// 프레임 안에서 그리는 자리를 화면에서 옮기기. (다음 그리기부터 releaseClipShift 까지, 깊이는 그대로)
	//==============================================================================
	/**
	 * @param { number } x - 오른쪽으로 옮길 몫. (뷰포트 너비가 2)
	 * @param { number } y - 위쪽으로 옮길 몫. (뷰포트 높이가 2)
	 * @private
	 */
	applyClipShift(x, y) {
		const elements = this.#viewProjectionElements;
		this.#unshiftedViewProjectionElements.set(elements);
		for (let columnIndex = 0; columnIndex < 4; ++columnIndex) {
			const clipW = elements[columnIndex * 4 + 3];
			elements[columnIndex * 4] += clipW * x;
			elements[columnIndex * 4 + 1] += clipW * y;
		}
		this.markFrameChanged();
	}

	//==============================================================================
	// 옮긴 자리 돌리기.
	//==============================================================================
	/**
	 * @private
	 */
	releaseClipShift() {
		this.#viewProjectionElements.set(this.#unshiftedViewProjectionElements);
		this.markFrameChanged();
	}

	//==============================================================================
	// 그림자 깊이 패스 끝. (프레임버퍼와 뷰포트와 상태를 돌린다)
	//==============================================================================
	endShadowPass() {
		this.#isShadowPass = false;
		this.#frameSerial += 1;
		this.restoreState(true);
	}

	//==============================================================================
	// 그림자 깊이 패스 중인지. (beginShadowPass, beginShadowAtlasPass 와 endShadowPass 사이)
	//==============================================================================
	/**
	 * @returns { boolean } 그림자 깊이 패스면 true.
	 */
	isShadowPass() {
		return this.#isShadowPass;
	}

	//==============================================================================
	// 이번 패스의 보기 행렬이 거울에 비쳤는지. (그림자 패스는 늘 false, 그리기의 감김을 뒤집을지 가른다)
	//==============================================================================
	/**
	 * @returns { boolean } 거울에 비쳤으면 true.
	 * @private
	 */
	isFrameMirrored() {
		return this.#isFrameMirrored;
	}

	//==============================================================================
	// 이번 패스의 절두체 면 여섯 반환. (extractFrustumPlanes 의 결과, 화면 밖 거르기)
	//==============================================================================
	/**
	 * @returns { Array<Array<number>> } 면 여섯의 [a, b, c, d]. (담아 둔 배열, 고치지 않는다)
	 * @private
	 */
	getFrustumPlanes() {
		return this.#frustumPlanes;
	}

	//==============================================================================
	// 프레임 값이 바뀌었다고 알리기. (다음 그리기가 프레임 블록을 다시 쓴다, 셰이딩 모형의 렌더러가 프레임 블록에 쓰는 값을 바꿀 때 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	markFrameChanged() {
		this.#frameSerial += 1;
	}

	//==============================================================================
	// 프레임 시각 설정. (셰이더의 시간 애니메이션이 읽는 초, 프레임 블록의 frameTime, 기본 0)
	// - 유니티 셰이더의 _Time, 언리얼 머티리얼의 Time 노드와 같은 뜻이다. ToonDrawQueue 의 그리기와 ToonView3D 는 엔진 시각(TimeManager.getTime)을 스스로 넘긴다.
	// - 렌더러를 바로 쓰면 그리기 전에 넘긴다. 바뀌면 다음 그리기부터 프레임 블록에 들어간다. 쓰는 기능이 없으면 화면은 그대로다.
	// - 프레임 블록은 셰이딩 모형이 같이 쓰는 바탕 칸이라 시각도 바탕(Renderer3D)에 둔다. (툰 렌더러도 이 함수를 그대로 쓴다)
	//==============================================================================
	/**
	 * @param { number } seconds - 프레임 시각. (초, 수가 아니면 0)
	 * @example <caption>엔진 없이 렌더러를 쓸 때 프레임마다 시각 넘기기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * renderer.setFrameTime(performance.now() / 1000);
	 * if (renderer.getFrameTime() <= 0) {
	 * 	throw new Error("frame time is not set");
	 * }
	 */
	setFrameTime(seconds) {
		const frameTime = System.Number.isFinite(seconds) ? seconds : 0;
		if (frameTime !== this.#frameTime) {
			this.#frameTime = frameTime;
			this.markFrameChanged();
		}
	}

	//==============================================================================
	// 프레임 시각 반환. (setFrameTime 의 값, 기본 0)
	//==============================================================================
	/**
	 * @returns { number } 프레임 시각. (초)
	 */
	getFrameTime() {
		return this.#frameTime;
	}

	//==============================================================================
	// 기억한 GL 묶음 잊기. (렌더러 밖의 코드가 유니폼 블록 묶음을 바꿨을 수 있는 때, 프레임과 그림자 판의 시작, applyFrameState, 상태 되돌리기)
	// - 바탕은 프레임 블록과 재질 블록 묶음을 잊는다. 셰이딩 모형의 렌더러가 덮어써 자기 유니폼 기억과 블록 묶음도 잊는다.
	//==============================================================================
	/**
	 * @private
	 */
	forgetAllUniformValues() {
		this.forgetBlockBindings();
	}

	//==============================================================================
	// 기억한 유니폼 블록과 텍스처 묶음만 잊기. (부르는 쪽의 상태로 그리는 패스의 시작, 유니폼 값은 프로그램에 남아 그대로다)
	//==============================================================================
	/**
	 * @private
	 */
	forgetBlockBindings() {
		this.#frameBlocks.boundBuffer = null;
		this.#materialBlocks.boundBlock = null;
	}

	//==============================================================================
	// 그리기 기억 칸의 푼 칸 짓기. (셰이딩 모형의 렌더러가 덮어써 자기 칸 수로 짓는다, 바탕은 재질 하나)
	//==============================================================================
	/**
	 * @returns { Array<any> } 푼 칸. (0 번이 재질)
	 * @private
	 */
	createDrawState() {
		return new System.Array(1);
	}

	//==============================================================================
	// 그리기 꼴을 푼 칸에 쓰기. (셰이딩 모형의 렌더러가 덮어써 자기 칸을 푼다, 바탕은 재질만)
	//==============================================================================
	/**
	 * @param { Array<any> } state - createDrawState 의 칸.
	 * @param { object } options - 그리기 꼴. ({ material (MaterialBase 나 null) })
	 * @private
	 */
	writeDrawEntryState(state, options) {
		state[DRAW_STATE_MATERIAL_INDEX] = options.material !== undefined ? options.material : null;
	}

	//==============================================================================
	// 그리기 꼴을 재질 블록 값으로 풀기. (셰이딩 모형의 렌더러가 덮어써 자기 블록 꼴로 쓴다, 바탕은 모두 0)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 칸. (MATERIAL_BLOCK_FLOAT_COUNT)
	 * @param { object } options - 그리기 꼴.
	 * @private
	 */
	writeMaterialBlock(values, options) {
		values.fill(0);
	}

	//==============================================================================
	// 그리기 꼴 객체의 푼 칸 읽기. (앞의 그리기와 꼴 객체의 얕은 사본이 같으면 앞서 푼 것을 쓰고, 다르면 다시 푼다)
	// - 게임이 프레임마다 같은 꼴 객체를 넘기면 칸을 이름으로 찾아 풀지 않는다. (for-in 으로 있는 칸만 견준다, 난독화로 이름 읽기가 비싼 빌드에서도 싸다)
	// - 꼴 객체의 값을 그 자리에서 고치거나(틴트 같은 넷 이하 수 배열의 수까지) 칸을 더하고 빼면 다르다고 보고 다시 푼다. 재질 블록도 다시 고른다.
	//   꼴 객체는 평범한 객체다. (클래스의 get 칸은 견주지 못한다) 그리기 줄도 이것으로 꼴을 읽는다.
	//==============================================================================
	/**
	 * @param { object } options - 그리기 꼴.
	 * @returns { object } { state (createDrawState 의 칸), materialBlock, outlineBlock, ... }
	 * @private
	 */
	readDrawEntry(options) {
		if (options === this.#hintOptions) {
			return this.readHeldDrawEntry(this.#hintEntry);
		}
		let entry = this.#drawEntryOfOptions.get(options);
		if (entry === undefined) {
			entry = this.createDrawEntry();
			this.#drawEntryOfOptions.set(options, entry);
			return this.writeKnownDrawEntry(entry, options);
		}
		return this.readKnownDrawEntry(entry, options);
	}

	//==============================================================================
	// 꼴 객체마다 기억한 칸을 맞추기. (readDrawEntry 의 기억이 있는 갈래, findDrawEntry 가 기억 칸을 이미 찾았을 때 바로 부른다)
	//==============================================================================
	/**
	 * @param { object } entry - 꼴 객체마다 기억한 칸.
	 * @param { object } options - 그리기 꼴.
	 * @returns { object } entry.
	 * @private
	 */
	readKnownDrawEntry(entry, options) {
		if (this.#isTrusting && entry.trustSerial === this.#trustSerial) {
			return entry;
		}
		if (isSameOptionsSnapshot(entry, options) && isEntryMaterialCurrent(entry)) {
			entry.trustSerial = this.#isTrusting ? this.#trustSerial : 0;
			return entry;
		}
		return this.writeKnownDrawEntry(entry, options);
	}

	//==============================================================================
	// 꼴 객체마다 기억한 칸을 새로 풀기. (값이 달라졌거나 처음 지은 칸, 재질 블록은 다시 고른다)
	//==============================================================================
	/**
	 * @param { object } entry - 꼴 객체마다 기억한 칸.
	 * @param { object } options - 그리기 꼴.
	 * @returns { object } entry.
	 * @private
	 */
	writeKnownDrawEntry(entry, options) {
		writeOptionsSnapshot(entry, options);
		this.writeDrawEntryState(entry.state, options);
		entry.materialVersion = readEntryMaterialVersion(entry);
		entry.materialBlock = null;
		entry.outlineBlock = null;
		entry.trustSerial = this.#isTrusting ? this.#trustSerial : 0;
		return entry;
	}

	//==============================================================================
	// 꼴 객체마다 기억한 칸 찾기. (readDrawEntry 와 같은데 기억한 것이 없으면 짓지 않고 null)
	// - 그리기 줄이 처음 보는 꼴 객체(게임이 프레임마다 새로 짓는 꼴)는 꼴 객체마다 기억하지 않고 담은 칸이 쥔 기억 칸에 푼다. (writeHeldDrawEntry)
	//==============================================================================
	/**
	 * @param { object } options - 그리기 꼴.
	 * @returns { object | null } 기억 칸이나 null.
	 * @private
	 */
	findDrawEntry(options) {
		const entry = this.#drawEntryOfOptions.get(options);
		if (entry === undefined) {
			return null;
		}
		if (options === this.#hintOptions) {
			return this.readHeldDrawEntry(this.#hintEntry);
		}
		return this.readKnownDrawEntry(entry, options);
	}

	//==============================================================================
	// 기억 칸 짓기. (readDrawEntry 의 칸과 같은 꼴, 아직 푼 것이 없다)
	// - materialVersion 은 푼 때의 재질 바뀜 차례 번호(셰이더를 든 재질만, 아니면 0), materialBlock 은 재질 블록, outlineBlock 과 outline 칸들은 재질 추가 패스(툰의 바깥선 껍데기)가 기억하는 블록과 그 값의 출처다.
	//==============================================================================
	/**
	 * @returns { object } 기억 칸.
	 * @private
	 */
	createDrawEntry() {
		return { keys: [], values: [], numbers: [], state: this.createDrawState(), materialVersion: 0, materialBlock: null, outlineBlock: null, outlineColor: null, outlineLightSet: null, outlineLightVersion: -1, trustSerial: 0, options: null, generation: this.#drawEntryGeneration };
	}

	//==============================================================================
	// 쥔 기억 칸 맞추기. (그리기 줄의 담은 칸과 그리기 항목이 꼴 객체와 상관없이 쥐는 칸, 꼴 객체마다 기억하지 않는다)
	// - entry 가 null 이면 짓는다. isChanged 면 견주지 않고 다시 푼다. (그리기 항목의 바뀜 표시)
	//   아니면 얕은 사본과 견주어 다를 때만 다시 푼다. 같으면 푼 칸과 재질 블록을 그대로 쓴다. (게임이 프레임마다 값이 같은 새 꼴 객체를 지어도 할당 없음)
	//==============================================================================
	/**
	 * @param { object | null } entry - 쥔 기억 칸이나 null.
	 * @param { object } options - 그리기 꼴.
	 * @param { boolean } isChanged - 꼴이 바뀐 것을 알면 true. (견주지 않는다)
	 * @returns { object } 기억 칸. (entry 가 null 이면 새 칸)
	 * @private
	 */
	writeHeldDrawEntry(entry, options, isChanged) {
		if (entry === null) {
			entry = this.createDrawEntry();
			isChanged = true;
		}
		this.readHeldDrawEntry(entry);
		if (isChanged || !isSameOptionsSnapshot(entry, options) || !isEntryMaterialCurrent(entry)) {
			writeOptionsSnapshot(entry, options);
			this.writeDrawEntryState(entry.state, options);
			entry.materialVersion = readEntryMaterialVersion(entry);
			entry.materialBlock = null;
			entry.outlineBlock = null;
		}
		entry.options = options;
		return entry;
	}

	//==============================================================================
	// 쥔 기억 칸 그대로 쓰기. (블록 갈래를 지운 뒤면 블록만 잊는다)
	//==============================================================================
	/**
	 * @param { object } entry - 쥔 기억 칸.
	 * @returns { object } entry.
	 * @private
	 */
	readHeldDrawEntry(entry) {
		if (entry.options !== null && !isEntryMaterialCurrent(entry)) {
			// 재질 값이 바뀌었다. (그리기 항목은 꼴이 그대로면 다시 풀지 않으니 여기서 재질이 정하는 칸을 맞춘다)
			this.writeDrawEntryState(entry.state, entry.options);
			entry.materialVersion = readEntryMaterialVersion(entry);
			entry.materialBlock = null;
			entry.outlineBlock = null;
		}
		if (entry.generation !== this.#drawEntryGeneration) {
			entry.materialBlock = null;
			entry.outlineBlock = null;
			entry.generation = this.#drawEntryGeneration;
		}
		return entry;
	}

	//==============================================================================
	// 그리기 줄이 지금 그리는 칸 알리기. (맡긴 판에서 그 꼴 객체의 readDrawEntry 가 칸의 기억을 바로 쓴다, null 이면 푼다)
	//==============================================================================
	/**
	 * @param { object | null } options - 담은 칸의 꼴 객체.
	 * @param { object | null } entry - 그 칸이 이번 프레임에 푼 기억 칸.
	 * @private
	 */
	setDrawEntryHint(options, entry) {
		this.#hintOptions = this.#isTrusting ? options : null;
		this.#hintEntry = this.#isTrusting ? entry : null;
	}

	//==============================================================================
	// 꼴을 고치지 않는 판 맡기 시작과 끝. (그리기 줄이 draw, drawShadows 동안 부른다, 맡긴 판에서는 꼴 객체마다 한 번만 견준다)
	// - 그리기 줄은 draw 를 부를 때까지 담은 꼴을 고치지 않는다. 단계 콜백을 부르는 동안은 멈춘다(pauseTrustedOptions).
	//==============================================================================
	/**
	 * @private
	 */
	beginTrustedOptions() {
		this.#trustSerial += 1;
		this.#isTrusting = true;
	}

	//==============================================================================
	// 맡긴 판 끝. (그리기 줄이 draw, drawShadows 끝에 try/finally 로 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	endTrustedOptions() {
		this.#isTrusting = false;
		this.#hintOptions = null;
		this.#hintEntry = null;
	}

	//==============================================================================
	// 맡긴 판 멈추기와 다시. (단계 콜백이 렌더러로 바로 그리는 동안 멈춘다)
	//==============================================================================
	/**
	 * @param { boolean } isPaused - 멈출지. (false 면 같은 판으로 다시)
	 * @private
	 */
	pauseTrustedOptions(isPaused) {
		if (isPaused) {
			// 단계 콜백에는 지금까지처럼 유닛 0 을 고른 채 넘긴다. (그리기는 유닛을 0 으로 되돌리지 않는다)
			this.applyActiveTexture(this.getWebGL2RenderingContext().TEXTURE0);
		}
		this.#isTrusting = !isPaused;
		this.#hintOptions = null;
		this.#hintEntry = null;
	}

	//==============================================================================
	// 재질 블록 갈래 반환. (createBlockCache 의 칸, 값을 values 에 써서 readUniformBlock 으로 블록을 고른다)
	//==============================================================================
	/**
	 * @returns { object } 재질 블록 갈래.
	 * @private
	 */
	getMaterialBlockCache() {
		return this.#materialBlocks;
	}

	//==============================================================================
	// 꼴의 재질 블록 읽기. (값이 같은 꼴은 같은 블록, 그리기 줄이 정렬과 자동 인스턴싱의 열쇠로 쓴다)
	//==============================================================================
	/**
	 * @param { object } options - 그리기 꼴.
	 * @returns { object } 재질 블록. (값이 같으면 같은 객체)
	 * @private
	 */
	readMaterialBlock(options) {
		return this.readEntryMaterialBlock(this.readDrawEntry(options), options);
	}

	//==============================================================================
	// 기억 칸의 재질 블록 읽기. (readMaterialBlock 과 같다, 그리기 줄이 이미 푼 기억 칸으로, 내보낸 블록이면 다시 푼다)
	//==============================================================================
	/**
	 * @param { object } drawEntry - readDrawEntry 나 writeHeldDrawEntry 의 결과.
	 * @param { object } options - 그 칸을 푼 꼴.
	 * @returns { object } 재질 블록.
	 * @private
	 */
	readEntryMaterialBlock(drawEntry, options) {
		if (drawEntry.materialBlock === null || drawEntry.materialBlock.buffer === null) {
			this.writeMaterialBlock(this.#materialBlocks.values, options);
			drawEntry.materialBlock = this.readUniformBlock(this.#materialBlocks);
		}
		return drawEntry.materialBlock;
	}

	//==============================================================================
	// 재질 블록 묶기. (바인딩 MATERIAL_BLOCK_BINDING 에 이미 묶였으면 건너뛴다)
	//==============================================================================
	/**
	 * @param { object } block - readEntryMaterialBlock 의 결과.
	 * @private
	 */
	bindMaterialBlock(block) {
		this.bindBlock(this.#materialBlocks, block);
	}

	//==============================================================================
	// 블록 묶기. (그 바인딩 자리에 이미 묶였으면 건너뛴다)
	//==============================================================================
	/**
	 * @param { object } blockCache - createBlockCache 의 결과.
	 * @param { object } block - readUniformBlock 의 결과.
	 * @private
	 */
	bindBlock(blockCache, block) {
		block.isUsed = true; // 내보낼 블록 고르기의 쓴 표시. (readUniformBlock)
		if (block !== blockCache.boundBlock) {
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, blockCache.binding, block.buffer);
			blockCache.boundBlock = block;
		}
	}

	//==============================================================================
	// 값이 같은 블록 찾기. (없으면 지어 올린다, MATERIAL_BLOCK_LIMIT 에 닿으면 오래 안 쓴 블록 하나를 내보내고 그 버퍼에 새 값을 쓴다)
	// - 내보낼 블록은 시계 꼴(second chance)로 고른다: 지은 차례의 고리를 돌며 쓴 표시(bindBlock)가 있으면 지우고 넘어가고, 없으면 그것을 내보낸다.
	// - 내보낸 블록은 buffer 가 null 이 된다. 그것을 쥔 기억 칸은 다음 그리기에 값을 다시 푼다. (갈래를 통째 지우거나 꼴 기억을 비우지 않는다)
	//==============================================================================
	/**
	 * @param { object } blockCache - createBlockCache 의 결과.
	 * @returns { object } { buffer, bits, hash, isUsed }
	 * @private
	 */
	readUniformBlock(blockCache) {
		const bits = blockCache.bits;
		const hash = readBlockHash(bits);
		let blockList = blockCache.table.get(hash);
		if (blockList !== undefined) {
			for (const block of blockList) {
				if (isSameBits(block.bits, bits)) {
					return block;
				}
			}
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const blocks = blockCache.blocks;
		let block = null;
		if (blocks.length >= MATERIAL_BLOCK_LIMIT) {
			const victim = this.evictUniformBlock(blockCache);
			block = { buffer: victim.buffer, bits: bits.slice(), hash: hash, isUsed: true };
			victim.buffer = null;
			blocks[blockCache.hand] = block;
			blockCache.hand = (blockCache.hand + 1) % blocks.length;
			blockList = blockCache.table.get(hash);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, block.buffer);
			webGL2RenderingContext.bufferSubData(webGL2RenderingContext.UNIFORM_BUFFER, 0, bits);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, null);
		}
		else {
			const buffer = webGL2RenderingContext.createBuffer();
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, buffer);
			webGL2RenderingContext.bufferData(webGL2RenderingContext.UNIFORM_BUFFER, bits, webGL2RenderingContext.STATIC_DRAW);
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, null);
			block = { buffer: buffer, bits: bits.slice(), hash: hash, isUsed: true };
			blocks.push(block);
			blockCache.count += 1;
		}
		if (blockList === undefined) {
			blockList = [];
			blockCache.table.set(hash, blockList);
		}
		blockList.push(block);
		return block;
	}

	//==============================================================================
	// 내보낼 블록 고르기. (시계 꼴, 고른 블록은 해시 칸에서 빼고 돌려준다, 버퍼는 지우지 않는다)
	//==============================================================================
	/**
	 * @param { object } blockCache - createBlockCache 의 결과. (blocks 가 MATERIAL_BLOCK_LIMIT 개)
	 * @returns { object } 내보낼 블록. (blocks[blockCache.hand] 자리)
	 * @private
	 */
	evictUniformBlock(blockCache) {
		const blocks = blockCache.blocks;
		for (;;) {
			const block = blocks[blockCache.hand];
			if (block.isUsed) {
				block.isUsed = false;
				blockCache.hand = (blockCache.hand + 1) % blocks.length;
				continue;
			}
			const blockList = blockCache.table.get(block.hash);
			const index = blockList.indexOf(block);
			blockList[index] = blockList[blockList.length - 1];
			blockList.pop();
			if (blockList.length === 0) {
				blockCache.table.delete(block.hash);
			}
			if (blockCache.boundBlock === block) {
				blockCache.boundBlock = null;
			}
			return block;
		}
	}

	//==============================================================================
	// 블록 갈래 모두 지우기. (꼴마다 기억한 칸과 쥔 기억 칸의 블록도 잊게 한다)
	//==============================================================================
	/**
	 * @param { object } blockCache - createBlockCache 의 결과.
	 * @private
	 */
	clearBlockCache(blockCache) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (const blockList of blockCache.table.values()) {
			for (const block of blockList) {
				webGL2RenderingContext.deleteBuffer(block.buffer);
				block.buffer = null;
			}
		}
		blockCache.table.clear();
		blockCache.blocks.length = 0;
		blockCache.hand = 0;
		blockCache.count = 0;
		blockCache.boundBlock = null;
		this.#drawEntryOfOptions = new System.WeakMap(); // 꼴마다 기억한 블록이 지운 것을 가리키지 않게.
		this.#drawEntryGeneration += 1; // 쥔 기억 칸도. (readHeldDrawEntry)
	}

	//==============================================================================
	// 장면 빛 올리기. (해, 반구 바탕빛, 채움 빛, 점광과 스포트라이트를 지금 프로그램의 유니폼으로, 점광 자리는 렌더 원점을 뺀 값)
	// - removedPointParts 는 품질 덜기로 셰이더에서 뺀 점광 갈래를, 그 갈래를 지우지 않은 프로그램에서도 기여가 없게 올린다. (LIGHT_UPLOAD_NO_POINT_*)
	//   그 값은 그 갈래를 지운 프로그램이 읽지 않는 값이라 지운 프로그램과 같은 화면이 된다.
	//==============================================================================
	/**
	 * @param { ShaderProgram } shaderProgram - 올릴 프로그램. (useProgram 한 것)
	 * @param { LightEnvironment } lightEnvironment - 장면 빛.
	 * @param { number } [removedPointParts] - 기여를 없앨 점광 갈래. (LIGHT_UPLOAD_NO_POINT_* 의 합, 기본 0)
	 * @private
	 */
	uploadLightEnvironmentUniforms(shaderProgram, lightEnvironment, removedPointParts = 0) {
		uploadLightEnvironment(this.getWebGL2RenderingContext(), shaderProgram, lightEnvironment, this.getRenderOrigin(), removedPointParts);
	}

	//==============================================================================
	// 물체별 빛 목록. (이 그리기의 경계에 반지름이 닿지 않는 점광의 비트, 몸 셰이더가 그 빛을 통째로 건너뛴다)
	// - 정석: 유니티 URP 포워드가 물체(렌더러)의 경계마다 닿는 추가 빛의 번호 목록(unity_LightData, unity_LightIndices)을 넘기고 셰이더가 그 빛만 도는 것,
	//   언리얼 포워드 셰이딩이 빛을 미리 걸러 닿는 빛만 셈하는 것과 같다. 여기서는 점광 여덟을 비트 하나로 넘긴다.
	// - 화면은 그대로다. 반지름이 있는 빛(range > 0)만 거르고, 경계 구의 모든 자리가 반지름 밖일 때만 거른다(여유 POINT_LIGHT_CULL_SCALE, POINT_LIGHT_CULL_MARGIN).
	//   그 빛은 셰이더의 반지름 밖 건너뛰기(거리 >= 반지름)에 모든 화소가 걸려 기여가 0 이던 빛이다.
	// - 경계는 화면 거르기(isVisible, isSphereInFrustum)와 같은 것을 쓴다. 경계를 모르면(그림 꼴에 행렬이 없는 인스턴스 버퍼, 정점 조각으로 자리를 옮기는 재질, isCulled 가 false) 거르지 않는다.
	//==============================================================================
	/**
	 * @param { LightEnvironment } lightEnvironment - 이 그리기의 장면 빛.
	 * @param { number } drawBoundsKind - 경계의 갈래. (DRAW_BOUNDS_*)
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { ArrayLike<number> } modelElements - 모형 행렬의 수 16.
	 * @param { number } instanceCount - 인스턴스 수.
	 * @param { object | null } instanceBuffer - createInstanceBuffer 의 결과.
	 * @param { MaterialBase | null } material - 그리기의 재질. (정점 조각이 있으면 거르지 않는다)
	 * @param { boolean } isCulled - 그리기가 화면 거르기를 받는지. (false 면 거르지 않는다)
	 * @param { Float32Array } instanceData - 인스턴스 올리기 칸. (DRAW_BOUNDS_INSTANCE_DATA 일 때 앞 instanceCount 개 행렬)
	 * @param { number } instanceStride - 인스턴스마다 float 수.
	 * @param { ArrayLike<number> | null } instanceBufferShift - 영구 인스턴스 버퍼 그리기의 월드 옮김. ([x, y, z], 없으면 null)
	 * @returns { number } 거른 점광의 비트. (비트 i 가 켜지면 i 번 점광을 건너뛴다, 0 이면 모두 돈다)
	 * @private
	 */
	readPointLightCulledMask(lightEnvironment, drawBoundsKind, mesh, modelElements, instanceCount, instanceBuffer, material, isCulled, instanceData, instanceStride, instanceBufferShift) {
		if (drawBoundsKind === DRAW_BOUNDS_UNKNOWN || !isCulled) {
			return 0;
		}
		const renderOrigin = this.getRenderOrigin();
		if (this.#cullLightEnvironment !== lightEnvironment || this.#cullLightVersion !== lightEnvironment.getVersion() || this.#cullLightOrigin !== renderOrigin) {
			const pointLights = lightEnvironment.getPointLights();
			const pointLightCount = lightEnvironment.getPointLightCount();
			const values = this.#cullLightValues;
			let bits = 0;
			for (let lightIndex = 0; lightIndex < pointLightCount; ++lightIndex) {
				const pointLight = pointLights[lightIndex];
				if (pointLight.range > 0) {
					bits |= 1 << lightIndex;
					values[lightIndex * 4] = pointLight.position[0] - renderOrigin[0];
					values[lightIndex * 4 + 1] = pointLight.position[1] - renderOrigin[1];
					values[lightIndex * 4 + 2] = pointLight.position[2] - renderOrigin[2];
					values[lightIndex * 4 + 3] = pointLight.range;
				}
			}
			this.#cullLightEnvironment = lightEnvironment;
			this.#cullLightVersion = lightEnvironment.getVersion();
			this.#cullLightOrigin = renderOrigin;
			this.#cullLightBits = bits;
		}
		const cullableBits = this.#cullLightBits;
		if (cullableBits === 0) {
			return 0;
		}
		if (material !== null && material.getVertexChunk() !== "") {
			return 0;
		}
		const sphere = DRAW_LIGHT_SPHERE;
		if (drawBoundsKind === DRAW_BOUNDS_INSTANCE_BUFFER) {
			if (instanceBuffer === null || !writeInstanceBufferSphere(sphere, mesh, instanceBuffer)) {
				return 0;
			}
			if (instanceBufferShift !== null) {
				sphere[0] += instanceBufferShift[0];
				sphere[1] += instanceBufferShift[1];
				sphere[2] += instanceBufferShift[2];
			}
			return this.readSphereCulledMask(sphere, cullableBits, cullableBits);
		}
		const center = mesh.boundingCenter;
		const boundingRadius = mesh.boundingRadius;
		if (drawBoundsKind === DRAW_BOUNDS_MODEL) {
			writeTransformedSphere(sphere, center, boundingRadius, modelElements, 0);
			return this.readSphereCulledMask(sphere, cullableBits, cullableBits);
		}
		// 인스턴스마다 경계 구를 따로 견준다. (모든 인스턴스에서 반지름 밖인 빛만 남긴다, 합친 구 하나보다 덜 놓친다)
		let culledMask = cullableBits;
		for (let index = 0; index < instanceCount && culledMask !== 0; ++index) {
			writeTransformedSphere(sphere, center, boundingRadius, instanceData, index * instanceStride);
			culledMask = this.readSphereCulledMask(sphere, cullableBits, culledMask);
		}
		return culledMask;
	}

	//==============================================================================
	// 이 그리기의 월드 경계 구 쓰기. (물체마다 닿는 프로브를 고를 때, 물체별 빛 목록과 같은 경계이고 렌더 원점을 되돌려 더한 월드 자리다)
	// - 인스턴스를 여럿 담은 그리기는 모두를 두르는 구다. 자동 인스턴싱(isFirstOnly)은 같은 프로브를 고르는 것끼리 묶이므로 첫 인스턴스만 본다.
	// - 꼴의 probeAnchor 를 주면 가운데가 그 자리다. (여러 모형으로 나뉜 캐릭터가 한 자리의 프로브를 같이 받게, 유니티 Anchor Override)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - 쓸 칸. ([x, y, z, 반지름])
	 * @param { object } meshDraw - { mesh, modelElements, instanceCount, instanceBuffer, drawBoundsKind }.
	 * @param { Array<number> | Vector3 | null | undefined } probeAnchor - 꼴의 probeAnchor. ([x, y, z] 월드나 Vector3)
	 * @param { Float32Array } instanceData - 인스턴스 올리기 칸.
	 * @param { number } instanceStride - 인스턴스마다 float 수.
	 * @param { ArrayLike<number> | null } instanceBufferShift - 영구 인스턴스 버퍼 그리기의 월드 옮김.
	 * @param { boolean } isFirstOnly - 첫 인스턴스만 볼지.
	 * @private
	 */
	writeDrawSphere(sphere, meshDraw, probeAnchor, instanceData, instanceStride, instanceBufferShift, isFirstOnly) {
		const mesh = meshDraw.mesh;
		const isInstanceData = meshDraw.drawBoundsKind === DRAW_BOUNDS_INSTANCE_DATA;
		if (meshDraw.drawBoundsKind === DRAW_BOUNDS_INSTANCE_BUFFER && meshDraw.instanceBuffer !== null && writeInstanceBufferSphere(sphere, mesh, meshDraw.instanceBuffer)) {
			if (instanceBufferShift !== null) {
				sphere[0] += instanceBufferShift[0];
				sphere[1] += instanceBufferShift[1];
				sphere[2] += instanceBufferShift[2];
			}
		}
		else {
			const bounds = mesh.probeBounds !== null && mesh.probeBounds !== undefined ? mesh.probeBounds : mesh;
			writeTransformedSphere(sphere, bounds.boundingCenter, bounds.boundingRadius, isInstanceData ? instanceData : meshDraw.modelElements, 0);
		}
		if (isInstanceData && !isFirstOnly && meshDraw.instanceCount > 1) {
			const minimum = [sphere[0], sphere[1], sphere[2]];
			const maximum = [sphere[0], sphere[1], sphere[2]];
			let radius = sphere[3];
			for (let index = 1; index < meshDraw.instanceCount; ++index) {
				writeTransformedSphere(sphere, mesh.boundingCenter, mesh.boundingRadius, instanceData, index * instanceStride);
				for (let axis = 0; axis < 3; ++axis) {
					minimum[axis] = System.Math.min(minimum[axis], sphere[axis]);
					maximum[axis] = System.Math.max(maximum[axis], sphere[axis]);
				}
				radius = System.Math.max(radius, sphere[3]);
			}
			for (let axis = 0; axis < 3; ++axis) {
				sphere[axis] = (minimum[axis] + maximum[axis]) * 0.5;
			}
			sphere[3] = radius + readHypot(maximum[0] - minimum[0], maximum[1] - minimum[1], maximum[2] - minimum[2]) * 0.5;
		}
		if (probeAnchor !== undefined && probeAnchor !== null) {
			const isVector = probeAnchor instanceof Vector3; // 그리기마다 부르므로 배열로 바꾸지 않는다.
			sphere[0] = isVector ? probeAnchor.x : probeAnchor[0];
			sphere[1] = isVector ? probeAnchor.y : probeAnchor[1];
			sphere[2] = isVector ? probeAnchor.z : probeAnchor[2];
			return;
		}
		const renderOrigin = this.getRenderOrigin();
		sphere[0] += renderOrigin[0];
		sphere[1] += renderOrigin[1];
		sphere[2] += renderOrigin[2];
	}

	//==============================================================================
	// 경계 구 하나에 반지름이 닿지 않는 점광의 비트. (candidateMask 가운데에서만 본다)
	//==============================================================================
	/**
	 * @param { Array<number> } sphere - [x, y, z, 반지름].
	 * @param { number } cullableBits - 반지름이 있는 점광의 비트.
	 * @param { number } candidateMask - 아직 걸러질 수 있는 비트.
	 * @returns { number } candidateMask 가운데 이 구에 닿지 않는 비트.
	 * @private
	 */
	readSphereCulledMask(sphere, cullableBits, candidateMask) {
		const values = this.#cullLightValues;
		let culledMask = 0;
		for (let lightIndex = 0; lightIndex < LIGHT_ENVIRONMENT_MAXIMUM_POINT_LIGHTS; ++lightIndex) {
			const bit = 1 << lightIndex;
			if ((candidateMask & bit) === 0 || (cullableBits & bit) === 0) {
				continue;
			}
			const offset = lightIndex * 4;
			const reach = (values[offset + 3] + sphere[3]) * POINT_LIGHT_CULL_SCALE + POINT_LIGHT_CULL_MARGIN;
			const deltaX = values[offset] - sphere[0];
			const deltaY = values[offset + 1] - sphere[1];
			const deltaZ = values[offset + 2] - sphere[2];
			if (deltaX * deltaX + deltaY * deltaY + deltaZ * deltaZ >= reach * reach) {
				culledMask |= bit;
			}
		}
		return culledMask;
	}

	//==============================================================================
	// 프레임 블록 올리기. (보기와 투영, 카메라와 셰이딩 모형의 렌더러가 더 쓰는 프레임 값을 프레임 블록 하나로, 패스마다 한 번 고르고 묶였으면 건너뛴다)
	//==============================================================================
	/**
	 * @private
	 */
	uploadFrameBlock() {
		// 패스(frameSerial)마다 값을 한 번 써서 같은 값의 칸을 찾거나 고리의 새 칸에 쓴다. (패스마다 다른 칸, GPU 가 읽는 장은 고치지 않는다, 카메라와 빛이 그대로면 올림이 없다, 버퍼를 값마다 짓지 않는다)
		const frameBlocks = this.#frameBlocks;
		if (this.#frameBlockSerial !== this.#frameSerial || this.#frameBlock === null) {
			this.#frameBlockSerial = this.#frameSerial;
			this.writeFrameBlockValues(frameBlocks.values);
			this.selectFrameSlot(frameBlocks);
		}
		const page = this.#frameBlock;
		if (frameBlocks.boundBuffer !== page.buffer || frameBlocks.boundOffset !== this.#frameBlockOffset) {
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			if (FRAME_RING_SLOT_COUNT === 1) {
				webGL2RenderingContext.bindBufferBase(webGL2RenderingContext.UNIFORM_BUFFER, FRAME_BLOCK_BINDING, page.buffer);
			}
			else {
				webGL2RenderingContext.bindBufferRange(webGL2RenderingContext.UNIFORM_BUFFER, FRAME_BLOCK_BINDING, page.buffer, this.#frameBlockOffset, FRAME_BLOCK_FLOAT_COUNT * 4);
			}
			frameBlocks.boundBuffer = page.buffer;
			frameBlocks.boundOffset = this.#frameBlockOffset;
		}
	}

	//==============================================================================
	// 프레임 블록 칸 고르기. (값이 같은 칸이 있으면 그것, 없으면 이 프레임의 장 다음 칸에 bufferSubData, #frameBlock 과 #frameBlockOffset 에 둔다)
	//==============================================================================
	/**
	 * @param { object } frameRing - createFrameRing 의 결과. (values 에 이번 값을 써 둔 것)
	 * @private
	 */
	selectFrameSlot(frameRing) {
		const bits = frameRing.bits;
		const hash = readBlockHash(bits);
		const frameNumber = this.#frameNumber;
		const pages = frameRing.pages;
		for (let pageIndex = 0; pageIndex < pages.length; ++pageIndex) {
			const page = pages[pageIndex];
			for (let slot = 0; slot < page.count; ++slot) {
				if (page.hashes[slot] === hash && isSameBitsAt(page.bits, slot * FRAME_BLOCK_FLOAT_COUNT, bits)) {
					page.useFrame = frameNumber;
					this.#frameBlock = page;
					this.#frameBlockOffset = slot * frameRing.stride;
					return;
				}
			}
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		let page = frameRing.writePage;
		if (page === null || page.writeFrame !== frameNumber || page.count >= FRAME_RING_SLOT_COUNT) {
			// 이 프레임에 쓸 장: FRAME_RING_LATENCY 프레임 동안 쓰지 않은 장 가운데 가장 오래된 것을 비워 쓴다. (없으면 새로)
			page = null;
			for (let pageIndex = 0; pageIndex < pages.length; ++pageIndex) {
				const candidate = pages[pageIndex];
				if (frameNumber - candidate.useFrame >= FRAME_RING_LATENCY && (page === null || candidate.useFrame < page.useFrame)) {
					page = candidate;
				}
			}
			if (page === null) {
				const buffer = webGL2RenderingContext.createBuffer();
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, buffer);
				webGL2RenderingContext.bufferData(webGL2RenderingContext.UNIFORM_BUFFER, frameRing.stride * (FRAME_RING_SLOT_COUNT - 1) + FRAME_BLOCK_FLOAT_COUNT * 4, webGL2RenderingContext.STATIC_DRAW); // 칸 하나면 블록 크기 그대로. (값마다 짓던 버퍼와 같은 크기와 쓰임, 다시 쓰는 것은 FRAME_RING_LATENCY 뒤라 드물다)
				webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, null);
				page = { buffer: buffer, bits: new System.Uint32Array(FRAME_RING_SLOT_COUNT * FRAME_BLOCK_FLOAT_COUNT), hashes: new System.Array(FRAME_RING_SLOT_COUNT).fill(0), count: 0, useFrame: frameNumber, writeFrame: frameNumber };
				pages.push(page);
			}
			page.count = 0;
			page.writeFrame = frameNumber;
			frameRing.writePage = page;
		}
		const slot = page.count;
		page.bits.set(bits, slot * FRAME_BLOCK_FLOAT_COUNT);
		page.hashes[slot] = hash;
		page.count = slot + 1;
		page.useFrame = frameNumber;
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, page.buffer);
		webGL2RenderingContext.bufferSubData(webGL2RenderingContext.UNIFORM_BUFFER, slot * frameRing.stride, bits);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.UNIFORM_BUFFER, null);
		this.#frameBlock = page;
		this.#frameBlockOffset = slot * frameRing.stride;
	}

	//==============================================================================
	// 프레임 블록의 값 쓰기. (바탕의 칸: 보기와 투영, 카메라 자리와 방향, 보기 돌림, 카메라 기울임, 프레임 시각, 나머지 칸은 덮어쓴 렌더러가 쓴다)
	//==============================================================================
	/**
	 * @param { Float32Array } values - 쓸 곳. (FRAME_BLOCK_FLOAT_COUNT)
	 * @private
	 */
	writeFrameBlockValues(values) {
		values.set(this.#viewProjectionElements, 0);
		const cameraPosition = this.#cameraPosition;
		const cameraForward = this.#cameraForward;
		values[32] = cameraPosition[0];
		values[33] = cameraPosition[1];
		values[34] = cameraPosition[2];
		values[35] = cameraPosition[3];
		values[36] = cameraForward[0];
		values[37] = cameraForward[1];
		values[38] = cameraForward[2];
		const viewRotation = this.#viewRotationElements;
		for (let column = 0; column < 3; ++column) {
			values[40 + column * 4] = viewRotation[column * 3];
			values[41 + column * 4] = viewRotation[column * 3 + 1];
			values[42 + column * 4] = viewRotation[column * 3 + 2];
		}
		values[56] = System.Math.cos(this.#cameraRoll);
		values[57] = System.Math.sin(this.#cameraRoll);
		// 프레임 시각. (setFrameTime 의 초, 블록 끝의 std140 채움 자리라 블록 크기는 그대로)
		values[169] = this.#frameTime;
	}

	//==============================================================================
	// 텍스처 유닛에 2D 텍스처 묶기. (상태 캐시가 이미 묶였다고 기억하면 건너뛰고, 유닛도 다를 때만 고른다)
	//==============================================================================
	/**
	 * @param { number } unit - 텍스처 유닛 번호.
	 * @param { WebGLTexture | null } texture - 묶을 텍스처.
	 * @private
	 */
	bindTexture2D(unit, texture) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const stateCache = this.#stateCache;
		const textureUnit = webGL2RenderingContext.TEXTURE0 + unit;
		if (stateCache.isTextureBound(textureUnit, webGL2RenderingContext.TEXTURE_2D, texture)) {
			return;
		}
		if (!stateCache.isActiveTexture(textureUnit)) {
			webGL2RenderingContext.activeTexture(textureUnit);
		}
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
	}

	//==============================================================================
	// 텍스처 유닛 고르기. (상태 캐시가 이미 같은 유닛이라고 기억하면 GL 에 다시 걸지 않는다)
	//==============================================================================
	/**
	 * @param { number } textureUnit - 고를 유닛. (TEXTURE0 + 번호)
	 * @private
	 */
	applyActiveTexture(textureUnit) {
		if (!this.#stateCache.isActiveTexture(textureUnit)) {
			this.getWebGL2RenderingContext().activeTexture(textureUnit);
		}
	}

	//==============================================================================
	// 이번 프레임의 그린 수와 거른 수와 드로우콜.
	//==============================================================================
	/**
	 * @returns { object } 이번 프레임의 셈. ({ drawCallCount, drawnObjectCount, culledObjectCount, culledPointLightCount (몸 그리기마다 물체별 빛 목록이 걸러 건너뛴 점광 수의 합), ambientOcclusionSkippedDrawCount (머티리얼 샘플러가 많아 모서리 어둠 없이 그린 몸 그리기 수) })
	 * @example <caption>반지름이 닿지 않는 점광을 그리기마다 건너뛴 수 보기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createSphereGeometry(0.4, 16, 10), Matrix4.createIdentity(), "#d0c8c0");
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.setPointLights([{ position: [-2, 0.5, 0], color: [1, 0.6, 0.3], intensity: 3, range: 1 }, { position: [2, 0.5, 0], color: [0.3, 0.6, 1], intensity: 3, range: 1 }]);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 2, 5), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(-2, 0, 0));
	 * renderer.drawMesh(mesh, Matrix4.createTranslation(2, 0, 0));
	 * renderer.endFrame();
	 * if (renderer.getFrameStatistics().culledPointLightCount !== 2) {
	 * 	throw new Error("each sphere should skip the far light");
	 * }
	 */
	getFrameStatistics() {
		return this.#frameStatistics;
	}

	//==============================================================================
	// 렌더링 컨텍스트 반환.
	//==============================================================================
	/**
	 * @returns { WebGL2RenderingContext } 그리는 컨텍스트.
	 */
	getWebGL2RenderingContext() {
		return this.#webGL2RenderingContext;
	}

	//==============================================================================
	// 색 공간 반환. (생성 때 정한 값, 바뀌지 않는다)
	//==============================================================================
	/**
	 * @returns { string } ColorSpace.gamma 나 ColorSpace.linear.
	 * @example <caption>선형 색 공간 렌더러를 짓고 같은 값으로 후처리와 화면 바깥선 짓기</caption>
	 * import { ToonRenderer, PostProcessStack, ScreenOutline, ColorSpace } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext, { colorSpace: ColorSpace.linear });
	 * const postProcess = new PostProcessStack(webGL2RenderingContext, 320, 180, { colorSpace: renderer.getColorSpace() });
	 * const screenOutline = new ScreenOutline(webGL2RenderingContext, { colorSpace: renderer.getColorSpace() });
	 * if (renderer.getColorSpace() !== ColorSpace.linear || postProcess.getColorSpace() !== ColorSpace.linear || screenOutline.getColorSpace() !== ColorSpace.linear) {
	 * 	throw new Error("color space is not linear");
	 * }
	 */
	getColorSpace() {
		return this.#colorSpace;
	}

	//==============================================================================
	// 텍스처 품질 다시 걸기. (품질 설정의 바뀜 차례 번호가 달라졌을 때만, 프레임 입구에서 부른다)
	//==============================================================================
	/**
	 * @private
	 */
	applyTextureQuality() {
		this.#textureQualityTracker.applyIfChanged(this.#webGL2RenderingContext);
	}

	//==============================================================================
	// 텍스처 스트리밍 반환. (createTexture 의 옵션 isStreamed 로 지은 텍스처의 예산, 우선 순위, 지금 단계, 부를 때마다 같은 객체)
	//==============================================================================
	/**
	 * @returns { TextureStreaming } 텍스처 스트리밍.
	 * @example <caption>예산과 프레임마다 올릴 바이트 정하기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const textureStreaming = renderer.getTextureStreaming();
	 * textureStreaming.setMemoryBudget(128 * 1024 * 1024);
	 * textureStreaming.setUploadBytesPerFrame(2 * 1024 * 1024);
	 * if (renderer.getTextureStreaming() !== textureStreaming || textureStreaming.getTextureCount() !== 0) {
	 * 	throw new Error("unexpected streaming");
	 * }
	 */
	getTextureStreaming() {
		if (this.#textureStreaming === null) {
			this.#textureStreaming = new TextureStreaming(this.#webGL2RenderingContext);
		}
		return this.#textureStreaming;
	}

	//==============================================================================
	// 묶을 텍스처 반환. (스트리밍 텍스처면 지금 든 단계의 텍스처로 바꾼다, 셰이딩 모형의 렌더러가 재질의 텍스처를 묶을 때 부른다)
	//==============================================================================
	/**
	 * @param { WebGLTexture } texture - 그리기 꼴의 텍스처.
	 * @returns { WebGLTexture } 묶을 텍스처.
	 * @private
	 */
	resolveStreamedTexture(texture) {
		return this.#textureStreaming !== null ? this.#textureStreaming.resolveTexture(texture) : texture;
	}

	//==============================================================================
	// 스트리밍 텍스처가 있는 텍스처 스트리밍 반환. (셰이딩 모형의 렌더러가 그리기마다 지금 그리는 것을 알릴 때 본다)
	//==============================================================================
	/**
	 * @returns { TextureStreaming | null } 텍스처 스트리밍. (스트리밍 텍스처가 없으면 null)
	 * @private
	 */
	readActiveTextureStreaming() {
		return this.#textureStreaming !== null && this.#textureStreaming.getTextureCount() > 0 ? this.#textureStreaming : null;
	}

	//==============================================================================
	// 뼈 행렬 올리기. (뼈 행렬 유니폼 블록, 셰이딩 모형의 렌더러가 스킨 모형을 그릴 때 부른다)
	//==============================================================================
	/**
	 * @param { Float32Array } jointMatrices - 뼈 행렬. (뼈마다 수 16, SkinnedModel 이 셈한 것)
	 * @private
	 */
	uploadJointMatrices(jointMatrices) {
		this.#jointBlockBuffer.upload(jointMatrices);
	}

	//==============================================================================
	// 스킨 모형의 뼈 행렬 올리기. (모형마다의 버퍼라 드로어블과 패스가 여럿이어도 자세가 바뀐 프레임에 한 번만 올린다)
	//==============================================================================
	/**
	 * @param { Float32Array } jointMatrices - SkinnedModel 이 쥔 뼈 행렬 배열.
	 * @private
	 */
	uploadDrawableJointMatrices(jointMatrices) {
		if (this.#isDirectPass) {
			if (this.#directJointMatrices === jointMatrices) {
				return;
			}
			this.#directJointMatrices = jointMatrices;
		}
		this.#jointBlockBufferPool.upload(jointMatrices, this.#frameNumber);
	}

	//==============================================================================
	// 인스턴스 꼴 짓기. ([{ name, size }], toonmaterial.js 의 InstanceLayout3D)
	//==============================================================================
	/**
	 * @param { Array<object> } attributes - { name, size } 의 배열.
	 * @returns { InstanceLayout3D } 지은 인스턴스 꼴.
	 * @example <caption>자리와 색만 담는 꼴을 정점 조각과 짝짓기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceOffset", size: 3 }, { name: "instanceTint", size: 4 }]);
	 * const material = renderer.createMaterial({
	 * 	name: "offset",
	 * 	vertexChunk: "void applyVertex(inout ToonVertex vertex) { vertex.modelMatrix[3].xyz += instanceOffset; }",
	 * });
	 * if (!renderer.prepareMaterial(material, instanceLayout) || instanceLayout.getFloatCount() !== 7) {
	 * 	throw new Error("layout failed");
	 * }
	 */
	createInstanceLayout(attributes) {
		return new InstanceLayout3D(attributes);
	}

	//==============================================================================
	// 영구 인스턴스 버퍼 짓기. (꼴의 수 개수씩 담은 data, ToonBufferUsage.static 이면 한 번 올리고 오래 그림)
	//==============================================================================
	/**
	 * @param { InstanceLayout3D } instanceLayout - 인스턴스 하나의 꼴.
	 * @param { Float32Array } data - 꼴의 수 개수씩 인스턴스를 이어 담은 수.
	 * @param { string } [usage] - ToonBufferUsage 의 값. (기본 static)
	 * @returns { object } 인스턴스 버퍼. ({ layout, buffer, usage, floatCount, vertexArrays, generation, bounds, data, renderer })
	 * generation 은 고치거나 지울 때마다 1 씩 는다. (그림자 캐시가 버퍼 바뀜을 안다) bounds 는 버퍼 전체의 경계다. (꼴에 행렬이 있을 때만, 아니면 null)
	 * data 는 경계를 다시 셀 사본이다. (행렬이 있을 때만, 고치지 않는다) 그리는 길(drawMeshInstanceBuffer, ScreenOutline.drawMeshInstanceBuffer, ToonDrawQueue.addMeshInstanceBuffer)이 모두 이 한 GPU 버퍼를 같이 쓰고 다시 올리지 않는다.
	 * @example <caption>나무 아홉 그루의 행렬과 틴트를 한 번 올리기</caption>
	 * import { ToonRenderer, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
	 * const floatCount = instanceLayout.getFloatCount();
	 * const data = new Float32Array(floatCount * 9);
	 * for (let index = 0; index < 9; ++index) {
	 * 	data.set(Matrix4.createTranslation(index % 3 - 1, 0, Math.floor(index / 3) - 1).getElements(), index * floatCount);
	 * 	data.set([1, 1 - index * 0.05, 1, 1], index * floatCount + 16);
	 * }
	 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
	 */
	createInstanceBuffer(instanceLayout, data, usage = ToonBufferUsage.static) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const glUsage = usage === ToonBufferUsage.dynamic ? webGL2RenderingContext.DYNAMIC_DRAW : webGL2RenderingContext.STATIC_DRAW;
		const buffer = this.createArrayBuffer(data, glUsage);
		const copy = instanceLayout.hasMatrix() ? new System.Float32Array(data) : null;
		return { layout: instanceLayout, buffer: buffer, usage: glUsage, floatCount: data.length, vertexArrays: new Map(), generation: 0, bounds: readInstanceBounds(instanceLayout, data), data: copy, renderer: this, uniformValues: null, pointLightCells: null, pointLightLists: null };
	}

	//==============================================================================
	// 인스턴스 버퍼 고치기. (전체를 다시 올림)
	//==============================================================================
	/**
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
	 * @param { Float32Array } data - 새 수. (인스턴스 수가 바뀌어도 된다)
	 */
	updateInstanceBuffer(instanceBuffer, data) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, instanceBuffer.buffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, data, instanceBuffer.usage);
		instanceBuffer.floatCount = data.length;
		instanceBuffer.data = instanceBuffer.layout.hasMatrix() ? new System.Float32Array(data) : null;
		instanceBuffer.bounds = readInstanceBounds(instanceBuffer.layout, data);
		instanceBuffer.generation += 1;
	}

	//==============================================================================
	// 인스턴스 버퍼의 일부 고치기. (firstInstance 번째부터 data 의 인스턴스 수만큼만 올림, bufferSubData)
	//==============================================================================
	/**
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
	 * @param { number } firstInstance - 고칠 첫 인스턴스 번호. (0 부터)
	 * @param { Float32Array } data - 꼴의 수 개수씩 고칠 인스턴스를 이어 담은 수. (버퍼에 든 인스턴스 수를 넘으면 던진다, 늘리려면 updateInstanceBuffer)
	 * @example <caption>바위 하나만 옮기고 다시 올리지 않고 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createOctahedronGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createOctahedronGeometry(0.3), Matrix4.createIdentity(), "#909098");
	 * const rockMesh = renderer.createMesh(builder.readArrays());
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }, { name: "instanceTint", size: 4 }]);
	 * const data = new Float32Array(20 * 3);
	 * for (let index = 0; index < 3; ++index) {
	 * 	data.set(Matrix4.createTranslation(index - 1, 0, 0).getElements(), index * 20);
	 * 	data.set([1, 1, 1, 1], index * 20 + 16);
	 * }
	 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data, "dynamic");
	 * const moved = new Float32Array(20);
	 * moved.set(Matrix4.createTranslation(0, 0.5, 0).getElements(), 0);
	 * moved.set([1, 0.6, 0.6, 1], 16);
	 * renderer.updateInstanceBufferRange(instanceBuffer, 1, moved);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 2, 4), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMeshInstanceBuffer(rockMesh, instanceBuffer, 3);
	 * renderer.endFrame();
	 * if (instanceBuffer.generation !== 1) {
	 * 	throw new Error("generation failed");
	 * }
	 */
	updateInstanceBufferRange(instanceBuffer, firstInstance, data) {
		const layoutFloatCount = instanceBuffer.layout.getFloatCount();
		const floatOffset = firstInstance * layoutFloatCount;
		if (!System.Number.isInteger(firstInstance) || firstInstance < 0 || data.length % layoutFloatCount !== 0 || floatOffset + data.length > instanceBuffer.floatCount) {
			throw new System.Error(`인스턴스 버퍼의 고칠 자리가 맞지 않습니다: ${firstInstance} 번부터 수 ${data.length} 개 (버퍼의 수 ${instanceBuffer.floatCount} 개)`);
		}
		if (data.length === 0) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, instanceBuffer.buffer);
		webGL2RenderingContext.bufferSubData(webGL2RenderingContext.ARRAY_BUFFER, floatOffset * 4, data);
		if (instanceBuffer.data !== null) {
			instanceBuffer.data.set(data, floatOffset);
			instanceBuffer.bounds = readInstanceBounds(instanceBuffer.layout, instanceBuffer.data);
		}
		instanceBuffer.generation += 1;
	}

	//==============================================================================
	// 인스턴스 버퍼가 점광과 스포트라이트를 구역마다 고르게 하기. (넓게 퍼진 버퍼 하나를 등불이 많은 장면에서 그릴 때)
	// - 처음에는 버퍼 전체를 물체 하나로 보고 빛을 고른다. (setPointLightLimit 의 수까지, 기본 8) 넓은 버퍼에서는 나머지 등불이 비추지 못한다.
	//   구역의 크기를 정하면 자리가 같은 구역에 드는 인스턴스끼리 그 수만큼 따로 고른다. 그리기 횟수는 그대로다.
	// - 장면의 점광이 8 개보다 많을 때만 돈다. 버퍼를 고치거나 빛이 옮겨지면 다시 고르고, 그대로면 아무것도 하지 않는다.
	// - 구역이 작을수록 빛을 더 정확히 고르고 고르는 데 시간이 더 든다. 등불이 닿는 거리(range) 안팎이 알맞다.
	//==============================================================================
	/**
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과. (꼴에 instanceMatrix 가 있고, 사용자 어트리뷰트와 instanceLineId 를 더해 둘까지)
	 * @param { number } cellSize - 구역 한 변의 길이. (월드 단위, 0 이면 다시 버퍼 전체로 고른다)
	 * @example <caption>등불 스무 개가 늘어선 길의 돌을 한 번에 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(0.9, 0.2, 0.9), Matrix4.createIdentity(), "#909098");
	 * const stoneMesh = renderer.createMesh(builder.readArrays());
	 * const instanceLayout = renderer.createInstanceLayout([{ name: "instanceMatrix", size: 16 }]);
	 * const data = new Float32Array(16 * 100);
	 * for (let index = 0; index < 100; ++index) {
	 * 	data.set(Matrix4.createTranslation(index - 50, 0, 0).getElements(), index * 16);
	 * }
	 * const instanceBuffer = renderer.createInstanceBuffer(instanceLayout, data);
	 * renderer.setInstanceBufferPointLightCellSize(instanceBuffer, 4);
	 * renderer.setPointLights(Array.from({ length: 20 }, (unused, index) => ({ position: [index * 5 - 47.5, 2, 0], color: [1, 0.8, 0.5], intensity: 2, range: 4 })));
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 40, 40), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(1.2, 2, 0.1, 200));
	 * renderer.drawMeshInstanceBuffer(stoneMesh, instanceBuffer, 100);
	 * renderer.endFrame();
	 * if (renderer.getFrameStatistics().drawnObjectCount !== 100) {
	 * 	throw new Error("instance buffer failed");
	 * }
	 */
	setInstanceBufferPointLightCellSize(instanceBuffer, cellSize) {
		if (!System.Number.isFinite(cellSize) || cellSize < 0) {
			throw new System.Error(`점광을 고를 구역의 크기는 0 이상의 수입니다: ${cellSize}`);
		}
		if (cellSize > 0 && !instanceBuffer.layout.hasMatrix()) {
			throw new System.Error("점광을 구역마다 고르려면 인스턴스 꼴에 instanceMatrix 가 있어야 합니다.");
		}
		if (cellSize > 0 && instanceBuffer.layout.getPointLightLocation() < 0) {
			throw new System.Error("점광을 구역마다 고르려면 사용자 인스턴스 어트리뷰트와 instanceLineId 를 더해 둘까지입니다.");
		}
		if (instanceBuffer.pointLightCells !== null && instanceBuffer.pointLightCells.cellSize === cellSize) {
			return;
		}
		if (cellSize === 0) {
			instanceBuffer.pointLightCells = null;
			return;
		}
		instanceBuffer.pointLightCells = { count: 0, values: new System.Float64Array(0), offset: [0, 0, 0], generation: -1, cellSize: cellSize, sourceGeneration: -1, reach: 0, placementValues: new System.Float64Array(0), instanceCells: new System.Int32Array(0), instanceCount: 0, mapGeneration: -1 };
	}

	//==============================================================================
	// 인스턴스 버퍼 지우기. (그 버퍼로 지은 버텍스 어레이도, 모형보다 먼저 지운다, 지운 버퍼로 그리면 아무것도 그리지 않는다)
	//==============================================================================
	/**
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
	 */
	deleteInstanceBuffer(instanceBuffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		for (const vertexArrays of instanceBuffer.vertexArrays.values()) {
			webGL2RenderingContext.deleteVertexArray(vertexArrays.body);
			if (vertexArrays.outline !== null) {
				webGL2RenderingContext.deleteVertexArray(vertexArrays.outline);
			}
		}
		instanceBuffer.vertexArrays.clear();
		if (instanceBuffer.pointLightLists !== null) {
			for (const list of instanceBuffer.pointLightLists) {
				if (list !== null) {
					webGL2RenderingContext.deleteBuffer(list.buffer);
				}
			}
		}
		instanceBuffer.pointLightLists = null;
		instanceBuffer.pointLightCells = null;
		webGL2RenderingContext.deleteBuffer(instanceBuffer.buffer);
		instanceBuffer.buffer = null;
		instanceBuffer.floatCount = 0;
		instanceBuffer.data = null;
		instanceBuffer.bounds = null;
		instanceBuffer.generation += 1;
	}

	//==============================================================================
	// 텍스처 짓기. (ImageBitmap, 캔버스, 이미지, ImageData 나 { width, height, data: Uint8Array RGBA })
	// - 선형 색 공간(ColorSpace.linear)이면 색 텍스처(바탕색, 빛남, 데칼, 매트캡, 천사 고리, 램프)를 sRGB 형식(SRGB8_ALPHA8)으로 올린다.
	//   GPU 가 읽을 때 선형으로 풀어 거르기와 밉맵이 선형 공간에서 일어나고, 셰이더는 받은 값을 선형 색으로 그대로 쓴다. (유니티, 언리얼의 sRGB 텍스처와 같음)
	//   노멀, 마스크, 번호 같은 자료 텍스처는 isColorData: false 로 RGBA8 에 그대로 올린다. (머티리얼 조각이 읽는 자료)
	// - 감마 색 공간(기본)은 isColorData 와 상관없이 RGBA 로 올리고 셰이더가 색 텍스처를 pow 2.2 로 선형으로 바꾼다. (지금까지와 같음)
	// - 밉맵 텍스처는 품질 항목 textureAnisotropy(강제일 때, 가까운 화소 거르기는 빼고)와 textureMipmapLimit(TEXTURE_BASE_LEVEL)를 따른다. 올릴 때 걸고, 바뀌면 다음 beginFrame 에서 다시 건다.
	// - 이방성: options.anisotropy(2 ~ 16, 기본 0 걸지 않음)는 이 텍스처의 이방성이다. (밉맵 텍스처만, 바닥과 길처럼 비스듬히 보는 텍스처에 준다)
	//   품질 항목 textureAnisotropy 가 0(텍스처마다)이면 이 값을 쓰고, 1(끔)이나 2 ~ 16(강제)이면 품질 값이 이긴다. (유니티 Anisotropic Textures 의 Per Texture, Forced On 과 같음)
	// - 스트리밍: options.isStreamed(기본 false)를 켜면 작은 밉 단계만 올려 바로 돌려주고, 크게 보이는 만큼 큰 단계를 프레임마다 나눠 올린다. (밉맵 텍스처만, 긴 쪽 64 이하면 보통 텍스처, TextureStreaming)
	//==============================================================================
	/**
	 * @param { object } source - ImageBitmap, 캔버스, 이미지, ImageData 나 { width, height, data }.
	 * @param { object } [options] - { isMipmapped (기본 true), isRepeated (기본 true, false 면 가장자리 붙임), isFiltered (기본 true, false 면 가까운 화소), isColorData (기본 true 면 색, false 면 노멀이나 마스크 같은 자료, 선형 색 공간에서만 가른다), anisotropy (기본 0 걸지 않음, 2 ~ 16 이면 이 텍스처의 이방성, 기기 한도로 자른다), isStreamed (기본 false, true 면 밉 단계를 화면 크기만큼만 나눠 올린다) }
	 * @returns { WebGLTexture } 지은 RGBA 텍스처.
	 * @example <caption>캔버스에 그린 무늬를 바탕색 텍스처로 쓰기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const canvas = document.createElement("canvas");
	 * canvas.width = 64;
	 * canvas.height = 64;
	 * const context = canvas.getContext("2d");
	 * context.fillStyle = "#f0e0c0";
	 * context.fillRect(0, 0, 64, 64);
	 * context.fillStyle = "#c04040";
	 * context.fillRect(0, 0, 32, 32);
	 * const baseColorTexture = renderer.createTexture(canvas, { isRepeated: true });
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(1, 1, 1), Matrix4.createIdentity(), "#ffffff", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(2, 2, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { baseColorTexture: baseColorTexture, uvTransform: [0, 0, 2, 2] });
	 * renderer.endFrame();
	 * renderer.deleteTexture(baseColorTexture);
	 */
	createTexture(source, options = {}) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const isMipmapped = options.isMipmapped !== false;
		if (options.isStreamed === true && isMipmapped) {
			const streamedTexture = this.getTextureStreaming().createTexture(source, options, this.#colorSpace);
			if (streamedTexture !== null) {
				return streamedTexture;
			}
		}
		const isRepeated = options.isRepeated !== false;
		const isFiltered = options.isFiltered !== false;
		// 선형 색 공간의 색 텍스처는 sRGB 형식으로 올려 GPU 가 선형으로 풀어 읽게 한다. (감마 색 공간은 지금까지처럼 RGBA)
		let internalFormat = webGL2RenderingContext.RGBA;
		if (this.#colorSpace === ColorSpace.linear) {
			internalFormat = options.isColorData !== false ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8;
		}
		const texture = webGL2RenderingContext.createTexture();
		const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
		const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + TEXTURE_UPLOAD_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		if (System.ArrayBuffer.isView(source.data) && typeof source.width === "number" && typeof source.height === "number") {
			webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, source.width, source.height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, new System.Uint8Array(source.data.buffer, source.data.byteOffset, source.data.byteLength));
		}
		else {
			runWithFileColors(webGL2RenderingContext, source, () => webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, source));
		}
		const wrap = isRepeated ? webGL2RenderingContext.REPEAT : webGL2RenderingContext.CLAMP_TO_EDGE;
		const magnifyFilter = isFiltered ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
		let minifyFilter = magnifyFilter;
		if (isMipmapped) {
			webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_2D);
			minifyFilter = isFiltered ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST_MIPMAP_NEAREST;
			const requestedAnisotropy = readRequestedTextureAnisotropy(isFiltered, options.anisotropy);
			const levelCount = readTextureLevelCount(source.width, source.height);
			const textureQuality = readTextureQuality();
			applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, false);
			this.#textureQualityTracker.add(texture, requestedAnisotropy, levelCount, textureQuality.changeSerial);
		}
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, minifyFilter);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, magnifyFilter);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, wrap);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, wrap);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
		webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
		return texture;
	}

	//==============================================================================
	// 압축 텍스처 짓기. (KTX2 를 읽은 CompressedTexture 를 GPU 압축 꼴 그대로 올린다, GPU 메모리가 RGBA8 의 4 분의 1 에서 16 분의 1 이다)
	// - 색 공간, 되풀이, 이방성, 품질 항목은 createTexture 와 같다. 선형 색 공간의 색 텍스처는 sRGB 압축 형식으로 올린다. (BC4 와 BC5 는 sRGB 형식이 없어 isColorData: false 로 준다)
	// - 밉맵은 파일에 든 단계만 쓴다. (GPU 가 압축 꼴의 밉맵을 짓지 못한다) 한 단계뿐이면 isMipmapped 여도 밉맵 없이 읽는다.
	// - 올리는 줄 차례는 파일 그대로다. (첫 줄이 V 0, createTexture 와 같다)
	// - 노멀 맵은 BC5(빨강과 초록)도 된다. 셰이더가 xy 에서 z 를 되살린다. (normalTexture, matcapNormalTexture 자리)
	//==============================================================================
	/**
	 * @param { CompressedTexture } compressedTexture - 읽은 압축 텍스처. (CompressedTexture.createFromBytes, 곧은 알파)
	 * @param { object } [options] - createTexture 의 꼴. ({ isMipmapped, isRepeated, isFiltered, isColorData, anisotropy, isStreamed })
	 * @returns { WebGLTexture } 지은 텍스처. (기기가 받지 않는 꼴이나 미리 곱한 알파면 까닭을 담아 던진다, deleteTexture 로 지운다)
	 * @example <caption>기기가 받는 꼴의 파일로 바탕색 텍스처 짓기</caption>
	 * import { ToonRenderer, CompressedTexture, CompressedTextureFormat } from "./vanilla.js";
	 * const webGL2RenderingContext = document.createElement("canvas").getContext("webgl2");
	 * const renderer = new ToonRenderer(webGL2RenderingContext);
	 * const format = CompressedTexture.selectFormat(webGL2RenderingContext, [CompressedTextureFormat.bc7, CompressedTextureFormat.astc6x6, CompressedTextureFormat.bc1Rgb]);
	 * const response = await fetch(`assets/rock.${format}.ktx2`);
	 * if (format !== null && response.ok) {
	 * 	const compressedTexture = await CompressedTexture.createFromBytes(new Uint8Array(await response.arrayBuffer()));
	 * 	const baseColorTexture = renderer.createCompressedTexture(compressedTexture, { anisotropy: 4 });
	 * 	renderer.deleteTexture(baseColorTexture);
	 * }
	 */
	createCompressedTexture(compressedTexture, options = {}) {
		compressedTexture.checkSurfaceAlpha();
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const levelCount = compressedTexture.getLevelCount();
		const isMipmapped = options.isMipmapped !== false && levelCount > 1;
		if (options.isStreamed === true && isMipmapped) {
			const streamedTexture = this.getTextureStreaming().createCompressedTexture(compressedTexture, options, this.#colorSpace);
			if (streamedTexture !== null) {
				return streamedTexture;
			}
		}
		const isFiltered = options.isFiltered !== false;
		const wrap = options.isRepeated !== false ? webGL2RenderingContext.REPEAT : webGL2RenderingContext.CLAMP_TO_EDGE;
		const magnifyFilter = isFiltered ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
		let minifyFilter = magnifyFilter;
		const texture = webGL2RenderingContext.createTexture();
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + TEXTURE_UPLOAD_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		try {
			compressedTexture.uploadToBoundTexture(webGL2RenderingContext, this.#colorSpace === ColorSpace.linear && options.isColorData !== false);
			if (isMipmapped) {
				minifyFilter = isFiltered ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST_MIPMAP_NEAREST;
				const requestedAnisotropy = readRequestedTextureAnisotropy(isFiltered, options.anisotropy);
				const textureQuality = readTextureQuality();
				applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, false);
				this.#textureQualityTracker.add(texture, requestedAnisotropy, levelCount, textureQuality.changeSerial);
			}
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, minifyFilter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, magnifyFilter);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, wrap);
			webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, wrap);
		}
		catch (error) {
			webGL2RenderingContext.deleteTexture(texture);
			throw error;
		}
		finally {
			webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
			webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		}
		return texture;
	}

	//==============================================================================
	// 텍스처를 비동기로 짓기. (그림 파일의 바이트나 주소를 받아 주 스레드 밖에서 풀고, 큰 그림은 여러 프레임에 나눠 올린다, 유니티 비동기 텍스처 올리기의 자리)
	// - 바이트(Blob, ArrayBuffer, Uint8Array 같은 ArrayBufferView)나 주소(글)를 받는다. 주소면 fetch 로 받는다.
	// - createImageBitmap 으로 푼다. (크롬은 Blob 을 일꾼 스레드에서 푼다, createTexture 에 그림 요소를 넘기면 texImage2D 가 주 스레드에서 다시 푼다)
	//   알파는 곱하지 않고 박힌 색 프로필(ICC, gAMA 같은)은 바꾸지 않는다. (GLB 그림, Material 의 바이트 서술과 같은 3D 텍스처 관례, EXIF 방향은 따른다)
	//   그래서 박힌 색 프로필이 없는 그림은 그 그림 요소를 createTexture 에 넘긴 것과 화소까지 같다.
	// - 너비 x 높이 x 4 바이트가 uploadBytesPerFrame 을 넘으면 줄 띠로 나눠 프레임(requestAnimationFrame)마다 하나씩 texSubImage2D 로 올린다. (WebGL2 의 UNPACK_SKIP_ROWS 로 그림 안의 띠를 고른다)
	//   밉맵은 다 올린 뒤 generateMipmap 한 번으로 짓는다. (WebGL 의 밉맵 짓기는 한 부름이라 나눌 수 없다, 층마다 손으로 줄이면 거르기가 달라 화소가 바뀐다)
	// - KTX2 바이트(GPU 압축 텍스처)면 createCompressedTexture 로 올린다. (풀지 않고 옮기기만 해 나누지 않는다)
	// - 옵션 isStreamed 면 나눠 올리지 않고 createTexture 로 짓는다. (작은 단계만 올려 바로 풀리고, 큰 단계는 그린 뒤에 나눠 올라간다)
	// - 다 올려야 풀린다. 올릴 때마다 createTexture 처럼 제 유닛에 묶었다 풀고 유닛 0 을 고른 채 둔다. (그사이 그리기는 이 텍스처를 쓰지 않는다)
	//==============================================================================
	/**
	 * @param { Blob | ArrayBuffer | ArrayBufferView | string } source - 그림 파일의 바이트나 주소. (png, jpeg, webp, gif, avif 같은 브라우저가 푸는 꼴과 KTX2)
	 * @param { object } [options] - createTexture 의 꼴 { isMipmapped, isRepeated, isFiltered, isColorData, anisotropy, isStreamed } 에 더해 { uploadBytesPerFrame (기본 4194304, 한 프레임에 올릴 바이트, 0 이하나 Infinity 면 나누지 않는다) }
	 * @returns { Promise<WebGLTexture> } 다 올린 RGBA 텍스처로 풀리는 프로미스. (주소를 받지 못하거나 그림을 풀지 못하면 거부된다)
	 * @example <caption>그림 파일을 뒤에서 풀어 바탕색 텍스처로 쓰기</caption>
	 * import { ToonRenderer } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const baseColorTexture = await renderer.createTextureAsync("examples/assets/spritesheet.png", { isRepeated: false });
	 * console.log(baseColorTexture !== null);
	 * renderer.deleteTexture(baseColorTexture);
	 */
	async createTextureAsync(source, options = {}) {
		let blob = null;
		if (typeof source === "string") {
			const response = await System.fetch(source);
			if (!isResponseSuccess(response, source)) {
				throw new System.Error(`ToonRenderer: 텍스처 그림을 받지 못했습니다 (${source}, ${response.status})`);
			}
			blob = await response.blob();
		}
		else if (source instanceof System.Blob) {
			blob = source;
		}
		else {
			blob = new System.Blob([source]);
		}
		if (CompressedTexture.isCompressedTextureBytes(new System.Uint8Array(await blob.slice(0, 12).arrayBuffer()))) {
			return this.createCompressedTexture(await CompressedTexture.createFromBytes(new System.Uint8Array(await blob.arrayBuffer())), options);
		}
		const imageBitmap = await decodeStraightImage(blob, ASYNC_TEXTURE_BITMAP_OPTIONS);
		try {
			const width = imageBitmap.width;
			const height = imageBitmap.height;
			const uploadBytesPerFrame = typeof options.uploadBytesPerFrame === "number" ? options.uploadBytesPerFrame : ASYNC_TEXTURE_UPLOAD_BYTES_PER_FRAME;
			// 그림 요소는 띠마다 통째로 다시 풀리므로 나누지 않는다.
			const isSplit = options.isStreamed !== true && !isFileColorElement(imageBitmap) && uploadBytesPerFrame > 0 && System.Number.isFinite(uploadBytesPerFrame) && width * height * 4 > uploadBytesPerFrame;
			if (!isSplit) {
				return this.createTexture(imageBitmap, options);
			}
			const bandRowCount = System.Math.max(1, System.Math.floor(uploadBytesPerFrame / (width * 4)));
			const webGL2RenderingContext = this.getWebGL2RenderingContext();
			let internalFormat = webGL2RenderingContext.RGBA;
			if (this.#colorSpace === ColorSpace.linear) {
				internalFormat = options.isColorData !== false ? webGL2RenderingContext.SRGB8_ALPHA8 : webGL2RenderingContext.RGBA8;
			}
			const texture = webGL2RenderingContext.createTexture();
			for (let rowStart = 0; rowStart < height; rowStart += bandRowCount) {
				if (rowStart > 0) {
					await waitForNextAnimationFrame();
				}
				const rowCount = System.Math.min(bandRowCount, height - rowStart);
				const isPremultiplied = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL);
				const isFlipped = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL);
				const skipRowCount = webGL2RenderingContext.getParameter(webGL2RenderingContext.UNPACK_SKIP_ROWS);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, false);
				webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + TEXTURE_UPLOAD_UNIT);
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
				if (rowStart === 0) {
					webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, internalFormat, width, height, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, null);
				}
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_SKIP_ROWS, rowStart);
				webGL2RenderingContext.texSubImage2D(webGL2RenderingContext.TEXTURE_2D, 0, 0, rowStart, width, rowCount, webGL2RenderingContext.RGBA, webGL2RenderingContext.UNSIGNED_BYTE, imageBitmap);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_SKIP_ROWS, skipRowCount);
				const isLastBand = rowStart + rowCount >= height;
				if (isLastBand) {
					this.applyTextureParameters(options);
					// 밉맵 텍스처는 createTexture 처럼 품질(이방성, 해상도 한계)을 걸고 품질이 바뀌면 다시 건다.
					if (options.isMipmapped !== false) {
						const requestedAnisotropy = readRequestedTextureAnisotropy(options.isFiltered !== false, options.anisotropy);
						const levelCount = readTextureLevelCount(width, height);
						const textureQuality = readTextureQuality();
						applyBoundTextureQuality(webGL2RenderingContext, requestedAnisotropy, levelCount, textureQuality.anisotropyQuality, textureQuality.mipmapLimit, false);
						this.#textureQualityTracker.add(texture, requestedAnisotropy, levelCount, textureQuality.changeSerial);
					}
				}
				webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
				webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_PREMULTIPLY_ALPHA_WEBGL, isPremultiplied);
				webGL2RenderingContext.pixelStorei(webGL2RenderingContext.UNPACK_FLIP_Y_WEBGL, isFlipped);
			}
			return texture;
		}
		finally {
			imageBitmap.close();
		}
	}

	//==============================================================================
	// 묶인 텍스처에 밉맵과 거르기, 감싸기 걸기. (createTextureAsync 가 다 올린 뒤 부른다, createTexture 의 것과 같다)
	//==============================================================================
	/**
	 * @private
	 * @param { object } options - createTexture 의 꼴. ({ isMipmapped, isRepeated, isFiltered })
	 */
	applyTextureParameters(options) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const isMipmapped = options.isMipmapped !== false;
		const isRepeated = options.isRepeated !== false;
		const isFiltered = options.isFiltered !== false;
		const wrap = isRepeated ? webGL2RenderingContext.REPEAT : webGL2RenderingContext.CLAMP_TO_EDGE;
		const magnifyFilter = isFiltered ? webGL2RenderingContext.LINEAR : webGL2RenderingContext.NEAREST;
		let minifyFilter = magnifyFilter;
		if (isMipmapped) {
			webGL2RenderingContext.generateMipmap(webGL2RenderingContext.TEXTURE_2D);
			minifyFilter = isFiltered ? webGL2RenderingContext.LINEAR_MIPMAP_LINEAR : webGL2RenderingContext.NEAREST_MIPMAP_NEAREST;
		}
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, minifyFilter);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, magnifyFilter);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, wrap);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, wrap);
	}

	//==============================================================================
	// 텍스처 지우기.
	//==============================================================================
	/**
	 * @param { WebGLTexture | null } texture - 지울 텍스처. (null 이면 하지 않는다)
	 */
	deleteTexture(texture) {
		if (texture === null) {
			return;
		}
		if (this.#textureStreaming !== null && this.#textureStreaming.deleteTexture(texture)) {
			return;
		}
		this.#textureQualityTracker.remove(texture);
		this.getWebGL2RenderingContext().deleteTexture(texture);
	}

	//==============================================================================
	// 모형 올리기. (MeshBuilder.readArrays 나 readGlbArrays 의 결과, 몸이 비면 null)
	//==============================================================================
	/**
	 * @param { object } arrays - MeshBuilder.readArrays 나 readGlbArrays 의 결과.
	 * @returns { object | null } GPU 에 올린 모형. (몸의 꼭짓점 번호가 비면 null)
	 * @example <caption>부품 둘을 한 모형으로 올리고 다 쓰면 지우기</caption>
	 * import { ToonRenderer, MeshBuilder, createBoxGeometry, createSphereGeometry, Matrix4 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createBoxGeometry(0.8, 1, 0.5), Matrix4.createTranslation(0, 0.5, 0), "#6080c0", { hasOutline: true });
	 * builder.addPart(createSphereGeometry(0.3, 20, 14), Matrix4.createTranslation(0, 1.3, 0), "#f0d0b0", { hasOutline: true });
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * if (mesh === null) {
	 * 	throw new Error("empty mesh");
	 * }
	 * renderer.deleteMesh(mesh);
	 */
	createMesh(arrays) {
		if (arrays.indexData.length === 0) {
			return null;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const buffers = [];
		const isSkinned = arrays.skinData !== undefined && arrays.skinData !== null && arrays.skinData.length > 0;
		const vertexCount = System.Math.floor(arrays.vertexData.length / VERTEX_FLOAT_COUNT);
		const hasUv = arrays.uvData !== undefined && arrays.uvData !== null && vertexCount > 0 && arrays.uvData.length >= vertexCount * 2;
		const hasSecondUv = hasUv && arrays.uv1Data !== undefined && arrays.uv1Data !== null && arrays.uv1Data.length >= vertexCount * 2;
		const boundingSphere = readBoundingSphere(arrays.vertexData, VERTEX_FLOAT_COUNT);
		const boundingRadius = (isSkinned ? boundingSphere.radius * 1.5 : boundingSphere.radius) + readMorphExtent(arrays.morphTargets);

		// 인스턴스 버퍼. (보통 그리기에서도 인스턴스 어트리뷰트가 켜져 있으므로 한 인스턴스 분량을 늘 채워 둔다)
		const defaultInstance = new System.Float32Array(DEFAULT_INSTANCE_FLOAT_COUNT);
		defaultInstance.set(Matrix4.createIdentity().getElements(), 0);
		defaultInstance.set([1, 1, 1, 1], 16);
		const instanceBuffer = this.createArrayBuffer(defaultInstance, webGL2RenderingContext.DYNAMIC_DRAW);
		const mesh = {
			bodyVertexArray: null,
			bodyIndexCount: arrays.indexData.length,
			outlineVertexArray: null,
			outlineIndexCount: 0,
			instanceBuffer: instanceBuffer,
			buffers: buffers,
			isSkinned: isSkinned,
			hasUv: hasUv,
			hasSecondUv: hasSecondUv,
			boundingCenter: boundingSphere.center,
			boundingRadius: boundingRadius,
			vertexBuffer: null,
			vertexDataCopy: null, // 몸 꼭짓점 버퍼의 사본. (updateMeshNormals 를 처음 부를 때만 GPU 에서 한 번 읽어 둔다, 그 전에는 null)
			skinBuffer: null,
			uvBuffer: null,
			bodyIndexBuffer: null,
			outlineBuffer: null,
			outlineSkinBuffer: null,
			outlineColorBuffer: null, // 바깥선 껍데기의 꼭짓점 색. (꼭짓점마다 sRGB 3, vertexColor 자리, 바탕색을 섞는 바깥선을 처음 그릴 때 applyOutlineColor 가 올린다)
			outlineColorSource: null, // 아직 올리지 않은 껍데기 꼭짓점 색. (packOutlineColors 의 꼴, 배열에 outlineColorData 가 있을 때만, 올리면 null)
			outlineColorVertexArrays: [], // 껍데기 꼭짓점 색을 붙인 버텍스 어레이. (applyOutlineColor 가 담는다)
			outlineDepthBuffer: null, // 바깥선 껍데기의 꼭짓점 깊이 밀기. (꼭짓점마다 월드 길이 1, vertexMaterial 자리의 x, 배열에 outlineDepthData 가 있을 때만)
			outlineUvBuffer: null, // 바깥선 껍데기의 텍스처 좌표. (꼭짓점마다 2, vertexUv 자리의 x, y, 배열에 outlineUvData 가 있을 때만)
			outlineIndexBuffer: null,
			morph: null, // 몸의 모프 타깃 텍스처. ({ texture, textureWidth, rowsPerTarget, firstVertex, vertexCount, targetCount }, 모프 타깃이 없으면 null)
			outlineMorph: null, // 바깥선 껍데기의 모프 타깃 텍스처. (같은 꼴, 타깃 차례는 몸과 같다, 없으면 null)
			morphTargetNames: [], // 모프 타깃 이름. (타깃 차례, getMorphTargetIndex 가 찾는다)
			morphWeights: new System.Float32Array(0), // 꼴에 morphWeights 를 주지 않은 그리기의 가중치. (타깃 차례, GLB 의 mesh.weights, 고치면 그 뒤 그리기에 걸린다)
			bodyIndexComponentType: webGL2RenderingContext.UNSIGNED_INT, // 몸 번호 버퍼의 형식. (스킨 모형의 드로어블은 UNSIGNED_SHORT 일 수 있고, 0 이면 번호 없이 꼭짓점 차례로 그린다)
			probeBounds: null, // 프로브를 고를 경계. ({ boundingCenter, boundingRadius }, 스킨 모형의 드로어블은 모형 전체의 것, null 이면 이 모형의 경계 구)
		};

		// 몸.
		mesh.vertexBuffer = this.createArrayBuffer(arrays.vertexData, webGL2RenderingContext.STATIC_DRAW);
		buffers.push(mesh.vertexBuffer);
		if (isSkinned) {
			mesh.skinBuffer = this.createArrayBuffer(arrays.skinData, webGL2RenderingContext.STATIC_DRAW);
			buffers.push(mesh.skinBuffer);
		}
		if (hasUv) {
			mesh.uvBuffer = this.createArrayBuffer(readUvData(arrays.uvData, hasSecondUv ? arrays.uv1Data : null, vertexCount), webGL2RenderingContext.STATIC_DRAW);
			buffers.push(mesh.uvBuffer);
		}
		mesh.bodyVertexArray = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(mesh.bodyVertexArray);
		mesh.bodyIndexBuffer = this.createIndexBuffer(arrays.indexData);
		buffers.push(mesh.bodyIndexBuffer);
		this.attachBodyAttributes(mesh);
		this.attachInstanceAttributes(instanceBuffer);

		// 바깥선 껍데기. (바탕 자리 3 과 미는 쪽 3, 미는 쪽은 지은 굵기의 사본 자리 - 바탕 자리, 바탕이 없으면 0)
		const outlineIndexData = arrays.outlineIndexData;
		if (outlineIndexData !== undefined && outlineIndexData !== null && outlineIndexData.length > 0) {
			mesh.outlineBuffer = this.createArrayBuffer(readOutlineVertexData(arrays.outlineVertexData, arrays.outlineBaseData), webGL2RenderingContext.STATIC_DRAW);
			buffers.push(mesh.outlineBuffer);
			const outlineSkinData = arrays.outlineSkinData;
			if (isSkinned && outlineSkinData !== undefined && outlineSkinData.length > 0) {
				mesh.outlineSkinBuffer = this.createArrayBuffer(outlineSkinData, webGL2RenderingContext.STATIC_DRAW);
				buffers.push(mesh.outlineSkinBuffer);
			}
			// 바깥선 껍데기의 꼭짓점 색, 깊이 밀기, 텍스처 좌표. (껍데기 꼭짓점 수만큼 있는 것만 올린다, 없으면 그 어트리뷰트는 기본값, 꼭짓점 색이 없는 모형은 툰 렌더러가 바탕색 섞기 때 흰색 기본값을 건다)
			// 꼭짓점 색은 바탕색을 섞는 바깥선만 읽는다. 여기서는 올리지 않고 줄여 들고 있다가 그 바깥선을 처음 그릴 때 올린다. (applyOutlineColor)
			const outlineVertexCount = System.Math.floor(arrays.outlineVertexData.length / 3);
			const readOutlineData = (data, size) => {
				return data !== undefined && data !== null && outlineVertexCount > 0 && data.length >= outlineVertexCount * size ? data : null;
			};
			const outlineColorData = readOutlineData(arrays.outlineColorData, 3);
			if (outlineColorData !== null) {
				mesh.outlineColorSource = packOutlineColors(outlineColorData, outlineVertexCount);
			}
			const outlineDepthData = readOutlineData(arrays.outlineDepthData, 1);
			if (outlineDepthData !== null) {
				mesh.outlineDepthBuffer = this.createArrayBuffer(outlineDepthData, webGL2RenderingContext.STATIC_DRAW);
				buffers.push(mesh.outlineDepthBuffer);
			}
			const outlineUvData = readOutlineData(arrays.outlineUvData, 2);
			if (outlineUvData !== null) {
				mesh.outlineUvBuffer = this.createArrayBuffer(outlineUvData, webGL2RenderingContext.STATIC_DRAW);
				buffers.push(mesh.outlineUvBuffer);
			}
			mesh.outlineVertexArray = webGL2RenderingContext.createVertexArray();
			webGL2RenderingContext.bindVertexArray(mesh.outlineVertexArray);
			mesh.outlineIndexBuffer = this.createIndexBuffer(outlineIndexData);
			buffers.push(mesh.outlineIndexBuffer);
			this.attachOutlineAttributes(mesh);
			this.attachInstanceAttributes(instanceBuffer);
			mesh.outlineIndexCount = outlineIndexData.length;
		}
		webGL2RenderingContext.bindVertexArray(null);
		buffers.push(instanceBuffer);

		// 모프 타깃. (몸과 바깥선 껍데기마다 실수 텍스처 하나)
		this.attachMorphTargets(mesh, arrays);
		return mesh;
	}

	//==============================================================================
	// 모형의 노멀 다시 올리기. (몸 꼭짓점 버퍼의 노멀 칸만 고침, 실행 중에 구면 노멀을 다시 굽는 슬라이더 같은 것)
	//
	// 몸 꼭짓점은 VERTEX_FLOAT_COUNT 씩 이어 담겨 노멀이 꼭짓점마다 4 ~ 6 번째 수(바이트 12 ~ 23)에 든다. (attachBodyAttributes 의 꼴)
	//   - 처음 부를 때 몸 꼭짓점 버퍼를 GPU 에서 한 번 읽어 사본(vertexDataCopy)을 둔다. (getBufferSubData, 한 번 기다림) 부르지 않는 모형은 사본이 없다.
	//   - 사본의 노멀 칸에 normals 를 쓰고, 고친 꼭짓점이 든 자리만 bufferSubData 로 올린다. 자리, 색, 재질, 무늬 칸은 사본 값 그대로라 바뀌지 않는다.
	//   - 몸의 그리기, 인스턴스 그리기, 묶음 그리기가 모두 이 버퍼를 같이 쓴다. 바깥선 껍데기, 경계 구, 그림자 맵(깊이)은 노멀을 쓰지 않아 그대로다.
	//   - 원래 노멀로 되돌리려면 처음 노멀(MeshBuilder.readArrays 의 vertexData 에서 읽어 둔 것)을 다시 올린다.
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { ArrayLike<number> } normals - 꼭짓점마다 노멀 [x, y, z]. (firstVertex 부터 normals.length / 3 개, blendSphereNormals 의 결과)
	 * @param { number } [firstVertex] - 고칠 첫 꼭짓점 번호. (기본 0, 몸 꼭짓점 수를 넘으면 던진다)
	 * @example <caption>슬라이더로 머리의 구면 노멀 몫을 바꿀 때마다 다시 올리기</caption>
	 * import { ToonRenderer, MeshBuilder, createFacetedChunkGeometry, blendSphereNormals, VERTEX_FLOAT_COUNT, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * builder.addPart(createFacetedChunkGeometry(0.4, [1, 0.92, 1.08, 0.96], [1, 1.1, 1]), Matrix4.createTranslation(0, 1.2, 0), "#f8e0c8");
	 * const arrays = builder.readArrays();
	 * const mesh = renderer.createMesh(arrays);
	 * const vertexCount = arrays.vertexData.length / VERTEX_FLOAT_COUNT;
	 * const positions = new Float32Array(vertexCount * 3);
	 * const originalNormals = new Float32Array(vertexCount * 3);
	 * for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
	 * 	positions.set(arrays.vertexData.subarray(vertexIndex * VERTEX_FLOAT_COUNT, vertexIndex * VERTEX_FLOAT_COUNT + 3), vertexIndex * 3);
	 * 	originalNormals.set(arrays.vertexData.subarray(vertexIndex * VERTEX_FLOAT_COUNT + 3, vertexIndex * VERTEX_FLOAT_COUNT + 6), vertexIndex * 3);
	 * }
	 * const onSliderChange = (blend) => {
	 * 	renderer.updateMeshNormals(mesh, blendSphereNormals(positions, originalNormals, [0, 1.2, -0.05], blend));
	 * };
	 * onSliderChange(0.8);
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 1.4, 2.5), Vector3.create(0, 1.2, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 30));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity());
	 * renderer.endFrame();
	 * onSliderChange(0);
	 */
	updateMeshNormals(mesh, normals, firstVertex = 0) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.vertexBuffer);
		if (mesh.vertexDataCopy === undefined || mesh.vertexDataCopy === null) {
			const byteLength = webGL2RenderingContext.getBufferParameter(webGL2RenderingContext.ARRAY_BUFFER, webGL2RenderingContext.BUFFER_SIZE);
			mesh.vertexDataCopy = new System.Float32Array(byteLength / 4);
			webGL2RenderingContext.getBufferSubData(webGL2RenderingContext.ARRAY_BUFFER, 0, mesh.vertexDataCopy);
		}
		const vertexDataCopy = mesh.vertexDataCopy;
		const meshVertexCount = System.Math.floor(vertexDataCopy.length / VERTEX_FLOAT_COUNT);
		const vertexCount = normals.length / 3;
		if (!System.Number.isInteger(firstVertex) || firstVertex < 0 || !System.Number.isInteger(vertexCount) || firstVertex + vertexCount > meshVertexCount) {
			throw new System.Error(`모형의 노멀을 고칠 자리가 맞지 않습니다: ${firstVertex} 번부터 노멀 수 ${normals.length} 개 (몸 꼭짓점 ${meshVertexCount} 개)`);
		}
		if (vertexCount === 0) {
			return;
		}
		for (let vertexIndex = 0; vertexIndex < vertexCount; ++vertexIndex) {
			const vertexOffset = (firstVertex + vertexIndex) * VERTEX_FLOAT_COUNT;
			vertexDataCopy[vertexOffset + 3] = normals[vertexIndex * 3];
			vertexDataCopy[vertexOffset + 4] = normals[vertexIndex * 3 + 1];
			vertexDataCopy[vertexOffset + 5] = normals[vertexIndex * 3 + 2];
		}
		// WebGL2 의 bufferSubData(대상, 바이트 자리, 자료, 시작, 수) 로 고친 꼭짓점이 든 자리만 올린다. (subarray 를 짓지 않는다)
		webGL2RenderingContext.bufferSubData(webGL2RenderingContext.ARRAY_BUFFER, firstVertex * VERTEX_FLOAT_COUNT * 4, vertexDataCopy, firstVertex * VERTEX_FLOAT_COUNT, vertexCount * VERTEX_FLOAT_COUNT);
	}

	//==============================================================================
	// 모형에 모프 타깃 붙이기. (createMesh 가 부른다, 배열에 모프 타깃이 없으면 하지 않는다)
	// - 몸은 arrays.morphTargets 와 morphVertexRange, 껍데기는 outlineMorphTargets 와 outlineMorphVertexRange 를 올린다. (MeshBuilder.readArrays 의 꼴)
	// - 타깃이 MORPH_TARGET_MAXIMUM 보다 많으면 앞의 것만 올리고 한 번 알린다. (모형은 그대로 그린다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 가 짓는 모형.
	 * @param { object } arrays - createMesh 에 준 배열.
	 * @private
	 */
	attachMorphTargets(mesh, arrays) {
		const morphTargets = arrays.morphTargets;
		if (morphTargets === undefined || morphTargets === null || morphTargets.length === 0) {
			return;
		}
		if (morphTargets.length > MORPH_TARGET_MAXIMUM) {
			System.console.warn(`ToonRenderer: 모프 타깃 ${morphTargets.length} 개 가운데 앞의 ${MORPH_TARGET_MAXIMUM} 개만 올립니다.`);
		}
		const targetCount = System.Math.min(morphTargets.length, MORPH_TARGET_MAXIMUM);
		mesh.morphTargetNames = morphTargets.slice(0, targetCount).map((morphTarget) => {
			return morphTarget.name;
		});
		const morphWeights = new System.Float32Array(targetCount);
		if (arrays.morphWeights !== undefined && arrays.morphWeights !== null) {
			for (let index = 0; index < targetCount && index < arrays.morphWeights.length; ++index) {
				morphWeights[index] = arrays.morphWeights[index];
			}
		}
		mesh.morphWeights = morphWeights;
		mesh.morph = this.createMorphTexture(morphTargets, arrays.morphVertexRange, targetCount);
		if (mesh.outlineVertexArray !== null) {
			mesh.outlineMorph = this.createMorphTexture(arrays.outlineMorphTargets, arrays.outlineMorphVertexRange, targetCount);
		}
	}

	//==============================================================================
	// 모프 타깃 텍스처 짓기. (SkinnedModel.buildMorphTexelData 의 꼴, RGBA32F, 가까운 텍셀, 범위 밖은 끝 텍셀)
	// - 텍스처 높이(꼭짓점 범위 / 2048 을 올림한 행 수 x 2 x 타깃 수)가 기기의 MAX_TEXTURE_SIZE(WebGL2 최솟값 4096)를 넘으면 올리지 않고 한 번 알린다. (그 모형은 모프 없이 그린다)
	//==============================================================================
	/**
	 * @param { Array<object> | undefined } morphTargets - [{ name, positionDeltas, normalDeltas }] (델타는 범위의 꼭짓점마다 x, y, z, 노멀 델타는 null 이면 0)
	 * @param { Array<number> | undefined } vertexRange - [첫 꼭짓점, 꼭짓점 수] (델타가 든 범위)
	 * @param { number } targetCount - 올릴 타깃 수. (앞에서부터)
	 * @returns { object | null } { texture, textureWidth, rowsPerTarget, firstVertex, vertexCount, targetCount } (타깃이나 범위가 없으면 null)
	 * @private
	 */
	createMorphTexture(morphTargets, vertexRange, targetCount) {
		if (morphTargets === undefined || morphTargets === null || morphTargets.length === 0 || vertexRange === undefined || vertexRange === null || vertexRange[1] <= 0) {
			return null;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const vertexCount = vertexRange[1];
		const maximumTextureSize = webGL2RenderingContext.getParameter(webGL2RenderingContext.MAX_TEXTURE_SIZE);
		const plannedHeight = System.Math.ceil(vertexCount / System.Math.max(1, System.Math.min(vertexCount, 2048))) * 2 * targetCount;
		if (typeof maximumTextureSize === "number" && plannedHeight > maximumTextureSize) {
			System.console.warn(`ToonRenderer: 모프 텍스처 높이 ${plannedHeight} 가 이 기기의 MAX_TEXTURE_SIZE ${maximumTextureSize} 를 넘어 모프 타깃을 올리지 않습니다. (꼭짓점 범위 ${vertexCount} 개, 타깃 ${targetCount} 개)`);
			return null;
		}
		const morphTexelData = SkinnedModel.buildMorphTexelData(morphTargets.slice(0, targetCount), vertexCount);
		const textureHeight = morphTexelData.rowsPerTarget * 2 * targetCount;
		const texture = webGL2RenderingContext.createTexture();
		// createTexture 와 같이 제 유닛에 묶어 올리고 풀어 유닛 0 을 고른 채 둔다. (그리기 밖에서 불러도 엔진 2D 의 묶음을 건드리지 않는다)
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0 + MORPH_TEXTURE_UNIT);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, texture);
		webGL2RenderingContext.texImage2D(webGL2RenderingContext.TEXTURE_2D, 0, webGL2RenderingContext.RGBA32F, morphTexelData.textureWidth, textureHeight, 0, webGL2RenderingContext.RGBA, webGL2RenderingContext.FLOAT, morphTexelData.texelData);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MIN_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_MAG_FILTER, webGL2RenderingContext.NEAREST);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_S, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.texParameteri(webGL2RenderingContext.TEXTURE_2D, webGL2RenderingContext.TEXTURE_WRAP_T, webGL2RenderingContext.CLAMP_TO_EDGE);
		webGL2RenderingContext.bindTexture(webGL2RenderingContext.TEXTURE_2D, null);
		webGL2RenderingContext.activeTexture(webGL2RenderingContext.TEXTURE0);
		return { texture: texture, textureWidth: morphTexelData.textureWidth, rowsPerTarget: morphTexelData.rowsPerTarget, firstVertex: vertexRange[0], vertexCount: vertexCount, targetCount: targetCount };
	}

	//==============================================================================
	// 모프 타깃의 차례 찾기. (이름이 같은 첫 타깃, 없으면 -1, 유니티 Mesh.GetBlendShapeIndex 와 같은 뜻)
	// - 그리기 꼴의 morphWeights 는 타깃 차례의 수 배열이다. 이 차례 칸에 가중치를 넣는다. (주지 않으면 mesh.morphWeights)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { string } targetName - 타깃 이름. (GLB 의 mesh.extras.targetNames, MeshBuilder.addMorphTargets 의 name)
	 * @returns { number } 타깃 차례. (없으면 -1)
	 * @example <caption>코드로 지은 모프 타깃을 이름으로 찾아 반만 걸어 그리기</caption>
	 * import { ToonRenderer, MeshBuilder, createSphereGeometry, Matrix4, Vector3 } from "./vanilla.js";
	 * const renderer = new ToonRenderer(document.createElement("canvas").getContext("webgl2"));
	 * const builder = new MeshBuilder();
	 * const sphere = createSphereGeometry(0.5, 24, 16);
	 * const firstVertex = builder.getVertexCount();
	 * builder.addTriangles(sphere.positions, sphere.normals, sphere.indices, Matrix4.createIdentity(), [0.95, 0.85, 0.75], 0, false, null, null);
	 * const positionDeltas = new Float32Array(sphere.positions.length);
	 * for (let pointIndex = 1; pointIndex < positionDeltas.length; pointIndex += 3) {
	 * 	positionDeltas[pointIndex] = sphere.positions[pointIndex] * 0.5;
	 * }
	 * builder.addMorphTargets(firstVertex, [{ name: "stretch", positionDeltas: positionDeltas, normalDeltas: null }], Matrix4.createIdentity());
	 * const mesh = renderer.createMesh(builder.readArrays());
	 * const morphWeights = new Float32Array(mesh.morphTargetNames.length);
	 * morphWeights[renderer.getMorphTargetIndex(mesh, "stretch")] = 0.5;
	 * renderer.beginFrameWithMatrices(Matrix4.createLookAt(Vector3.create(0, 0.5, 3), Vector3.create(0, 0, 0), Vector3.create(0, 1, 0)), Matrix4.createPerspective(0.8, 1, 0.1, 20));
	 * renderer.drawMesh(mesh, Matrix4.createIdentity(), { morphWeights: morphWeights });
	 * renderer.endFrame();
	 * if (renderer.getMorphTargetIndex(mesh, "missing") !== -1) {
	 * 	throw new Error("unexpected morph target");
	 * }
	 */
	getMorphTargetIndex(mesh, targetName) {
		return mesh.morphTargetNames !== undefined ? mesh.morphTargetNames.indexOf(targetName) : -1;
	}

	//==============================================================================
	// 꼭짓점 버퍼 만들기.
	//==============================================================================
	/**
	 * @param { Float32Array } data - 올릴 수.
	 * @param { number } usage - STATIC_DRAW 나 DYNAMIC_DRAW.
	 * @returns { WebGLBuffer } 지은 꼭짓점 버퍼.
	 * @private
	 */
	createArrayBuffer(data, usage) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const buffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ARRAY_BUFFER, data, usage);
		return buffer;
	}

	//==============================================================================
	// 번호 버퍼 만들기. (지금 묶인 버텍스 어레이에 붙는다)
	//==============================================================================
	/**
	 * @param { Uint32Array } data - 꼭짓점 번호.
	 * @returns { WebGLBuffer } 지은 번호 버퍼.
	 * @private
	 */
	createIndexBuffer(data) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const buffer = webGL2RenderingContext.createBuffer();
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, buffer);
		webGL2RenderingContext.bufferData(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, data, webGL2RenderingContext.STATIC_DRAW);
		return buffer;
	}

	//==============================================================================
	// 몸의 꼭짓점, 뼈대, UV 어트리뷰트와 번호 버퍼를 지금 묶인 버텍스 어레이에 붙이기.
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 가 짓는 모형.
	 * @private
	 */
	attachBodyAttributes(mesh) {
		attachBodyAttributes(this.getWebGL2RenderingContext(), mesh);
	}

	//==============================================================================
	// 바깥선 껍데기의 자리, 뼈대 어트리뷰트와 번호 버퍼를 지금 묶인 버텍스 어레이에 붙이기. (스킨 모형의 드로어블은 스스로 붙인다)
	// - 껍데기의 꼭짓점 색(vertexColor), 깊이 밀기(vertexMaterial 의 x), 텍스처 좌표(vertexUv 의 x, y)는 그 버퍼가 있는 모형만 붙인다. (없으면 어트리뷰트 기본값, 꼭짓점 색 버퍼는 applyOutlineColor 가 올린 뒤에만 있다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 가 짓는 모형. (껍데기가 있는 것)
	 * @private
	 */
	attachOutlineAttributes(mesh) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (mesh.vertexBuffer === null) {
			mesh.attachOutline(webGL2RenderingContext);
			return;
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.outlineBuffer);
		webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexPosition);
		webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexPosition, 3, webGL2RenderingContext.FLOAT, false, 24, 0);
		webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexNormal);
		webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexNormal, 3, webGL2RenderingContext.FLOAT, false, 24, 12);
		if (mesh.outlineSkinBuffer !== null) {
			this.attachSkinAttributes(mesh.outlineSkinBuffer);
		}
		const attachOutlineData = (buffer, location, size) => {
			if (buffer === undefined || buffer === null) {
				return;
			}
			webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
			webGL2RenderingContext.enableVertexAttribArray(location);
			webGL2RenderingContext.vertexAttribPointer(location, size, webGL2RenderingContext.FLOAT, false, size * 4, 0);
		};
		attachOutlineData(mesh.outlineColorBuffer, ATTRIBUTE_LOCATIONS_3D.vertexColor, 3);
		attachOutlineData(mesh.outlineDepthBuffer, ATTRIBUTE_LOCATIONS_3D.vertexMaterial, 1);
		attachOutlineData(mesh.outlineUvBuffer, ATTRIBUTE_LOCATIONS_3D.vertexUv, 2);
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ELEMENT_ARRAY_BUFFER, mesh.outlineIndexBuffer);
	}

	//==============================================================================
	// 바깥선 껍데기의 꼭짓점 색을 지금 묶인 버텍스 어레이에서 읽게 하기. (바탕색을 섞는 바깥선을 그리기 바로 앞에 부른다)
	// - 처음 부를 때 createMesh 가 들고 있던 색을 GPU 에 올린다. 부르지 않는 모형은 색 버퍼가 없다.
	// - 버퍼를 올리기 전에 지은 버텍스 어레이에는 색 어트리뷰트가 없어서 버텍스 어레이마다 한 번 붙인다.
	// - 꼭짓점 색이 없는 모형은 아무것도 하지 않는다. (부르는 쪽이 흰색 기본값을 건다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 가 지은 모형. (껍데기가 있는 것)
	 * @param { WebGLVertexArrayObject } vertexArray - 지금 묶인 바깥선 버텍스 어레이.
	 * @private
	 */
	applyOutlineColor(mesh, vertexArray) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		if (mesh.outlineColorSource !== undefined && mesh.outlineColorSource !== null) {
			mesh.outlineColorBuffer = this.createArrayBuffer(unpackOutlineColors(mesh.outlineColorSource), webGL2RenderingContext.STATIC_DRAW);
			mesh.buffers.push(mesh.outlineColorBuffer);
			mesh.outlineColorSource = null;
		}
		if (mesh.outlineColorBuffer === undefined || mesh.outlineColorBuffer === null || mesh.outlineColorVertexArrays.includes(vertexArray)) {
			return;
		}
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, mesh.outlineColorBuffer);
		webGL2RenderingContext.enableVertexAttribArray(ATTRIBUTE_LOCATIONS_3D.vertexColor);
		webGL2RenderingContext.vertexAttribPointer(ATTRIBUTE_LOCATIONS_3D.vertexColor, 3, webGL2RenderingContext.FLOAT, false, 12, 0);
		// 지운 버텍스 어레이가 쌓이지 않게 한도에서 비운다. (다시 붙여도 같은 버퍼라 그림은 그대로다)
		if (mesh.outlineColorVertexArrays.length >= OUTLINE_COLOR_VERTEX_ARRAY_LIMIT) {
			mesh.outlineColorVertexArrays.length = 0;
		}
		mesh.outlineColorVertexArrays.push(vertexArray);
	}

	//==============================================================================
	// 뼈대 번호와 무게의 버퍼를 지금 묶인 버텍스 어레이에 어트리뷰트로 붙이기.
	//==============================================================================
	/**
	 * @param { WebGLBuffer } skinBuffer - 꼭짓점마다 뼈대 번호 4 와 무게 4 를 담은 버퍼.
	 * @private
	 */
	attachSkinAttributes(skinBuffer) {
		attachSkinAttributes(this.getWebGL2RenderingContext(), skinBuffer);
	}

	//==============================================================================
	// 인스턴스 버퍼를 지금 묶인 버텍스 어레이의 인스턴스 어트리뷰트로. (행렬 네 줄, 틴트, 인스턴스마다 하나씩)
	//==============================================================================
	/**
	 * @param { WebGLBuffer } instanceBuffer - 인스턴스마다 행렬 16 과 틴트 4 를 담은 버퍼.
	 * @private
	 */
	attachInstanceAttributes(instanceBuffer) {
		attachInstanceAttributes(this.getWebGL2RenderingContext(), instanceBuffer);
	}

	//==============================================================================
	// 인스턴스 꼴의 버퍼를 지금 묶인 버텍스 어레이의 인스턴스 어트리뷰트로.
	//==============================================================================
	/**
	 * @param { InstanceLayout3D } instanceLayout - 버퍼의 인스턴스 꼴.
	 * @param { WebGLBuffer } buffer - 그 꼴로 담은 버퍼.
	 * @private
	 */
	attachLayoutAttributes(instanceLayout, buffer) {
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const stride = instanceLayout.getFloatCount() * 4;
		webGL2RenderingContext.bindBuffer(webGL2RenderingContext.ARRAY_BUFFER, buffer);
		const attach = (location, size, floatOffset) => {
			webGL2RenderingContext.enableVertexAttribArray(location);
			webGL2RenderingContext.vertexAttribPointer(location, size, webGL2RenderingContext.FLOAT, false, stride, floatOffset * 4);
			webGL2RenderingContext.vertexAttribDivisor(location, 1);
		};
		for (const attribute of instanceLayout.getAttributes()) {
			if (attribute.name === TOON_INSTANCE_MATRIX_NAME) {
				for (let columnIndex = 0; columnIndex < 4; ++columnIndex) {
					attach(ATTRIBUTE_LOCATIONS_3D.instanceMatrix0 + columnIndex, 4, attribute.offset + columnIndex * 4);
				}
			}
			else if (attribute.name === TOON_INSTANCE_TINT_NAME) {
				attach(ATTRIBUTE_LOCATIONS_3D.instanceTint, 4, attribute.offset);
			}
			else {
				attach(attribute.location, attribute.size, attribute.offset);
			}
		}
	}

	//==============================================================================
	// 모형과 인스턴스 버퍼를 함께 묶은 버텍스 어레이. (처음 그릴 때 짓고 인스턴스 버퍼에 담아 둔다)
	//==============================================================================
	/**
	 * @param { object } mesh - createMesh 의 결과.
	 * @param { object } instanceBuffer - createInstanceBuffer 의 결과.
	 * @returns { object } 몸과 바깥선의 버텍스 어레이. ({ body, outline }, 껍데기가 없으면 outline 은 null)
	 * @private
	 */
	readInstanceVertexArrays(mesh, instanceBuffer) {
		const existing = instanceBuffer.vertexArrays.get(mesh);
		if (existing !== undefined) {
			return existing;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		const body = webGL2RenderingContext.createVertexArray();
		webGL2RenderingContext.bindVertexArray(body);
		this.attachBodyAttributes(mesh);
		this.attachLayoutAttributes(instanceBuffer.layout, instanceBuffer.buffer);
		let outline = null;
		if (mesh.outlineVertexArray !== null) {
			outline = webGL2RenderingContext.createVertexArray();
			webGL2RenderingContext.bindVertexArray(outline);
			this.attachOutlineAttributes(mesh);
			this.attachLayoutAttributes(instanceBuffer.layout, instanceBuffer.buffer);
		}
		webGL2RenderingContext.bindVertexArray(null);
		const vertexArrays = { body: body, outline: outline, pointLightBuffer: null };
		instanceBuffer.vertexArrays.set(mesh, vertexArrays);
		return vertexArrays;
	}

	//==============================================================================
	// 모형 지우기.
	//==============================================================================
	/**
	 * @param { object | null } mesh - createMesh 의 결과. (null 이면 하지 않는다)
	 */
	deleteMesh(mesh) {
		if (mesh === null) {
			return;
		}
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		webGL2RenderingContext.deleteVertexArray(mesh.bodyVertexArray);
		if (mesh.outlineVertexArray !== null) {
			webGL2RenderingContext.deleteVertexArray(mesh.outlineVertexArray);
		}
		for (const buffer of mesh.buffers) {
			webGL2RenderingContext.deleteBuffer(buffer);
		}
		for (const morph of [mesh.morph, mesh.outlineMorph]) {
			if (morph !== undefined && morph !== null) {
				webGL2RenderingContext.deleteTexture(morph.texture);
			}
		}
		mesh.morph = null;
		mesh.outlineMorph = null;
		mesh.vertexDataCopy = null;
		mesh.outlineColorSource = null;
	}
}


//==============================================================================
// 엔진 시각을 렌더러의 프레임 시각으로 넘기기. (DrawQueue3D 와 ToonView3D 가 그리기 전에 부른다, 엔진이 없으면 렌더러 값 그대로)
//==============================================================================
/**
 * @param { Renderer3D } renderer - 렌더러.
 */
export function applyEngineFrameTime(renderer) {
	const engine = System.vanillaEngine;
	if (engine === undefined || engine === null || typeof engine.getTimeManager !== "function") {
		return;
	}
	renderer.setFrameTime(engine.getTimeManager().getTime());
}
