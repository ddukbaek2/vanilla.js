//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;


//==============================================================================
// 씬의 광선 고르기. (안쪽용, Scene3D.raycast 가 부른다, GL 없음, 러스트 판 src/graphics3d/scene3draycast.rs 와 같은 셈)
// - 광선은 { origin: [x, y, z], direction: [x, y, z] } 이다. 방향의 길이가 1 이면 거리는 미터다. 물체의 좌표로 옮긴 광선은 길이를 맞추지 않아 거리가 월드의 거리 그대로다.
// - 모양은 { positions, indices } 의 목록이다. (indices 가 null 이면 꼭짓점 차례로 셋씩)
//==============================================================================


//==============================================================================
// 전역 상수 목록.
//==============================================================================
const BOUNDS_MARGIN_RATIO = 0.0001; // 상자를 크기의 이만큼 넉넉히 본다. (32 비트 행렬로 셈한 상자가 세모보다 조금 작을 수 있다)
const FLAT_TRIANGLE_RATIO = 1e-10; // 가장 긴 변의 제곱에 견준 넓이가 이보다 작으면 맞지 않는 세모로 본다.


//==============================================================================
// 전역 변수 목록.
//==============================================================================
const posedPartTable = new System.WeakMap(); // SkinnedModel → { matricesList (셈한 때의 관절 행렬), partList }.


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 광선과 상자.
//==============================================================================
/**
 * @param { object } ray - 광선.
 * @param { { minimum: Array<number>, maximum: Array<number> } } bounds - 상자.
 * @returns { number | null } 닿는 거리. (빗나가면 null, 안에서 쏘면 0)
 */
export function intersectRayBounds(ray, bounds) {
	const margin = System.Math.max(bounds.maximum[0] - bounds.minimum[0], bounds.maximum[1] - bounds.minimum[1], bounds.maximum[2] - bounds.minimum[2]) * BOUNDS_MARGIN_RATIO;
	let nearest = 0;
	let farthest = System.Infinity;
	for (let axis = 0; axis < 3; ++axis) {
		const direction = ray.direction[axis];
		const minimum = bounds.minimum[axis] - margin;
		const maximum = bounds.maximum[axis] + margin;
		if (System.Math.abs(direction) < 1e-12) {
			if (ray.origin[axis] < minimum || ray.origin[axis] > maximum) {
				return null;
			}
			continue;
		}
		const first = (minimum - ray.origin[axis]) / direction;
		const second = (maximum - ray.origin[axis]) / direction;
		nearest = System.Math.max(nearest, System.Math.min(first, second));
		farthest = System.Math.min(farthest, System.Math.max(first, second));
		if (nearest > farthest) {
			return null;
		}
	}
	return nearest;
}

//==============================================================================
// 광선과 구.
//==============================================================================
/**
 * @param { object } ray - 광선. (방향의 길이가 1)
 * @param { Array<number> } center - 가운데.
 * @param { number } radius - 반지름.
 * @returns { number | null } 닿는 거리. (빗나가면 null, 안에서 쏘면 0)
 */
export function intersectRaySphere(ray, center, radius) {
	const offset = center.map((value, axis) => value - ray.origin[axis]);
	const along = offset[0] * ray.direction[0] + offset[1] * ray.direction[1] + offset[2] * ray.direction[2];
	const outside = offset[0] * offset[0] + offset[1] * offset[1] + offset[2] * offset[2] - radius * radius;
	if (outside <= 0) {
		return 0;
	}
	const discriminant = along * along - outside;
	return along < 0 || discriminant < 0 ? null : along - System.Math.sqrt(discriminant);
}

//==============================================================================
// 광선과 세모들. (가장 가까운 것, 앞뒤를 가리지 않는다)
//==============================================================================
/**
 * @param { object } ray - 세모와 같은 좌표의 광선.
 * @param { { positions: ArrayLike<number>, indices: ArrayLike<number> | null } } part - 모양.
 * @param { number } maximumDistance - 볼 거리.
 * @returns { { distance: number, normal: Array<number> } | null } 맞은 거리와 면의 노멀. (길이를 맞추지 않은 것, 빗나가면 null)
 */
export function intersectRayTriangles(ray, part, maximumDistance) {
	const { positions, indices } = part;
	const [originX, originY, originZ] = ray.origin;
	const [directionX, directionY, directionZ] = ray.direction;
	const cornerCount = indices !== null ? indices.length : positions.length / 3;
	const minimumRatio = System.Math.hypot(directionX, directionY, directionZ) * FLAT_TRIANGLE_RATIO;
	let nearest = maximumDistance;
	let normal = null;
	for (let index = 0; index + 2 < cornerCount; index += 3) {
		const first = (indices !== null ? indices[index] : index) * 3;
		const second = (indices !== null ? indices[index + 1] : index + 1) * 3;
		const third = (indices !== null ? indices[index + 2] : index + 2) * 3;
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
		const edgeSquare = System.Math.max(edgeX * edgeX + edgeY * edgeY + edgeZ * edgeZ, otherX * otherX + otherY * otherY + otherZ * otherZ);
		if (!(System.Math.abs(determinant) > edgeSquare * minimumRatio)) {
			continue; // 넓이가 없거나(공의 꼭대기의 겹친 꼭짓점) 광선과 나란한 세모.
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
		if (distance >= 0 && (distance < nearest || (normal === null && distance <= nearest))) {
			nearest = distance;
			normal = [edgeY * otherZ - edgeZ * otherY, edgeZ * otherX - edgeX * otherZ, edgeX * otherY - edgeY * otherX];
		}
	}
	return normal !== null ? { distance: nearest, normal: normal } : null;
}

//==============================================================================
// 행렬로 놓은 모양에 월드의 광선 쏘기.
//==============================================================================
/**
 * @param { object } ray - 월드의 광선.
 * @param { Array<object> } partList - 모양의 목록.
 * @param { ArrayLike<number> } elements - 모양을 놓은 월드 행렬. (열 차례)
 * @param { number } maximumDistance - 볼 거리.
 * @returns { { distance: number, normal: Array<number> } | null } 맞은 거리와 월드의 노멀. (광선이 온 쪽을 보게 돌린다)
 */
export function raycastParts(ray, partList, elements, maximumDistance) {
	// 왼쪽 위 3x3 의 여인수. (행렬식으로 나누면 역행렬의 전치라 노멀을 옮기는 데도 쓴다)
	const cofactors = [
		elements[5] * elements[10] - elements[6] * elements[9], elements[6] * elements[8] - elements[4] * elements[10], elements[4] * elements[9] - elements[5] * elements[8],
		elements[9] * elements[2] - elements[10] * elements[1], elements[10] * elements[0] - elements[8] * elements[2], elements[8] * elements[1] - elements[9] * elements[0],
		elements[1] * elements[6] - elements[2] * elements[5], elements[2] * elements[4] - elements[0] * elements[6], elements[0] * elements[5] - elements[1] * elements[4],
	];
	const determinant = elements[0] * cofactors[0] + elements[1] * cofactors[1] + elements[2] * cofactors[2];
	if (!(System.Math.abs(determinant) > 1e-30)) {
		return null; // 납작하게 눌린 물체.
	}
	const transform = (x, y, z) => [
		(cofactors[0] * x + cofactors[1] * y + cofactors[2] * z) / determinant,
		(cofactors[3] * x + cofactors[4] * y + cofactors[5] * z) / determinant,
		(cofactors[6] * x + cofactors[7] * y + cofactors[8] * z) / determinant,
	];
	const localRay = { origin: transform(ray.origin[0] - elements[12], ray.origin[1] - elements[13], ray.origin[2] - elements[14]), direction: transform(ray.direction[0], ray.direction[1], ray.direction[2]) };
	let nearest = null;
	for (const part of partList) {
		const hit = intersectRayTriangles(localRay, part, nearest !== null ? nearest.distance : maximumDistance);
		nearest = hit !== null ? hit : nearest;
	}
	if (nearest === null) {
		return null;
	}
	const [x, y, z] = nearest.normal;
	const normal = [cofactors[0] * x + cofactors[3] * y + cofactors[6] * z, cofactors[1] * x + cofactors[4] * y + cofactors[7] * z, cofactors[2] * x + cofactors[5] * y + cofactors[8] * z];
	const length = System.Math.hypot(normal[0], normal[1], normal[2]);
	const facing = normal[0] * ray.direction[0] + normal[1] * ray.direction[1] + normal[2] * ray.direction[2];
	const scale = length > 0 ? (facing > 0 ? -1 : 1) / length : 0;
	return { distance: nearest.distance, normal: normal.map((value) => value * scale) };
}

//==============================================================================
// 모형의 지금 자세의 모양. (드로어블마다 하나, 모프는 보지 않는다, 관절 행렬이 그대로면 앞에 셈한 것을 쓴다)
//==============================================================================
/**
 * @param { SkinnedModel } model - 자세를 셈한 모형.
 * @returns { Array<object> } 모양의 목록. (드로어블의 차례)
 */
export function readModelParts(model) {
	const matricesList = model.getSkinList().map((skin) => skin.jointMatrixArray);
	const cached = posedPartTable.get(model);
	if (cached !== undefined && cached.matricesList.length === matricesList.length && cached.matricesList.every((matrices, index) => isSameArray(matrices, matricesList[index]))) {
		return cached.partList;
	}
	const partList = model.getDrawableList().map((drawable) => {
		const { positions, joints, weights, indices } = drawable.meshDescription;
		const matrices = matricesList[drawable.skinIndex];
		return { positions: matrices !== undefined ? poseVertices(positions, joints, weights, matrices) : positions, indices: indices !== undefined && indices !== null ? indices : null };
	});
	posedPartTable.set(model, { matricesList: matricesList.map((matrices) => matrices.slice()), partList: partList });
	return partList;
}

//==============================================================================
// 수가 모두 같은지.
//==============================================================================
function isSameArray(first, second) {
	if (first.length !== second.length) {
		return false;
	}
	for (let index = 0; index < first.length; ++index) {
		if (first[index] !== second[index]) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 꼭짓점을 관절 행렬로 옮기기. (정점 셰이더처럼 관절 넷을 가중치로 섞는다)
//==============================================================================
function poseVertices(positions, joints, weights, matrices) {
	const result = new System.Float32Array(positions.length);
	for (let vertexIndex = 0; vertexIndex * 3 < positions.length; ++vertexIndex) {
		const x = positions[vertexIndex * 3];
		const y = positions[vertexIndex * 3 + 1];
		const z = positions[vertexIndex * 3 + 2];
		for (let slot = 0; slot < 4; ++slot) {
			const weight = weights[vertexIndex * 4 + slot];
			const offset = joints[vertexIndex * 4 + slot] * 16;
			if (!(weight > 0) || offset + 16 > matrices.length) {
				continue;
			}
			for (let row = 0; row < 3; ++row) {
				result[vertexIndex * 3 + row] += weight * (matrices[offset + row] * x + matrices[offset + 4 + row] * y + matrices[offset + 8 + row] * z + matrices[offset + 12 + row]);
			}
		}
	}
	return result;
}
