//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Object } from "../base/object.js";
import { Matrix4 } from "../base/matrix4.js";
import { WebGLStateCache } from "../core/graphic/webglstatecache.js";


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
	const elements = matrix.getElements();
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
// 3D 렌더러 바탕. (재질 종류와 상관없이 모든 3D 렌더러가 같이 쓰는 프레임 체계)
// - 프레임 시작과 끝: 보기와 투영, 절두체, 이번 프레임의 카메라(눈의 자리, 보는 방향, 거울), 보기 돌림과 카메라 기울임을 정하고,
//   앞의 GL 상태를 적어 두었다가 끝에서 돌린다. (깊이를 비우는 것은 부르는 쪽이 정한다)
// - 화면 사각형: 뷰포트 안의 사각형에만 그린다. (투영을 사각형으로 옮기고 가위를 켠다, 노드 안에 그리는 3D 뷰)
// - 카메라 상대: 켜면 렌더 원점(눈의 자리)을 뺀 값으로 GPU 에 올린다. (언리얼 5 의 큰 세계 좌표, 유니티 HDRP 의 카메라 상대 렌더링과 같은 꼴)
// - 그림자 깊이 패스: ShadowMap 과 ShadowAtlas 의 칸마다 빛의 보기와 투영으로 같은 프레임 체계를 돈다.
// - 프레임 블록: 패스마다 값을 한 번 써서 유니폼 블록 고리의 칸에 올린다. (값이 같은 칸은 다시 쓴다) 바탕은 보기와 투영, 카메라, 보기 돌림, 카메라 기울임을 쓰고,
//   셰이딩 모형의 렌더러가 writeFrameBlockValues 를 덮어써 나머지 칸(그림자, 모서리 어둠, 바깥선 같은)을 더 쓴다.
// - 프레임 통계: 그린 수, 거른 수, 드로우콜을 프레임마다 센다.
// - ToonRenderer 가 이것을 상속한다. 메시, 재질, 그리기 길은 아직 셰이딩 모형의 렌더러가 쥔다.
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
	/** @private @type { Array<Array<number>> } */ #frustumPlanes; // 절두체의 면 여섯.
	/** @private @type { Array<number> } */ #cameraPosition; // 눈의 자리. ([x, y, z, 1] 원근, [0, 0, 0, 0] 직교)
	/** @private @type { Array<number> } */ #cameraForward; // 보는 방향.
	/** @private @type { boolean } */ #isFrameMirrored; // 보기 행렬이 거울에 비쳤는지.
	/** @private @type { Float32Array } */ #viewRotationElements; // 이번 프레임의 보기 돌림 3x3. (매트캡의 보기 공간 노멀)
	/** @private @type { number } */ #cameraRoll; // 이번 프레임의 카메라 기울임을 되돌리는 각. (라디안, 천사 고리)
	/** @private @type { boolean } */ #isShadowPass; // 그림자 깊이 패스 중인지.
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
	/** @private @type { boolean } */ #isCameraRelativeRendering = false; // 카메라 상대 렌더링을 켰는지. (setCameraRelativeRendering)
	/** @private @type { boolean } */ #isRelativePass = false; // 지금 패스가 렌더 원점을 뺀 값으로 그리는지.
	/** @private @type { Array<number> } */ #renderOrigin = ZERO_RENDER_ORIGIN; // 지금 패스의 렌더 원점. ([x, y, z] 64 비트 수, 카메라 상대가 아니면 원점)

	//==============================================================================
	// 생성.
	//==============================================================================
	/**
	 * @constructor
	 * @param { WebGL2RenderingContext } webGL2RenderingContext - 그릴 WebGL2 렌더링 컨텍스트.
	 */
	constructor(webGL2RenderingContext) {
		super();
		this.#webGL2RenderingContext = webGL2RenderingContext;
		this.#stateCache = WebGLStateCache.attach(webGL2RenderingContext);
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
	}

	//==============================================================================
	// 렌더러 지우기. (프레임 블록 버퍼)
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
	// 프레임 시작. (보기와 투영과 절두체를 정하고, 앞의 상태를 적어 둔 뒤 깊이 시험과 면 가리기를 켠다, 깊이를 비우는 것은 부르는 쪽이 정한다)
	//==============================================================================
	/**
	 * @param { Matrix4 } viewProjectionMatrix - 보기와 투영 행렬. (투영 x 보기, renderOrigin 을 주면 월드 자리에서 그것을 뺀 점을 받는 행렬)
	 * @param { Array<number> | null } [renderOrigin] - 렌더 원점. ([x, y, z] 64 비트 수, 기본 null 이면 월드 원점이고 카메라 상대가 아니다)
	 */
	beginFrame(viewProjectionMatrix, renderOrigin = null) {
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
		const webGL2RenderingContext = this.getWebGL2RenderingContext();
		this.saveState();
		let lightViewProjectionMatrix = shadowMap.getLightViewProjectionMatrix();
		if (this.#isCameraRelativeRendering) {
			const focusPosition = shadowMap.getFocusPosition();
			lightViewProjectionMatrix = shadowMap.getRelativeLightViewProjectionMatrix(focusPosition);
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
		shadowMap.beginRender();
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.cullFace(webGL2RenderingContext.BACK);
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
		webGL2RenderingContext.disable(webGL2RenderingContext.BLEND);
		webGL2RenderingContext.depthFunc(webGL2RenderingContext.LEQUAL);
		webGL2RenderingContext.enable(webGL2RenderingContext.CULL_FACE);
		webGL2RenderingContext.cullFace(webGL2RenderingContext.BACK);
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
	// 기억한 GL 묶음 잊기. (렌더러 밖의 코드가 유니폼 블록 묶음을 바꿨을 수 있는 때, 프레임과 그림자 판의 시작, applyFrameState, 상태 되돌리기)
	// - 바탕은 프레임 블록 묶음을 잊는다. 셰이딩 모형의 렌더러가 덮어써 자기 유니폼 기억과 블록 묶음도 잊는다.
	//==============================================================================
	/**
	 * @private
	 */
	forgetAllUniformValues() {
		this.#frameBlocks.boundBuffer = null;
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
	// 프레임 블록의 값 쓰기. (바탕의 칸: 보기와 투영, 카메라 자리와 방향, 보기 돌림, 카메라 기울임, 나머지 칸은 덮어쓴 렌더러가 쓴다)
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
}
