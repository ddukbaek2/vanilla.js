//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Vector3 } from "../base/vector3.js";


//==============================================================================
// 씬의 경계 상자와 저절로 맞추기. (안쪽용, Scene3D 가 부른다, GL 없음, 러스트 판 src/graphics3d/scene3dbounds.rs 와 같은 셈)
// - 경계 상자는 { minimum: [x, y, z], maximum: [x, y, z] } 이고 빈 것은 null 이다.
// - 스킨 모형의 상자는 꼭짓점을 지금 자세로 옮겨 잰다. 관절마다의 구(SkinnedModel.getBoundingSphere)는 넉넉해서 바닥에 세우거나 화면에 맞추면 뜨거나 작아진다.
//==============================================================================


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 점들의 상자.
//==============================================================================
/**
 * @param { ArrayLike<number> } positions - [x, y, z] 를 이은 것.
 * @returns { object | null } 상자. (점이 없으면 null)
 */
export function readPositionBounds(positions) {
	if (positions.length < 3) {
		return null;
	}
	const minimum = [System.Infinity, System.Infinity, System.Infinity];
	const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
	for (let index = 0; index < positions.length; index += 3) {
		for (let axis = 0; axis < 3; ++axis) {
			const value = positions[index + axis];
			minimum[axis] = System.Math.min(minimum[axis], value);
			maximum[axis] = System.Math.max(maximum[axis], value);
		}
	}
	return { minimum: minimum, maximum: maximum };
}

//==============================================================================
// 상자 둘을 두르는 상자.
//==============================================================================
/**
 * @param { object | null } bounds - 상자.
 * @param { object | null } other - 상자.
 * @returns { object | null } 둘을 두르는 상자. (하나가 null 이면 다른 것)
 */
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

//==============================================================================
// 상자의 가운데.
//==============================================================================
/**
 * @param { object } bounds - 상자.
 * @returns { Array<number> } [x, y, z]
 */
export function readBoundsCenter(bounds) {
	return bounds.minimum.map((value, axis) => (value + bounds.maximum[axis]) * 0.5);
}

//==============================================================================
// 상자를 두르는 구의 반지름. (반 대각선)
//==============================================================================
/**
 * @param { object } bounds - 상자.
 * @returns { number } 반지름.
 */
export function readBoundsRadius(bounds) {
	return System.Math.hypot(...bounds.maximum.map((value, axis) => (value - bounds.minimum[axis]) * 0.5));
}

//==============================================================================
// 상자의 여덟 귀.
//==============================================================================
function readBoundsCorners(bounds) {
	const cornerList = [];
	for (let index = 0; index < 8; ++index) {
		cornerList.push([0, 1, 2].map((axis) => ((index >> axis) & 1) === 0 ? bounds.minimum[axis] : bounds.maximum[axis]));
	}
	return cornerList;
}

//==============================================================================
// 행렬로 옮긴 상자. (여덟 귀를 옮겨 두른다)
//==============================================================================
/**
 * @param { object | null } bounds - 상자.
 * @param { Matrix4 } matrix - 행렬.
 * @returns { object | null } 옮긴 상자.
 */
export function transformBounds(bounds, matrix) {
	if (bounds === null) {
		return null;
	}
	return readPositionBounds(readBoundsCorners(bounds).flatMap((corner) => {
		const point = matrix.transformPoint(corner[0], corner[1], corner[2]);
		return [point.x, point.y, point.z];
	}));
}

//==============================================================================
// 행렬로 옮긴 자리와 쪽. (배열로)
//==============================================================================
/**
 * @param { Matrix4 } matrix - 행렬.
 * @param { Array<number> } position - [x, y, z].
 * @returns { Array<number> } 옮긴 [x, y, z].
 */
export function transformPosition(matrix, position) {
	const { x, y, z } = matrix.transformPoint(position[0], position[1], position[2]);
	return [x, y, z];
}

/**
 * @param { Matrix4 } matrix - 행렬.
 * @param { Array<number> } direction - [x, y, z].
 * @returns { Array<number> } 돌리고 늘인 [x, y, z]. (길이를 맞추지 않는다)
 */
export function transformDirection(matrix, direction) {
	const { x, y, z } = matrix.transformDirection(direction[0], direction[1], direction[2]);
	return [x, y, z];
}

//==============================================================================
// 스킨 모형의 지금 자세의 상자. (꼭짓점마다 관절 넷을 섞어 옮긴다, 모프는 보지 않는다)
//==============================================================================
/**
 * @param { SkinnedModel } skinnedModel - 자세를 셈한 모형. (update 나 applyPose 뒤)
 * @returns { object | null } 모형 좌표의 상자. (꼭짓점이 없으면 null)
 */
export function readSkinnedBounds(skinnedModel) {
	const minimum = [System.Infinity, System.Infinity, System.Infinity];
	const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
	const skinList = skinnedModel.getSkinList();
	for (const drawable of skinnedModel.getDrawableList()) {
		const { positions, joints, weights } = drawable.meshDescription;
		const matrices = skinList[drawable.skinIndex].jointMatrixArray;
		for (let vertexIndex = 0; vertexIndex * 3 < positions.length; ++vertexIndex) {
			const x = positions[vertexIndex * 3];
			const y = positions[vertexIndex * 3 + 1];
			const z = positions[vertexIndex * 3 + 2];
			let weightSum = 0;
			let resultX = 0;
			let resultY = 0;
			let resultZ = 0;
			for (let slot = 0; slot < 4; ++slot) {
				const weight = weights[vertexIndex * 4 + slot];
				const offset = joints[vertexIndex * 4 + slot] * 16;
				if (!(weight > 0) || offset + 16 > matrices.length) {
					continue;
				}
				weightSum += weight;
				resultX += weight * (matrices[offset] * x + matrices[offset + 4] * y + matrices[offset + 8] * z + matrices[offset + 12]);
				resultY += weight * (matrices[offset + 1] * x + matrices[offset + 5] * y + matrices[offset + 9] * z + matrices[offset + 13]);
				resultZ += weight * (matrices[offset + 2] * x + matrices[offset + 6] * y + matrices[offset + 10] * z + matrices[offset + 14]);
			}
			if (!(weightSum > 0)) {
				continue;
			}
			resultX /= weightSum;
			resultY /= weightSum;
			resultZ /= weightSum;
			minimum[0] = System.Math.min(minimum[0], resultX);
			minimum[1] = System.Math.min(minimum[1], resultY);
			minimum[2] = System.Math.min(minimum[2], resultZ);
			maximum[0] = System.Math.max(maximum[0], resultX);
			maximum[1] = System.Math.max(maximum[1], resultY);
			maximum[2] = System.Math.max(maximum[2], resultZ);
		}
	}
	return minimum[0] <= maximum[0] ? { minimum: minimum, maximum: maximum } : null;
}

//==============================================================================
// 물체의 fit 셈. (상자를 size 로 키우거나 줄이고 바닥 가운데를 원점에 놓는 배율과 옮김)
//==============================================================================
/**
 * @param { object } bounds - 모형의 기본 자세의 상자.
 * @param { number } size - 맞출 크기.
 * @param { string } axis - "largest" 는 가장 긴 변, "height" 는 높이.
 * @returns { { scale: number, translation: Array<number> } } 배율을 건 뒤에 더할 옮김과 배율.
 */
export function readFitTransform(bounds, size, axis) {
	const extents = bounds.maximum.map((value, index) => value - bounds.minimum[index]);
	const extent = axis === "height" ? extents[1] : System.Math.max(extents[0], extents[1], extents[2]);
	const scale = extent > 0 ? size / extent : 1;
	const center = readBoundsCenter(bounds);
	return { scale: scale, translation: [-center[0] * scale, -bounds.minimum[1] * scale, -center[2] * scale] };
}

//==============================================================================
// 상자가 화면에 다 들도록 카메라 자리 셈하기. (보는 쪽은 그대로, 보는 곳은 상자의 가운데)
// - 원근은 여덟 귀가 모두 절두체 안에 드는 가장 가까운 거리다. 직교는 여덟 귀가 드는 보이는 높이다.
//==============================================================================
/**
 * @param { object } bounds - 월드의 상자.
 * @param { object } view - { eyePosition, targetPosition, upDirection, isOrthographic, fieldOfView, aspectRatio, margin }. (자리는 [x, y, z])
 * @returns { { eyePosition: Array<number>, targetPosition: Array<number>, orthographicHeight: number } } 맞춘 자리와 보이는 높이. (원근이면 높이는 0)
 */
export function readFitView(bounds, view) {
	const eye = Vector3.from(view.eyePosition);
	const target = Vector3.from(view.targetPosition);
	const offset = target.subtract(eye);
	const eyeDistance = System.Math.hypot(offset.x, offset.y, offset.z);
	const forward = eyeDistance > 0 ? [offset.x / eyeDistance, offset.y / eyeDistance, offset.z / eyeDistance] : [0, 0, -1];
	const right = readNormalizedCross(forward, view.upDirection, [1, 0, 0]);
	const up = readNormalizedCross(right, forward, [0, 1, 0]);
	const center = readBoundsCenter(bounds);
	const radius = readBoundsRadius(bounds);
	const tangentY = System.Math.tan(view.fieldOfView * 0.5);
	const tangentX = tangentY * view.aspectRatio;
	let distance = 0;
	let height = 0;
	for (const corner of readBoundsCorners(bounds)) {
		const relative = corner.map((value, axis) => value - center[axis]);
		const horizontal = System.Math.abs(readDot(relative, right)) * view.margin;
		const vertical = System.Math.abs(readDot(relative, up)) * view.margin;
		const depth = readDot(relative, forward);
		distance = System.Math.max(distance, horizontal / tangentX - depth, vertical / tangentY - depth);
		height = System.Math.max(height, vertical * 2, horizontal * 2 / view.aspectRatio);
	}
	if (view.isOrthographic) {
		distance = System.Math.max(eyeDistance, radius * 2);
	}
	return {
		eyePosition: center.map((value, axis) => value - forward[axis] * distance),
		targetPosition: center,
		orthographicHeight: view.isOrthographic ? height : 0,
	};
}

//==============================================================================
// 안쪽 곱.
//==============================================================================
function readDot(vector, other) {
	return vector[0] * other[0] + vector[1] * other[1] + vector[2] * other[2];
}

//==============================================================================
// 길이 1 로 맞춘 바깥 곱. (나란하면 대신 쓸 쪽)
//==============================================================================
function readNormalizedCross(vector, other, fallback) {
	const cross = [vector[1] * other[2] - vector[2] * other[1], vector[2] * other[0] - vector[0] * other[2], vector[0] * other[1] - vector[1] * other[0]];
	const length = System.Math.hypot(cross[0], cross[1], cross[2]);
	return length > 0.000001 ? cross.map((value) => value / length) : fallback;
}

//==============================================================================
// 해 그림자 판이 덮을 자리 셈하기. (가로와 세로는 드리우는 것의 구, 깊이는 받는 것까지)
// - 드리운 그림자는 빛에서 볼 때 드리우는 것과 같은 자리에 지므로 덮는 폭은 드리우는 것만 보면 된다. 앞뒤 깊이는 장면 전체가 들게 둔다. (뒤의 바닥이 그림자를 받게)
// - 구로 덮으면 해를 돌려도 텍셀의 크기가 그대로다.
//==============================================================================
/**
 * @param { object } casterBounds - 드리우는 것의 상자.
 * @param { object } sceneBounds - 장면 전체의 상자.
 * @param { number } margin - 반지름에 더할 여유의 비율.
 * @returns { { focusPosition: Array<number>, extent: number, nearDistance: number, farDistance: number } } ShadowMap.updateLightMatrix 의 인자.
 */
export function readFitShadow(casterBounds, sceneBounds, margin) {
	const focusPosition = readBoundsCenter(casterBounds);
	const extent = System.Math.max(readBoundsRadius(casterBounds) * (1 + margin), 0.0001);
	const sceneCenter = readBoundsCenter(sceneBounds);
	const sceneDistance = System.Math.hypot(sceneCenter[0] - focusPosition[0], sceneCenter[1] - focusPosition[1], sceneCenter[2] - focusPosition[2]);
	const halfDepth = System.Math.max(extent, sceneDistance + readBoundsRadius(sceneBounds)) * 1.01;
	const nearDistance = halfDepth * 0.01;
	return { focusPosition: focusPosition, extent: extent, nearDistance: nearDistance, farDistance: halfDepth * 2 + nearDistance };
}
