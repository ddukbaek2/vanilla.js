//==============================================================================
// 포함 모듈 목록.
//==============================================================================
const System = globalThis;
import { Quaternion } from "../base/quaternion.js";
import { Vector3 } from "../base/vector3.js";
import { TerrainData } from "./terraindata.js";


//==============================================================================
// 전역 상수 목록.
//==============================================================================
// 자료 하나가 가질 수 있는 종류 수.
export const FOLIAGE_MAXIMUM_TYPES = 256;
// 종류 하나가 가질 수 있는 단계 수.
export const FOLIAGE_MAXIMUM_LEVELS = 8;
// 심은 것 하나의 수 개수. ([x, y, z, 너비 배율, qx, qy, qz, 높이 배율, 틴트 r, g, b, a])
export const FOLIAGE_VALUE_COUNT = 12; // (Foliage3D 가 같이 쓴다, 바깥에 내보내지 않는다)
// 자리의 절댓값 한계. (미터)
const COORDINATE_LIMIT = 1000000;
// 배율의 한계.
const SCALE_LIMIT = 1000;
// 가장 작은 높이 배율. (f32 로 담은 값을 다시 읽을 때도 같은 자리에서 가르게 f32 로 맞춘 값)
const MINIMUM_HEIGHT_SCALE = System.Math.fround(0.00005);
// 칸 한 변의 한계. (미터)
const CELL_SIZE_LIMIT = 4096;
// 칸 번호를 수 하나로 잇는 값. (번호의 절댓값은 COORDINATE_LIMIT 을 넘지 않는다)
const CELL_INDEX_OFFSET = 1048576;
const CELL_INDEX_STRIDE = 2097152;
// 붓질 한 번에 심어 보는 수의 한계.
const SCATTER_LIMIT = 1048576;
// 간격에 걸린 자리를 다시 고르는 횟수.
const SCATTER_RETRY_COUNT = 8;
// 원 안의 자리를 고르는 횟수. (네모에서 골라 원 밖이면 버린다)
const DISK_RETRY_COUNT = 16;
// 간격을 볼 격자 한 변의 가장 많은 칸 수.
const SPACING_GRID_LIMIT = 256;
// 바이트 꼴의 머리말. (VFOL, 읽을 줄 아는 가장 높은 판 번호, 머리 길이, 심은 것 하나의 바이트 수)
const BYTES_MAGIC = [0x56, 0x46, 0x4F, 0x4C];
const BYTES_VERSION = 2;
const BYTES_HEADER_LENGTH = 24;
const BYTES_INSTANCE_LENGTH = 36;
// 종류의 수 칸. (파일에 담는 차례, 틴트 둘은 그 뒤에 셋씩)
const TYPE_NUMBER_NAMES = ["fadeRatio", "shadowDistance", "density", "minimumSpacing", "minimumScale", "maximumScale", "heightVariation", "minimumYaw", "maximumYaw", "surfaceAlign", "minimumSlope", "maximumSlope", "minimumHeight", "maximumHeight", "layerIndex", "minimumLayerWeight", "verticalOffset", "windInfluence"];
// 종류의 수 칸마다 [기본 값, 가장 작은 값, 가장 큰 값].
const TYPE_NUMBER_RANGES = {
	fadeRatio: [0.1, 0, 1],
	shadowDistance: [50, 0, COORDINATE_LIMIT],
	density: [0.1, 0, 10000],
	minimumSpacing: [0, 0, 10000],
	minimumScale: [1, 0.001, SCALE_LIMIT],
	maximumScale: [1, 0.001, SCALE_LIMIT],
	heightVariation: [0, 0, 0.9],
	minimumYaw: [0, -100, 100],
	maximumYaw: [6.283185307179586, -100, 100],
	surfaceAlign: [0, 0, 1],
	minimumSlope: [0, 0, 3.141592653589793],
	maximumSlope: [3.141592653589793, 0, 3.141592653589793],
	minimumHeight: [-COORDINATE_LIMIT, -COORDINATE_LIMIT, COORDINATE_LIMIT],
	maximumHeight: [COORDINATE_LIMIT, -COORDINATE_LIMIT, COORDINATE_LIMIT],
	layerIndex: [-1, -1, 255],
	minimumLayerWeight: [0.5, 0, 1],
	verticalOffset: [0, -10000, 10000],
	windInfluence: [0, 0, 100],
};
// 난수의 자리. (심는 것 하나가 쓰는 난수의 번호)
const RANDOM_YAW = 1;
const RANDOM_SCALE = 2;
const RANDOM_HEIGHT = 3;
const RANDOM_TINT = 4;
const RANDOM_MASK = 5;
const RANDOM_DENSITY = 6;
const RANDOM_POSITION = 16;
// 자료의 고유 번호. (그리는 쪽이 다른 자료가 넘어온 것을 안다)
let nextIdentity = 1;
// 자리의 비트를 읽는 칸.
const positionNumbers = new System.Float32Array(2);
const positionBits = new System.Int32Array(positionNumbers.buffer);


//==============================================================================
// 전역 함수 목록.
//==============================================================================
//==============================================================================
// 난수. (씨앗과 번호 둘로 정해지는 0 이상 1 미만, 두 엔진이 같은 값, 32 비트 정수 셈만 쓴다)
//==============================================================================
/**
 * @param { number } seed
 * @param { number } index
 * @param { number } counter
 * @returns { number }
 * @private
 */
export function readRandom(seed, index, counter) {
	let hash = System.Math.imul(seed | 0, 0x9E3779B1 | 0) ^ System.Math.imul(index | 0, 0x27D4EB2D) ^ System.Math.imul(counter | 0, 0x165667B1);
	hash = System.Math.imul(hash ^ (hash >>> 15), 0x85EBCA6B | 0);
	hash = System.Math.imul(hash ^ (hash >>> 13), 0xC2B2AE35 | 0);
	hash = System.Math.imul(hash ^ (hash >>> 16), 0x9E3779B1 | 0);
	return ((hash ^ (hash >>> 15)) >>> 0) / 4294967296;
}

//==============================================================================
// 심은 것이 밀도 배율에 남는 몫. (배율이 이보다 크면 그린다, 심은 자리의 가로 두 수로 정해져 저장했다 읽어도 두 엔진에서 같다)
//==============================================================================
/**
 * @param { Float32Array } values 심은 것들의 수.
 * @param { number } offset 심은 것 하나의 첫 자리.
 * @returns { number } 0 이상 1 미만.
 * @private
 */
export function readDensityThreshold(values, offset) {
	positionNumbers[0] = values[offset];
	positionNumbers[1] = values[offset + 2];
	return readRandom(positionBits[0], positionBits[1], RANDOM_DENSITY);
}

//==============================================================================
// 사인과 코사인. (두 엔진과 모든 브라우저가 같은 값을 내게 사칙만 쓴다)
//==============================================================================
/**
 * @param { number } angle 라디안.
 * @returns { Array<number> } [사인, 코사인]
 * @private
 */
export function readSineCosine(angle) {
	const quarter = System.Math.floor(angle / 1.5707963267948966 + 0.5);
	const rest = angle - quarter * 1.5707963267948966;
	const square = rest * rest;
	const sine = rest * (1 + square * (-1 / 6 + square * (1 / 120 + square * (-1 / 5040 + square * (1 / 362880 + square * (-1 / 39916800 + square / 6227020800))))));
	const cosine = 1 + square * (-1 / 2 + square * (1 / 24 + square * (-1 / 720 + square * (1 / 40320 + square * (-1 / 3628800 + square / 479001600)))));
	const turn = quarter - System.Math.floor(quarter / 4) * 4;
	if (turn === 0) {
		return [sine, cosine];
	}
	if (turn === 1) {
		return [cosine, -sine];
	}
	if (turn === 2) {
		return [-sine, -cosine];
	}
	return [-cosine, sine];
}

//==============================================================================
// 0 과 1 사이의 색을 8 비트 눈금에 맞추기.
//==============================================================================
/**
 * @param { number } value
 * @returns { number } 0 ~ 255 의 정수.
 */
function readTintByte(value) {
	return System.Math.floor(System.Math.min(System.Math.max(value, 0), 1) * 255 + 0.5);
}

//==============================================================================
// 유한한 수들인지.
//==============================================================================
/**
 * @param { any } values
 * @param { number } count
 * @returns { boolean }
 */
function isFiniteList(values, count) {
	if (values === null || values === undefined || !(values.length >= count)) {
		return false;
	}
	for (let index = 0; index < count; ++index) {
		if (!System.Number.isFinite(values[index])) {
			return false;
		}
	}
	return true;
}

//==============================================================================
// 종류의 값 채우기. (주지 않은 칸은 바탕 종류의 값, 틀린 값이 있으면 null)
//==============================================================================
/**
 * @param { object } settings 준 값.
 * @param { object | null } base 바탕 종류. (null 이면 기본 값)
 * @returns { object | null }
 */
function readTypeSettings(settings, base) {
	const type = { name: settings.name !== undefined ? settings.name : base !== null ? base.name : "" };
	if (typeof type.name !== "string") {
		return null;
	}
	const levels = settings.levels !== undefined ? settings.levels : base !== null ? base.levels : [{ source: "", endDistance: 100 }];
	if (!System.Array.isArray(levels) || levels.length < 1 || levels.length > FOLIAGE_MAXIMUM_LEVELS) {
		return null;
	}
	type.levels = [];
	let startDistance = 0;
	for (const level of levels) {
		const source = level.source !== undefined ? level.source : "";
		if (typeof source !== "string" || !(level.endDistance > startDistance) || !(level.endDistance <= COORDINATE_LIMIT)) {
			return null;
		}
		type.levels.push({ source: source, endDistance: level.endDistance });
		startDistance = level.endDistance;
	}
	for (const name of TYPE_NUMBER_NAMES) {
		const range = TYPE_NUMBER_RANGES[name];
		const value = settings[name] !== undefined ? settings[name] : base !== null ? base[name] : range[0];
		if (!(value >= range[1] && value <= range[2])) {
			return null;
		}
		type[name] = value;
	}
	if (!System.Number.isInteger(type.layerIndex) || type.minimumScale > type.maximumScale || type.minimumYaw > type.maximumYaw || type.minimumSlope > type.maximumSlope || type.minimumHeight > type.maximumHeight) {
		return null;
	}
	for (const name of ["minimumTint", "maximumTint"]) {
		const tint = settings[name] !== undefined ? settings[name] : base !== null ? base[name] : [1, 1, 1];
		if (!isFiniteList(tint, 3) || tint[0] < 0 || tint[1] < 0 || tint[2] < 0 || tint[0] > 1 || tint[1] > 1 || tint[2] > 1) {
			return null;
		}
		type[name] = [tint[0], tint[1], tint[2]];
	}
	type.isDensityScaled = settings.isDensityScaled !== undefined ? settings.isDensityScaled : base !== null && base.isDensityScaled;
	return typeof type.isDensityScaled === "boolean" ? type : null;
}

//==============================================================================
// 종류의 값 베끼기.
//==============================================================================
/**
 * @param { object } type
 * @returns { object }
 */
function cloneTypeSettings(type) {
	return readTypeSettings(type, null);
}

//==============================================================================
// 붓의 값 채우기. (주지 않은 칸은 기본 값, 쓸 수 없는 붓이면 null)
//==============================================================================
/**
 * @param { object } brush
 * @returns { { x: number, z: number, radius: number, strength: number, falloff: number, seed: number } | null }
 */
function readBrush(brush) {
	const strength = brush.strength !== undefined ? brush.strength : 1;
	const falloff = brush.falloff !== undefined ? brush.falloff : 0;
	const seed = brush.seed !== undefined ? brush.seed : 0;
	if (!isFiniteList([brush.x, brush.z, brush.radius, strength, falloff, seed], 6) || !(brush.radius > 0) || brush.radius > COORDINATE_LIMIT) {
		return null;
	}
	return { x: brush.x, z: brush.z, radius: brush.radius, strength: System.Math.min(System.Math.max(strength, 0), 1), falloff: System.Math.min(System.Math.max(falloff, 0), 1), seed: seed };
}

//==============================================================================
// 붓의 가장자리 풀림. (안쪽은 1, 반지름에서 0, 그 사이는 부드러운 곡선, TerrainData 의 붓과 같다)
//==============================================================================
/**
 * @param { { radius: number, falloff: number } } brush
 * @param { number } distance
 * @returns { number }
 */
function readBrushMask(brush, distance) {
	if (distance >= brush.radius) {
		return 0;
	}
	const innerRadius = brush.radius * (1 - brush.falloff);
	if (distance <= innerRadius) {
		return 1;
	}
	const amount = (brush.radius - distance) / (brush.radius - innerRadius);
	return amount * amount * (3 - 2 * amount);
}

//==============================================================================
// 빈 심은 것 목록 짓기.
//==============================================================================
/**
 * @returns { { typeIndexes: Array<number>, ids: Array<number>, values: Array<number> } }
 */
function createEntryList() {
	return { typeIndexes: [], ids: [], values: [] };
}

//==============================================================================
// 심은 것 하나를 목록에 더하기.
//==============================================================================
/**
 * @param { object } entries
 * @param { number } typeIndex
 * @param { number } id
 * @param { ArrayLike<number> } values
 * @param { number } offset
 */
function pushEntry(entries, typeIndex, id, values, offset) {
	entries.typeIndexes.push(typeIndex);
	entries.ids.push(id);
	for (let index = 0; index < FOLIAGE_VALUE_COUNT; ++index) {
		entries.values.push(values[offset + index]);
	}
}

//==============================================================================
// 자리, 돌림, 배율, 틴트를 담는 꼴로 맞추기. (f32 로 담고, 돌림은 w 가 0 이상이게, 못 쓰는 값이면 null)
//==============================================================================
/**
 * @param { ArrayLike<number> } position [x, y, z]
 * @param { ArrayLike<number> } rotation [x, y, z, w]
 * @param { number } widthScale
 * @param { number } heightScale
 * @param { ArrayLike<number> } tint [r, g, b, a]
 * @returns { Float32Array | null }
 */
function createValues(position, rotation, widthScale, heightScale, tint) {
	if (!isFiniteList(position, 3) || !isFiniteList(rotation, 4) || !isFiniteList(tint, 4)) {
		return null;
	}
	if (System.Math.abs(position[0]) > COORDINATE_LIMIT || System.Math.abs(position[1]) > COORDINATE_LIMIT || System.Math.abs(position[2]) > COORDINATE_LIMIT) {
		return null;
	}
	if (!(widthScale >= 0.001 && widthScale <= SCALE_LIMIT && heightScale >= MINIMUM_HEIGHT_SCALE && heightScale <= SCALE_LIMIT * 2)) {
		return null;
	}
	const length = System.Math.sqrt(rotation[0] * rotation[0] + rotation[1] * rotation[1] + rotation[2] * rotation[2] + rotation[3] * rotation[3]);
	if (!(length > 0) || !System.Number.isFinite(length)) {
		return null;
	}
	const scale = rotation[3] < 0 ? -1 / length : 1 / length;
	const values = new System.Float32Array(FOLIAGE_VALUE_COUNT);
	values[0] = position[0];
	values[1] = position[1];
	values[2] = position[2];
	values[3] = widthScale;
	values[4] = rotation[0] * scale;
	values[5] = rotation[1] * scale;
	values[6] = rotation[2] * scale;
	values[7] = heightScale;
	for (let index = 0; index < 4; ++index) {
		values[8 + index] = readTintByte(tint[index]) / 255;
	}
	return values;
}

//==============================================================================
// 담은 돌림에서 사원수 되살리기. (w 는 늘 0 이상)
//==============================================================================
/**
 * @param { ArrayLike<number> } values
 * @param { number } offset
 * @returns { Array<number> } [x, y, z, w]
 */
function readRotation(values, offset) {
	const x = values[offset + 4];
	const y = values[offset + 5];
	const z = values[offset + 6];
	return [x, y, z, System.Math.sqrt(System.Math.max(0, 1 - x * x - y * y - z * z))];
}

//==============================================================================
// 위쪽을 준 쪽으로 눕히는 사원수. (+y 를 up 으로, up 은 길이 1)
//==============================================================================
/**
 * @param { number } upX
 * @param { number } upY
 * @param { number } upZ
 * @returns { Array<number> } [x, y, z, w]
 */
function createUpRotation(upX, upY, upZ) {
	const w = 1 + upY;
	if (!(w > 1e-9)) {
		return [1, 0, 0, 0];
	}
	const length = System.Math.sqrt(upZ * upZ + upX * upX + w * w);
	return [upZ / length, 0, -upX / length, w / length];
}

//==============================================================================
// 사원수 곱. (second 를 먼저, first 를 나중에 돌린다)
//==============================================================================
/**
 * @param { ArrayLike<number> } first
 * @param { ArrayLike<number> } second
 * @returns { Array<number> } [x, y, z, w]
 */
function multiplyRotations(first, second) {
	return [
		first[3] * second[0] + first[0] * second[3] + first[1] * second[2] - first[2] * second[1],
		first[3] * second[1] - first[0] * second[2] + first[1] * second[3] + first[2] * second[0],
		first[3] * second[2] + first[0] * second[1] - first[1] * second[0] + first[2] * second[3],
		first[3] * second[3] - first[0] * second[0] - first[1] * second[1] - first[2] * second[2],
	];
}

//==============================================================================
// 면의 노멀에 정한 몫만큼 눕히는 사원수.
//==============================================================================
/**
 * @param { { x: number, y: number, z: number } } normal
 * @param { number } amount
 * @returns { Array<number> } [x, y, z, w]
 */
function createSurfaceRotation(normal, amount) {
	const x = normal.x * amount;
	const y = 1 + (normal.y - 1) * amount;
	const z = normal.z * amount;
	const length = System.Math.sqrt(x * x + y * y + z * z);
	if (!(length > 1e-9)) {
		return [0, 0, 0, 1];
	}
	return createUpRotation(x / length, y / length, z / length);
}

//==============================================================================
// 면 읽는 함수 고르기. (함수, readSurface 를 가진 것, TerrainData)
//==============================================================================
/**
 * @param { any } surface
 * @returns { (x: number, z: number, layerIndex: number) => { height: number, normal: { x: number, y: number, z: number }, layerWeight?: number } | null }
 * @private
 */
export function createSurfaceReader(surface) {
	if (typeof surface === "function") {
		return surface;
	}
	if (surface instanceof TerrainData) {
		return (x, z, layerIndex) => {
			if (!surface.contains(x, z) || surface.isHoleAt(x, z)) {
				return null;
			}
			return { height: surface.readHeight(x, z), normal: surface.readNormal(x, z), layerWeight: layerIndex >= 0 ? surface.readLayerWeight(layerIndex, x, z) : 1 };
		};
	}
	return (x, z, layerIndex) => surface.readSurface(x, z, layerIndex);
}

//==============================================================================
// 면 한 자리 읽기. (면이 없거나 유한한 수가 아니면 null)
//==============================================================================
/**
 * @param { Function } readSurface
 * @param { number } x
 * @param { number } z
 * @param { number } layerIndex
 * @returns { { height: number, normal: { x: number, y: number, z: number }, layerWeight: number } | null }
 */
function readSurfacePoint(readSurface, x, z, layerIndex) {
	const point = readSurface(x, z, layerIndex);
	if (point === null || point === undefined || !System.Number.isFinite(point.height) || System.Math.abs(point.height) > COORDINATE_LIMIT) {
		return null;
	}
	const normal = point.normal !== undefined && point.normal !== null ? point.normal : Vector3.up();
	if (!System.Number.isFinite(normal.x) || !System.Number.isFinite(normal.y) || !System.Number.isFinite(normal.z)) {
		return null;
	}
	return { height: point.height, normal: normal, layerWeight: point.layerWeight !== undefined ? point.layerWeight : 1 };
}

//==============================================================================
// 면의 한 자리가 종류의 기울기, 높이, 레이어의 조건에 맞는지.
//==============================================================================
/**
 * @param { object } settings 종류의 값.
 * @param { { height: number, normal: { x: number, y: number, z: number }, layerWeight: number } } point
 * @returns { boolean }
 */
function isSurfaceAllowed(settings, point) {
	const normal = point.normal;
	const normalLength = System.Math.sqrt(normal.x * normal.x + normal.y * normal.y + normal.z * normal.z);
	if (!(normalLength > 0)) {
		return false;
	}
	// 기울기는 코사인으로 견준다. (아주 조금의 셈 차이로 평지가 걸리지 않게 여유를 둔다)
	const cosine = normal.y / normalLength;
	const isSlopeAllowed = cosine <= readSineCosine(settings.minimumSlope)[1] + 1e-9 && cosine >= readSineCosine(settings.maximumSlope)[1] - 1e-9;
	const isLayerAllowed = settings.layerIndex < 0 || point.layerWeight >= settings.minimumLayerWeight;
	return isSlopeAllowed && isLayerAllowed && point.height >= settings.minimumHeight && point.height <= settings.maximumHeight;
}

//==============================================================================
// 세모 하나가 덮는 것 표시하기. (면이 볼 높이 안에 있으면 isCovered, 위와 아래로 지나는 면은 앞면이면 1, 뒷면이면 -1 을 더해 둔다. 닫힌 모양의 속이면 둘 다 0 이 아니다)
//==============================================================================
/**
 * @param { Array<object> } candidateList x 의 차례로 늘어놓은 { x, y, z, isCovered, windingAbove, windingBelow }.
 * @param { ArrayLike<number> } triangles
 * @param { number } start 세모의 자리.
 * @param { number } heightAbove
 * @param { number } depthBelow
 * @param { number } margin
 */
function coverCandidates(candidateList, triangles, start, heightAbove, depthBelow, margin) {
	const corners = [0, 3, 6].map((offset) => [triangles[start + offset], triangles[start + offset + 1], triangles[start + offset + 2]]);
	const minimumX = System.Math.min(corners[0][0], corners[1][0], corners[2][0]) - margin;
	const maximumX = System.Math.max(corners[0][0], corners[1][0], corners[2][0]) + margin;
	const minimumZ = System.Math.min(corners[0][2], corners[1][2], corners[2][2]) - margin;
	const maximumZ = System.Math.max(corners[0][2], corners[1][2], corners[2][2]) + margin;
	const [first, second, third] = corners;
	const determinant = (second[0] - first[0]) * (third[2] - first[2]) - (third[0] - first[0]) * (second[2] - first[2]);
	let lower = 0;
	let upper = candidateList.length;
	while (lower < upper) {
		const middle = (lower + upper) >> 1;
		if (candidateList[middle].x < minimumX) {
			lower = middle + 1;
		}
		else {
			upper = middle;
		}
	}
	for (let index = lower; index < candidateList.length && candidateList[index].x <= maximumX; ++index) {
		const candidate = candidateList[index];
		const { x, y, z } = candidate;
		if (candidate.isCovered || z < minimumZ || z > maximumZ) {
			continue;
		}
		let lowest = System.Infinity;
		let highest = -System.Infinity;
		let isCrossed = false;
		for (let cornerIndex = 0; cornerIndex < 3; ++cornerIndex) {
			// 맞닿은 세모가 같은 모서리를 같은 셈으로 보게 z 가 작은 꼭짓점부터 잇는다.
			const corner = corners[cornerIndex];
			const nextCorner = corners[(cornerIndex + 1) % 3];
			const [from, to] = corner[2] <= nextCorner[2] ? [corner, nextCorner] : [nextCorner, corner];
			if (from[2] > z !== to[2] > z && x < from[0] + (to[0] - from[0]) * (z - from[2]) / (to[2] - from[2])) {
				isCrossed = !isCrossed;
			}
			// 위에서 보아 margin 안에 드는 모서리의 가장 가까운 점.
			const edgeX = to[0] - from[0];
			const edgeZ = to[2] - from[2];
			const lengthSquared = edgeX * edgeX + edgeZ * edgeZ;
			const amount = lengthSquared > 0 ? System.Math.min(System.Math.max(((x - from[0]) * edgeX + (z - from[2]) * edgeZ) / lengthSquared, 0), 1) : 0;
			const deltaX = from[0] + edgeX * amount - x;
			const deltaZ = from[2] + edgeZ * amount - z;
			if (deltaX * deltaX + deltaZ * deltaZ <= margin * margin) {
				const height = from[1] + (to[1] - from[1]) * amount;
				const otherHeight = lengthSquared > 0 ? height : to[1]; // 곧게 선 모서리는 두 끝을 다 본다.
				lowest = System.Math.min(lowest, height, otherHeight);
				highest = System.Math.max(highest, height, otherHeight);
			}
		}
		if (isCrossed && determinant !== 0) {
			const secondAmount = ((x - first[0]) * (third[2] - first[2]) - (third[0] - first[0]) * (z - first[2])) / determinant;
			const thirdAmount = ((second[0] - first[0]) * (z - first[2]) - (x - first[0]) * (second[2] - first[2])) / determinant;
			const height = first[1] + (second[1] - first[1]) * secondAmount + (third[1] - first[1]) * thirdAmount;
			if (height > y) {
				candidate.windingAbove += determinant > 0 ? 1 : -1;
			}
			else {
				candidate.windingBelow += determinant > 0 ? 1 : -1;
			}
			lowest = System.Math.min(lowest, height);
			highest = System.Math.max(highest, height);
		}
		candidate.isCovered = lowest <= y + heightAbove && highest >= y - depthBelow;
	}
}


//==============================================================================
// 간격을 보는 격자. (한 붓질 동안만 쓴다, 점을 칸에 이어 담아 가까운 것만 견준다)
//==============================================================================
class SpacingGrid {
	/** @private */ #originX;
	/** @private */ #originZ;
	/** @private */ #size;
	/** @private */ #count;
	/** @private */ #spacing;
	/** @private */ #heads;
	/** @private */ #nexts = [];
	/** @private */ #points = [];

	//==============================================================================
	// 생성. (붓을 덮는 격자, 칸 하나의 크기는 사이의 거리)
	//==============================================================================
	constructor(brush, spacing) {
		const span = brush.radius * 2 + spacing * 2;
		this.#spacing = spacing;
		this.#originX = brush.x - brush.radius - spacing;
		this.#originZ = brush.z - brush.radius - spacing;
		this.#size = System.Math.max(spacing, span / SPACING_GRID_LIMIT);
		this.#count = System.Math.min(System.Math.floor(span / this.#size) + 1, SPACING_GRID_LIMIT + 1);
		this.#heads = new System.Int32Array(this.#count * this.#count).fill(-1);
	}

	// 칸 번호. (범위 밖은 끝 칸)
	readIndex(value, origin) {
		return System.Math.min(System.Math.max(System.Math.floor((value - origin) / this.#size), 0), this.#count - 1);
	}

	// 점 담기.
	add(x, z) {
		const head = this.readIndex(z, this.#originZ) * this.#count + this.readIndex(x, this.#originX);
		this.#nexts.push(this.#heads[head]);
		this.#heads[head] = this.#nexts.length - 1;
		this.#points.push(x, z);
	}

	// 간격 안에 담은 점이 있는지.
	hasNear(x, z) {
		const column = this.readIndex(x, this.#originX);
		const row = this.readIndex(z, this.#originZ);
		const limit = this.#spacing * this.#spacing;
		for (let cellRow = System.Math.max(row - 1, 0); cellRow <= System.Math.min(row + 1, this.#count - 1); ++cellRow) {
			for (let cellColumn = System.Math.max(column - 1, 0); cellColumn <= System.Math.min(column + 1, this.#count - 1); ++cellColumn) {
				for (let index = this.#heads[cellRow * this.#count + cellColumn]; index >= 0; index = this.#nexts[index]) {
					const deltaX = this.#points[index * 2] - x;
					const deltaZ = this.#points[index * 2 + 1] - z;
					if (deltaX * deltaX + deltaZ * deltaZ < limit) {
						return true;
					}
				}
			}
		}
		return false;
	}
}


//==============================================================================
// 뿌리기 자료. (나무, 풀, 바위의 종류와 심은 것들, 유니티 TerrainData 의 Tree 와 Detail, 언리얼 Foliage 자리)
// - 좌표는 놓일 면의 기준이다. 지형에 심으면 TerrainData 와 같은 지형 기준 좌표(미터)다. 그리기는 Foliage3D 가 맡고, 옮긴 지형이면 Foliage3D.setPosition 을 지형과 같게 준다.
// - 종류: 이름, 단계(source 는 모델이나 메시를 가리키는 글로 엔진은 풀이하지 않는다, endDistance 는 그 단계를 그리는 끝 거리), 뿌릴 때의 값, 그리는 거리의 값이다. (addType)
// - 심은 것: 번호(id)와 자리, 돌림, 너비 배율, 높이 배율, 틴트. 번호는 이 자료 안에서 늘어나기만 하고 되돌려도 그대로다. 파일에는 담지 않는다. (읽으면 1 부터 다시 매긴다)
// - 편집: 붓({ x, z, radius, strength, falloff, seed })으로 뿌리고(scatter) 지우고(erase), 하나씩 놓고(placeInstance, addInstance) 고치고(updateInstance) 뺀다(removeInstances).
//   면은 부르는 쪽이 준다. TerrainData 를 그대로 주거나, (x, z, layerIndex) 를 받아 { height, normal, layerWeight } 나 null 을 돌려주는 함수(또는 그 함수를 readSurface 로 가진 것)를 준다.
// - 되돌리기: 편집 함수는 모두 바뀐 것({ removed, added })을 돌려준다. (바뀐 것이 없으면 null) revertChange 로 되돌리고 applyChange 로 다시 한다. 붓질 하나로 모을 때는 FoliageData.uniteChanges.
// - 지형의 높이를 고친 뒤에는 snapToSurface 로 그 네모 안의 것을 땅에 다시 붙인다. (네모는 FoliageData.readTerrainArea)
// - 파일: writeBytes 와 createFromBytes. 두 엔진이 같은 꼴을 읽고 쓴다. 모두 리틀 엔디언이다.
//   0 "VFOL", 4 판 번호(u32, 1 이나 2, 밀도 배율을 받는 종류가 있을 때만 2), 8 칸 크기(f64), 16 종류 수(u32), 20 비움(u32, 0). 그 뒤 종류마다
//   이름(u32 바이트 수와 UTF-8), 단계 수(u32), 단계마다 source(u32 바이트 수와 UTF-8)와 endDistance(f64), 수 칸 18 개(f64, fadeRatio, shadowDistance, density, minimumSpacing, minimumScale, maximumScale, heightVariation, minimumYaw, maximumYaw, surfaceAlign, minimumSlope, maximumSlope, minimumHeight, maximumHeight, layerIndex, minimumLayerWeight, verticalOffset, windInfluence),
//   minimumTint 와 maximumTint(f64 x 6), 판 2 면 밀도 배율을 받는지(u32, 0 이나 1), 심은 수(u32), 심은 것마다 36 바이트(f32 x 8 자리 셋, 너비 배율, 돌림 x, y, z, 높이 배율, u8 x 4 틴트).
// - 뿌리기의 셈은 정수와 사칙과 제곱근만 써서, 씨앗이 같으면 두 엔진이 같은 자리에 심는다.
//==============================================================================
/**
 * @example <caption>지형에 나무를 뿌리고 저장하기</caption>
 * import { FoliageData, TerrainData } from "./vanilla.js";
 * const terrainData = TerrainData.create({ resolution: 129, width: 128, depth: 128 });
 * const foliageData = FoliageData.create();
 * const pine = foliageData.addType({ name: "Pine", levels: [{ source: "pine.glb", endDistance: 120 }], density: 0.02, minimumSpacing: 3, minimumScale: 0.8, maximumScale: 1.3 });
 * const change = foliageData.scatter(pine, { x: 64, z: 64, radius: 40, seed: 7 }, terrainData);
 * console.log(foliageData.getInstanceCount(), change.added.ids.length);
 * const loaded = FoliageData.createFromBytes(foliageData.writeBytes());
 * console.log(loaded.getType(0).name, loaded.getInstanceCount() === foliageData.getInstanceCount());
 */
export class FoliageData extends Object {
	//==============================================================================
	// 멤버 변수 목록.
	//==============================================================================
	/** @private @type { number } */ #identity;
	/** @private @type { number } */ #cellSize;
	/** @private @type { Array<object> } */ #types = []; // { settings, cells: Map<열쇠, 칸>, cellList: 열쇠 차례의 칸 | null, count }
	/** @private @type { Map<number, object> } */ #cellTable = new System.Map(); // 번호마다 든 칸.
	/** @private @type { number } */ #nextId = 1;
	/** @private @type { number } */ #generation = 1; // 바뀔 때마다 오른다.
	/** @private @type { number } */ #cellSerial = 0; // 칸을 지을 때마다 오른다. (칸의 generation, 종류가 달라도 겹치지 않아 종류의 번호가 밀려도 그리는 쪽이 다른 칸으로 안다)

	//==============================================================================
	// 생성. (create 와 createFromBytes 가 만든다)
	//==============================================================================
	/**
	 * @constructor
	 * @param { number } cellSize 살핀 칸 크기.
	 * @private
	 */
	constructor(cellSize) {
		super();

		this.#identity = nextIdentity;
		nextIdentity += 1;
		this.#cellSize = cellSize;
	}

	//==============================================================================
	// 만들기. (정적, 빈 자료)
	//==============================================================================
	/**
	 * @param { object } [options] 자료 값. ({ cellSize = 32 (화면 밖과 거리로 거르는 칸 한 변의 미터, 1 ~ 4096) })
	 * @returns { FoliageData | null } 새 자료. (값이 맞지 않으면 null)
	 * @example <caption>촘촘한 풀을 위한 작은 칸</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create({ cellSize: 16 });
	 * console.log(foliageData.getCellSize(), FoliageData.create({ cellSize: 0 }) === null);
	 */
	static create(options = {}) {
		const cellSize = options.cellSize !== undefined ? options.cellSize : 32;
		if (!(cellSize >= 1 && cellSize <= CELL_SIZE_LIMIT)) {
			return null;
		}
		return new FoliageData(cellSize);
	}

	//==============================================================================
	// 바이트에서 만들기. (정적, writeBytes 의 꼴, 머리말)
	//==============================================================================
	/**
	 * @param { Uint8Array } bytes writeBytes 가 낸 바이트.
	 * @returns { FoliageData | null } 새 자료. (꼴이 다르거나 모르는 판이거나 길이나 값이 맞지 않으면 null)
	 * @example <caption>저장하고 다시 읽기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ name: "Rock" });
	 * foliageData.addInstance(0, { position: [1, 2, 3] });
	 * const loaded = FoliageData.createFromBytes(foliageData.writeBytes());
	 * console.log(loaded.getInstance(1).position.y, FoliageData.createFromBytes(new Uint8Array(4)) === null);
	 */
	static createFromBytes(bytes) {
		if (bytes.length < BYTES_HEADER_LENGTH) {
			return null;
		}
		for (let index = 0; index < 4; ++index) {
			if (bytes[index] !== BYTES_MAGIC[index]) {
				return null;
			}
		}
		const view = new System.DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const typeCount = view.getUint32(16, true);
		const version = view.getUint32(4, true);
		if (version < 1 || version > BYTES_VERSION || typeCount > FOLIAGE_MAXIMUM_TYPES) {
			return null;
		}
		const foliageData = FoliageData.create({ cellSize: view.getFloat64(8, true) });
		if (foliageData === null) {
			return null;
		}
		const cursor = { bytes: bytes, view: view, version: version, offset: BYTES_HEADER_LENGTH, isBroken: false };
		for (let typeIndex = 0; typeIndex < typeCount; ++typeIndex) {
			const settings = FoliageData.readTypeBytes(cursor);
			if (settings === null || foliageData.addType(settings) !== typeIndex || !foliageData.readInstanceBytes(cursor, typeIndex)) {
				return null;
			}
		}
		if (cursor.offset !== bytes.length) {
			return null;
		}
		return foliageData;
	}

	//==============================================================================
	// 바이트에서 정한 수만큼 나아가기. (정적, 모자라면 -1 이고 isBroken 이 켜진다)
	//==============================================================================
	/**
	 * @param { object } cursor
	 * @param { number } length
	 * @returns { number } 읽을 자리.
	 * @private
	 */
	static advance(cursor, length) {
		if (cursor.isBroken || length > cursor.bytes.length - cursor.offset) {
			cursor.isBroken = true;
			return -1;
		}
		const offset = cursor.offset;
		cursor.offset += length;
		return offset;
	}

	//==============================================================================
	// 바이트에서 글 읽기. (정적, 모자라거나 UTF-8 이 아니면 null)
	//==============================================================================
	/**
	 * @param { object } cursor
	 * @returns { string | null }
	 * @private
	 */
	static readTextBytes(cursor) {
		const lengthOffset = FoliageData.advance(cursor, 4);
		const textLength = lengthOffset >= 0 ? cursor.view.getUint32(lengthOffset, true) : 0;
		const textOffset = FoliageData.advance(cursor, textLength);
		if (textOffset < 0) {
			return null;
		}
		try {
			return new System.TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(cursor.bytes.subarray(textOffset, textOffset + textLength));
		}
		catch (error) {
			return null;
		}
	}

	//==============================================================================
	// 바이트에서 종류 하나의 값 읽기. (정적, 모자라면 null, 값의 범위는 addType 이 본다)
	//==============================================================================
	/**
	 * @param { object } cursor
	 * @returns { object | null }
	 * @private
	 */
	static readTypeBytes(cursor) {
		const readNumber = () => {
			const offset = FoliageData.advance(cursor, 8);
			return offset >= 0 ? cursor.view.getFloat64(offset, true) : 0;
		};
		const settings = { name: FoliageData.readTextBytes(cursor), levels: [] };
		const levelOffset = FoliageData.advance(cursor, 4);
		const levelCount = levelOffset >= 0 ? cursor.view.getUint32(levelOffset, true) : 0;
		if (settings.name === null || levelCount < 1 || levelCount > FOLIAGE_MAXIMUM_LEVELS) {
			return null;
		}
		for (let level = 0; level < levelCount; ++level) {
			const source = FoliageData.readTextBytes(cursor);
			if (source === null) {
				return null;
			}
			settings.levels.push({ source: source, endDistance: readNumber() });
		}
		for (const name of TYPE_NUMBER_NAMES) {
			settings[name] = readNumber();
		}
		settings.minimumTint = [readNumber(), readNumber(), readNumber()];
		settings.maximumTint = [readNumber(), readNumber(), readNumber()];
		if (cursor.version >= 2) {
			const flagOffset = FoliageData.advance(cursor, 4);
			const flag = flagOffset >= 0 ? cursor.view.getUint32(flagOffset, true) : 0;
			if (flag > 1) {
				return null;
			}
			settings.isDensityScaled = flag === 1;
		}
		return cursor.isBroken ? null : settings;
	}

	//==============================================================================
	// 바이트에서 한 종류의 심은 것들 읽기. (자리를 잡기 전에 길이부터 견준다)
	//==============================================================================
	/**
	 * @param { object } cursor
	 * @param { number } typeIndex
	 * @returns { boolean } 읽었는지.
	 * @private
	 */
	readInstanceBytes(cursor, typeIndex) {
		const countOffset = FoliageData.advance(cursor, 4);
		if (countOffset < 0) {
			return false;
		}
		const count = cursor.view.getUint32(countOffset, true);
		const start = FoliageData.advance(cursor, count * BYTES_INSTANCE_LENGTH);
		if (start < 0) {
			return false;
		}
		const added = createEntryList();
		const numbers = new System.Float32Array(8);
		for (let index = 0; index < count; ++index) {
			const offset = start + index * BYTES_INSTANCE_LENGTH;
			for (let component = 0; component < 8; ++component) {
				numbers[component] = cursor.view.getFloat32(offset + component * 4, true);
			}
			const lengthSquared = numbers[4] * numbers[4] + numbers[5] * numbers[5] + numbers[6] * numbers[6];
			if (!isFiniteList(numbers, 8) || lengthSquared > 1.0001) {
				return false;
			}
			const tint = [0, 1, 2, 3].map((component) => cursor.bytes[offset + 32 + component] / 255);
			const values = createValues(numbers, [0, 0, 0, 1], numbers[3], numbers[7], tint);
			if (values === null) {
				return false;
			}
			values[4] = numbers[4];
			values[5] = numbers[5];
			values[6] = numbers[6];
			pushEntry(added, typeIndex, this.#nextId, values, 0);
			this.#nextId += 1;
		}
		this.applyEntries(createEntryList(), added);
		return true;
	}

	//==============================================================================
	// 바이트로 쓰기. (머리말의 꼴, 심은 것은 칸의 차례, 칸 안에서는 번호의 차례)
	//==============================================================================
	/**
	 * @returns { Uint8Array } 바이트. (createFromBytes 로 읽는다)
	 */
	writeBytes() {
		const encoder = new System.TextEncoder();
		const typeTexts = this.#types.map((type) => [type.settings.name, ...type.settings.levels.map((level) => level.source)].map((text) => encoder.encode(text)));
		const version = this.#types.some((type) => type.settings.isDensityScaled) ? 2 : 1; // 쓰는 칸이 없으면 앞 판으로 적는다. (앞의 엔진도 읽는다)
		let byteLength = BYTES_HEADER_LENGTH;
		this.#types.forEach((type, typeIndex) => {
			for (const text of typeTexts[typeIndex]) {
				byteLength += 4 + text.length;
			}
			byteLength += 4 + type.settings.levels.length * 8 + (TYPE_NUMBER_NAMES.length + 6) * 8 + (version >= 2 ? 4 : 0) + 4 + type.count * BYTES_INSTANCE_LENGTH;
		});
		const bytes = new System.Uint8Array(byteLength);
		const view = new System.DataView(bytes.buffer);
		bytes.set(BYTES_MAGIC, 0);
		view.setUint32(4, version, true);
		view.setFloat64(8, this.#cellSize, true);
		view.setUint32(16, this.#types.length, true);
		let offset = BYTES_HEADER_LENGTH;
		const writeText = (text) => {
			view.setUint32(offset, text.length, true);
			bytes.set(text, offset + 4);
			offset += 4 + text.length;
		};
		const writeNumber = (value) => {
			view.setFloat64(offset, value, true);
			offset += 8;
		};
		this.#types.forEach((type, typeIndex) => {
			const settings = type.settings;
			writeText(typeTexts[typeIndex][0]);
			view.setUint32(offset, settings.levels.length, true);
			offset += 4;
			settings.levels.forEach((level, levelIndex) => {
				writeText(typeTexts[typeIndex][levelIndex + 1]);
				writeNumber(level.endDistance);
			});
			TYPE_NUMBER_NAMES.forEach((name) => writeNumber(settings[name]));
			settings.minimumTint.forEach(writeNumber);
			settings.maximumTint.forEach(writeNumber);
			if (version >= 2) {
				view.setUint32(offset, settings.isDensityScaled ? 1 : 0, true);
				offset += 4;
			}
			view.setUint32(offset, type.count, true);
			offset += 4;
			for (const cell of this.readTypeCells(typeIndex)) {
				for (let index = 0; index < cell.ids.length; ++index) {
					const valueOffset = index * FOLIAGE_VALUE_COUNT;
					for (let component = 0; component < 8; ++component) {
						view.setFloat32(offset + component * 4, cell.values[valueOffset + component], true);
					}
					for (let component = 0; component < 4; ++component) {
						bytes[offset + 32 + component] = readTintByte(cell.values[valueOffset + 8 + component]);
					}
					offset += BYTES_INSTANCE_LENGTH;
				}
			}
		});
		return bytes;
	}

	//==============================================================================
	// 두 변화를 하나로 모으기. (정적, 붓질 하나가 여러 번 바꾼 것을 되돌리기 한 번으로)
	//==============================================================================
	/**
	 * @param { object | null } first 먼저 바뀐 것.
	 * @param { object | null } second 그다음 바뀐 것.
	 * @returns { object | null } 모은 것. ({ removed, added }, 둘 다 null 이면 null)
	 * @example <caption>끌어서 칠한 것을 한 번에 되돌리기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 1 });
	 * const ground = () => ({ height: 0, normal: { x: 0, y: 1, z: 0 } });
	 * let stroke = null;
	 * for (let step = 0; step < 4; ++step) {
	 * 	stroke = FoliageData.uniteChanges(stroke, foliageData.scatter(0, { x: step * 2, z: 0, radius: 3, seed: step }, ground));
	 * }
	 * foliageData.revertChange(stroke);
	 * console.log(foliageData.getInstanceCount());
	 */
	static uniteChanges(first, second) {
		if (first === null) {
			return second;
		}
		if (second === null) {
			return first;
		}
		const firstAdded = new System.Set(first.added.ids);
		const secondRemoved = new System.Set(second.removed.ids);
		const removed = createEntryList();
		const added = createEntryList();
		first.removed.ids.forEach((id, index) => pushEntry(removed, first.removed.typeIndexes[index], id, first.removed.values, index * FOLIAGE_VALUE_COUNT));
		second.removed.ids.forEach((id, index) => {
			if (!firstAdded.has(id)) {
				pushEntry(removed, second.removed.typeIndexes[index], id, second.removed.values, index * FOLIAGE_VALUE_COUNT);
			}
		});
		first.added.ids.forEach((id, index) => {
			if (!secondRemoved.has(id)) {
				pushEntry(added, first.added.typeIndexes[index], id, first.added.values, index * FOLIAGE_VALUE_COUNT);
			}
		});
		second.added.ids.forEach((id, index) => pushEntry(added, second.added.typeIndexes[index], id, second.added.values, index * FOLIAGE_VALUE_COUNT));
		return { removed: removed, added: added };
	}

	//==============================================================================
	// 지형의 네모를 땅에 다시 붙일 네모로 바꾸기. (정적, 높이 편집이 돌려준 네모, 닿는 칸까지 한 점씩 넓힌다)
	//==============================================================================
	/**
	 * @param { TerrainData } terrainData 지형 자료.
	 * @param { { column: number, row: number, columnCount: number, rowCount: number } } region 높이 격자의 네모.
	 * @returns { { x: number, z: number, width: number, depth: number } } 지형 기준 네모. (미터)
	 * @example <caption>언덕을 올린 뒤 그 위의 것을 다시 땅에</caption>
	 * import { FoliageData, TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create({ resolution: 65, width: 64, depth: 64 });
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 0.5 });
	 * foliageData.scatter(0, { x: 32, z: 32, radius: 20 }, terrainData);
	 * const region = terrainData.raiseHeights({ x: 32, z: 32, radius: 10, strength: 4 });
	 * const change = foliageData.snapToSurface(terrainData, FoliageData.readTerrainArea(terrainData, region));
	 * console.log(change.added.ids.length > 0);
	 */
	static readTerrainArea(terrainData, region) {
		const cellWidth = terrainData.getCellWidth();
		const cellDepth = terrainData.getCellDepth();
		return { x: (region.column - 2) * cellWidth, z: (region.row - 2) * cellDepth, width: (region.columnCount + 3) * cellWidth, depth: (region.rowCount + 3) * cellDepth };
	}

	//==============================================================================
	// 칸 한 변의 크기 반환.
	//==============================================================================
	/**
	 * @returns { number } 미터.
	 */
	getCellSize() {
		return this.#cellSize;
	}

	//==============================================================================
	// 자료의 고유 번호 반환. (Foliage3D 가 다른 자료가 넘어온 것을 안다)
	//==============================================================================
	/**
	 * @returns { number }
	 * @private
	 */
	getIdentity() {
		return this.#identity;
	}

	//==============================================================================
	// 바뀐 차례 번호 반환. (심은 것이나 종류가 바뀔 때마다 오른다)
	//==============================================================================
	/**
	 * @returns { number } 차례 번호. (지난번과 같으면 바뀐 것이 없다)
	 */
	getGeneration() {
		return this.#generation;
	}

	//==============================================================================
	// 종류 더하기.
	//==============================================================================
	/**
	 * @param { object } [settings] 종류의 값. (주지 않은 칸은 기본 값)
	 *   { name = "", levels = [{ source = "", endDistance }] (1 ~ 8 단계, 끝 거리는 커지기만 한다, 기본은 100 미터 한 단계), fadeRatio = 0.1 (끝 거리 앞에서 흩어지며 바뀌는 몫), shadowDistance = 50 (그림자를 그리는 거리, 0 이면 없음),
	 *   density = 0.1 (제곱미터마다 심는 수), minimumSpacing = 0 (같은 종류끼리의 최소 간격), minimumScale = 1, maximumScale = 1, heightVariation = 0 (높이만 더 바뀌는 몫, 0 ~ 0.9), minimumYaw = 0, maximumYaw = 한 바퀴 (라디안),
	 *   surfaceAlign = 0 (면의 기울기에 눕는 몫, 0 ~ 1), minimumSlope = 0, maximumSlope = 파이 (심을 수 있는 기울기, 라디안), minimumHeight, maximumHeight (심을 수 있는 높이), layerIndex = -1 (심을 지형 레이어, -1 이면 가리지 않음), minimumLayerWeight = 0.5,
	 *   verticalOffset = 0 (땅에서 띄우는 미터), windInfluence = 0 (바람을 받는 몫, 0 이면 바람의 셈이 셰이더에서 빠진다), minimumTint = [1, 1, 1], maximumTint = [1, 1, 1] (심을 때 이 둘 사이에서 고르는 틴트),
	 *   isDensityScaled = false (엔진 전역 밀도 배율 Engine.setFoliageDensityScale 과 품질 항목 foliageDensityScale 을 받을지, 풀과 꽃처럼 솎아도 되는 것만 켠다) }
	 * @returns { number } 종류 번호. (값이 맞지 않거나 자리가 없으면 -1)
	 * @example <caption>비탈에는 나지 않는 풀</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * const grass = foliageData.addType({ name: "Grass", levels: [{ endDistance: 40 }], density: 4, maximumSlope: 0.6, surfaceAlign: 1, windInfluence: 1, minimumTint: [0.8, 0.9, 0.7], maximumTint: [1, 1, 0.8] });
	 * console.log(grass, foliageData.addType({ density: -1 }));
	 */
	addType(settings = {}) {
		return this.insertType(this.#types.length, settings) ? this.#types.length - 1 : -1;
	}

	//==============================================================================
	// 종류를 정한 자리에 끼우기. (뒤의 종류 번호가 하나씩 밀린다, 뺀 종류를 되돌릴 때)
	//==============================================================================
	/**
	 * @param { number } typeIndex 끼울 자리. (0 ~ 종류 수)
	 * @param { object } settings addType 과 같은 값.
	 * @returns { boolean } 끼웠는지.
	 */
	insertType(typeIndex, settings) {
		const type = readTypeSettings(settings, null);
		if (type === null || !System.Number.isInteger(typeIndex) || typeIndex < 0 || typeIndex > this.#types.length || this.#types.length >= FOLIAGE_MAXIMUM_TYPES) {
			return false;
		}
		this.#types.splice(typeIndex, 0, { settings: type, cells: new System.Map(), cellList: null, count: 0 });
		this.#generation += 1;
		return true;
	}

	//==============================================================================
	// 종류의 값 고치기. (준 칸만 바꾼다, 심은 것은 그대로)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @param { object } settings 바꿀 칸.
	 * @returns { boolean } 고쳤는지. (없는 종류거나 값이 맞지 않으면 그대로 두고 false)
	 */
	setType(typeIndex, settings) {
		const type = this.#types[typeIndex];
		const next = type !== undefined ? readTypeSettings(settings, type.settings) : null;
		if (next === null) {
			return false;
		}
		type.settings = next;
		this.#generation += 1;
		return true;
	}

	//==============================================================================
	// 종류의 값 반환. (베낀 것)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @returns { object | null } 종류의 값. (addType 의 칸 모두, 없는 종류면 null)
	 */
	getType(typeIndex) {
		const type = this.#types[typeIndex];
		return type !== undefined ? cloneTypeSettings(type.settings) : null;
	}

	//==============================================================================
	// 종류 빼기. (심은 것도 함께, 뒤의 종류 번호가 하나씩 당겨진다)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @returns { object | null } 뺀 심은 것들. ({ removed, added }, 없는 종류면 null)
	 * @example <caption>빼고 되돌리기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ name: "Rock" });
	 * foliageData.addInstance(0, { position: [0, 0, 0] });
	 * const settings = foliageData.getType(0);
	 * const change = foliageData.removeType(0);
	 * foliageData.insertType(0, settings);
	 * foliageData.revertChange(change);
	 * console.log(foliageData.getInstanceCount(0));
	 */
	removeType(typeIndex) {
		if (this.#types[typeIndex] === undefined) {
			return null;
		}
		const change = { removed: createEntryList(), added: createEntryList() };
		for (const cell of this.readTypeCells(typeIndex)) {
			cell.ids.forEach((id, index) => pushEntry(change.removed, typeIndex, id, cell.values, index * FOLIAGE_VALUE_COUNT));
		}
		this.applyEntries(change.removed, change.added);
		this.#types.splice(typeIndex, 1);
		this.#generation += 1;
		return change;
	}

	//==============================================================================
	// 종류 수 반환.
	//==============================================================================
	/**
	 * @returns { number } 종류 수.
	 */
	getTypeCount() {
		return this.#types.length;
	}

	//==============================================================================
	// 심은 수 반환.
	//==============================================================================
	/**
	 * @param { number } [typeIndex] 종류 번호. (-1 이면 모두)
	 * @returns { number } 심은 수.
	 */
	getInstanceCount(typeIndex = -1) {
		if (typeIndex === -1) {
			return this.#cellTable.size;
		}
		return this.#types[typeIndex] !== undefined ? this.#types[typeIndex].count : 0;
	}

	//==============================================================================
	// 한 종류의 칸 목록 반환. (칸 번호의 차례, Foliage3D 가 읽는다. 고치지 않는다)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @returns { Array<object> } { key, type, ids, values, generation, minimum, maximum, maximumScale }
	 * @private
	 */
	readTypeCells(typeIndex) {
		const type = this.#types[typeIndex];
		if (type.cellList === null) {
			type.cellList = [...type.cells.values()].sort((first, second) => first.key - second.key);
		}
		return type.cellList;
	}

	//==============================================================================
	// 붓으로 뿌리기. (붓 안의 그 종류가 density 에 이를 만큼만 심는다, 같은 자리를 거듭 칠해도 그보다 빽빽해지지 않는다)
	// - 종류의 간격, 기울기, 높이, 레이어에 걸리는 자리에는 심지 않는다.
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @param { object } brush { x, z, radius, strength = 1 (density 에 곱하는 0 ~ 1), falloff = 0 (가장자리로 갈수록 드물게, 0 ~ 1), seed = 0 (같으면 같은 자리) }
	 * @param { TerrainData | Function | object } surface 심을 면. (머리말)
	 * @returns { object | null } 심은 것. ({ removed, added }, 없으면 null)
	 * @example <caption>둥근 언덕 위에 뿌리기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 2, minimumSpacing: 0.3 });
	 * const dome = (x, z) => ({ height: 5 - (x * x + z * z) * 0.01, normal: { x: x * 0.02, y: 1, z: z * 0.02 } });
	 * foliageData.scatter(0, { x: 0, z: 0, radius: 10, falloff: 0.5, seed: 3 }, dome);
	 * console.log(foliageData.getInstanceCount(0) > 100);
	 */
	scatter(typeIndex, brush, surface) {
		const type = this.#types[typeIndex];
		const values = readBrush(brush);
		if (type === undefined || values === null) {
			return null;
		}
		const settings = type.settings;
		const attemptCount = this.readScatterCount(typeIndex, values);
		const readSurface = createSurfaceReader(surface);
		const spacing = settings.minimumSpacing;
		const grid = spacing > 0 ? new SpacingGrid(values, spacing) : null;
		if (grid !== null) {
			this.visitDisk(typeIndex, values.x, values.z, values.radius + spacing, (cell, index) => grid.add(cell.values[index * FOLIAGE_VALUE_COUNT], cell.values[index * FOLIAGE_VALUE_COUNT + 2]));
		}
		const added = createEntryList();
		for (let attempt = 0; attempt < attemptCount; ++attempt) {
			const position = this.readScatterPosition(values, attempt, grid);
			if (position === null) {
				continue;
			}
			const entry = this.createSurfaceValues(settings, position[0], position[1], readSurface, values.seed, attempt, true, null);
			if (entry === null) {
				continue;
			}
			if (grid !== null) {
				grid.add(entry[0], entry[2]);
			}
			pushEntry(added, typeIndex, this.#nextId, entry, 0);
			this.#nextId += 1;
		}
		return this.commit(createEntryList(), added);
	}

	//==============================================================================
	// 뿌릴 수. (density 에 이르려면 더 심을 수, 풀리는 가장자리는 풀린 만큼만 센다)
	//==============================================================================
	/**
	 * @param { number } typeIndex
	 * @param { object } brush 채운 붓.
	 * @returns { number }
	 * @private
	 */
	readScatterCount(typeIndex, brush) {
		// 풀림의 제곱 평균. (고리 64 개, 풀림이 없으면 1)
		let squareSum = 0;
		let weightSum = 0;
		for (let ring = 0; ring < 64; ++ring) {
			const distance = (ring + 0.5) / 64 * brush.radius;
			const mask = readBrushMask(brush, distance);
			squareSum += mask * mask * distance;
			weightSum += distance;
		}
		let existing = 0;
		this.visitDisk(typeIndex, brush.x, brush.z, brush.radius, (cell, index, distance) => {
			existing += readBrushMask(brush, distance);
		});
		const desired = this.#types[typeIndex].settings.density * brush.strength * 3.141592653589793 * brush.radius * brush.radius;
		const count = desired - existing / (squareSum / weightSum);
		return System.Math.min(System.Math.max(System.Math.floor(count + readRandom(brush.seed, -1, 0)), 0), SCATTER_LIMIT);
	}

	//==============================================================================
	// 뿌릴 자리 하나 고르기. (원 안에서 고르고, 풀림에 걸리거나 간격에 자꾸 걸리면 null)
	//==============================================================================
	/**
	 * @param { object } brush
	 * @param { number } attempt
	 * @param { SpacingGrid | null } grid
	 * @returns { Array<number> | null } [x, z]
	 * @private
	 */
	readScatterPosition(brush, attempt, grid) {
		let counter = RANDOM_POSITION;
		for (let retry = 0; retry < SCATTER_RETRY_COUNT; ++retry) {
			let unitX = 0;
			let unitZ = 0;
			for (let pick = 0; pick < DISK_RETRY_COUNT; ++pick) {
				unitX = readRandom(brush.seed, attempt, counter) * 2 - 1;
				unitZ = readRandom(brush.seed, attempt, counter + 1) * 2 - 1;
				counter += 2;
				if (unitX * unitX + unitZ * unitZ < 1) {
					break;
				}
			}
			const distance = System.Math.sqrt(unitX * unitX + unitZ * unitZ) * brush.radius;
			const isMasked = readRandom(brush.seed, attempt, counter) >= readBrushMask(brush, distance);
			counter += 1;
			if (isMasked) {
				return null;
			}
			const x = System.Math.fround(brush.x + unitX * brush.radius);
			const z = System.Math.fround(brush.z + unitZ * brush.radius);
			if (grid === null || !grid.hasNear(x, z)) {
				return [x, z];
			}
		}
		return null;
	}

	//==============================================================================
	// 면 위의 한 자리에 심을 값 짓기. (걸리면 null)
	//==============================================================================
	/**
	 * @param { object } settings 종류의 값.
	 * @param { number } x
	 * @param { number } z
	 * @param { Function } readSurface
	 * @param { number } seed
	 * @param { number } index 난수의 번호.
	 * @param { boolean } isFiltered 기울기, 높이, 레이어를 가릴지.
	 * @param { object | null } options 난수 대신 쓸 값. ({ yaw, scale, tint })
	 * @returns { Float32Array | null }
	 * @private
	 */
	createSurfaceValues(settings, x, z, readSurface, seed, index, isFiltered, options) {
		const point = readSurfacePoint(readSurface, x, z, settings.layerIndex);
		if (point === null) {
			return null;
		}
		const normal = point.normal;
		const normalLength = System.Math.sqrt(normal.x * normal.x + normal.y * normal.y + normal.z * normal.z);
		if (!(normalLength > 0)) {
			return null;
		}
		if (isFiltered && !isSurfaceAllowed(settings, point)) {
			return null;
		}
		const unitNormal = { x: normal.x / normalLength, y: normal.y / normalLength, z: normal.z / normalLength };
		const yaw = options !== null && options.yaw !== undefined ? options.yaw : settings.minimumYaw + (settings.maximumYaw - settings.minimumYaw) * readRandom(seed, index, RANDOM_YAW);
		const scale = options !== null && options.scale !== undefined ? options.scale : settings.minimumScale + (settings.maximumScale - settings.minimumScale) * readRandom(seed, index, RANDOM_SCALE);
		const heightScale = scale * (1 + settings.heightVariation * (readRandom(seed, index, RANDOM_HEIGHT) * 2 - 1));
		if (!System.Number.isFinite(yaw) || System.Math.abs(yaw) > COORDINATE_LIMIT) {
			return null;
		}
		let tint = options !== null && options.tint !== undefined ? options.tint : null;
		if (tint === null) {
			const amount = readRandom(seed, index, RANDOM_TINT);
			tint = [0, 1, 2].map((component) => settings.minimumTint[component] + (settings.maximumTint[component] - settings.minimumTint[component]) * amount);
		}
		const [sine, cosine] = readSineCosine(yaw * 0.5);
		const rotation = multiplyRotations(createSurfaceRotation(unitNormal, settings.surfaceAlign), [0, sine, 0, cosine]);
		return createValues([x, point.height + settings.verticalOffset, z], rotation, scale, heightScale, [tint[0], tint[1], tint[2], 1]);
	}

	//==============================================================================
	// 면 위에 하나 놓기. (종류의 값으로 크기, 돌림, 틴트를 고른다, 기울기나 간격에 가리지 않는다)
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @param { number } x 자리.
	 * @param { number } z 자리.
	 * @param { TerrainData | Function | object } surface 놓을 면. (머리말)
	 * @param { object } [options] { seed = 0 (크기, 돌림, 틴트를 고르는 씨앗), yaw, scale, tint: [r, g, b] (주면 고르지 않고 그 값) }
	 * @returns { object | null } 놓은 것. ({ removed, added }, 면이 없거나 값이 맞지 않으면 null)
	 * @example <caption>누른 자리에 놓고 번호 얻기</caption>
	 * import { FoliageData, TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create();
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ name: "Rock", minimumScale: 0.5, maximumScale: 2, surfaceAlign: 1 });
	 * const change = foliageData.placeInstance(0, 20, 30, terrainData, { seed: 5 });
	 * console.log(foliageData.getInstance(change.added.ids[0]).position.x);
	 */
	placeInstance(typeIndex, x, z, surface, options = {}) {
		const type = this.#types[typeIndex];
		const seed = options.seed !== undefined ? options.seed : 0;
		if (type === undefined || !System.Number.isFinite(x) || !System.Number.isFinite(z) || !System.Number.isFinite(seed) || (options.tint !== undefined && !isFiniteList(options.tint, 3))) {
			return null;
		}
		const values = this.createSurfaceValues(type.settings, x, z, createSurfaceReader(surface), seed, 0, false, options);
		return this.commitValues(typeIndex, values);
	}

	//==============================================================================
	// 값을 그대로 주어 하나 놓기.
	//==============================================================================
	/**
	 * @param { number } typeIndex 종류 번호.
	 * @param { object } instance { position: [x, y, z] 나 Vector3, rotation = 돌림 없음 ([x, y, z, w] 나 Quaternion), widthScale = 1, heightScale = 1, tint = [1, 1, 1, 1] }
	 * @returns { object | null } 놓은 것. ({ removed, added }, 값이 맞지 않으면 null)
	 */
	addInstance(typeIndex, instance) {
		return this.commitValues(typeIndex, this.createInstanceValues(instance, null));
	}

	//==============================================================================
	// 심은 것 하나의 값 짓기. (주지 않은 칸은 바탕의 값)
	//==============================================================================
	/**
	 * @param { object } instance
	 * @param { object | null } base getInstance 의 꼴.
	 * @returns { Float32Array | null }
	 * @private
	 */
	createInstanceValues(instance, base) {
		const readList = (value, names) => System.Array.isArray(value) || System.ArrayBuffer.isView(value) ? value : names.map((name) => value[name]);
		const position = instance.position !== undefined ? instance.position : base !== null ? base.position : [0, 0, 0];
		const rotation = instance.rotation !== undefined ? instance.rotation : base !== null ? base.rotation : [0, 0, 0, 1];
		const widthScale = instance.widthScale !== undefined ? instance.widthScale : base !== null ? base.widthScale : 1;
		const heightScale = instance.heightScale !== undefined ? instance.heightScale : base !== null ? base.heightScale : 1;
		const tint = instance.tint !== undefined ? instance.tint : base !== null ? base.tint : [1, 1, 1, 1];
		return createValues(readList(position, ["x", "y", "z"]), readList(rotation, ["x", "y", "z", "w"]), widthScale, heightScale, tint.length === 3 ? [tint[0], tint[1], tint[2], 1] : tint);
	}

	//==============================================================================
	// 심은 것 하나 고치기. (준 칸만 바꾼다, 번호는 그대로)
	//==============================================================================
	/**
	 * @param { number } id 번호.
	 * @param { object } instance 바꿀 칸. (addInstance 의 칸)
	 * @returns { object | null } 바뀐 것. ({ removed, added }, 없는 번호거나 값이 맞지 않으면 null)
	 * @example <caption>골라서 옮기기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType();
	 * foliageData.addInstance(0, { position: [1, 0, 1] });
	 * const id = foliageData.findNearestInstance(0, 0, 5);
	 * foliageData.updateInstance(id, { position: [3, 0, 3], widthScale: 2 });
	 * console.log(foliageData.getInstance(id).position.x, foliageData.getInstance(id).widthScale);
	 */
	updateInstance(id, instance) {
		const base = this.getInstance(id);
		const values = base !== null ? this.createInstanceValues(instance, base) : null;
		if (values === null) {
			return null;
		}
		const removed = createEntryList();
		const added = createEntryList();
		this.pushStoredEntry(removed, id);
		pushEntry(added, base.typeIndex, id, values, 0);
		return this.commit(removed, added);
	}

	//==============================================================================
	// 심은 것 빼기.
	//==============================================================================
	/**
	 * @param { Array<number> } ids 번호들. (없는 번호는 건너뛴다)
	 * @returns { object | null } 뺀 것. ({ removed, added }, 없으면 null)
	 */
	removeInstances(ids) {
		const removed = createEntryList();
		for (const id of new System.Set(ids)) {
			if (this.#cellTable.has(id)) {
				this.pushStoredEntry(removed, id);
			}
		}
		return this.commit(removed, createEntryList());
	}

	//==============================================================================
	// 붓으로 지우기.
	//==============================================================================
	/**
	 * @param { object } brush { x, z, radius, strength = 1 (지우는 몫, 1 이면 모두), falloff = 0, seed = 0 (strength 나 falloff 로 솎을 때 고르는 씨앗) }
	 * @param { Array<number> | null } [typeIndexes] 지울 종류들. (null 이면 모두)
	 * @returns { object | null } 지운 것. ({ removed, added }, 없으면 null)
	 * @example <caption>한 종류만 절반쯤 솎기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 4 });
	 * foliageData.scatter(0, { x: 0, z: 0, radius: 10 }, () => ({ height: 0 }));
	 * const count = foliageData.getInstanceCount();
	 * foliageData.erase({ x: 0, z: 0, radius: 10, strength: 0.5, seed: 1 }, [0]);
	 * console.log(foliageData.getInstanceCount() < count);
	 */
	erase(brush, typeIndexes = null) {
		const values = readBrush(brush);
		if (values === null) {
			return null;
		}
		const removed = createEntryList();
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			this.visitDisk(typeIndex, values.x, values.z, values.radius, (cell, index, distance) => {
				if (readRandom(values.seed, cell.ids[index], RANDOM_MASK) < values.strength * readBrushMask(values, distance)) {
					pushEntry(removed, typeIndex, cell.ids[index], cell.values, index * FOLIAGE_VALUE_COUNT);
				}
			});
		}
		return this.commit(removed, createEntryList());
	}

	//==============================================================================
	// 땅에 다시 붙이기. (면의 높이가 바뀐 뒤, 높이와 면에 눕는 기울기를 새로 맞춘다)
	// - 종류의 surfaceAlign 이 0 보다 크면 지금 기울기를 풀고 새 면에 눕힌다. (돌림은 남는다) 0 이면 돌림을 건드리지 않는다.
	// - 면이 없는 자리의 것은 그대로 둔다.
	//==============================================================================
	/**
	 * @param { TerrainData | Function | object } surface 면. (머리말)
	 * @param { { x: number, z: number, width: number, depth: number } | null } [area] 볼 네모. (null 이면 모두, 지형이면 FoliageData.readTerrainArea)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { object | null } 바뀐 것. ({ removed, added }, 없으면 null)
	 */
	snapToSurface(surface, area = null, typeIndexes = null) {
		const readSurface = createSurfaceReader(surface);
		const removed = createEntryList();
		const added = createEntryList();
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			const settings = this.#types[typeIndex].settings;
			for (const cell of this.readTypeCells(typeIndex)) {
				if (area !== null && (cell.maximum[0] < area.x || cell.minimum[0] > area.x + area.width || cell.maximum[2] < area.z || cell.minimum[2] > area.z + area.depth)) {
					continue;
				}
				for (let index = 0; index < cell.ids.length; ++index) {
					const offset = index * FOLIAGE_VALUE_COUNT;
					const x = cell.values[offset];
					const z = cell.values[offset + 2];
					if (area !== null && !(x >= area.x && x <= area.x + area.width && z >= area.z && z <= area.z + area.depth)) {
						continue;
					}
					const values = this.createSnappedValues(settings, cell.values, offset, readSurface);
					if (values !== null) {
						pushEntry(removed, typeIndex, cell.ids[index], cell.values, offset);
						pushEntry(added, typeIndex, cell.ids[index], values, 0);
					}
				}
			}
		}
		return this.commit(removed, added);
	}

	//==============================================================================
	// 땅에 다시 붙인 값 짓기. (바뀐 것이 없거나 면이 없으면 null)
	//==============================================================================
	/**
	 * @param { object } settings
	 * @param { Float32Array } source
	 * @param { number } offset
	 * @param { Function } readSurface
	 * @returns { Float32Array | null }
	 * @private
	 */
	createSnappedValues(settings, source, offset, readSurface) {
		const point = readSurfacePoint(readSurface, source[offset], source[offset + 2], -1);
		if (point === null) {
			return null;
		}
		let rotation = [source[offset + 4], source[offset + 5], source[offset + 6], 0];
		const normal = point.normal;
		const normalLength = System.Math.sqrt(normal.x * normal.x + normal.y * normal.y + normal.z * normal.z);
		const isAligned = settings.surfaceAlign > 0 && normalLength > 0;
		if (isAligned) {
			const current = readRotation(source, offset);
			// 지금의 위쪽. (사원수로 (0, 1, 0) 을 돌린 것)
			const upX = 2 * (current[0] * current[1] - current[3] * current[2]);
			const upY = 1 - 2 * (current[0] * current[0] + current[2] * current[2]);
			const upZ = 2 * (current[1] * current[2] + current[3] * current[0]);
			const upRotation = createUpRotation(upX, upY, upZ);
			const upright = multiplyRotations([-upRotation[0], -upRotation[1], -upRotation[2], upRotation[3]], current);
			rotation = multiplyRotations(createSurfaceRotation({ x: normal.x / normalLength, y: normal.y / normalLength, z: normal.z / normalLength }, settings.surfaceAlign), upright);
		}
		const values = createValues([source[offset], point.height + settings.verticalOffset, source[offset + 2]], isAligned ? rotation : [0, 0, 0, 1], source[offset + 3], source[offset + 7], [source[offset + 8], source[offset + 9], source[offset + 10], source[offset + 11]]);
		if (values === null) {
			return null;
		}
		if (!isAligned) {
			values[4] = rotation[0];
			values[5] = rotation[1];
			values[6] = rotation[2];
		}
		// 돌림은 셈의 잔차만큼은 바뀐 것으로 치지 않는다.
		const isRotationKept = System.Math.abs(values[4] - source[offset + 4]) < 1e-5 && System.Math.abs(values[5] - source[offset + 5]) < 1e-5 && System.Math.abs(values[6] - source[offset + 6]) < 1e-5;
		return isRotationKept && values[1] === source[offset + 1] ? null : values;
	}

	//==============================================================================
	// 심은 것 하나 반환. (베낀 것)
	//==============================================================================
	/**
	 * @param { number } id 번호.
	 * @returns { { id: number, typeIndex: number, position: Vector3, rotation: Quaternion, widthScale: number, heightScale: number, tint: Array<number> } | null } 심은 것. (없으면 null)
	 */
	getInstance(id) {
		const cell = this.#cellTable.get(id);
		if (cell === undefined) {
			return null;
		}
		const offset = this.findCellIndex(cell, id) * FOLIAGE_VALUE_COUNT;
		const values = cell.values;
		const rotation = readRotation(values, offset);
		return {
			id: id,
			typeIndex: this.#types.indexOf(cell.type),
			position: Vector3.create(values[offset], values[offset + 1], values[offset + 2]),
			rotation: Quaternion.create(rotation[0], rotation[1], rotation[2], rotation[3]),
			widthScale: values[offset + 3],
			heightScale: values[offset + 7],
			tint: [values[offset + 8], values[offset + 9], values[offset + 10], values[offset + 11]],
		};
	}

	//==============================================================================
	// 원 안의 심은 것 찾기.
	//==============================================================================
	/**
	 * @param { number } x 가운데.
	 * @param { number } z 가운데.
	 * @param { number } radius 반지름. (미터)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { Array<number> } 번호들.
	 */
	findInstances(x, z, radius, typeIndexes = null) {
		const ids = [];
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			this.visitDisk(typeIndex, x, z, radius, (cell, index) => ids.push(cell.ids[index]));
		}
		return ids;
	}

	//==============================================================================
	// 모양의 아래와 속에 든 심은 것 찾기. (집, 길, 바위를 놓은 자리의 풀을 비울 때, removeInstances 에 준다)
	// - 심은 자리에서 위로 heightAbove, 아래로 depthBelow 사이에 모양의 면이 있거나, 닫힌 모양의 속이면 든 것이다. (높은 처마나 다리 아래는 남는다)
	//==============================================================================
	/**
	 * @param { ArrayLike<number> } triangles 모양의 세모. (이 자료의 좌표, 세모마다 꼭짓점 셋의 아홉 수)
	 * @param { object } [options] { heightAbove = 2 (심은 자리에서 위로 볼 높이), depthBelow = 0.05 (아래로 볼 깊이), margin = 0 (모양의 둘레를 넓힐 폭) }. (미터, 0 이상, heightAbove 는 Infinity 도 된다)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { Array<number> } 번호들. (작은 것부터)
	 * @example <caption>네모난 바닥을 깐 자리 비우기</caption>
	 * import { FoliageData } from "./vanilla.js";
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 4 });
	 * foliageData.scatter(0, { x: 0, z: 0, radius: 10 }, () => ({ height: 0 }));
	 * const floor = [-3, 0.1, -3, -3, 0.1, 3, 3, 0.1, 3, -3, 0.1, -3, 3, 0.1, 3, 3, 0.1, -3];
	 * const change = foliageData.removeInstances(foliageData.findInstancesUnderTriangles(floor, { margin: 0.2 }));
	 * console.log(change.removed.ids.length > 0, foliageData.findInstances(0, 0, 3).length === 0);
	 */
	findInstancesUnderTriangles(triangles, options = {}, typeIndexes = null) {
		const heightAbove = options.heightAbove !== undefined ? options.heightAbove : 2;
		const depthBelow = options.depthBelow !== undefined ? options.depthBelow : 0.05;
		const margin = options.margin !== undefined ? options.margin : 0;
		if (!(heightAbove >= 0) || !(depthBelow >= 0) || !(margin >= 0 && margin <= COORDINATE_LIMIT)) {
			return [];
		}
		const triangleCount = System.Math.floor(triangles.length / 9);
		const area = { x: System.Infinity, z: System.Infinity, width: 0, depth: 0 };
		let maximumX = -System.Infinity;
		let maximumZ = -System.Infinity;
		for (let offset = 0; offset < triangleCount * 9; offset += 3) {
			area.x = System.Math.min(area.x, triangles[offset] - margin);
			area.z = System.Math.min(area.z, triangles[offset + 2] - margin);
			maximumX = System.Math.max(maximumX, triangles[offset] + margin);
			maximumZ = System.Math.max(maximumZ, triangles[offset + 2] + margin);
		}
		area.width = maximumX - area.x;
		area.depth = maximumZ - area.z;
		if (!System.Number.isFinite(area.width) || !System.Number.isFinite(area.depth)) {
			return [];
		}
		// 모양의 네모 안의 것만 x 의 차례로 늘어놓고, 세모마다 제 x 범위의 것만 본다.
		const candidateList = [];
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			this.visitArea(typeIndex, area, (cell, index) => {
				const offset = index * FOLIAGE_VALUE_COUNT;
				candidateList.push({ id: cell.ids[index], x: cell.values[offset], y: cell.values[offset + 1], z: cell.values[offset + 2], isCovered: false, windingAbove: 0, windingBelow: 0 });
			});
		}
		candidateList.sort((first, second) => first.x - second.x);
		for (let triangleIndex = 0; triangleIndex < triangleCount; ++triangleIndex) {
			coverCandidates(candidateList, triangles, triangleIndex * 9, heightAbove, depthBelow, margin);
		}
		return candidateList.filter((candidate) => candidate.isCovered || (candidate.windingAbove !== 0 && candidate.windingBelow !== 0)).map((candidate) => candidate.id).sort((first, second) => first - second);
	}

	//==============================================================================
	// 아래에 면이 없는 심은 것 찾기. (지형에 구멍을 뚫거나 지형을 줄인 뒤, removeInstances 에 준다)
	//==============================================================================
	/**
	 * @param { TerrainData | Function | object } surface 면. (머리말)
	 * @param { { x: number, z: number, width: number, depth: number } | null } [area] 볼 네모. (null 이면 모두, 지형이면 FoliageData.readTerrainArea)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { Array<number> } 번호들. (작은 것부터)
	 * @example <caption>구멍을 뚫고 그 위에 뜬 것 지우기</caption>
	 * import { FoliageData, TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create();
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 4 });
	 * foliageData.scatter(0, { x: 64, z: 64, radius: 10 }, terrainData);
	 * terrainData.paintHoles({ x: 64, z: 64, radius: 5 });
	 * foliageData.removeInstances(foliageData.findUnsupportedInstances(terrainData));
	 * console.log(foliageData.findInstances(64, 64, 3).length === 0);
	 */
	findUnsupportedInstances(surface, area = null, typeIndexes = null) {
		return this.findSurfaceInstances(surface, area, typeIndexes, (point) => point === null);
	}

	//==============================================================================
	// 종류의 조건에 맞지 않는 심은 것 찾기. (심은 뒤에 길을 칠하거나 땅을 깎은 자리, removeInstances 에 준다)
	// - 뿌릴 때와 같은 조건(기울기, 높이, 레이어)으로 지금의 면을 본다. 아래에 면이 없는 것도 든다.
	//==============================================================================
	/**
	 * @param { TerrainData | Function | object } surface 면. (머리말)
	 * @param { { x: number, z: number, width: number, depth: number } | null } [area] 볼 네모. (null 이면 모두, 지형이면 FoliageData.readTerrainArea)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { Array<number> } 번호들. (작은 것부터)
	 * @example <caption>풀밭에 길을 칠하고 길 위의 풀 지우기</caption>
	 * import { FoliageData, TerrainData } from "./vanilla.js";
	 * const terrainData = TerrainData.create();
	 * const foliageData = FoliageData.create();
	 * foliageData.addType({ density: 4, layerIndex: 0, minimumLayerWeight: 0.5 });
	 * foliageData.scatter(0, { x: 64, z: 64, radius: 10 }, terrainData);
	 * terrainData.paintLayer({ x: 64, z: 64, radius: 4, strength: 1 }, 1);
	 * foliageData.removeInstances(foliageData.findUnfitInstances(terrainData));
	 * console.log(foliageData.findInstances(64, 64, 2).length === 0);
	 */
	findUnfitInstances(surface, area = null, typeIndexes = null) {
		return this.findSurfaceInstances(surface, area, typeIndexes, (point, settings) => point === null || !isSurfaceAllowed(settings, point));
	}

	//==============================================================================
	// 제 자리의 면으로 고른 심은 것 찾기.
	//==============================================================================
	/**
	 * @param { TerrainData | Function | object } surface
	 * @param { object | null } area
	 * @param { Array<number> | null } typeIndexes
	 * @param { (point: object | null, settings: object) => boolean } isChosen
	 * @returns { Array<number> }
	 * @private
	 */
	findSurfaceInstances(surface, area, typeIndexes, isChosen) {
		const readSurface = createSurfaceReader(surface);
		const ids = [];
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			const settings = this.#types[typeIndex].settings;
			this.visitArea(typeIndex, area, (cell, index) => {
				const offset = index * FOLIAGE_VALUE_COUNT;
				if (isChosen(readSurfacePoint(readSurface, cell.values[offset], cell.values[offset + 2], settings.layerIndex), settings)) {
					ids.push(cell.ids[index]);
				}
			});
		}
		return ids.sort((first, second) => first - second);
	}

	//==============================================================================
	// 가장 가까운 심은 것 찾기. (위에서 본 거리, 화면에서 눌러 고를 때는 Foliage3D.raycast)
	//==============================================================================
	/**
	 * @param { number } x 자리.
	 * @param { number } z 자리.
	 * @param { number } radius 볼 거리. (미터)
	 * @param { Array<number> | null } [typeIndexes] 볼 종류들. (null 이면 모두)
	 * @returns { number } 번호. (없으면 0)
	 */
	findNearestInstance(x, z, radius, typeIndexes = null) {
		let nearestId = 0;
		let nearestDistance = System.Infinity;
		for (const typeIndex of this.readTypeIndexes(typeIndexes)) {
			this.visitDisk(typeIndex, x, z, radius, (cell, index, distance) => {
				if (distance < nearestDistance) {
					nearestDistance = distance;
					nearestId = cell.ids[index];
				}
			});
		}
		return nearestId;
	}

	//==============================================================================
	// 바뀐 것을 다시 하기.
	//==============================================================================
	/**
	 * @param { object | null } change 편집 함수가 돌려준 것.
	 * @returns { boolean } 했는지. (지금 자료와 맞지 않으면 아무것도 하지 않고 false)
	 */
	applyChange(change) {
		return change !== null && this.applyEntries(change.removed, change.added);
	}

	//==============================================================================
	// 바뀐 것을 되돌리기. (번호까지 그대로 돌아온다)
	//==============================================================================
	/**
	 * @param { object | null } change 편집 함수가 돌려준 것.
	 * @returns { boolean } 되돌렸는지. (지금 자료와 맞지 않으면 아무것도 하지 않고 false)
	 */
	revertChange(change) {
		return change !== null && this.applyEntries(change.added, change.removed);
	}

	//==============================================================================
	// 볼 종류 번호들. (null 이면 모두, 없는 번호는 뺀다)
	//==============================================================================
	/**
	 * @param { Array<number> | null } typeIndexes
	 * @returns { Array<number> }
	 * @private
	 */
	readTypeIndexes(typeIndexes) {
		return this.#types.map((type, typeIndex) => typeIndex).filter((typeIndex) => typeIndexes === null || typeIndexes.includes(typeIndex));
	}

	//==============================================================================
	// 원 안의 한 종류를 차례로 돌기. (칸의 차례, 칸 안에서는 번호의 차례)
	//==============================================================================
	/**
	 * @param { number } typeIndex
	 * @param { number } x
	 * @param { number } z
	 * @param { number } radius
	 * @param { (cell: object, index: number, distance: number) => void } visit
	 * @private
	 */
	visitDisk(typeIndex, x, z, radius, visit) {
		for (const cell of this.readTypeCells(typeIndex)) {
			if (cell.maximum[0] < x - radius || cell.minimum[0] > x + radius || cell.maximum[2] < z - radius || cell.minimum[2] > z + radius) {
				continue;
			}
			for (let index = 0; index < cell.ids.length; ++index) {
				const deltaX = cell.values[index * FOLIAGE_VALUE_COUNT] - x;
				const deltaZ = cell.values[index * FOLIAGE_VALUE_COUNT + 2] - z;
				const distance = System.Math.sqrt(deltaX * deltaX + deltaZ * deltaZ);
				if (distance <= radius) {
					visit(cell, index, distance);
				}
			}
		}
	}

	//==============================================================================
	// 네모 안의 한 종류를 차례로 돌기. (칸의 차례, 칸 안에서는 번호의 차례, 네모가 null 이면 모두)
	//==============================================================================
	/**
	 * @param { number } typeIndex
	 * @param { { x: number, z: number, width: number, depth: number } | null } area
	 * @param { (cell: object, index: number) => void } visit
	 * @private
	 */
	visitArea(typeIndex, area, visit) {
		for (const cell of this.readTypeCells(typeIndex)) {
			if (area !== null && (cell.maximum[0] < area.x || cell.minimum[0] > area.x + area.width || cell.maximum[2] < area.z || cell.minimum[2] > area.z + area.depth)) {
				continue;
			}
			for (let index = 0; index < cell.ids.length; ++index) {
				const x = cell.values[index * FOLIAGE_VALUE_COUNT];
				const z = cell.values[index * FOLIAGE_VALUE_COUNT + 2];
				if (area === null || (x >= area.x && x <= area.x + area.width && z >= area.z && z <= area.z + area.depth)) {
					visit(cell, index);
				}
			}
		}
	}

	//==============================================================================
	// 칸 안의 자리 찾기. (번호의 차례라 반씩 좁힌다)
	//==============================================================================
	/**
	 * @param { object } cell
	 * @param { number } id
	 * @returns { number } 자리. (없으면 -1)
	 * @private
	 */
	findCellIndex(cell, id) {
		let first = 0;
		let last = cell.ids.length - 1;
		while (first <= last) {
			const middle = (first + last) >> 1;
			if (cell.ids[middle] === id) {
				return middle;
			}
			if (cell.ids[middle] < id) {
				first = middle + 1;
			}
			else {
				last = middle - 1;
			}
		}
		return -1;
	}

	//==============================================================================
	// 지금 든 것 하나를 목록에 더하기.
	//==============================================================================
	/**
	 * @param { object } entries
	 * @param { number } id
	 * @private
	 */
	pushStoredEntry(entries, id) {
		const cell = this.#cellTable.get(id);
		pushEntry(entries, this.#types.indexOf(cell.type), id, cell.values, this.findCellIndex(cell, id) * FOLIAGE_VALUE_COUNT);
	}

	//==============================================================================
	// 새로 지은 값 하나 담기.
	//==============================================================================
	/**
	 * @param { number } typeIndex
	 * @param { Float32Array | null } values
	 * @returns { object | null }
	 * @private
	 */
	commitValues(typeIndex, values) {
		if (values === null || this.#types[typeIndex] === undefined) {
			return null;
		}
		const added = createEntryList();
		pushEntry(added, typeIndex, this.#nextId, values, 0);
		this.#nextId += 1;
		return this.commit(createEntryList(), added);
	}

	//==============================================================================
	// 바뀐 것을 담고 돌려주기. (빈 것이면 null)
	//==============================================================================
	/**
	 * @param { object } removed
	 * @param { object } added
	 * @returns { object | null }
	 * @private
	 */
	commit(removed, added) {
		if (removed.ids.length === 0 && added.ids.length === 0) {
			return null;
		}
		this.applyEntries(removed, added);
		return { removed: removed, added: added };
	}

	//==============================================================================
	// 뺄 것과 더할 것 담기. (먼저 맞는지 모두 보고, 닿는 칸만 한 번씩 다시 짓는다)
	//==============================================================================
	/**
	 * @param { object } removed
	 * @param { object } added
	 * @returns { boolean } 담았는지.
	 * @private
	 */
	applyEntries(removed, added) {
		const removedIds = new System.Set(removed.ids);
		const isRemovable = removed.ids.every((id, index) => this.#cellTable.has(id) && this.#cellTable.get(id).type === this.#types[removed.typeIndexes[index]]);
		const isAddable = added.ids.every((id, index) => this.#types[added.typeIndexes[index]] !== undefined && (!this.#cellTable.has(id) || removedIds.has(id)));
		const isUnique = removedIds.size === removed.ids.length && new System.Set(added.ids).size === added.ids.length;
		if (!isRemovable || !isAddable || !isUnique) {
			return false;
		}
		this.#generation += 1;
		// 닿는 칸마다 더할 것의 번호. (뺄 것만 있는 칸은 빈 목록)
		const touched = new System.Map();
		for (const id of removed.ids) {
			const cell = this.#cellTable.get(id);
			if (!touched.has(cell)) {
				touched.set(cell, []);
			}
			this.#cellTable.delete(id);
		}
		added.ids.forEach((id, index) => {
			const type = this.#types[added.typeIndexes[index]];
			const column = System.Math.floor(added.values[index * FOLIAGE_VALUE_COUNT] / this.#cellSize);
			const row = System.Math.floor(added.values[index * FOLIAGE_VALUE_COUNT + 2] / this.#cellSize);
			const key = (row + CELL_INDEX_OFFSET) * CELL_INDEX_STRIDE + column + CELL_INDEX_OFFSET;
			let cell = type.cells.get(key);
			if (cell === undefined) {
				cell = { key: key, type: type, ids: [], values: new System.Float32Array(0), generation: 0, minimum: [0, 0, 0], maximum: [0, 0, 0], maximumScale: 0 };
				type.cells.set(key, cell);
				type.cellList = null;
			}
			if (!touched.has(cell)) {
				touched.set(cell, []);
			}
			touched.get(cell).push(index);
			this.#cellTable.set(id, cell);
			this.#nextId = System.Math.max(this.#nextId, id + 1);
		});
		for (const [cell, addedIndexes] of touched) {
			this.rebuildCell(cell, removedIds, added, addedIndexes);
		}
		return true;
	}

	//==============================================================================
	// 칸 하나 다시 짓기. (남는 것과 더할 것을 번호의 차례로 잇고 둘레를 다시 잰다, 비면 칸을 없앤다)
	//==============================================================================
	/**
	 * @param { object } cell
	 * @param { Set<number> } removedIds
	 * @param { object } added
	 * @param { Array<number> } addedIndexes
	 * @private
	 */
	rebuildCell(cell, removedIds, added, addedIndexes) {
		const previousIds = cell.ids;
		const previousValues = cell.values;
		addedIndexes.sort((first, second) => added.ids[first] - added.ids[second]);
		const ids = [];
		const values = new System.Float32Array((previousIds.length + addedIndexes.length) * FOLIAGE_VALUE_COUNT);
		let addedCursor = 0;
		const pushAddedBefore = (limit) => {
			while (addedCursor < addedIndexes.length && added.ids[addedIndexes[addedCursor]] < limit) {
				const source = addedIndexes[addedCursor] * FOLIAGE_VALUE_COUNT;
				const target = ids.length * FOLIAGE_VALUE_COUNT;
				for (let component = 0; component < FOLIAGE_VALUE_COUNT; ++component) {
					values[target + component] = added.values[source + component];
				}
				ids.push(added.ids[addedIndexes[addedCursor]]);
				addedCursor += 1;
			}
		};
		for (let index = 0; index < previousIds.length; ++index) {
			if (removedIds.has(previousIds[index])) {
				continue;
			}
			pushAddedBefore(previousIds[index]);
			values.set(previousValues.subarray(index * FOLIAGE_VALUE_COUNT, (index + 1) * FOLIAGE_VALUE_COUNT), ids.length * FOLIAGE_VALUE_COUNT);
			ids.push(previousIds[index]);
		}
		pushAddedBefore(System.Infinity);
		cell.type.count += ids.length - previousIds.length;
		cell.ids = ids;
		cell.values = values.subarray(0, ids.length * FOLIAGE_VALUE_COUNT);
		this.#cellSerial += 1;
		cell.generation = this.#cellSerial;
		if (ids.length === 0) {
			cell.type.cells.delete(cell.key);
			cell.type.cellList = null;
			return;
		}
		const minimum = [System.Infinity, System.Infinity, System.Infinity];
		const maximum = [-System.Infinity, -System.Infinity, -System.Infinity];
		let maximumScale = 0;
		for (let offset = 0; offset < cell.values.length; offset += FOLIAGE_VALUE_COUNT) {
			for (let axis = 0; axis < 3; ++axis) {
				minimum[axis] = System.Math.min(minimum[axis], cell.values[offset + axis]);
				maximum[axis] = System.Math.max(maximum[axis], cell.values[offset + axis]);
			}
			maximumScale = System.Math.max(maximumScale, cell.values[offset + 3], cell.values[offset + 7]);
		}
		cell.minimum = minimum;
		cell.maximum = maximum;
		cell.maximumScale = maximumScale;
	}
}
