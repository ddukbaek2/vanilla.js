//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 씬 에디터의 3D 셈. (문서의 값처럼 자리는 [x, y, z], 돌림은 쿼터니언 [x, y, z, w], 행렬은 열 우선 수 열여섯)
// - 배열을 그대로 쓰는 까닭: 씬 문서의 값을 객체로 바꾸지 않고 셈해, 물체가 많아도 값마다 객체를 짓지 않는다.
// - 오일러 각의 차례는 엔진의 Quaternion.createFromEuler 와 같다. (X, Y, Z)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
export const DEGREES_PER_RADIAN = 180 / System.Math.PI;
export const IDENTITY_MATRIX = System.Object.freeze([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]);
export const IDENTITY_QUATERNION = System.Object.freeze([0, 0, 0, 1]);
export const ZERO_VECTOR = System.Object.freeze([0, 0, 0]);
export const ONE_VECTOR = System.Object.freeze([1, 1, 1]);
export const AXIS_VECTOR_LIST = System.Object.freeze([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
const EPSILON = 0.0000001;


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 벡터의 셈.
//==============================================================================
export function addVector(vector, other) {
	return [vector[0] + other[0], vector[1] + other[1], vector[2] + other[2]];
}

export function subtractVector(vector, other) {
	return [vector[0] - other[0], vector[1] - other[1], vector[2] - other[2]];
}

export function scaleVector(vector, amount) {
	return [vector[0] * amount, vector[1] * amount, vector[2] * amount];
}

export function dotVector(vector, other) {
	return vector[0] * other[0] + vector[1] * other[1] + vector[2] * other[2];
}

export function crossVector(vector, other) {
	return [vector[1] * other[2] - vector[2] * other[1], vector[2] * other[0] - vector[0] * other[2], vector[0] * other[1] - vector[1] * other[0]];
}

export function readLength(vector) {
	return System.Math.hypot(vector[0], vector[1], vector[2]);
}

export function normalizeVector(vector, fallback = [0, 1, 0]) {
	const length = readLength(vector);
	return length > EPSILON ? scaleVector(vector, 1 / length) : fallback;
}

//==============================================================================
// 소수 자리 다듬기. (-0 은 0 으로)
//==============================================================================
export function roundValue(value, digitCount) {
	const rounded = System.Number(value.toFixed(digitCount));
	return rounded === 0 ? 0 : rounded;
}

export function roundVector(vector, digitCount) {
	return vector.map((value) => roundValue(value, digitCount));
}

export function clampValue(value, minimum, maximum) {
	return System.Math.max(minimum, System.Math.min(maximum, value));
}

//==============================================================================
// 쿼터니언의 셈.
//==============================================================================
export function multiplyQuaternion(left, right) {
	return [
		left[3] * right[0] + left[0] * right[3] + left[1] * right[2] - left[2] * right[1],
		left[3] * right[1] - left[0] * right[2] + left[1] * right[3] + left[2] * right[0],
		left[3] * right[2] + left[0] * right[1] - left[1] * right[0] + left[2] * right[3],
		left[3] * right[3] - left[0] * right[0] - left[1] * right[1] - left[2] * right[2],
	];
}

export function invertQuaternion(quaternion) {
	return [-quaternion[0], -quaternion[1], -quaternion[2], quaternion[3]];
}

export function normalizeQuaternion(quaternion) {
	const length = System.Math.hypot(...quaternion);
	return length > EPSILON ? quaternion.map((value) => value / length) : [...IDENTITY_QUATERNION];
}

export function createAxisQuaternion(axis, radian) {
	const sine = System.Math.sin(radian * 0.5);
	return [axis[0] * sine, axis[1] * sine, axis[2] * sine, System.Math.cos(radian * 0.5)];
}

export function rotateVector(quaternion, vector) {
	const axis = [quaternion[0], quaternion[1], quaternion[2]];
	const cross = scaleVector(crossVector(axis, vector), 2);
	return addVector(addVector(vector, scaleVector(cross, quaternion[3])), crossVector(axis, cross));
}

//==============================================================================
// 한 쪽을 다른 쪽으로 돌리는 가장 짧은 돌림. (길이 1 인 둘)
//==============================================================================
export function createArcQuaternion(from, to) {
	const dot = dotVector(from, to);
	if (dot < -0.999999) {
		const axis = normalizeVector(System.Math.abs(from[0]) < 0.9 ? crossVector([1, 0, 0], from) : crossVector([0, 1, 0], from));
		return createAxisQuaternion(axis, System.Math.PI);
	}
	const cross = crossVector(from, to);
	return normalizeQuaternion([cross[0], cross[1], cross[2], 1 + dot]);
}

//==============================================================================
// 오일러 각(도)과 쿼터니언. (엔진의 createFromEuler 와 같은 차례)
//==============================================================================
export function convertEulerToQuaternion(degrees) {
	const [x, y, z] = degrees.map((value) => value / DEGREES_PER_RADIAN * 0.5);
	const [cosX, sinX, cosY, sinY, cosZ, sinZ] = [System.Math.cos(x), System.Math.sin(x), System.Math.cos(y), System.Math.sin(y), System.Math.cos(z), System.Math.sin(z)];
	return [
		sinX * cosY * cosZ + cosX * sinY * sinZ,
		cosX * sinY * cosZ - sinX * cosY * sinZ,
		cosX * cosY * sinZ + sinX * sinY * cosZ,
		cosX * cosY * cosZ - sinX * sinY * sinZ,
	];
}

export function convertQuaternionToEuler(quaternion) {
	const matrix = composeMatrix(ZERO_VECTOR, normalizeQuaternion(quaternion), ONE_VECTOR);
	const sineY = clampValue(matrix[8], -1, 1);
	const y = System.Math.asin(sineY);
	const isLocked = System.Math.abs(sineY) > 0.999999;
	const x = isLocked ? System.Math.atan2(matrix[6], matrix[5]) : System.Math.atan2(-matrix[9], matrix[10]);
	const z = isLocked ? 0 : System.Math.atan2(-matrix[4], matrix[0]);
	return [x, y, z].map((value) => roundValue(value * DEGREES_PER_RADIAN, 3));
}

//==============================================================================
// 자리, 돌림, 크기로 행렬 짓기.
//==============================================================================
export function composeMatrix(position, rotation, scale) {
	const [x, y, z, w] = rotation;
	return [
		(1 - 2 * (y * y + z * z)) * scale[0], 2 * (x * y + z * w) * scale[0], 2 * (x * z - y * w) * scale[0], 0,
		2 * (x * y - z * w) * scale[1], (1 - 2 * (x * x + z * z)) * scale[1], 2 * (y * z + x * w) * scale[1], 0,
		2 * (x * z + y * w) * scale[2], 2 * (y * z - x * w) * scale[2], (1 - 2 * (x * x + y * y)) * scale[2], 0,
		position[0], position[1], position[2], 1,
	];
}

//==============================================================================
// 행렬 곱. (왼쪽 곱하기 오른쪽)
//==============================================================================
export function multiplyMatrix(left, right) {
	const result = new System.Array(16);
	for (let column = 0; column < 4; ++column) {
		for (let row = 0; row < 4; ++row) {
			result[column * 4 + row] = left[row] * right[column * 4] + left[4 + row] * right[column * 4 + 1] + left[8 + row] * right[column * 4 + 2] + left[12 + row] * right[column * 4 + 3];
		}
	}
	return result;
}

//==============================================================================
// 아핀 행렬의 역. (납작한 행렬이면 null)
//==============================================================================
export function invertMatrix(matrix) {
	const [a, b, c, , d, e, f, , g, h, i, , x, y, z] = matrix;
	const determinant = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e);
	if (System.Math.abs(determinant) < 1e-18) {
		return null;
	}
	const scale = 1 / determinant;
	const result = [
		(e * i - f * h) * scale, (c * h - b * i) * scale, (b * f - c * e) * scale, 0,
		(f * g - d * i) * scale, (a * i - c * g) * scale, (c * d - a * f) * scale, 0,
		(d * h - e * g) * scale, (b * g - a * h) * scale, (a * e - b * d) * scale, 0,
		0, 0, 0, 1,
	];
	result[12] = -(result[0] * x + result[4] * y + result[8] * z);
	result[13] = -(result[1] * x + result[5] * y + result[9] * z);
	result[14] = -(result[2] * x + result[6] * y + result[10] * z);
	return result;
}

export function transformPoint(matrix, point) {
	const [x, y, z] = point;
	return [matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12], matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13], matrix[2] * x + matrix[6] * y + matrix[10] * z + matrix[14]];
}

export function transformDirection(matrix, direction) {
	const [x, y, z] = direction;
	return [matrix[0] * x + matrix[4] * y + matrix[8] * z, matrix[1] * x + matrix[5] * y + matrix[9] * z, matrix[2] * x + matrix[6] * y + matrix[10] * z];
}

//==============================================================================
// 행렬을 자리, 돌림, 크기로 나누기. (기울어진 몫은 버린다, 씬 파일이 기울임을 받지 않는다)
//==============================================================================
export function decomposeMatrix(matrix) {
	const columnList = [0, 4, 8].map((offset) => [matrix[offset], matrix[offset + 1], matrix[offset + 2]]);
	const scale = columnList.map(readLength);
	if (dotVector(crossVector(columnList[0], columnList[1]), columnList[2]) < 0) {
		scale[0] = -scale[0];
	}
	const axisX = normalizeVector(scaleVector(columnList[0], scale[0] < 0 ? -1 : 1), [1, 0, 0]);
	const axisY = normalizeVector(subtractVector(columnList[1], scaleVector(axisX, dotVector(axisX, columnList[1]))), [0, 1, 0]);
	const axisZ = crossVector(axisX, axisY);
	return { position: [matrix[12], matrix[13], matrix[14]], rotation: createBasisQuaternion(axisX, axisY, axisZ), scale: scale };
}

//==============================================================================
// 서로 곧은 세 축으로 쿼터니언 짓기.
//==============================================================================
export function createBasisQuaternion(axisX, axisY, axisZ) {
	const trace = axisX[0] + axisY[1] + axisZ[2];
	if (trace > 0) {
		const root = System.Math.sqrt(trace + 1) * 2;
		return normalizeQuaternion([(axisY[2] - axisZ[1]) / root, (axisZ[0] - axisX[2]) / root, (axisX[1] - axisY[0]) / root, root * 0.25]);
	}
	if (axisX[0] > axisY[1] && axisX[0] > axisZ[2]) {
		const root = System.Math.sqrt(1 + axisX[0] - axisY[1] - axisZ[2]) * 2;
		return normalizeQuaternion([root * 0.25, (axisY[0] + axisX[1]) / root, (axisZ[0] + axisX[2]) / root, (axisY[2] - axisZ[1]) / root]);
	}
	if (axisY[1] > axisZ[2]) {
		const root = System.Math.sqrt(1 + axisY[1] - axisX[0] - axisZ[2]) * 2;
		return normalizeQuaternion([(axisY[0] + axisX[1]) / root, root * 0.25, (axisZ[1] + axisY[2]) / root, (axisZ[0] - axisX[2]) / root]);
	}
	const root = System.Math.sqrt(1 + axisZ[2] - axisX[0] - axisY[1]) * 2;
	return normalizeQuaternion([(axisZ[0] + axisX[2]) / root, (axisZ[1] + axisY[2]) / root, root * 0.25, (axisX[1] - axisY[0]) / root]);
}

//==============================================================================
// 경계 상자. ({ minimum, maximum }, 빈 것은 null)
//==============================================================================
export function readBoundsCornerList(bounds) {
	return [0, 1, 2, 3, 4, 5, 6, 7].map((index) => [0, 1, 2].map((axis) => ((index >> axis) & 1) === 0 ? bounds.minimum[axis] : bounds.maximum[axis]));
}

export function readBoundsCenter(bounds) {
	return bounds.minimum.map((value, axis) => (value + bounds.maximum[axis]) * 0.5);
}

export function readBoundsSize(bounds) {
	return bounds.maximum.map((value, axis) => value - bounds.minimum[axis]);
}

export function uniteBounds(bounds, other) {
	if (bounds === null) {
		return other;
	}
	if (other === null) {
		return bounds;
	}
	return {
		minimum: bounds.minimum.map((value, axis) => System.Math.min(value, other.minimum[axis])),
		maximum: bounds.maximum.map((value, axis) => System.Math.max(value, other.maximum[axis])),
	};
}

export function transformBounds(matrix, bounds) {
	if (bounds === null) {
		return null;
	}
	const minimum = [matrix[12], matrix[13], matrix[14]];
	const maximum = [matrix[12], matrix[13], matrix[14]];
	for (let column = 0; column < 3; ++column) {
		for (let row = 0; row < 3; ++row) {
			const first = matrix[column * 4 + row] * bounds.minimum[column];
			const second = matrix[column * 4 + row] * bounds.maximum[column];
			minimum[row] += System.Math.min(first, second);
			maximum[row] += System.Math.max(first, second);
		}
	}
	return { minimum: minimum, maximum: maximum };
}

//==============================================================================
// 빛줄기와 상자. (맞은 거리, 빗나가면 null, 안에서 쏘면 0)
//==============================================================================
export function intersectRayBounds(ray, bounds) {
	let nearest = 0;
	let farthest = System.Infinity;
	for (let axis = 0; axis < 3; ++axis) {
		const direction = ray.direction[axis];
		if (System.Math.abs(direction) < 1e-12) {
			if (ray.origin[axis] < bounds.minimum[axis] || ray.origin[axis] > bounds.maximum[axis]) {
				return null;
			}
			continue;
		}
		const first = (bounds.minimum[axis] - ray.origin[axis]) / direction;
		const second = (bounds.maximum[axis] - ray.origin[axis]) / direction;
		nearest = System.Math.max(nearest, System.Math.min(first, second));
		farthest = System.Math.min(farthest, System.Math.max(first, second));
		if (nearest > farthest) {
			return null;
		}
	}
	return nearest;
}

//==============================================================================
// 빛줄기와 세모들. (가장 가까운 것, 앞뒤를 가리지 않는다)
//==============================================================================
/**
 * @param { { origin: Array<number>, direction: Array<number> } } ray - 세모와 같은 좌표의 빛줄기.
 * @param { ArrayLike<number> } positions - 꼭짓점.
 * @param { ArrayLike<number> } indices - 세모의 번호.
 * @returns { { distance: number, normal: Array<number> } | null } 맞은 자리. (빗나가면 null)
 */
export function intersectRayTriangles(ray, positions, indices) {
	const [originX, originY, originZ] = ray.origin;
	const [directionX, directionY, directionZ] = ray.direction;
	let nearest = System.Infinity;
	let nearestIndex = -1;
	for (let index = 0; index + 2 < indices.length; index += 3) {
		const first = indices[index] * 3;
		const second = indices[index + 1] * 3;
		const third = indices[index + 2] * 3;
		const x = positions[first];
		const y = positions[first + 1];
		const z = positions[first + 2];
		const edgeX = positions[second] - x;
		const edgeY = positions[second + 1] - y;
		const edgeZ = positions[second + 2] - z;
		const otherX = positions[third] - x;
		const otherY = positions[third + 1] - y;
		const otherZ = positions[third + 2] - z;
		const crossX = directionY * otherZ - directionZ * otherY;
		const crossY = directionZ * otherX - directionX * otherZ;
		const crossZ = directionX * otherY - directionY * otherX;
		const determinant = edgeX * crossX + edgeY * crossY + edgeZ * crossZ;
		if (determinant > -1e-20 && determinant < 1e-20) {
			continue;
		}
		const scale = 1 / determinant;
		const offsetX = originX - x;
		const offsetY = originY - y;
		const offsetZ = originZ - z;
		const u = (offsetX * crossX + offsetY * crossY + offsetZ * crossZ) * scale;
		if (u < 0 || u > 1) {
			continue;
		}
		const turnX = offsetY * edgeZ - offsetZ * edgeY;
		const turnY = offsetZ * edgeX - offsetX * edgeZ;
		const turnZ = offsetX * edgeY - offsetY * edgeX;
		const v = (directionX * turnX + directionY * turnY + directionZ * turnZ) * scale;
		if (v < 0 || u + v > 1) {
			continue;
		}
		const distance = (otherX * turnX + otherY * turnY + otherZ * turnZ) * scale;
		if (distance >= 0 && distance < nearest) {
			nearest = distance;
			nearestIndex = index;
		}
	}
	if (nearestIndex < 0) {
		return null;
	}
	const [corner, second, third] = [0, 1, 2].map((offset) => {
		const start = indices[nearestIndex + offset] * 3;
		return [positions[start], positions[start + 1], positions[start + 2]];
	});
	return { distance: nearest, normal: crossVector(subtractVector(second, corner), subtractVector(third, corner)) };
}

//==============================================================================
// 빛줄기와 평면. (맞은 점, 나란하거나 뒤면 null)
//==============================================================================
export function intersectRayPlane(ray, point, normal) {
	const slope = dotVector(ray.direction, normal);
	if (System.Math.abs(slope) < 0.000001) {
		return null;
	}
	const distance = dotVector(subtractVector(point, ray.origin), normal) / slope;
	return distance > 0 ? addVector(ray.origin, scaleVector(ray.direction, distance)) : null;
}

//==============================================================================
// 축 위에서 빛줄기에 가장 가까운 자리. (축의 시작에서 잰 거리, 나란하면 null)
//==============================================================================
export function readAxisParameter(ray, point, axis) {
	const offset = subtractVector(point, ray.origin);
	const slope = dotVector(axis, ray.direction);
	const determinant = dotVector(axis, axis) * dotVector(ray.direction, ray.direction) - slope * slope;
	if (determinant < 0.0001) {
		return null;
	}
	return (slope * dotVector(ray.direction, offset) - dotVector(ray.direction, ray.direction) * dotVector(axis, offset)) / determinant;
}
